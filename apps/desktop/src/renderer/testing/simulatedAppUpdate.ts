// The updates of the application on the simulated engine (wave 10, section 6.5; wave U2): the
// `appUpdate.*` commands the main process answers. A check ends as the page's script says
// (`outcome`: nothing new, a version, a version found on the mirror, or any error code), a download
// advances by timers and stalls once (the watchdog starts it again: `resumes`), an installation is
// refused while a long operation runs and proposed again once nothing runs. `appUpdate.open` records
// what the window asked to open (never an address) and `appUpdate.dismissFailure` forgets a failed
// installation. The development page can start in a given state (`preset`). Tests of the window
// drive it through `control` (window.masSimulatedEngine.appUpdate). Synthetic data only.
import {
  type IpcEventPayload,
  type OperationSnapshot,
  type ReleaseNoteEntry,
  type ReleaseNotes,
  type UpdateErrorCode,
  type UpdateInstallFailure,
  type UpdateInstallResult,
  type UpdateOpenRequest,
  type UpdateState,
} from '@mas/contracts/ipc'
import { type UpdateChannel } from '@mas/contracts'

/** What the next check finds: `mirror` is a version found on the mirror after the primary failed. */
export type SimAppUpdateOutcome = 'up-to-date' | 'available' | 'mirror' | UpdateErrorCode

/** The states the development page can start in (`?update=`). */
export const SIM_UPDATE_PRESETS = [
  'available',
  'downloaded',
  'failed',
  'rate-limited',
  'stalled',
  'mirror',
  'no-stable',
] as const
export type SimAppUpdatePreset = (typeof SIM_UPDATE_PRESETS)[number]

export function isSimUpdatePreset(value: string | null): value is SimAppUpdatePreset {
  return SIM_UPDATE_PRESETS.some((preset) => preset === value)
}

export interface SimAppUpdateControl {
  /** The state the main process would report now. */
  readonly state: UpdateState
  /** What the next check finds (a version, by default). */
  outcome: SimAppUpdateOutcome
  /** A game client is open in the studio: an installation is refused for it too. */
  studioOpen: boolean
  /** The next download stalls once halfway (the watchdog starts it again). True by default. */
  stallOnce: boolean
  /** What the window asked to open, in order. */
  readonly opened: readonly UpdateOpenRequest[]
  /** Replaces fields of the state at once (no timer) and tells the window. */
  set(patch: Partial<UpdateState>): void
  /** Puts the state the development page starts in. */
  preset(name: SimAppUpdatePreset): void
  /** The channel setting changed (settings.update): the state follows. */
  setChannel(channel: UpdateChannel): void
}

export interface SimAppUpdateHandlers {
  readonly 'appUpdate.status': (payload: Record<string, never>) => UpdateState
  readonly 'appUpdate.check': (payload: Record<string, never>) => UpdateState
  readonly 'appUpdate.download': (payload: Record<string, never>) => UpdateState
  readonly 'appUpdate.install': (payload: { when: 'now' | 'on-quit' }) => UpdateInstallResult
  readonly 'appUpdate.open': (payload: UpdateOpenRequest) => { opened: boolean }
  readonly 'appUpdate.dismissFailure': (payload: Record<string, never>) => UpdateState
}

export interface SimAppUpdateHost {
  readonly iso: () => string
  readonly stepMs: number
  readonly later: (ms: number, run: () => void) => void
  readonly emit: (payload: IpcEventPayload<'appUpdate.state'>) => void
  /** The operations running now (generation, preview, integration, export…). */
  readonly running: () => readonly OperationSnapshot[]
  readonly installedVersion: string
  readonly channel: () => UpdateChannel
}

export const SIM_UPDATE_BYTES = 84_000_000

/**
 * The notes of every version newer than the installed one, newest first (as the main process parses
 * them), with headings, lists, code, links and a long version. Also drawn by the components page.
 */
export function simReleaseNotes(offered: string, options: { complete: boolean; truncated: boolean }): ReleaseNotes {
  const entries: ReleaseNoteEntry[] = [
    {
      version: offered,
      blocks: [
        { kind: 'heading', level: 2, inlines: [{ kind: 'text', text: 'Added' }] },
        {
          kind: 'list',
          ordered: false,
          items: [
            [{ kind: 'text', text: 'The installer asks for a folder and creates a Start menu shortcut.' }],
            [
              { kind: 'text', text: 'Updates show the notes of every version since yours; read ' },
              { kind: 'link', text: 'the update guide', link: 0, host: 'github.com' },
              { kind: 'text', text: ' for the details.' },
            ],
            [
              { kind: 'code', text: 'mas export --profile launcher' },
              { kind: 'text', text: ' writes the export profile you named.' },
            ],
          ],
        },
        { kind: 'heading', level: 2, inlines: [{ kind: 'text', text: 'Fixed' }] },
        {
          kind: 'paragraph',
          inlines: [
            { kind: 'strong', text: 'Exports' },
            { kind: 'text', text: ' no longer keep the collection busy once they end (' },
            { kind: 'link', text: 'issue 42', link: 1, host: 'github.com' },
            { kind: 'text', text: ').' },
          ],
        },
        { kind: 'code', text: 'npm run mas -- export --profile launcher\nnpm run mas -- verify --collection all' },
      ],
    },
    {
      version: '0.9.3',
      blocks: [
        { kind: 'heading', level: 1, inlines: [{ kind: 'text', text: 'A long version with long words' }] },
        {
          kind: 'paragraph',
          inlines: [
            {
              kind: 'text',
              text: 'Internationalization, interoperability and incomprehensibilities aside, the characteristically uncompromising reorganization of the library keeps every collection where it was. ',
            },
            { kind: 'emphasis', text: 'Nothing moves without your approval.' },
            {
              kind: 'text',
              text: ' The installer of this version was published as https://example.invalid/releases/download/v0.9.3/cubefolio-setup-0.9.3-x64-with-a-deliberately-long-file-name.exe for testing.',
            },
          ],
        },
        {
          kind: 'list',
          ordered: true,
          items: [
            [{ kind: 'text', text: 'Open Settings, then Updates.' }],
            [
              { kind: 'text', text: 'Read ' },
              {
                kind: 'link',
                text: 'the documentation of the export format and of every one of its versions',
                link: 0,
                host: 'documentation.of-a-rather-long-host-name.example.org',
              },
              { kind: 'text', text: '.' },
            ],
            [
              { kind: 'text', text: 'The settings file lives in ' },
              { kind: 'code', text: 'C:\\Users\\someone\\AppData\\Roaming\\Cubefolio\\settings\\preferences.json' },
              { kind: 'text', text: '.' },
            ],
          ],
        },
        { kind: 'heading', level: 3, inlines: [{ kind: 'text', text: 'Under the hood' }] },
        {
          kind: 'code',
          text: 'C:\\Users\\someone\\AppData\\Local\\Programs\\Cubefolio\\resources\\app.asar.unpacked\\agents\\capture-agent-for-every-supported-family.jar',
        },
      ],
    },
    { version: '0.9.2', blocks: [] },
    {
      version: '0.9.1',
      blocks: [{ kind: 'paragraph', inlines: [{ kind: 'text', text: 'Small fixes of the explorer and the studio.' }] }],
    },
  ]
  return { entries, ...options }
}

/** The links of each version of the notes (how many), as the main process keeps them. */
function linkCount(notes: ReleaseNotes, version: string): number {
  const entry = notes.entries.find((item) => item.version === version)
  if (entry === undefined) return 0
  let count = 0
  const visit = (inlines: readonly { kind: string; link?: number }[]): void => {
    for (const inline of inlines) if (inline.kind === 'link') count = Math.max(count, (inline.link ?? 0) + 1)
  }
  for (const block of entry.blocks) {
    if (block.kind === 'heading' || block.kind === 'paragraph') visit(block.inlines)
    if (block.kind === 'list') for (const item of block.items) visit(item)
  }
  return count
}

/** What a failed installer wrote (synthetic), with a long path. Also drawn by the components page. */
export const SIM_INSTALLER_LINES = [
  '2026-12-04 10:31:02 start version=0.10.0 updated=1 silent=1',
  '2026-12-04 10:31:03 close-app waiting for Cubefolio.exe to exit',
  '2026-12-04 10:31:09 extract target=C:\\Users\\someone\\AppData\\Local\\Programs\\Cubefolio\\resources\\app.asar.unpacked\\agents\\capture-agent-for-every-supported-family.jar',
  '2026-12-04 10:31:10 error code=5 access denied (a file was in use; the installer stopped and kept the installed version)',
]

export function createSimAppUpdate(host: SimAppUpdateHost): {
  readonly handlers: SimAppUpdateHandlers
  readonly control: SimAppUpdateControl
} {
  let state: UpdateState = {
    phase: 'idle',
    installedVersion: host.installedVersion,
    channel: host.channel(),
    unavailableReason: null,
    available: null,
    progress: null,
    error: null,
    lastCheckedAt: null,
    nextRetryAt: null,
    installFailure: null,
    installOnQuit: false,
    waitingForOperations: false,
    proposeInstall: false,
  }
  const opened: UpdateOpenRequest[] = []

  const apply = (patch: Partial<UpdateState>): UpdateState => {
    state = { ...state, ...patch }
    const snapshot = state
    host.later(0, () => host.emit(snapshot))
    return state
  }

  const inMinutes = (from: string, minutes: number): string =>
    new Date(Date.parse(from) + minutes * 60_000).toISOString()

  const offered = (at: string, source: 'primary' | 'mirror'): NonNullable<UpdateState['available']> => {
    const beta = host.channel() === 'beta'
    const version = beta ? '0.10.0-beta.2' : '0.10.0'
    return {
      version,
      prerelease: beta,
      releaseDate: at,
      notes: simReleaseNotes(
        version,
        source === 'mirror' ? { complete: false, truncated: true } : { complete: true, truncated: false },
      ),
      source,
    }
  }

  const failure = (at: string): UpdateInstallFailure => ({
    version: '0.10.0',
    installedVersion: host.installedVersion,
    startedAt: inMinutes(at, -6),
    via: 'now',
    installerLog: true,
    installerLines: SIM_INSTALLER_LINES,
  })

  const control: SimAppUpdateControl = {
    get state() {
      return state
    },
    outcome: 'available',
    studioOpen: false,
    stallOnce: true,
    opened,
    set(patch) {
      apply(patch)
    },
    preset(name) {
      const at = host.iso()
      switch (name) {
        case 'available':
        case 'mirror':
          apply({
            phase: 'available',
            available: offered(at, name === 'mirror' ? 'mirror' : 'primary'),
            lastCheckedAt: at,
          })
          return
        case 'downloaded':
          apply({
            phase: 'downloaded',
            available: offered(at, 'primary'),
            progress: { transferred: SIM_UPDATE_BYTES, total: SIM_UPDATE_BYTES, bytesPerSecond: 0, resumes: 0 },
            lastCheckedAt: at,
          })
          return
        case 'failed':
          // At the next start the version is offered again; the failure stays until dismissed.
          apply({
            phase: 'available',
            available: offered(at, 'primary'),
            installFailure: failure(at),
            lastCheckedAt: at,
          })
          return
        case 'rate-limited':
          apply({
            phase: 'error',
            error: { code: 'rate-limited', message: 'Simulated: HTTP 429 Too Many Requests (Retry-After: 1200).' },
            lastCheckedAt: at,
            nextRetryAt: inMinutes(at, 20),
          })
          return
        case 'stalled':
          apply({
            phase: 'error',
            available: offered(at, 'primary'),
            error: { code: 'stalled', message: 'Simulated: no byte received for 60 s, after 3 restarts.' },
            lastCheckedAt: at,
            nextRetryAt: inMinutes(at, 15),
          })
          return
        case 'no-stable':
          // A pre-release installed, the stable channel chosen, and no stable version above it yet.
          apply({ phase: 'up-to-date', installedVersion: '1.0.0-beta.1', channel: 'stable', lastCheckedAt: at })
          return
      }
    },
    setChannel(channel) {
      if (state.channel !== channel) apply({ channel })
    },
  }

  const busy = () => ({ operations: [...host.running()], studio: control.studioOpen })
  const isBusy = (): boolean => {
    const now = busy()
    return now.operations.length > 0 || now.studio
  }

  function download(transferred: number, resumes: number): void {
    if (state.phase !== 'downloading') return
    if (transferred >= SIM_UPDATE_BYTES) {
      apply({
        phase: 'downloaded',
        progress: { transferred: SIM_UPDATE_BYTES, total: SIM_UPDATE_BYTES, bytesPerSecond: 0, resumes },
      })
      return
    }
    // Halfway, the connection stalls once: the watchdog starts the download again from the cache.
    const stalls = control.stallOnce && resumes === 0 && transferred >= SIM_UPDATE_BYTES / 2
    const next = stalls ? resumes + 1 : resumes
    apply({
      progress: { transferred, total: SIM_UPDATE_BYTES, bytesPerSecond: stalls ? 0 : 12_000_000, resumes: next },
    })
    host.later(host.stepMs * (stalls ? 3 : 1), () => download(transferred + SIM_UPDATE_BYTES / 8, next))
  }

  /** After a refusal: proposes the installation once nothing runs any more. */
  function waitForEnd(): void {
    host.later(host.stepMs, () => {
      if (!state.waitingForOperations) return
      if (isBusy()) waitForEnd()
      else apply({ waitingForOperations: false, proposeInstall: true })
    })
  }

  const handlers: SimAppUpdateHandlers = {
    'appUpdate.status': () => state,
    'appUpdate.check': () => {
      if (state.phase === 'unavailable' || state.phase === 'downloading' || state.phase === 'installing') return state
      // The server asked to wait: nothing is asked of it before then, a manual check included.
      if (
        state.error?.code === 'rate-limited' &&
        state.nextRetryAt !== null &&
        Date.parse(state.nextRetryAt) > Date.parse(host.iso())
      ) {
        return state
      }
      const lastCheckedAt = host.iso()
      const outcome = control.outcome
      if (outcome === 'up-to-date') {
        return apply({ phase: 'up-to-date', available: null, error: null, lastCheckedAt, nextRetryAt: null })
      }
      if (outcome === 'available' || outcome === 'mirror') {
        return apply({
          phase: 'available',
          available: offered(lastCheckedAt, outcome === 'mirror' ? 'mirror' : 'primary'),
          error: null,
          lastCheckedAt,
          nextRetryAt: null,
          proposeInstall: false,
        })
      }
      const minutes = outcome === 'rate-limited' ? 20 : outcome === 'network' || outcome === 'stalled' ? 15 : null
      return apply({
        phase: 'error',
        error: { code: outcome, message: `Simulated failure (${outcome}).` },
        lastCheckedAt,
        nextRetryAt: minutes === null ? null : inMinutes(lastCheckedAt, minutes),
      })
    },
    'appUpdate.download': () => {
      if (state.phase !== 'available') return state
      apply({
        phase: 'downloading',
        error: null,
        progress: { transferred: 0, total: SIM_UPDATE_BYTES, bytesPerSecond: 0, resumes: 0 },
      })
      host.later(host.stepMs, () => download(SIM_UPDATE_BYTES / 8, 0))
      return state
    },
    'appUpdate.install': ({ when }) => {
      if (state.phase !== 'downloaded') return { state, refused: null }
      if (when === 'on-quit') return { state: apply({ installOnQuit: true }), refused: null }
      if (isBusy()) {
        const refused = busy()
        const wasWaiting = state.waitingForOperations
        const next = apply({ waitingForOperations: true, proposeInstall: false })
        if (!wasWaiting) waitForEnd()
        return { state: next, refused }
      }
      return {
        state: apply({
          phase: 'installing',
          installFailure: null,
          waitingForOperations: false,
          proposeInstall: false,
        }),
        refused: null,
      }
    },
    'appUpdate.open': (request) => {
      opened.push(request)
      switch (request.target) {
        case 'release-page':
          return { opened: true }
        case 'note-link': {
          const notes = state.available?.notes
          return { opened: notes !== undefined && request.link < linkCount(notes, request.version) }
        }
        case 'installer-log':
          return { opened: state.installFailure?.installerLog ?? false }
      }
    },
    'appUpdate.dismissFailure': () => (state.installFailure === null ? state : apply({ installFailure: null })),
  }

  return { handlers, control }
}
