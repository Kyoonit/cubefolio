// The agents packs of the simulated engine (D-247): what the main process answers in the real window
// (agentPackManager.ts), drawn from a few presets so that every state of Settings → Updates can be
// seen and checked on the development page (`?agents=`). No jar, no network: only the state.
import {
  type AgentsPackErrorCode,
  type AgentsPackActionResult,
  type AgentsPackOffer,
  type AgentsPackState,
  type IpcEventPayload,
  type OperationSnapshot,
} from '@mas/contracts/ipc'

/** What the next check finds. */
export type SimAgentsOutcome = 'none' | 'available' | AgentsPackErrorCode

/** The states the development page can start in (`?agents=`). */
export const SIM_AGENTS_PRESETS = [
  'available',
  'installed',
  'pack',
  'fallback',
  'signature',
  'older',
  'unavailable',
] as const
export type SimAgentsPreset = (typeof SIM_AGENTS_PRESETS)[number]

export function isSimAgentsPreset(value: string | null): value is SimAgentsPreset {
  return SIM_AGENTS_PRESETS.some((preset) => preset === value)
}

export interface SimAgentPacksControl {
  readonly state: AgentsPackState
  /** What the next check finds (a pack, by default). */
  outcome: SimAgentsOutcome
  /** A game client is open in the studio: an installation is refused for it too. */
  studioOpen: boolean
  /** The engine restarts on its own after an installation (true), or waits for the user (false). */
  restartAfterInstall: boolean
  preset(name: SimAgentsPreset): void
  /** The application's update check ran: the pack of this version is checked with it. */
  check(): void
}

export interface SimAgentPacksHandlers {
  readonly 'agentsPack.status': (payload: Record<string, never>) => AgentsPackState
  readonly 'agentsPack.install': (payload: { confirm: true }) => AgentsPackActionResult
  readonly 'agentsPack.restartEngine': (payload: Record<string, never>) => AgentsPackActionResult
}

export interface SimAgentPacksHost {
  readonly iso: () => string
  readonly stepMs: number
  readonly later: (ms: number, run: () => void) => void
  readonly emit: (payload: IpcEventPayload<'agentsPack.state'>) => void
  readonly running: () => readonly OperationSnapshot[]
  /** The engine stops and starts again on the new agents (ready, starting, ready). */
  readonly restartEngine: () => void
}

const BUNDLED_AT = '2026-12-08T23:24:16.191Z'
const PACK_AT = '2026-12-10T09:30:00.000Z'
const BUNDLED_VERSIONS = 104

const SIM_OFFER: AgentsPackOffer = {
  generatedAt: PACK_AT,
  addedVersions: ['26.4', '26.4-rc-2', '26.4-snapshot-a-very-long-identifier-for-testing-1'],
  changed: [
    {
      gameVersion: '26.3',
      loader: 'fabric',
      family: 'fabric-26.x',
      agentVersion: '1.0.4',
      renderRevisionChanged: true,
    },
    {
      gameVersion: '1.21.11',
      loader: 'neoforge',
      family: 'neoforge-1.21.x',
      agentVersion: '1.0.4',
      renderRevisionChanged: false,
    },
  ],
  removedVersions: [],
  download: { files: 4, bytes: 1_284_000 },
  versions: BUNDLED_VERSIONS + 3,
}

const ERRORS: Record<AgentsPackErrorCode, string> = {
  network: 'Simulated: connect ETIMEDOUT 140.82.121.4:443.',
  signature: 'Simulated: the signature of agents.json does not match a release key.',
  older: `Simulated: these agents (2026-12-01T08:00:00.000Z) are not newer than the agents in use (${BUNDLED_AT}).`,
  protocol: 'Simulated: the agent of 26.4 speaks protocol 2; this application speaks 1.',
  manifest: 'Simulated: agents.json lists two agents for 26.4.',
  jar: 'Simulated: mas-agent-fabric-26.x.jar does not match its SHA-256 and size in agents.json.',
  host: 'Simulated: Refusing to contact downloads.example.invalid: not a host of GitHub releases.',
  disk: 'Simulated: ENOSPC: no space left on device.',
  unknown: 'Simulated: an unexpected failure.',
}

export function createSimAgentPacks(host: SimAgentPacksHost): {
  readonly handlers: SimAgentPacksHandlers
  readonly control: SimAgentPacksControl
} {
  let state: AgentsPackState = {
    phase: 'idle',
    unavailableReason: null,
    inUse: { source: 'bundled', generatedAt: BUNDLED_AT, versions: BUNDLED_VERSIONS, agents: 105, fallback: null },
    available: null,
    progress: null,
    installed: null,
    error: null,
    lastCheckedAt: null,
  }

  const apply = (patch: Partial<AgentsPackState>): AgentsPackState => {
    state = { ...state, ...patch }
    const snapshot = state
    host.later(0, () => host.emit(snapshot))
    return state
  }

  const fail = (code: AgentsPackErrorCode, at: string): void => {
    apply({ phase: 'error', available: null, error: { code, message: ERRORS[code] }, lastCheckedAt: at })
  }

  const switchToPack = (): void => {
    host.restartEngine()
    apply({
      phase: 'none',
      installed: null,
      inUse: { source: 'pack', generatedAt: PACK_AT, versions: SIM_OFFER.versions, agents: 108, fallback: null },
    })
  }

  const control: SimAgentPacksControl = {
    get state() {
      return state
    },
    outcome: 'available',
    studioOpen: false,
    restartAfterInstall: true,
    preset(name) {
      const at = host.iso()
      switch (name) {
        case 'available':
          apply({ phase: 'available', available: SIM_OFFER, lastCheckedAt: at })
          return
        case 'installed':
          control.restartAfterInstall = false
          apply({ phase: 'installed', installed: { generatedAt: PACK_AT }, lastCheckedAt: at })
          return
        case 'pack':
          control.outcome = 'none'
          apply({
            phase: 'none',
            inUse: { source: 'pack', generatedAt: PACK_AT, versions: SIM_OFFER.versions, agents: 108, fallback: null },
            lastCheckedAt: at,
          })
          return
        case 'fallback':
          control.outcome = 'none'
          apply({
            phase: 'none',
            inUse: {
              ...(state.inUse ?? {
                source: 'bundled',
                generatedAt: BUNDLED_AT,
                versions: BUNDLED_VERSIONS,
                agents: 105,
              }),
              source: 'bundled',
              fallback: { code: 'jar', message: ERRORS.jar },
            },
            lastCheckedAt: at,
          })
          return
        case 'signature':
        case 'older':
          control.outcome = name
          fail(name, at)
          return
        case 'unavailable':
          apply({ phase: 'unavailable', unavailableReason: 'development' })
          return
      }
    },
    check() {
      if (state.phase === 'unavailable' || state.phase === 'installing' || state.phase === 'checking') return
      apply({ phase: 'checking', error: null })
      host.later(host.stepMs, () => {
        const at = host.iso()
        const outcome = control.outcome
        if (outcome === 'none') {
          apply({ phase: state.installed === null ? 'none' : 'installed', available: null, lastCheckedAt: at })
        } else if (outcome === 'available') {
          if (state.inUse?.source === 'pack' || state.installed !== null) {
            apply({ phase: state.installed === null ? 'none' : 'installed', available: null, lastCheckedAt: at })
          } else {
            apply({ phase: 'available', available: SIM_OFFER, lastCheckedAt: at })
          }
        } else {
          fail(outcome, at)
        }
      })
    },
  }

  const busy = () => ({ operations: [...host.running()], studio: control.studioOpen })
  const isBusy = (): boolean => {
    const now = busy()
    return now.operations.length > 0 || now.studio
  }

  function step(done: number, total: number): void {
    if (state.phase !== 'installing') return
    if (done >= total) {
      apply({ phase: 'installed', available: null, progress: null, installed: { generatedAt: PACK_AT } })
      if (control.restartAfterInstall && !isBusy()) host.later(host.stepMs, switchToPack)
      return
    }
    apply({ progress: { done, total } })
    host.later(host.stepMs, () => step(done + 1, total))
  }

  const handlers: SimAgentPacksHandlers = {
    'agentsPack.status': () => state,
    'agentsPack.install': () => {
      if (state.phase !== 'available' || state.available === null) return { state, refused: null }
      if (isBusy()) return { state, refused: busy() }
      const total = state.available.download.files
      apply({ phase: 'installing', error: null, progress: { done: 0, total } })
      host.later(host.stepMs, () => step(1, total))
      return { state, refused: null }
    },
    'agentsPack.restartEngine': () => {
      if (state.installed === null) return { state, refused: null }
      if (isBusy()) return { state, refused: busy() }
      switchToPack()
      return { state, refused: null }
    },
  }

  return { handlers, control }
}
