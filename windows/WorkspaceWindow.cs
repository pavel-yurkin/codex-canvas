using System.ComponentModel;
using System.Diagnostics;
using System.Web;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Orbiwise.Desktop;

internal sealed class WorkspaceWindow : Form
{
    private static readonly Uri Origin = new("http://127.0.0.1:4322/");
    private static readonly string InstallDirectory = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, ".."));

    private readonly WebView2 workspace = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly TableLayoutPanel startup = new() { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 4 };
    private readonly Label status = new() { AutoSize = true, Anchor = AnchorStyles.None };
    private readonly Button retry = new() { Text = "Повторить", AutoSize = true, Anchor = AnchorStyles.None };
    private readonly CancellationTokenSource lifetime = new();
    private readonly Uri initialUri;
    private CoreWebView2Environment? environment;
    private bool starting;
    private (FormWindowState State, Rectangle Bounds, bool TopMost)? fullscreen;

    public WorkspaceWindow() : this(Origin, null) { }

    private WorkspaceWindow(Uri initialUri, CoreWebView2Environment? environment)
    {
        this.initialUri = initialUri;
        this.environment = environment;
        Text = "Orbiwise";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(1240, 820);
        MinimumSize = new Size(680, 480);

        startup.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        startup.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        startup.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        startup.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        startup.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        status.Margin = new Padding(12);
        status.TextAlign = ContentAlignment.MiddleCenter;
        retry.Visible = false;
        startup.Controls.Add(status, 0, 1);
        startup.Controls.Add(retry, 0, 2);
        Controls.Add(workspace);
        Controls.Add(startup);

        Shown += async (_, _) => await StartAsync();
        retry.Click += async (_, _) => await StartAsync(restartServer: true);
    }

    private static async Task StartServerAsync(CancellationToken cancellation)
    {
        string launcher = Path.Combine(InstallDirectory, "Start-Orbiwise.ps1");
        if (!File.Exists(launcher))
            throw new InvalidOperationException("Не найден сценарий запуска Orbiwise.");

        string powershell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        var startInfo = new ProcessStartInfo(powershell)
        {
            UseShellExecute = false,
            CreateNoWindow = true,
            WorkingDirectory = InstallDirectory,
        };
        // Earlier installers also used this script to launch a browser.
        foreach (string argument in new[] {
            "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", launcher, "-NoBrowser"
        })
            startInfo.ArgumentList.Add(argument);

        using Process process = Process.Start(startInfo)
            ?? throw new InvalidOperationException("Не удалось запустить сервер Orbiwise.");
        await process.WaitForExitAsync(cancellation);
        if (process.ExitCode != 0)
            throw new InvalidOperationException(
                $"Не удалось запустить сервер Orbiwise.\nЖурнал запуска находится в {Path.Combine(InstallDirectory, "launcher.log")}");
    }

    private async Task StartAsync(bool restartServer = false)
    {
        if (starting) return;
        starting = true;
        status.Text = "Запускаю Orbiwise…";
        retry.Visible = false;
        startup.Visible = true;
        workspace.Visible = false;

        try
        {
            if (environment is null || restartServer) await StartServerAsync(lifetime.Token);
            CoreWebView2? core = workspace.CoreWebView2;
            if (core is null)
            {
                string profile = Path.Combine(InstallDirectory, "WebView2");
                environment ??= await CoreWebView2Environment.CreateAsync(userDataFolder: profile);
                lifetime.Token.ThrowIfCancellationRequested();
                await workspace.EnsureCoreWebView2Async(environment);
                lifetime.Token.ThrowIfCancellationRequested();
                core = workspace.CoreWebView2 ?? throw new InvalidOperationException("Не удалось открыть встроенное окно Orbiwise.");
                Configure(core);
                var webTabs = new WebTabHost(workspace, Origin, Path.Combine(InstallDirectory, "WebTabs"));
                await webTabs.AttachAsync();
                lifetime.Token.ThrowIfCancellationRequested();
                core.DocumentTitleChanged += (_, _) => Text = string.IsNullOrWhiteSpace(core.DocumentTitle) ? "Orbiwise" : core.DocumentTitle;
                core.ContainsFullScreenElementChanged += (_, _) => SetFullscreen(core.ContainsFullScreenElement);
                core.NavigationCompleted += (_, args) =>
                {
                    if (args.IsSuccess || args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled)
                        return;

                    ShowError("Не удалось открыть Orbiwise. Попробуй запустить его ещё раз.");
                };
            }

            startup.Visible = false;
            workspace.Visible = true;
            core.Navigate(CurrentUri.AbsoluteUri);
            workspace.Focus();
        }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested)
        {
            // Closing the window does not interrupt a server startup already in progress.
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowError("Для запуска Orbiwise нужна среда Microsoft Edge WebView2.");
        }
        catch (Exception error)
        {
            ShowError(error.Message);
        }
        finally
        {
            starting = false;
        }
    }

    private void ShowError(string message)
    {
        if (IsDisposed) return;
        workspace.Visible = false;
        startup.Visible = true;
        status.Text = message;
        retry.Visible = true;
        retry.Focus();
    }

    private static bool IsWorkspace(Uri uri) =>
        string.IsNullOrEmpty(uri.UserInfo) && uri.Scheme == Origin.Scheme &&
        uri.Host == Origin.Host && uri.Port == Origin.Port;

    private Uri CurrentUri => workspace.Source is { } source && IsWorkspace(source) ? source : initialUri;

    private static (string? Id, string? Folder)? WorkspaceRoute(Uri uri, bool dedicatedWindow = false)
    {
        if (!IsWorkspace(uri) || uri.AbsolutePath != "/") return null;

        var query = HttpUtility.ParseQueryString(uri.Query);
        bool marked = query.GetValues("window") is ["workspace"];
        if (dedicatedWindow && !marked) return null;
        string[]? ids = query.GetValues("workspace");
        string[]? folder = query.GetValues("folder");
        if (ids is null && marked && folder is null
            && query.GetValues(null)?.Any(key => key is "workspace" or "folder") != true) return (null, null);
        if (ids is not [string id]
            || (id != "default" && (!Guid.TryParseExact(id, "D", out Guid guid) || id != guid.ToString("D")))) return null;

        // The new page validates and registers a relative folder through the API.
        // While that is pending its workspace ID still refers to the ancestor.
        if (folder is not null && (folder.Length != 1 || string.IsNullOrEmpty(folder[0]))) return null;
        return (id, folder?[0]);
    }

    private void Configure(CoreWebView2 view)
    {
        view.Settings.AreHostObjectsAllowed = false;
        view.Settings.IsWebMessageEnabled = false;
        view.NavigationStarting += (_, args) =>
        {
            if (Uri.TryCreate(args.Uri, UriKind.Absolute, out Uri? uri) && IsWorkspace(uri))
                return;

            args.Cancel = true;
            if (args.IsUserInitiated && !args.IsRedirected && uri is not null)
                OpenExternal(uri);
        };

        view.NewWindowRequested += async (_, args) =>
        {
            args.Handled = true;
            if (!args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out Uri? uri)) return;

            if (!IsWorkspace(uri)) OpenExternal(uri);
            else if (WorkspaceRoute(uri, dedicatedWindow: true) is { } route
                && Uri.TryCreate(args.OriginalSourceFrameInfo?.Source, UriKind.Absolute, out Uri? source)
                && IsWorkspace(source) && source.AbsolutePath == "/")
            {
                WorkspaceWindow? existing = Application.OpenForms.OfType<WorkspaceWindow>()
                    .FirstOrDefault(window => !window.Disposing && !window.IsDisposed && WorkspaceRoute(window.CurrentUri) == route);
                if (existing is null) new WorkspaceWindow(uri, environment).Show();
                else existing.ActivateWindow();
            }
            else await OpenAttachmentAsync(uri);
        };
    }

    private void ActivateWindow()
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    private void OpenExternal(Uri uri)
    {
        if (uri.Scheme is not ("http" or "https")) return;
        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true })?.Dispose();
        }
        catch (Win32Exception error)
        {
            MessageBox.Show(this, error.Message, "Orbiwise", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private async Task OpenAttachmentAsync(Uri uri)
    {
        var attachment = new Form
        {
            Text = "Orbiwise",
            Icon = Icon,
            StartPosition = FormStartPosition.CenterParent,
            ClientSize = new Size(960, 680),
            MinimumSize = new Size(360, 240),
            ShowInTaskbar = false,
        };
        var view = new WebView2 { Dock = DockStyle.Fill };
        attachment.Controls.Add(view);
        attachment.Show(this);
        try
        {
            await view.EnsureCoreWebView2Async(environment);
            if (attachment.IsDisposed) return;
            Configure(view.CoreWebView2);
            view.CoreWebView2.Navigate(uri.AbsoluteUri);
            view.Focus();
        }
        catch (Exception error)
        {
            if (attachment.IsDisposed) return;
            attachment.Close();
            MessageBox.Show(this, error.Message, "Orbiwise", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private void SetFullscreen(bool enabled)
    {
        if (enabled && fullscreen is null)
        {
            Rectangle screen = Screen.FromControl(this).Bounds;
            fullscreen = (WindowState, WindowState == FormWindowState.Normal ? Bounds : RestoreBounds, TopMost);
            WindowState = FormWindowState.Normal;
            FormBorderStyle = FormBorderStyle.None;
            Bounds = screen;
            TopMost = true;
        }
        else if (!enabled && fullscreen is { } saved)
        {
            fullscreen = null;
            TopMost = saved.TopMost;
            FormBorderStyle = FormBorderStyle.Sizable;
            Bounds = saved.Bounds;
            WindowState = saved.State;
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs args)
    {
        base.OnFormClosing(args);
        if (!args.Cancel) lifetime.Cancel();
    }
}
