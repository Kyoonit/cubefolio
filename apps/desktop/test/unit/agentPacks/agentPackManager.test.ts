// D-247: the agents pack manager of the main process with every dependency simulated: a release that
// has no pack, work that keeps an installation from happening, an engine that cannot restart now.
import { describe, expect, it } from 'vitest'
import type { AgentsPackState, UpdateBusy } from '@mas/contracts/ipc'
import { AgentPackManager, type AgentPackManagerDeps } from '../../../src/main/agentPacks/agentPackManager.ts'
import { PackFetchError } from '../../../src/main/agentPacks/packFetch.ts'
import { sha256Hex } from '../../../src/main/agentPacks/packCheck.ts'
import { inUseOf } from '../../../src/main/agentPacks/packPlan.ts'
import { BUNDLED_AT, PACK_AT, agent, bytesOf, createSigner, jarBytes, manifestOf, rulesFor } from './harness.ts'

const signer = createSigner()
const rules = rulesFor([signer.publicKey])
const bundledManifest = manifestOf(BUNDLED_AT, [agent('26.3')])
const bundled = {
  dir: 'C:/app/resources/agents',
  manifest: bundledManifest,
  sha256: sha256Hex(bytesOf(bundledManifest)),
}
const pack = manifestOf(PACK_AT, [agent('26.3'), agent('26.4')])
const packBytes = bytesOf(pack)

function release(files: Record<string, Uint8Array | null>) {
  return (file: string): Promise<Uint8Array> => {
    const bytes = files[file]
    if (bytes === undefined || bytes === null) return Promise.reject(new PackFetchError('not-found', 'HTTP 404', 404))
    return Promise.resolve(bytes)
  }
}

function managerWith(overrides: Partial<AgentPackManagerDeps> = {}) {
  const emitted: AgentsPackState[] = []
  const written: string[] = []
  let busy: UpdateBusy = { operations: [], studio: false }
  const manager = new AgentPackManager({
    setup: {
      kind: 'ready',
      rules,
      bundled,
      choice: {
        dir: bundled.dir,
        source: 'bundled',
        manifest: bundled.manifest,
        sha256: bundled.sha256,
        fallback: null,
      },
    },
    dataDir: 'C:/data',
    fetchFile: release({
      'agents.json': packBytes,
      'agents.json.sig': Buffer.from(signer.sign(packBytes)),
      [agent('26.4').jar.file]: jarBytes(agent('26.4').jar.file),
    }),
    busy: () => busy,
    restartEngine: () => Promise.resolve(true),
    now: () => new Date('2026-12-11T10:00:00.000Z'),
    emit: (state) => emitted.push(state),
    writePack: (input) => {
      written.push(...input.jars.map((jar) => jar.file))
      return Promise.resolve('C:/data/agent-packs/1.0.0-beta.5/pack')
    },
    removeOthers: () => Promise.resolve(),
    ...overrides,
  })
  return { manager, emitted, written, setBusy: (next: UpdateBusy) => void (busy = next) }
}

describe('AgentPackManager', () => {
  it('finds no pack when the release of this version has none', async () => {
    const { manager } = managerWith({ fetchFile: release({}) })
    expect(await manager.check()).toMatchObject({ phase: 'none', available: null, error: null })
  })

  it('says why the network failed, and keeps the agents in use', async () => {
    const { manager } = managerWith({
      fetchFile: () => Promise.reject(new PackFetchError('network', 'connect ECONNREFUSED')),
    })
    expect(await manager.check()).toMatchObject({
      phase: 'error',
      error: { code: 'network', message: 'connect ECONNREFUSED' },
      inUse: { source: 'bundled' },
    })
  })

  it('refuses a pack whose signature file is missing', async () => {
    const { manager } = managerWith({ fetchFile: release({ 'agents.json': packBytes }) })
    expect(await manager.check()).toMatchObject({ phase: 'error', error: { code: 'signature' } })
  })

  it('refuses to install while work runs, and says which', async () => {
    const { manager, written, setBusy } = managerWith()
    await manager.check()
    setBusy({ operations: [], studio: true })
    const result = await manager.install()
    expect(result.refused).toEqual({ operations: [], studio: true })
    expect(result.state.phase).toBe('available')
    expect(written).toEqual([])
  })

  it('waits for the engine when it cannot restart now, then restarts it on request', async () => {
    let allow = false
    const restarted: Array<{ dir: string; sha256: string }> = []
    const { manager } = managerWith({
      restartEngine: (agents) => {
        if (allow) restarted.push(agents)
        return Promise.resolve(allow)
      },
    })
    await manager.check()
    const installed = await manager.install()
    expect(installed.state).toMatchObject({
      phase: 'installed',
      installed: { generatedAt: PACK_AT },
      inUse: { source: 'bundled' },
    })
    // A check meanwhile does not offer the same pack again.
    expect(await manager.check()).toMatchObject({ phase: 'installed' })
    allow = true
    const result = await manager.restartEngine()
    expect(result.state).toMatchObject({
      phase: 'none',
      installed: null,
      inUse: { source: 'pack', generatedAt: PACK_AT },
    })
    // The engine is given the SHA-256 of the manifest checked and installed (D-247).
    expect(restarted).toEqual([{ dir: 'C:/data/agent-packs/1.0.0-beta.5/pack', sha256: sha256Hex(packBytes) }])
    expect(manager.agentsDir()).toBe('C:/data/agent-packs/1.0.0-beta.5/pack')
  })

  it('does nothing in a build where packs cannot work', async () => {
    const fetched: string[] = []
    const manager = new AgentPackManager({
      setup: {
        kind: 'unavailable',
        reason: 'development',
        inUse: inUseOf(bundled.manifest, 'bundled', null),
        dir: bundled.dir,
      },
      dataDir: 'C:/data',
      fetchFile: (file) => {
        fetched.push(file)
        return Promise.resolve(new Uint8Array())
      },
      busy: () => ({ operations: [], studio: false }),
      restartEngine: () => Promise.resolve(true),
      now: () => new Date(),
      emit: () => undefined,
    })
    expect(await manager.check()).toMatchObject({ phase: 'unavailable', unavailableReason: 'development' })
    expect(fetched).toEqual([])
  })
})
