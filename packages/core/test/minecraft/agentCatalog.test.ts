// Wave U6C (D-228): a version has at most one agent per loader, and one that is not NeoForge. The
// NeoForge agent is chosen only when asked for (a collection whose mods are NeoForge mods); without
// it the version's own agent is chosen as before, and a version without a NeoForge agent is refused
// with its NeoForge family named, never given the Fabric agent instead.
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AgentCatalogError, loadAgentCatalog } from '../../src/minecraft/agentCatalog.ts'
import { UnsupportedVersionError } from '../../src/minecraft/types.ts'
import { prepareVersion, type VersionServices } from '../../src/minecraft/versionSetup.ts'

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

interface Agent {
  readonly family: string
  readonly versions: readonly string[]
  readonly loader: 'fabric' | 'ornithe' | 'neoforge'
  readonly loaderVersion: string
}

const FABRIC: Agent = {
  family: 'fabric-1.20.5-1.21.1',
  versions: ['1.21', '1.21.1'],
  loader: 'fabric',
  loaderVersion: '0.20.1',
}
const NEOFORGE: Agent = {
  family: 'neoforge-1.20.5-1.21.1',
  versions: ['1.21.1'],
  loader: 'neoforge',
  loaderVersion: '21.1.268',
}

async function agentsDir(agents: readonly Agent[]): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'cubefolio-agents-test-'))
  dirs.push(dir)
  const entries = []
  for (const agent of agents) {
    const file = `mas-agent-${agent.family}-0.1.0.jar`
    const bytes = Buffer.from(`agent ${agent.family}`)
    await writeFile(path.join(dir, file), bytes)
    entries.push({
      family: agent.family,
      agentVersion: '0.1.0',
      renderRevision: 1,
      protocol: [1],
      gameVersions: agent.versions,
      loader: { kind: agent.loader, version: agent.loaderVersion },
      jar: { file, sha256: createHash('sha256').update(bytes).digest('hex'), size: bytes.length },
    })
  }
  await writeFile(
    path.join(dir, 'agents.json'),
    JSON.stringify({ schema: 1, generatedAt: '2026-12-05T00:00:00Z', agents: entries }),
  )
  return dir
}

describe('agent catalog with NeoForge agents', () => {
  it('chooses the NeoForge agent only when asked, the version agent otherwise', async () => {
    const catalog = await loadAgentCatalog(await agentsDir([FABRIC, NEOFORGE]))
    expect((await catalog.choose('1.21.1')).entry.family).toBe('fabric-1.20.5-1.21.1')
    const neoforge = await catalog.choose('1.21.1', 'neoforge')
    expect(neoforge.entry.family).toBe('neoforge-1.20.5-1.21.1')
    expect(neoforge.entry.loader).toEqual({ kind: 'neoforge', version: '21.1.268' })
    expect(catalog.agentsOf('1.21.1').map((entry) => entry.loader.kind)).toEqual(['fabric', 'neoforge'])
    expect(catalog.agentsOf('1.21').map((entry) => entry.loader.kind)).toEqual(['fabric'])
    expect(catalog.agentsOf('1.8')).toEqual([])
    // The versions of the version lists stay those of the versions' own agents.
    expect(catalog.supportedVersions()).toEqual(['1.21', '1.21.1'])
  })

  it('refuses a NeoForge request without a NeoForge agent, naming its NeoForge family', async () => {
    const catalog = await loadAgentCatalog(await agentsDir([FABRIC, NEOFORGE]), {
      expectedFamily: (version, loader) => (loader === 'neoforge' ? 'neoforge-1.20.5-1.21.1' : `fabric-${version}`),
    })
    const error = await catalog.choose('1.21', 'neoforge').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(UnsupportedVersionError)
    expect((error as UnsupportedVersionError).expectedFamily).toBe('neoforge-1.20.5-1.21.1')
    expect((error as Error).message).toMatch(
      /Minecraft 1\.21 has no NeoForge capture agent \(it belongs to the NeoForge agent family "neoforge-1\.20\.5-1\.21\.1", which proves only 1\.21\.1/,
    )
    expect((error as Error).message).toMatch(/never rendered with another agent/)
  })

  it('says a NeoForge agent jar missing or modified when asked for its loader', async () => {
    const dir = await agentsDir([FABRIC, NEOFORGE])
    const catalog = await loadAgentCatalog(dir)
    expect(await catalog.problemOf('1.21.1', 'neoforge')).toBeNull()
    await writeFile(path.join(dir, `mas-agent-${NEOFORGE.family}-0.1.0.jar`), 'modified')
    expect(await catalog.problemOf('1.21.1', 'neoforge')).toMatch(/./)
    // The version's own agent is untouched, and a version without a NeoForge agent has no problem to say.
    expect(await catalog.problemOf('1.21.1')).toBeNull()
    expect(await catalog.problemOf('1.21', 'neoforge')).toBeNull()
  })

  it('refuses two NeoForge agents, or two other agents, for one version', async () => {
    const twoNeoForge = await agentsDir([NEOFORGE, { ...NEOFORGE, family: 'neoforge-other' }])
    await expect(loadAgentCatalog(twoNeoForge)).rejects.toThrow(/two NeoForge agents/)
    const twoOthers = await agentsDir([FABRIC, { ...FABRIC, family: 'legacy-x', loader: 'ornithe' }])
    await expect(loadAgentCatalog(twoOthers)).rejects.toThrow(AgentCatalogError)
    await expect(loadAgentCatalog(twoOthers)).rejects.toThrow(/to two agents/)
  })

  it('prepareVersion installs NeoForge with the NeoForge agent when asked, as before otherwise', async () => {
    const catalog = await loadAgentCatalog(await agentsDir([FABRIC, NEOFORGE]))
    const installs: unknown[] = []
    const services = {
      agents: catalog,
      runtime: {
        install: (gameVersion: string, loader: unknown) => {
          installs.push(loader)
          return Promise.resolve({
            game: { gameVersion, profileId: 'p', loader, javaComponent: 'java-runtime-delta', javaMajor: 21 },
            durationMs: 0,
            downloadedFiles: 0,
            downloadedBytes: 0,
            keptFiles: 0,
          })
        },
        status: () => Promise.reject(new Error('unused')),
        buildLaunch: () => Promise.reject(new Error('unused')),
      },
      javaRuntimes: {
        list: () => Promise.resolve([]),
        ensure: (component: string) => Promise.resolve({ component, version: '21', home: '', executable: '' }),
      },
    } as unknown as VersionServices
    const neoforge = await prepareVersion(services, '1.21.1', { loader: 'neoforge' })
    expect(neoforge.agent.entry.family).toBe('neoforge-1.20.5-1.21.1')
    const fabric = await prepareVersion(services, '1.21.1')
    expect(fabric.agent.entry.family).toBe('fabric-1.20.5-1.21.1')
    expect(installs).toEqual([
      { kind: 'neoforge', version: '21.1.268' },
      { kind: 'fabric', version: '0.20.1' },
    ])
    await expect(prepareVersion(services, '1.21', { loader: 'neoforge' })).rejects.toThrow(UnsupportedVersionError)
    expect(installs).toHaveLength(2)
  })
})

// D-247 (audit): the main process checks agents.json (its signature, for an agents pack) before it
// starts the engine, and gives the engine the SHA-256 of the bytes it checked. The catalog compares
// the bytes it reads with it, so a manifest changed on disk after the check is never used.
describe('agent catalog bound to the manifest the application checked', () => {
  const sha256Of = async (dir: string) =>
    createHash('sha256')
      .update(await readFile(path.join(dir, 'agents.json')))
      .digest('hex')

  it('reads the manifest when its SHA-256 is the one expected', async () => {
    const dir = await agentsDir([FABRIC])
    const catalog = await loadAgentCatalog(dir, { expectedSha256: await sha256Of(dir) })
    expect(catalog.supportedVersions()).toEqual(['1.21', '1.21.1'])
  })

  it('refuses a manifest changed after the check', async () => {
    const dir = await agentsDir([FABRIC])
    const expected = await sha256Of(dir)
    await writeFile(
      path.join(dir, 'agents.json'),
      (await readFile(path.join(dir, 'agents.json'), 'utf8')).replace('2026-12-05', '2026-12-06'),
    )
    const error = await loadAgentCatalog(dir, { expectedSha256: expected }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AgentCatalogError)
    expect((error as Error).message).toMatch(/not the one Cubefolio checked/)
  })

  it('refuses a missing manifest instead of an empty catalog when one was checked', async () => {
    const dir = await agentsDir([FABRIC])
    const expected = await sha256Of(dir)
    await rm(path.join(dir, 'agents.json'))
    const error = await loadAgentCatalog(dir, { expectedSha256: expected }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(AgentCatalogError)
    expect((error as Error).message).toMatch(/not the one Cubefolio checked/)
  })
})
