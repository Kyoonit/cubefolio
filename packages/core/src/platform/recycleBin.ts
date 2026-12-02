// Sending a file or a folder to the Recycle Bin of Windows (D-93: a replaced export), without any
// native module: the system's Windows PowerShell runs a fixed script, and the path reaches it only
// through the environment variable MAS_RECYCLE_TARGET, never inside the script (no injection).
//
// Never a permanent deletion. Windows deletes for good, without a word, what it cannot recycle: a
// file on a network share or a removable drive, an item larger than the Recycle Bin, a drive whose
// Recycle Bin is turned off. So the script (1) accepts only a fixed local drive (DriveType Fixed,
// after the real path is resolved here: a subst or mapped drive is followed to what it names), then
// (2) deletes through the shell's IFileOperation with a progress sink that aborts any item Windows
// would not recycle (PreDeleteItem without TSF_DELETE_RECYCLE_IF_POSSIBLE), and (3) checks that the
// item reached the Recycle Bin (PostDeleteItem gives the new item there). Afterwards, the path must
// be gone. Anything else is a refusal, and the caller keeps the item where it is.
import { execFile } from 'node:child_process'
import { lstat, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { RecycleRefusalReason } from '@mas/contracts'
import { errorCode } from './atomicWrite.ts'

export type RecycleOutcome =
  | { readonly recycled: true }
  | { readonly recycled: false; readonly reason: RecycleRefusalReason; readonly detail: string }

/** Sends an absolute path to the Recycle Bin, or says why it did not; never deletes it for good. */
export type Recycler = (target: string) => Promise<RecycleOutcome>

/** Runs RECYCLE_SCRIPT with `target` in MAS_RECYCLE_TARGET; resolves with what the process said. */
export type RecycleScriptRunner = (
  script: string,
  target: string,
) => Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }>

export interface RecyclerDependencies {
  readonly platform?: NodeJS.Platform
  /** The real path of an existing path (fs.realpath by default: links, junctions, subst drives). */
  readonly realPath?: (file: string) => Promise<string>
  readonly runScript?: RecycleScriptRunner
}

/** The environment variable that carries the path to the script. */
const TARGET_VARIABLE = 'MAS_RECYCLE_TARGET'
/** The line the script ends with: `MAS-RECYCLE <status> [detail]`. */
const ANSWER_PREFIX = 'MAS-RECYCLE '
/** Sending to the Recycle Bin is a move on the same disk; compiling the helper takes a few seconds. */
const SCRIPT_TIMEOUT_MS = 120_000

// The C# helper the script compiles (Add-Type): the shell's IFileOperation, which a progress sink can
// stop item by item. Flags: FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI |
// FOF_NO_CONNECTED_ELEMENTS | FOF_WANTNUKEWARNING | FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE.
const HELPER_SOURCE = String.raw`
using System;
using System.Runtime.InteropServices;

namespace MasRecycleBin {
  [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem {}

  [ComImport, Guid("04B0F1A7-9490-44BC-96E1-4296A31252E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileOperationProgressSink {
    [PreserveSig] int StartOperations();
    [PreserveSig] int FinishOperations(int hrResult);
    [PreserveSig] int PreRenameItem(uint dwFlags, IntPtr psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostRenameItem(uint dwFlags, IntPtr psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, int hrRename, IntPtr psiNewlyCreated);
    [PreserveSig] int PreMoveItem(uint dwFlags, IntPtr psiItem, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostMoveItem(uint dwFlags, IntPtr psiItem, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, int hrMove, IntPtr psiNewlyCreated);
    [PreserveSig] int PreCopyItem(uint dwFlags, IntPtr psiItem, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostCopyItem(uint dwFlags, IntPtr psiItem, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, int hrCopy, IntPtr psiNewlyCreated);
    [PreserveSig] int PreDeleteItem(uint dwFlags, IntPtr psiItem);
    [PreserveSig] int PostDeleteItem(uint dwFlags, IntPtr psiItem, int hrDelete, IntPtr psiNewlyCreated);
    [PreserveSig] int PreNewItem(uint dwFlags, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    [PreserveSig] int PostNewItem(uint dwFlags, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, [MarshalAs(UnmanagedType.LPWStr)] string pszTemplateName, uint dwFileAttributes, int hrNew, IntPtr psiNewItem);
    [PreserveSig] int UpdateProgress(uint iWorkTotal, uint iWorkSoFar);
    [PreserveSig] int ResetTimer();
    [PreserveSig] int PauseTimer();
    [PreserveSig] int ResumeTimer();
  }

  [ComImport, Guid("947AAB5F-0A5C-4C13-B4D6-4BF7836FC9F8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IFileOperation {
    void Advise(IFileOperationProgressSink pfops, out uint pdwCookie);
    void Unadvise(uint dwCookie);
    void SetOperationFlags(uint dwOperationFlags);
    void SetProgressMessage([MarshalAs(UnmanagedType.LPWStr)] string pszMessage);
    void SetProgressDialog(IntPtr popd);
    void SetProperties(IntPtr pproparray);
    void SetOwnerWindow(IntPtr hwndOwner);
    void ApplyPropertiesToItem(IntPtr psiItem);
    void ApplyPropertiesToItems(IntPtr punkItems);
    void RenameItem(IntPtr psiItem, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, IntPtr pfopsItem);
    void RenameItems(IntPtr pUnkItems, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName);
    void MoveItem(IntPtr psiItem, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszNewName, IntPtr pfopsItem);
    void MoveItems(IntPtr punkItems, IntPtr psiDestinationFolder);
    void CopyItem(IntPtr psiItem, IntPtr psiDestinationFolder, [MarshalAs(UnmanagedType.LPWStr)] string pszCopyName, IntPtr pfopsItem);
    void CopyItems(IntPtr punkItems, IntPtr psiDestinationFolder);
    void DeleteItem(IShellItem psiItem, IntPtr pfopsItem);
    void DeleteItems(IntPtr punkItems);
    void NewItem(IntPtr psiDestinationFolder, uint dwFileAttributes, [MarshalAs(UnmanagedType.LPWStr)] string pszName, [MarshalAs(UnmanagedType.LPWStr)] string pszTemplateName, IntPtr pfopsItem);
    void PerformOperations();
    [return: MarshalAs(UnmanagedType.Bool)] bool GetAnyOperationsAborted();
  }

  public class Sink : IFileOperationProgressSink {
    const uint TSF_DELETE_RECYCLE_IF_POSSIBLE = 0x80;
    const int E_ABORT = unchecked((int)0x80004004);
    public bool Refused;
    public bool Recycled;
    public bool Destroyed;
    public int StartOperations() { return 0; }
    public int FinishOperations(int hrResult) { return 0; }
    public int PreRenameItem(uint f, IntPtr i, string n) { return 0; }
    public int PostRenameItem(uint f, IntPtr i, string n, int h, IntPtr c) { return 0; }
    public int PreMoveItem(uint f, IntPtr i, IntPtr d, string n) { return 0; }
    public int PostMoveItem(uint f, IntPtr i, IntPtr d, string n, int h, IntPtr c) { return 0; }
    public int PreCopyItem(uint f, IntPtr i, IntPtr d, string n) { return 0; }
    public int PostCopyItem(uint f, IntPtr i, IntPtr d, string n, int h, IntPtr c) { return 0; }
    // Windows says here whether the item goes to the Recycle Bin: anything else is stopped.
    public int PreDeleteItem(uint dwFlags, IntPtr psiItem) {
      if ((dwFlags & TSF_DELETE_RECYCLE_IF_POSSIBLE) == 0) { Refused = true; return E_ABORT; }
      return 0;
    }
    // The new item in the Recycle Bin; none when the item was destroyed.
    public int PostDeleteItem(uint dwFlags, IntPtr psiItem, int hrDelete, IntPtr psiNewlyCreated) {
      if (hrDelete >= 0) { if (psiNewlyCreated != IntPtr.Zero) Recycled = true; else Destroyed = true; }
      return 0;
    }
    public int PreNewItem(uint f, IntPtr d, string n) { return 0; }
    public int PostNewItem(uint f, IntPtr d, string n, string t, uint a, int h, IntPtr i) { return 0; }
    public int UpdateProgress(uint t, uint s) { return 0; }
    public int ResetTimer() { return 0; }
    public int PauseTimer() { return 0; }
    public int ResumeTimer() { return 0; }
  }

  public static class Recycler {
    const uint FLAGS = 0x0004 | 0x0010 | 0x0040 | 0x0400 | 0x2000 | 0x4000 | 0x00080000 | 0x00100000;

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
    static extern void SHCreateItemFromParsingName(string pszPath, IntPtr pbc, [MarshalAs(UnmanagedType.LPStruct)] Guid riid, out IShellItem ppv);

    public static string Recycle(string target) {
      IShellItem item;
      SHCreateItemFromParsingName(target, IntPtr.Zero, typeof(IShellItem).GUID, out item);
      IFileOperation operation = (IFileOperation)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("3AD05575-8857-4850-9277-11B85BDB8E09")));
      Sink sink = new Sink();
      uint cookie;
      operation.Advise(sink, out cookie);
      try {
        operation.SetOperationFlags(FLAGS);
        operation.DeleteItem(item, IntPtr.Zero);
        try {
          operation.PerformOperations();
        } catch (COMException error) {
          if (sink.Refused) return "not-recyclable";
          return "failed " + error.Message;
        }
        if (sink.Refused) return "not-recyclable";
        if (sink.Destroyed) return "failed Windows deleted it instead of recycling it";
        if (operation.GetAnyOperationsAborted()) return "failed the operation was aborted";
        if (!sink.Recycled) return "failed Windows did not report it in the Recycle Bin";
        return "recycled";
      } finally {
        operation.Unadvise(cookie);
        Marshal.ReleaseComObject(operation);
        Marshal.ReleaseComObject(item);
      }
    }
  }
}
`

/**
 * The fixed script run by Windows PowerShell. Its only input is $env:MAS_RECYCLE_TARGET; its last
 * line of output is `MAS-RECYCLE recycled`, `MAS-RECYCLE not-local <drive type>`,
 * `MAS-RECYCLE not-recyclable`, `MAS-RECYCLE missing` or `MAS-RECYCLE failed <message>`.
 */
export const RECYCLE_SCRIPT = `$ErrorActionPreference = 'Stop'
function Send-Answer([string]$status) { [Console]::Out.WriteLine('${ANSWER_PREFIX}' + ($status -replace '\\s+', ' ')) }
try {
  $target = $env:${TARGET_VARIABLE}
  if ([string]::IsNullOrEmpty($target) -or -not [System.IO.Path]::IsPathRooted($target) -or $target.StartsWith('\\\\') -or $target.StartsWith('//') -or -not ($target -match '^[A-Za-z]:\\\\[^\\\\/]')) {
    Send-Answer 'not-local not a full path below the root of a lettered drive'
    exit 0
  }
  $drive = New-Object System.IO.DriveInfo ([System.IO.Path]::GetPathRoot($target))
  if ($drive.DriveType -ne [System.IO.DriveType]::Fixed) {
    Send-Answer ('not-local ' + $drive.DriveType)
    exit 0
  }
  if (-not (Test-Path -LiteralPath $target)) {
    Send-Answer 'missing'
    exit 0
  }
  Add-Type -Language CSharp -TypeDefinition @'
${HELPER_SOURCE}
'@
  Send-Answer ([MasRecycleBin.Recycler]::Recycle($target))
} catch {
  Send-Answer ('failed ' + $_.Exception.Message)
}
exit 0
`

/** The system's Windows PowerShell, never one found earlier in the PATH. */
function powershellPath(): string {
  const systemRoot = process.env['SystemRoot'] ?? process.env['windir'] ?? 'C:\\Windows'
  return path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}

const runPowerShell: RecycleScriptRunner = (script, target) =>
  new Promise((resolve, reject) => {
    execFile(
      powershellPath(),
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-Sta',
        '-EncodedCommand',
        Buffer.from(script, 'utf16le').toString('base64'),
      ],
      {
        env: { ...process.env, [TARGET_VARIABLE]: target },
        windowsHide: true,
        timeout: SCRIPT_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (error === null) return resolve({ code: 0, stdout, stderr })
        const code: unknown = error.code
        // An exit code: the script answered (or not) in stdout. Otherwise it could not run or was killed.
        if (typeof code === 'number') return resolve({ code, stdout, stderr })
        reject(new Error(`${error.message}${error.killed ? ' (stopped after the time limit)' : ''}`, { cause: error }))
      },
    )
  })

const isUnc = (file: string) => file.startsWith('\\\\') || file.startsWith('//')

async function stillThere(file: string): Promise<boolean> {
  try {
    await lstat(file)
    return true
  } catch (error) {
    return errorCode(error) !== 'ENOENT'
  }
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

function refusal(reason: RecycleRefusalReason, detail: string): RecycleOutcome {
  return { recycled: false, reason, detail }
}

/** The answer of the script, or null when it gave none. */
function answerOf(stdout: string): { status: string; detail: string } | null {
  const line = stdout
    .split(/\r?\n/)
    .reverse()
    .find((candidate) => candidate.startsWith(ANSWER_PREFIX))
  if (line === undefined) return null
  const rest = line.slice(ANSWER_PREFIX.length).trim()
  const space = rest.indexOf(' ')
  return space < 0 ? { status: rest, detail: '' } : { status: rest.slice(0, space), detail: rest.slice(space + 1) }
}

/** A recycler; the dependencies are for the tests (a fake PowerShell, another platform). */
export function createRecycler(dependencies: RecyclerDependencies = {}): Recycler {
  const platform = dependencies.platform ?? process.platform
  const realPath = dependencies.realPath ?? realpath
  const runScript = dependencies.runScript ?? runPowerShell
  return async (target) => {
    if (platform !== 'win32') {
      return refusal('unsupported-platform', `there is no Recycle Bin the studio can use on ${platform}`)
    }
    if (!path.win32.isAbsolute(target) || isUnc(target)) {
      return refusal('not-local-drive', `${target} is not on a local drive`)
    }
    let real: string
    try {
      real = await realPath(target)
    } catch (error) {
      return refusal('recycle-failed', `${target} cannot be read (${errorCode(error) ?? describe(error)})`)
    }
    if (isUnc(real) || !path.win32.isAbsolute(real)) {
      return refusal('not-local-drive', `${target} is on a network share or an unusual volume (${real})`)
    }
    const outcome = await recycleExisting(runScript, target, real)
    if (outcome.recycled || (await stillThere(target))) return outcome
    // Should not happen (the script refuses before it deletes): say so rather than claim it stays;
    // the exporter then reports it `unconfirmed`.
    return refusal(outcome.reason, `${outcome.detail}; ${target} is no longer there: look in the Recycle Bin`)
  }
}

/** Runs the script on the real path of an existing target, and reads its answer. */
async function recycleExisting(runScript: RecycleScriptRunner, target: string, real: string): Promise<RecycleOutcome> {
  let ran
  try {
    ran = await runScript(RECYCLE_SCRIPT, real)
  } catch (error) {
    return refusal('recycle-failed', `Windows PowerShell could not run (${describe(error)})`)
  }
  const answer = answerOf(ran.stdout)
  if (answer === null || ran.code !== 0) {
    const said = ran.stderr.trim().replace(/\s+/g, ' ').slice(0, 500)
    return refusal(
      'recycle-failed',
      `Windows PowerShell gave no answer (exit code ${String(ran.code)}${said === '' ? '' : `: ${said}`})`,
    )
  }
  switch (answer.status) {
    case 'recycled':
      if (await stillThere(target)) {
        return refusal('recycle-failed', `${target} is still there after it was sent to the Recycle Bin`)
      }
      return { recycled: true }
    case 'not-local':
      return refusal('not-local-drive', `${real} is not on a fixed local drive (${answer.detail})`)
    case 'not-recyclable':
      return refusal('not-recyclable', `Windows would have deleted ${real} for good instead of recycling it`)
    case 'missing':
      return refusal('recycle-failed', `${real} was not found`)
    default:
      return refusal('recycle-failed', answer.detail === '' ? answer.status : answer.detail)
  }
}

/** The Recycle Bin of this machine. */
export const sendToRecycleBin: Recycler = createRecycler()
