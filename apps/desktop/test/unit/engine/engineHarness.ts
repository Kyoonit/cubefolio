// The engine process run in Vitest (wave U3): the real engine (createEngine) over the test backend
// of src/engine/testing (offline catalog, fake agent drawing squares of one colour, synthetic jar:
// no game, no download, I-1 kept), a fake port, and its three folders in a fresh folder of the OS
// temp directory. Never the user's settings, library or Minecraft folder.
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  DEFAULT_COLLECTION_PROFILE,
  type CollectionKind,
  type CollectionProfile,
  type ExportRunOutput,
  type Settings,
} from '@mas/contracts'
import type {
  IpcCommandName,
  IpcError,
  IpcPayload,
  IpcResult,
  OperationSnapshot,
  StudioSnapshot,
} from '@mas/contracts/ipc'
import { readSettings, writeSettings, type Recycler } from '@mas/core'
import { createEngine, type Engine } from '../../../src/engine/engine.ts'
import type { EnginePort } from '../../../src/engine/port.ts'
import {
  createTestBackend,
  TEST_VERSIONS,
  type TestBackend,
  type TestBackendOptions,
} from '../../../src/engine/testing/testBackend.ts'

export class IpcFailure extends Error {
  readonly error: IpcError
  constructor(command: string, error: IpcError) {
    super(`${command} failed: ${error.code}: ${error.message}`)
    this.error = error
  }
}

/** A replaced export stays aside: the tests never touch the machine's Recycle Bin. */
const keepAside: Recycler = () =>
  Promise.resolve({ recycled: false, reason: 'unsupported-platform', detail: 'tests keep it aside' })

export interface TestEngine {
  readonly root: string
  readonly dirs: { readonly config: string; readonly data: string; readonly library: string }
  readonly settingsFile: string
  readonly backend: TestBackend
  /** Every `studio.updated` payload sent so far. */
  readonly studio: StudioSnapshot[]
  /** Every `operation.updated` payload sent so far. */
  readonly operations: OperationSnapshot[]
  /** The collection ids of every `library.changed` event sent so far (wave U6A). */
  readonly changed: string[][]
  readonly logs: string[]
  /** D-247: the messages to the main process other than ready, responses and events (reload-refused, stopped). */
  readonly control: Array<{ readonly type: string; readonly [field: string]: unknown }>
  /** Sends a raw message of the main process (D-247: reload, shutdown). */
  send(message: unknown): void
  /** The engine as createEngine gives it (its state). */
  readonly engine: Engine
  call<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcResult<C>>
  /** The error a command answers (fails the test when it succeeds). */
  refusal<C extends IpcCommandName>(command: C, payload: IpcPayload<C>): Promise<IpcError>
  /** Resolves with the last snapshot of the operation once it ended. */
  finished(operationId: string, timeoutMs?: number): Promise<OperationSnapshot>
  /** Waits until `check` holds, polling every 20 ms. */
  until(check: () => boolean, timeoutMs?: number, what?: string): Promise<void>
  readSettings(): Promise<Settings>
  writeSettings(settings: Settings): Promise<void>
  /** A library, the licence attested, and a collection of the given version. */
  newCollection(
    id: string,
    options?: { version?: string; profile?: CollectionProfile; kind?: CollectionKind },
  ): Promise<void>
  /** Generates then integrates a collection; answers the integration's snapshot. */
  generateAndIntegrate(id: string): Promise<OperationSnapshot>
  exportResult(snapshot: OperationSnapshot): ExportRunOutput
}

/** D-243: the engine's Recycle Bin in a test (a fake): keepAside by default. */
export interface TestEngineOptions {
  readonly recycle?: Recycler
}

export async function startTestEngine(
  options: TestBackendOptions = {},
  engineOptions: TestEngineOptions = {},
): Promise<TestEngine> {
  const root = await mkdtemp(path.join(tmpdir(), 'cubefolio-engine-test-'))
  const dirs = {
    config: path.join(root, 'config'),
    data: path.join(root, 'data'),
    library: path.join(root, 'library'),
  }
  const settingsFile = path.join(dirs.config, 'settings.json')
  const studio: StudioSnapshot[] = []
  const operations: OperationSnapshot[] = []
  const changed: string[][] = []
  const logs: string[] = []
  const control: Array<{ readonly type: string; readonly [field: string]: unknown }> = []
  const waiting = new Map<string, (outcome: { ok: true; result: unknown } | { ok: false; error: IpcError }) => void>()
  let listener: ((message: unknown) => void) | null = null
  let ready = false

  const port: EnginePort = {
    onMessage: (next) => {
      listener = next
    },
    postMessage: (message) => {
      if (message.type === 'ready') ready = true
      else if (message.type === 'response') {
        const { id, ...outcome } = message.response
        waiting.get(id)?.(outcome)
        waiting.delete(id)
      } else if (message.type === 'event') {
        if (message.event.event === 'studio.updated') studio.push(message.event.payload as StudioSnapshot)
        if (message.event.event === 'operation.updated') operations.push(message.event.payload as OperationSnapshot)
        if (message.event.event === 'library.changed') {
          changed.push([...(message.event.payload as { collectionIds: string[] }).collectionIds])
        }
      } else control.push(message)
    },
  }
  const backend = createTestBackend(options)
  const created = createEngine({
    port,
    expectTestMode: true,
    backendFor: () => backend,
    pathContext: () => ({
      env: { MAS_CONFIG_DIR: dirs.config, MAS_DATA_DIR: dirs.data, MAS_LIBRARY_DIR: dirs.library },
      platform: process.platform,
      homeDir: root,
      cwd: root,
    }),
    progressIntervalMs: 0,
    recycle: engineOptions.recycle ?? keepAside,
    log: (message, detail) => {
      logs.push(
        detail === undefined
          ? message
          : `${message}: ${detail instanceof Error ? detail.message : JSON.stringify(detail)}`,
      )
    },
  })
  const send = (message: unknown) => {
    if (listener === null) throw new Error('the engine listens to nothing')
    listener(message)
  }
  send({ type: 'init', appVersion: '1.0.0-test', agentsDir: path.join(root, 'agents'), testMode: true })
  if (!ready) await new Promise((resolve) => setTimeout(resolve, 10))
  let next = 0

  const raw = (command: string, payload: unknown) =>
    new Promise<{ ok: true; result: unknown } | { ok: false; error: IpcError }>((resolve) => {
      const id = `r${String(++next)}`
      waiting.set(id, resolve)
      send({ type: 'request', request: { id, command, payload } })
    })

  const until = async (check: () => boolean, timeoutMs = 20_000, what = 'a condition'): Promise<void> => {
    const end = Date.now() + timeoutMs
    while (!check()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }

  const engine: TestEngine = {
    root,
    dirs,
    settingsFile,
    backend,
    studio,
    operations,
    changed,
    logs,
    control,
    send,
    engine: created,
    async call(command, payload) {
      const outcome = await raw(command, payload)
      if (!outcome.ok) throw new IpcFailure(command, outcome.error)
      return outcome.result as never
    },
    async refusal(command, payload) {
      const outcome = await raw(command, payload)
      if (outcome.ok) throw new Error(`${command} was expected to fail`)
      return outcome.error
    },
    async finished(operationId, timeoutMs = 30_000) {
      const last = () => operations.findLast((snapshot) => snapshot.id === operationId)
      await until(() => last() !== undefined && last()?.state !== 'running', timeoutMs, `operation ${operationId}`)
      return last() as OperationSnapshot
    },
    until,
    readSettings: () => readSettings(settingsFile),
    writeSettings: (settings) => writeSettings(settingsFile, settings),
    async newCollection(id, collection = {}) {
      const status = await engine.call('library.status', {})
      if (status.state !== 'ready') await engine.call('library.init', {})
      await engine.call('license.attest', { accept: true })
      await engine.call('collections.create', {
        id,
        name: id,
        kind: collection.kind ?? 'custom',
        minecraftVersion: collection.version ?? TEST_VERSIONS.supported[1],
        profile: collection.profile ?? DEFAULT_COLLECTION_PROFILE,
      })
    },
    async generateAndIntegrate(id) {
      const generated = await engine.finished((await engine.call('collections.generate', { id })).operationId)
      if (generated.state !== 'succeeded') throw new Error(`generation ${generated.state}: ${generated.error?.message}`)
      const integrated = await engine.finished(
        (await engine.call('collections.integrate', { id, confirm: true })).operationId,
      )
      if (integrated.state !== 'succeeded')
        throw new Error(`integration ${integrated.state}: ${integrated.error?.message}`)
      return integrated
    },
    exportResult(snapshot) {
      if (snapshot.kind !== 'export' || snapshot.result === null) throw new Error('not a succeeded export')
      return snapshot.result
    },
  }
  return engine
}
