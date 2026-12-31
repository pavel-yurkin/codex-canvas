using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Orbiwise.Desktop;

// Each guest is a sibling of the workspace control. Only the workspace has a
// message channel. Guests share their own browser process and cookie store.
internal sealed class WebTabHost(WebView2 workspace, Uri origin, string guestProfile)
{
    private sealed record Cutout(int X, int Y, int Width, int Height);
    private sealed record Command(string Type, string Id, string Action, string? Url,
        int X, int Y, int Width, int Height, Cutout[]? Exclude);

    private sealed class Tab(string id, string url)
    {
        public readonly string Id = id;
        public string Url = url;
        public string Error = "";
        public Rectangle Bounds;
        public bool Shown;
        public bool Loading;
        public ulong NavigationId;
        public WebView2? View;
        public CoreWebView2? Core;
    }

    private static readonly JsonSerializerOptions Json = new() { PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private const string Blocked = "Эту ссылку нельзя открыть во вкладке Orbiwise.";
    private const string Failed = "Не удалось открыть страницу. Попробуйте обновить вкладку.";
    private readonly Dictionary<string, Tab> tabs = new();
    private Task<CoreWebView2Environment>? environment;

    public async Task AttachAsync()
    {
        CoreWebView2 host = workspace.CoreWebView2;
        host.NavigationStarting += (_, args) => { if (!args.Cancel) CloseAll(); };
        workspace.Disposed += (_, _) => CloseAll();
        host.Settings.IsWebMessageEnabled = true;
        host.WebMessageReceived += Receive;
        await host.AddScriptToExecuteOnDocumentCreatedAsync($$"""
            if (window === window.top && location.origin === '{{origin.GetLeftPart(UriPartial.Authority)}}'
                && location.pathname === '/') window.orbiwiseWebTabs = true;
            """);
    }

    private bool IsWorkspace(string source) =>
        Uri.TryCreate(source, UriKind.Absolute, out var uri) && uri.AbsolutePath == "/"
        && uri.UserInfo.Length == 0 && uri.Scheme == origin.Scheme && uri.Host == origin.Host && uri.Port == origin.Port;

    private bool Restricted(Uri uri) => uri.IsFile || uri.Port == origin.Port ||
        (uri.Port == 5174 && (uri.IsLoopback || uri.Host == "localhost."));

    private bool Allowed(string? url) => Uri.TryCreate(url, UriKind.Absolute, out var uri)
        && uri.Scheme is "http" or "https" && uri.UserInfo.Length == 0 && !Restricted(uri);

    private bool Active(Tab tab) => !workspace.IsDisposed && tabs.GetValueOrDefault(tab.Id) == tab;

    private void CloseAll()
    {
        Tab[] closing = tabs.Values.ToArray();
        tabs.Clear();
        foreach (Tab tab in closing) tab.View?.Dispose();
    }

    private void Receive(object? sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (!IsWorkspace(args.Source) || !IsWorkspace(workspace.CoreWebView2.Source)) return;
        Command? cmd;
        try { cmd = JsonSerializer.Deserialize<Command>(args.WebMessageAsJson, Json); }
        catch (JsonException) { return; }
        if (cmd is not { Type: "web-tab", Id.Length: 40 } || !cmd.Id.StartsWith("web-", StringComparison.Ordinal)
            || !Guid.TryParseExact(cmd.Id.AsSpan(4), "D", out _)) return;

        if (!tabs.TryGetValue(cmd.Id, out Tab? tab))
        {
            if (cmd.Action != "show" || cmd.Url is null) return;
            tab = new Tab(cmd.Id, cmd.Url);
            tabs.Add(tab.Id, tab);
        }

        try
        {
            switch (cmd.Action)
            {
                case "show":
                    var area = workspace.ClientRectangle;
                    tab.Bounds = Rectangle.Intersect(area, new Rectangle(
                        Math.Clamp(cmd.X, 0, area.Width), Math.Clamp(cmd.Y, 0, area.Height),
                        Math.Clamp(cmd.Width, 0, area.Width), Math.Clamp(cmd.Height, 0, area.Height)));
                    tab.Shown = true;
                    if (tab.View is null && tab.Error == "") Navigate(tab, tab.Url);
                    else Position(tab);
                    if (tab.View is { } view) Clip(view, cmd.Exclude);
                    break;
                case "hide":
                    tab.Shown = false;
                    Position(tab);
                    break;
                case "close":
                    tabs.Remove(tab.Id);
                    if (tab.View?.ContainsFocus == true) workspace.Focus();
                    tab.View?.Dispose();
                    break;
                case "navigate" when cmd.Url is not null:
                    Navigate(tab, cmd.Url);
                    break;
                case "reload":
                    if (tab.Core is null || tab.Error != "" || !Allowed(tab.Core.Source)) Navigate(tab, tab.Url);
                    else tab.Core.Reload();
                    break;
                case "back" when tab.Core?.CanGoBack == true:
                    tab.Core.GoBack();
                    break;
                case "forward" when tab.Core?.CanGoForward == true:
                    tab.Core.GoForward();
                    break;
                case "stop":
                    tab.Core?.Stop();
                    if (tab.Core is { } current && Allowed(current.Source)) tab.Url = current.Source;
                    tab.Loading = false;
                    Publish(tab);
                    break;
            }
        }
        catch (Exception error) when (error is COMException or InvalidOperationException or ArgumentException)
        {
            Fail(tab, Failed);
        }
    }

    // HTML cannot paint over a sibling native control. Punch out the areas
    // occupied by floating panels, including their mouse hit targets.
    private static void Clip(WebView2 view, Cutout[]? exclusions)
    {
        Region? visible = null;
        if (exclusions is { Length: > 0 })
        {
            visible = new Region(view.ClientRectangle);
            foreach (var rect in exclusions)
                if (rect is { Width: > 0, Height: > 0 })
                    visible.Exclude(new Rectangle(rect.X, rect.Y, rect.Width, rect.Height));
        }
        view.Region = visible;
    }

    private void Position(Tab tab)
    {
        if (tab.View is not { } view) return;
        bool visible = tab.Shown && tab.Error == "" && tab.Bounds.Width > 0 && tab.Bounds.Height > 0;
        if (!visible && view.ContainsFocus) workspace.Focus();
        if (visible) view.Bounds = tab.Bounds;
        view.Visible = visible;
    }

    private void Navigate(Tab tab, string url)
    {
        if (!Allowed(url))
        {
            Fail(tab, Blocked);
            return;
        }
        tab.Error = "";
        tab.Loading = true;
        if (tab.Core is not null) tab.Core.Navigate(url);
        else
        {
            // Until initialization completes only the last requested URL matters.
            tab.Url = url;
            if (tab.View is null) _ = CreateAsync(tab);
        }
    }

    private async Task CreateAsync(Tab tab)
    {
        // Register the control before awaiting so a resize, close or new URL
        // during initialization changes the same tab instead of creating two.
        var view = new WebView2 { Visible = false, TabStop = false };
        tab.View = view;
        try
        {
            workspace.Parent!.Controls.Add(view);
            view.BringToFront();
            Position(tab);
            environment ??= CoreWebView2Environment.CreateAsync(userDataFolder: guestProfile);
            var guestEnvironment = await environment;
            if (!Active(tab)) return;
            await view.EnsureCoreWebView2Async(guestEnvironment);
            if (!Active(tab)) return;
            ConfigureGuest(tab, view, view.CoreWebView2, guestEnvironment);
            tab.Core = view.CoreWebView2;
            if (tab.Loading) tab.Core.Navigate(tab.Url);
        }
        catch (Exception)
        {
            if (!Active(tab)) return;
            if (environment?.IsFaulted == true) environment = null;
            tab.Core = null;
            tab.View = null;
            view.Dispose();
            Fail(tab, Failed);
        }
    }

    private void ConfigureGuest(Tab tab, WebView2 view, CoreWebView2 core, CoreWebView2Environment guestEnvironment)
    {
        view.AllowExternalDrop = false;
        core.Settings.IsWebMessageEnabled = false;
        core.Settings.AreHostObjectsAllowed = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.LaunchingExternalUriScheme += (_, args) => args.Cancel = true;
        core.PermissionRequested += (_, args) => args.State = CoreWebView2PermissionState.Deny;
        core.ClientCertificateRequested += (_, args) => args.Handled = true;
        core.DownloadStarting += (_, args) => args.Cancel = true;
        core.ProcessFailed += (_, args) =>
        {
            if (args.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.BrowserProcessExited
                or CoreWebView2ProcessFailedKind.RenderProcessExited)) return;
            workspace.BeginInvoke(() =>
            {
                if (!Active(tab) || tab.View != view) return;
                tab.Core = null;
                tab.View = null;
                view.Dispose();
                Fail(tab, Failed);
            });
        };

        // Cover subresources, frames and workers as well as top-level navigation.
        foreach (string pattern in new[] { $"*://*:{origin.Port}/*", "*://*:5174/*", "file://*" })
            core.AddWebResourceRequestedFilter(pattern, CoreWebView2WebResourceContext.All,
                CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += (_, args) =>
        {
            if (!Uri.TryCreate(args.Request.Uri, UriKind.Absolute, out var uri) || Restricted(uri))
                args.Response = guestEnvironment.CreateWebResourceResponse(null, 403, "Forbidden", "");
        };
        core.FrameNavigationStarting += (_, args) =>
        {
            if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) || Restricted(uri)) args.Cancel = true;
        };
        core.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            if (args.IsUserInitiated && Allowed(args.Uri))
                Send(tab, new { type = "web-tab", id = tab.Id, @event = "open", url = args.Uri });
        };

        core.NavigationStarting += (_, args) =>
        {
            if (!Allowed(args.Uri))
            {
                args.Cancel = true;
                Fail(tab, Blocked);
                return;
            }
            tab.NavigationId = args.NavigationId;
            tab.Url = args.Uri;
            tab.Loading = true;
            tab.Error = "";
            Position(tab);
            Publish(tab);
        };
        core.SourceChanged += (_, _) =>
        {
            if (Allowed(core.Source)) tab.Url = core.Source;
            Publish(tab);
        };
        core.HistoryChanged += (_, _) => Publish(tab);
        core.DocumentTitleChanged += (_, _) => Publish(tab);
        core.NavigationCompleted += (_, args) =>
        {
            if (args.NavigationId != tab.NavigationId) return;
            tab.Loading = false;
            if (args.IsSuccess || args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
            {
                if (Allowed(core.Source)) tab.Url = core.Source;
                Publish(tab);
            }
            else Fail(tab, Failed);
        };
        view.GotFocus += (_, _) => Send(tab, new { type = "web-tab", id = tab.Id, @event = "focus" });
        view.KeyDown += (_, args) =>
        {
            var modifiers = args.Modifiers | Control.ModifierKeys;
            if ((modifiers & (Keys.Control | Keys.Alt)) != Keys.Control
                || args.KeyCode is not (Keys.W or Keys.T or Keys.L or Keys.Tab)) return;
            args.Handled = true;
            bool shiftKey = modifiers.HasFlag(Keys.Shift);
            string code = args.KeyCode == Keys.Tab ? "Tab" : $"Key{args.KeyCode}";
            // WebView2 blocks synchronous browser calls inside an accelerator handler.
            workspace.BeginInvoke(() =>
            {
                if (!Active(tab)) return;
                workspace.Focus();
                Send(tab, new { type = "web-tab", id = tab.Id, @event = "shortcut", code, shiftKey });
            });
        };
    }

    private void Fail(Tab tab, string message)
    {
        tab.Error = message;
        tab.Loading = false;
        Position(tab);
        Publish(tab);
    }

    private void Publish(Tab tab)
    {
        if (!Active(tab)) return;
        Send(tab, new
        {
            type = "web-tab", id = tab.Id, @event = "state", url = tab.Url, title = tab.Core?.DocumentTitle ?? "",
            loading = tab.Loading, canGoBack = tab.Core?.CanGoBack ?? false,
            canGoForward = tab.Core?.CanGoForward ?? false, error = tab.Error
        });
    }

    private void Send(Tab tab, object payload)
    {
        if (Active(tab) && IsWorkspace(workspace.CoreWebView2.Source))
            workspace.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload));
    }
}
