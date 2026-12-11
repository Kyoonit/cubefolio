// The agents packs of the application (D-247), in the main process. Everything that touches the
// network, the disk or the engine is injected, so the tests drive it against a local feed.
// A check reads agents.json and agents.json.sig of the release of this version and checks them
// (packCheck.ts) before anything is offered; it runs with the application's update check (same
// setting, same button). Installing happens only on the user's click, never while an operation or a
// game client runs (F-707): the jars are downloaded or copied, each checked, the pack is written
// (packStore.ts), then the engine is restarted on it when nothing runs; otherwise it is used once the
// engine restarts or at the next start.
import type { AgentsManifest } from '@mas/contracts'
import type {
  AgentsInUse,
  AgentsPackActionResult,
  AgentsPackError,
  AgentsPackState,
  AgentsPackUnavailableReason,
  UpdateBusy,
} from '@mas/contracts/ipc'
import { AGENTS_PACK_FILES, AGENTS_PACK_LIMITS } from '@mas/contracts'
import path from 'node:path'
import { checkPack, type PackRules } from './packCheck.ts'
import { PackFetchError } from './packFetch.ts'
import { inUseOf, planPack, type PackPlan } from './packPlan.ts'
import {
  installPack as writePack,
  PackInstallError,
  removeOtherPacks,
  type AgentsChoice,
  type BundledAgents,
  type InstallInput,
} from './packStore.ts'

/** What the packs work with; absent when they cannot work in this build. */
export interface AgentPackSetup {
  readonly rules: PackRules
  readonly bundled: BundledAgents
  /** The agents the engine was started with (chooseAgents). */
  readonly choice: AgentsChoice
}

export interface AgentPackManagerDeps {
  /** The packs and the agents in use, or why packs cannot work in this build. */
  readonly setup:
    | ({ readonly kind: 'ready' } & AgentPackSetup)
    | {
        readonly kind: 'unavailable'
        readonly reason: AgentsPackUnavailableReason
        /** The agents the engine uses all the same, when their manifest could be read. */
        readonly inUse: AgentsInUse | null
        /** The folder the engine is given. */
        readonly dir: string
      }
  readonly dataDir: string
  /** The bytes of one file of the pack of this version, at most `maxBytes` (packFetch.ts). */
  readonly fetchFile: (file: string, maxBytes: number) => Promise<Uint8Array>
  /** What keeps an installation or an engine restart from happening now. */
  readonly busy: () => UpdateBusy
  /**
   * Restarts the engine on another agents folder, with the SHA-256 of the agents.json checked (the
   * engine refuses another manifest); false when it could not (it is then used at the next start).
   */
  readonly restartEngine: (agents: { readonly dir: string; readonly sha256: string }) => Promise<boolean>
  readonly now: () => Date
  readonly emit: (state: AgentsPackState) => void
  /** Replaced by the tests. */
  readonly writePack?: (input: InstallInput) => Promise<string>
  readonly removeOthers?: (keep: string | null) => Promise<void>
  readonly log?: (message: string, detail?: unknown) => void
}

interface Offer {
  readonly bytes: Uint8Array
  readonly signature: string
  readonly manifest: AgentsManifest
  readonly sha256: string
  readonly plan: PackPlan
}

interface Installed {
  readonly dir: string
  readonly manifest: AgentsManifest
  /** SHA-256 of its agents.json, the bytes checked and written. */
  readonly sha256: string
}

class Refusal extends Error {
  readonly error: AgentsPackError
  constructor(error: AgentsPackError) {
    super(error.message)
    this.error = error
  }
}

const isBusy = (busy: UpdateBusy): boolean => busy.operations.length > 0 || busy.studio

export class AgentPackManager {
  readonly #deps: AgentPackManagerDeps
  #state: AgentsPackState
  /** Null when packs cannot work in this build. */
  readonly #setup: AgentPackSetup | null
  /** The folder the engine uses now, and its manifest (null when unreadable). */
  #inUse: { dir: string; manifest: AgentsManifest | null }
  #offer: Offer | null = null
  #installed: Installed | null = null
  #operation: Promise<unknown> | null = null

  constructor(deps: AgentPackManagerDeps) {
    this.#deps = deps
    const { setup } = deps
    this.#setup = setup.kind === 'ready' ? setup : null
    this.#inUse =
      setup.kind === 'ready'
        ? { dir: setup.choice.dir, manifest: setup.choice.manifest }
        : { dir: setup.dir, manifest: null }
    this.#state = {
      phase: setup.kind === 'ready' ? 'idle' : 'unavailable',
      unavailableReason: setup.kind === 'ready' ? null : setup.reason,
      inUse:
        setup.kind === 'ready'
          ? inUseOf(setup.choice.manifest, setup.choice.source, setup.choice.fallback)
          : setup.inUse,
      available: null,
      progress: null,
      installed: null,
      error: null,
      lastCheckedAt: null,
    }
  }

  status(): AgentsPackState {
    return structuredClone(this.#state)
  }

  /** The folder the engine uses now. */
  agentsDir(): string {
    return this.#inUse.dir
  }

  /** Reads and checks the pack of this version's release. Always ends in a visible state. */
  check(): Promise<AgentsPackState> {
    return this.#run(async () => {
      await this.#check()
      return this.status()
    })
  }

  /** Installs the pack offered, then restarts the engine on it when nothing runs. */
  async install(): Promise<AgentsPackActionResult> {
    if (this.#state.phase !== 'available' || this.#offer === null) {
      this.#deps.log?.('agents pack: install ignored, nothing is offered')
      return { state: this.status(), refused: null }
    }
    const busy = this.#deps.busy()
    if (isBusy(busy)) return { state: this.status(), refused: busy }
    await this.#run(async () => {
      // Read again once any check in progress is over: the offer it left is the one installed.
      const offer = this.#offer
      if (this.#state.phase === 'available' && offer !== null) await this.#install(offer)
      return this.status()
    }, false)
    return { state: this.status(), refused: null }
  }

  /** Restarts the engine on the installed pack. */
  async restartEngine(): Promise<AgentsPackActionResult> {
    if (this.#installed === null) return { state: this.status(), refused: null }
    const busy = this.#deps.busy()
    if (isBusy(busy)) return { state: this.status(), refused: busy }
    await this.#run(async () => {
      await this.#useInstalled()
      return this.status()
    }, false)
    return { state: this.status(), refused: null }
  }

  // ---- internals

  /**
   * One operation at a time. A check asked while one runs joins it; an installation or a restart
   * waits for it, then runs.
   */
  #run(task: () => Promise<AgentsPackState>, join = true): Promise<AgentsPackState> {
    const current = this.#operation
    if (current !== null) {
      if (join) return current.then(() => this.status())
      const next = () => this.#run(task, false)
      return current.then(next, next)
    }
    const running = task().finally(() => {
      this.#operation = null
    })
    this.#operation = running
    return running
  }

  #patch(changes: Partial<AgentsPackState>): void {
    this.#state = { ...this.#state, ...changes }
    this.#deps.emit(this.status())
  }

  /** The phase when nothing is offered: `installed` while an installed pack waits for the engine. */
  #restingPhase(): AgentsPackState['phase'] {
    return this.#installed === null ? 'none' : 'installed'
  }

  async #check(): Promise<void> {
    const phase = this.#state.phase
    const setup = this.#setup
    if (setup === null || phase === 'unavailable' || phase === 'installing') return
    this.#patch({ phase: 'checking', error: null })
    try {
      const offer = await this.#read(setup)
      const lastCheckedAt = this.#deps.now().toISOString()
      this.#offer = offer
      if (offer === null) {
        this.#patch({ phase: this.#restingPhase(), available: null, lastCheckedAt })
        return
      }
      this.#patch({ phase: 'available', available: offer.plan.offer, lastCheckedAt })
    } catch (error) {
      this.#offer = null
      this.#fail(error, { available: null })
    }
  }

  /** The pack of the release when it is newer than the agents in use (and than one waiting); null otherwise. */
  async #read(setup: AgentPackSetup): Promise<Offer | null> {
    let bytes: Uint8Array
    try {
      bytes = await this.#deps.fetchFile(AGENTS_PACK_FILES.manifest, AGENTS_PACK_LIMITS.manifestBytes)
    } catch (error) {
      // No pack on the release of this version: the agents of the installer are the latest ones.
      if (error instanceof PackFetchError && error.kind === 'not-found') return null
      throw error
    }
    let signature: string
    try {
      const raw = await this.#deps.fetchFile(AGENTS_PACK_FILES.signature, AGENTS_PACK_LIMITS.signatureBytes)
      signature = new TextDecoder('utf-8').decode(raw)
    } catch (error) {
      if (error instanceof PackFetchError && error.kind === 'not-found') {
        throw new Refusal({ code: 'signature', message: 'the agents of the release have no signature' })
      }
      throw error
    }
    const check = checkPack(bytes, signature, setup.rules)
    if (!check.ok) throw new Refusal(check.error)
    const { manifest, sha256 } = check
    const packTime = Date.parse(manifest.generatedAt)
    const inUse = this.#inUse.manifest ?? setup.bundled.manifest
    if (!(packTime > Date.parse(inUse.generatedAt))) {
      // The pack in use itself: nothing new.
      if (manifest.generatedAt === inUse.generatedAt && this.#state.inUse?.source === 'pack') return null
      throw new Refusal({
        code: 'older',
        message: `these agents (${manifest.generatedAt}) are not newer than the agents in use (${inUse.generatedAt})`,
      })
    }
    const waiting = this.#installed
    if (waiting !== null && !(packTime > Date.parse(waiting.manifest.generatedAt))) return null
    return { bytes, signature, manifest, sha256, plan: planPack(manifest, setup.bundled.manifest, inUse) }
  }

  async #install(offer: Offer): Promise<void> {
    const setup = this.#setup
    if (setup === null) return
    const total = offer.plan.jars.length
    this.#patch({ phase: 'installing', error: null, progress: { done: 0, total } })
    let dir: string
    try {
      dir = await (this.#deps.writePack ?? writePack)({
        dataDir: this.#deps.dataDir,
        appVersion: setup.rules.appVersion,
        manifestBytes: offer.bytes,
        signatureText: offer.signature,
        manifest: offer.manifest,
        jars: offer.plan.jars,
        bundledDir: setup.bundled.dir,
        inUseDir: this.#inUse.dir,
        download: (file, size) => this.#deps.fetchFile(file, size),
        rules: setup.rules,
        onProgress: (done) => {
          if (this.#state.phase === 'installing') this.#patch({ progress: { done, total } })
        },
      })
    } catch (error) {
      this.#fail(error, { available: null, progress: null })
      this.#offer = null
      return
    }
    this.#offer = null
    this.#installed = { dir, manifest: offer.manifest, sha256: offer.sha256 }
    this.#deps.log?.(`agents pack of ${offer.manifest.generatedAt} installed in ${dir}`)
    this.#patch({
      phase: 'installed',
      available: null,
      progress: null,
      installed: { generatedAt: offer.manifest.generatedAt },
    })
    // Nothing runs (checked before), unless an operation started during the download.
    if (!isBusy(this.#deps.busy())) await this.#useInstalled()
  }

  async #useInstalled(): Promise<void> {
    const installed = this.#installed
    const setup = this.#setup
    if (installed === null || setup === null) return
    let restarted: boolean
    try {
      restarted = await this.#deps.restartEngine({ dir: installed.dir, sha256: installed.sha256 })
    } catch (error) {
      this.#deps.log?.('the engine could not restart on the new agents', error instanceof Error ? error.message : error)
      restarted = false
    }
    if (!restarted) {
      this.#deps.log?.('agents pack: the engine was not restarted now; the pack is used at the next start')
      return
    }
    this.#inUse = { dir: installed.dir, manifest: installed.manifest }
    this.#installed = null
    const inUse: AgentsInUse = inUseOf(installed.manifest, 'pack', null)
    this.#patch({ phase: 'none', installed: null, inUse, error: null })
    const remove =
      this.#deps.removeOthers ??
      ((keep: string | null) => removeOtherPacks(this.#deps.dataDir, setup.rules.appVersion, keep, this.#deps.log))
    await remove(path.basename(installed.dir)).catch(() => {})
  }

  #fail(error: unknown, keep: Partial<AgentsPackState>): void {
    const described = describeFailure(error)
    this.#deps.log?.(`agents pack ${described.code} error`, described.message)
    this.#patch({
      phase: 'error',
      error: described,
      lastCheckedAt: this.#deps.now().toISOString(),
      ...keep,
    })
  }
}

/** A failure in the words of the window: one of AGENTS_PACK_ERROR_CODES and a message. */
export function describeFailure(error: unknown): AgentsPackError {
  if (error instanceof Refusal) return error.error
  if (error instanceof PackInstallError) return { code: error.code, message: error.message }
  if (error instanceof PackFetchError) {
    switch (error.kind) {
      case 'host':
        return { code: 'host', message: error.message }
      case 'not-found':
        return { code: 'jar', message: 'a file of the agents is missing from the release' }
      case 'too-large':
        return { code: 'jar', message: error.message }
      case 'network':
        return { code: 'network', message: error.message }
    }
  }
  return { code: 'unknown', message: error instanceof Error ? error.message : String(error) }
}
