using Microsoft.VisualBasic.ApplicationServices;

namespace Orbiwise.Desktop;

internal sealed class Program : WindowsFormsApplicationBase
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        new Program().Run(args);
    }

    private Program()
    {
        IsSingleInstance = true;
        EnableVisualStyles = true;
        ShutdownStyle = ShutdownMode.AfterAllFormsClose;
    }

    protected override void OnCreateMainForm() => MainForm = new WorkspaceWindow();

    protected override void OnStartupNextInstance(StartupNextInstanceEventArgs args)
    {
        if (MainForm is not WorkspaceWindow { IsDisposed: false, Disposing: false })
        {
            WorkspaceWindow? remaining = OpenForms.OfType<WorkspaceWindow>()
                .FirstOrDefault(window => !window.IsDisposed && !window.Disposing);
            if (remaining is not null) MainForm = remaining;
            else args.BringToForeground = false;
        }
        if (MainForm is { WindowState: FormWindowState.Minimized }) MainForm.WindowState = FormWindowState.Normal;

        base.OnStartupNextInstance(args);
    }
}
