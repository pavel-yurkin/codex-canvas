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
        ShutdownStyle = ShutdownMode.AfterMainFormCloses;
    }

    protected override void OnCreateMainForm() => MainForm = new WorkspaceWindow();

    protected override void OnStartupNextInstance(StartupNextInstanceEventArgs args)
    {
        if (MainForm.WindowState == FormWindowState.Minimized)
            MainForm.WindowState = FormWindowState.Normal;

        base.OnStartupNextInstance(args);
    }
}
