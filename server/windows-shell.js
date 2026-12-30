import { execFile, execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')

function command(script, path) {
  const source = `$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; ${script}`
  const encoded = Buffer.from(source, 'utf16le').toString('base64')
  const args = ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', encoded]
  const options = { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  if (path !== undefined) options.env = { ...process.env, ORBIWISE_SHELL_PATH: path }
  return [powershell, args, options]
}

export async function chooseWindowsFolder(signal) {
  const [binary, args, options] = command(`
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class OrbiwiseFolderPicker {
    private delegate int BrowseCallback(IntPtr window, uint message, IntPtr data, IntPtr context);
    private delegate void DialogTimer(IntPtr window, uint message, UIntPtr id, uint time);
    private static readonly DialogTimer showDialog = ShowDialog;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct BrowseInfo {
        public IntPtr Owner, Root, DisplayName;
        public string Description;
        public uint Flags;
        public BrowseCallback Callback;
        public IntPtr Context;
        public int Image;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SHBrowseForFolder(ref BrowseInfo info);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern bool SHGetPathFromIDListEx(IntPtr item, StringBuilder path, uint pathSize, uint flags);

    [DllImport("user32.dll")]
    private static extern bool SetWindowPos(IntPtr window, IntPtr insertAfter,
        int x, int y, int width, int height, uint flags);

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr window);

    [DllImport("user32.dll")]
    private static extern UIntPtr SetTimer(IntPtr window, UIntPtr id, uint interval, DialogTimer callback);

    [DllImport("user32.dll")]
    private static extern bool KillTimer(IntPtr window, UIntPtr id);

    private static int RaiseDialog(IntPtr window, uint message, IntPtr data, IntPtr context) {
        const uint initialized = 1;
        if (message == initialized) {
            // The console's startup state hides the first window. Show the picker
            // after its native modal loop starts processing window messages.
            SetTimer(window, new UIntPtr(0x4F52), 30, showDialog);
        }
        return 0;
    }

    private static void ShowDialog(IntPtr window, uint message, UIntPtr id, uint time) {
        const uint showWithoutMovingOrResizing = 0x43;
        KillTimer(window, id);
        SetWindowPos(window, new IntPtr(-1), 0, 0, 0, 0, showWithoutMovingOrResizing);
        SetForegroundWindow(window);
    }

    public static string Choose(string description) {
        const uint fileSystemFolders = 1;
        const uint newUiWithEditBox = 0x50;
        IntPtr displayName = Marshal.AllocCoTaskMem(260 * sizeof(char));
        try {
            var info = new BrowseInfo {
                DisplayName = displayName, Description = description,
                Flags = fileSystemFolders | newUiWithEditBox, Callback = RaiseDialog
            };
            IntPtr item = SHBrowseForFolder(ref info);
            if (item == IntPtr.Zero) return null;
            try {
                var path = new StringBuilder(32768);
                if (!SHGetPathFromIDListEx(item, path, (uint)path.Capacity, 0)) {
                    throw new InvalidOperationException("The selected item is not a filesystem folder.");
                }
                return path.ToString();
            } finally {
                Marshal.FreeCoTaskMem(item);
            }
        } finally {
            Marshal.FreeCoTaskMem(displayName);
        }
    }
}
'@
    $folder = [OrbiwiseFolderPicker]::Choose('Выбери папку для Orbiwise')
    if ($folder) { [Console]::Write($folder) }
  `)
  const { stdout } = await run(binary, args, { ...options, signal })
  return stdout || null
}

export async function openWindowsFolder(path) {
  await run(...command(`
    $shell = New-Object -ComObject Shell.Application
    $shell.Explore($env:ORBIWISE_SHELL_PATH)
  `, path))
}

export async function showWindowsItem(path) {
  await run(...command(`
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class OrbiwiseExplorer {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHParseDisplayName(string path, IntPtr binding,
        out IntPtr item, uint requestedAttributes, out uint attributes);

    [DllImport("shell32.dll", PreserveSig = false)]
    private static extern void SHOpenFolderAndSelectItems(IntPtr item, uint count,
        IntPtr children, uint flags);

    public static void Reveal(string path) {
        IntPtr item;
        uint attributes;
        SHParseDisplayName(path, IntPtr.Zero, out item, 0, out attributes);
        try {
            SHOpenFolderAndSelectItems(item, 0, IntPtr.Zero, 0);
        } finally {
            Marshal.FreeCoTaskMem(item);
        }
    }
}
'@
    [OrbiwiseExplorer]::Reveal($env:ORBIWISE_SHELL_PATH)
  `, path))
}

export async function openWindowsCodexThread(uri) {
  await run(...command('[Diagnostics.Process]::Start($env:ORBIWISE_SHELL_PATH) | Out-Null', uri))
}

const recycleSharingViolations = new Set(['80070020', '80070021', '80270027', '80270028'])

function recycleFailure(code) {
  if (recycleSharingViolations.has(code)) {
    return 'Папка или файл заняты другой программой. Закрой открытые файлы и терминалы в этой папке, затем повтори.'
  }
  if (['80070005', '80270021', '80270022', '8027003F'].includes(code)) {
    return 'Windows отказала в доступе. Проверь разрешения на папку или файл и повтори.'
  }
  if (['80270036', '8027003A'].includes(code)) {
    return 'Корзина недоступна для этого объекта.'
  }
  if (['80070070', '80270032', '80270037'].includes(code)) {
    return 'В Корзине недостаточно места для этого объекта.'
  }
  if (['800700CE', '8027001D', '8027001E', '80270038'].includes(code)) {
    return 'Путь слишком длинный для переноса в Корзину.'
  }
  return 'Windows не удалось переместить объект в Корзину.'
}

export function recycleWindowsItem(path) {
  const args = command(`
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IOrbiwiseFileOperation {
    // Unused methods are declared to keep their COM vtable positions.
    void Advise();
    void Unadvise();
    void SetOperationFlags(uint flags);
    void SetProgressMessage();
    void SetProgressDialog();
    void SetProperties();
    void SetOwnerWindow();
    void ApplyPropertiesToItem();
    void ApplyPropertiesToItems();
    void RenameItem();
    void RenameItems();
    void MoveItem();
    void MoveItems();
    void CopyItem();
    void CopyItems();
    void DeleteItem(IntPtr item, IntPtr sink);
    void DeleteItems();
    void NewItem();
    void PerformOperations();
    void GetAnyOperationsAborted([MarshalAs(UnmanagedType.Bool)] out bool aborted);
}

[ComVisible(true), Guid("04B0F1A7-9490-44BC-96E1-4296A31252E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IOrbiwiseFileOperationProgress {
    [PreserveSig] int StartOperations();
    [PreserveSig] int FinishOperations(int result);
    [PreserveSig] int PreRenameItem(uint flags, IntPtr item, IntPtr name);
    [PreserveSig] int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr created);
    [PreserveSig] int PreMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name);
    [PreserveSig] int PostMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created);
    [PreserveSig] int PreCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name);
    [PreserveSig] int PostCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created);
    [PreserveSig] int PreDeleteItem(uint flags, IntPtr item);
    [PreserveSig] int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr created);
    [PreserveSig] int PreNewItem(uint flags, IntPtr folder, IntPtr name);
    [PreserveSig] int PostNewItem(uint flags, IntPtr folder, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created);
    [PreserveSig] int UpdateProgress(uint total, uint completed);
    [PreserveSig] int ResetTimer();
    [PreserveSig] int PauseTimer();
    [PreserveSig] int ResumeTimer();
}

[ComVisible(true), ClassInterface(ClassInterfaceType.None)]
public sealed class OrbiwiseRecycleProgress : IOrbiwiseFileOperationProgress {
    public bool Recycled { get; private set; }
    public bool RequiresPermanentDelete { get; private set; }
    public int Failure { get; private set; }
    public int StartOperations() { return 0; }
    public int FinishOperations(int result) {
        if (result < 0 && Failure == 0) Failure = result;
        return 0;
    }
    public int PreRenameItem(uint flags, IntPtr item, IntPtr name) { return 0; }
    public int PostRenameItem(uint flags, IntPtr item, IntPtr name, int result, IntPtr created) { return 0; }
    public int PreMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name) { return 0; }
    public int PostMoveItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created) { return 0; }
    public int PreCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name) { return 0; }
    public int PostCopyItem(uint flags, IntPtr item, IntPtr folder, IntPtr name, int result, IntPtr created) { return 0; }
    public int PreDeleteItem(uint flags, IntPtr item) {
        const uint recycleIfPossible = 0x80;
        const int abort = unchecked((int)0x80004004);
        // The Shell omits this flag when the item would be permanently deleted.
        if ((flags & recycleIfPossible) != 0) return 0;
        RequiresPermanentDelete = true;
        return abort;
    }
    public int PostDeleteItem(uint flags, IntPtr item, int result, IntPtr created) {
        if (result < 0 && Failure == 0) Failure = result;
        if (result >= 0 && created != IntPtr.Zero) Recycled = true;
        return result;
    }
    public int PreNewItem(uint flags, IntPtr folder, IntPtr name) { return 0; }
    public int PostNewItem(uint flags, IntPtr folder, IntPtr name, IntPtr template, uint attributes, int result, IntPtr created) { return 0; }
    public int UpdateProgress(uint total, uint completed) { return 0; }
    public int ResetTimer() { return 0; }
    public int PauseTimer() { return 0; }
    public int ResumeTimer() { return 0; }
}

public static class OrbiwiseRecycle {
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    private static extern void SHCreateItemFromParsingName(string path, IntPtr binding,
        ref Guid interfaceId, out IntPtr item);

    public static void Move(string path) {
        Guid shellItem = new Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE");
        IntPtr item;
        SHCreateItemFromParsingName(path, IntPtr.Zero, ref shellItem, out item);
        try {
            Type type = Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09"));
            var operation = (IOrbiwiseFileOperation)Activator.CreateInstance(type);
            try {
                const uint silent = 0x0004;
                const uint noConfirmation = 0x0010;
                const uint noErrorUi = 0x0400;
                const uint warnBeforePermanentDelete = 0x4000;
                const uint recycleOnDelete = 0x00080000;
                const uint earlyFailure = 0x00100000;
                operation.SetOperationFlags(silent | noConfirmation | noErrorUi | warnBeforePermanentDelete
                    | recycleOnDelete | earlyFailure);
                var sink = new OrbiwiseRecycleProgress();
                IntPtr sinkInterface = Marshal.GetComInterfaceForObject(sink, typeof(IOrbiwiseFileOperationProgress));
                try {
                    operation.DeleteItem(item, sinkInterface);
                    try {
                        operation.PerformOperations();
                    } finally {
                        if (sink.RequiresPermanentDelete) {
                            const int cannotRecycle = unchecked((int)0x80270036);
                            throw new COMException("The item cannot be recycled.", cannotRecycle);
                        }
                        Marshal.ThrowExceptionForHR(sink.Failure);
                    }
                    bool aborted;
                    operation.GetAnyOperationsAborted(out aborted);
                    if (aborted || !sink.Recycled) throw new InvalidOperationException("The item did not reach the Recycle Bin.");
                } finally {
                    Marshal.Release(sinkInterface);
                }
            } finally {
                Marshal.ReleaseComObject(operation);
            }
        } finally {
            Marshal.Release(item);
        }
    }
}
'@
    try { [OrbiwiseRecycle]::Move($env:ORBIWISE_SHELL_PATH) }
    catch {
        [Console]::Error.WriteLine(('ORBIWISE_RECYCLE_HRESULT:{0:X8}' -f $_.Exception.GetBaseException().HResult))
        exit 1
    }
    if (Test-Path -LiteralPath $env:ORBIWISE_SHELL_PATH) { throw 'The Recycle Bin operation did not move the item.' }
  `, path)
  try {
    execFileSync(...args)
  } catch (error) {
    const code = /ORBIWISE_RECYCLE_HRESULT:([\dA-F]{8})/u.exec(error.stderr)?.[1]
    const failure = Object.assign(new Error(recycleFailure(code), { cause: error }), { status: 409 })
    if (recycleSharingViolations.has(code)) failure.code = 'RECYCLE_IN_USE'
    throw failure
  }
}
