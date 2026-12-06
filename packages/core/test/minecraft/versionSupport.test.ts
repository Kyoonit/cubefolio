// Version support (wave U4, D-158): the status and its reason, and why a listed agent cannot be used
// (its jar checked again only when it changed on the disk).
import { AGENTS_MANIFEST_FILE_NAME, VersionSupportSchema, type AgentEntry } from '@mas/contracts'
import { createHash } from 'node:crypto'
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadAgentCatalog } from '../../src/minecraft/agentCatalog.ts'
import { canRender, supportOf } from '../../src/minecraft/versionSupport.ts'

const JAR = Buffer.from('a fake agent jar')

const ENTRY: AgentEntry = {
  family: 'fabric-26',
  agentVersion: '1.0.0',
  renderRevision: 1,
  protocol: [1],
  gameVersions: ['26.3'],
  loader: { kind: 'fabric', version: '0.20.1' },
  jar: { file: 'agent.jar', sha256: createHash('sha256').update(JAR).digest('hex'), size: JAR.length },
}

const of = (entry: AgentEntry | null, problem: string | null = null, family: string | null = 'fabric-26') =>
  VersionSupportSchema.parse(supportOf({ entry, problem, family }))

describe('the support of a version', () => {
  it('is supported when the agent declares no coverage, or all of it in any order', () => {
    const all = { status: 'supported', reason: null, coverage: ['inventory', 'blockstate', 'entity'], detail: null }
    expect(of(ENTRY)).toEqual(all)
    expect(of({ ...ENTRY, coverage: ['entity', 'inventory', 'blockstate'] })).toEqual(all)
    expect(canRender(of(ENTRY))).toBe(true)
  })

  it('is partial when the agent proved only some render types, listed in their usual order', () => {
    const partial = of({ ...ENTRY, coverage: ['blockstate', 'inventory'] })
    expect(partial).toEqual({
      status: 'partial',
      reason: 'partial-coverage',
      coverage: ['inventory', 'blockstate'],
      detail: null,
    })
    expect(canRender(partial)).toBe(true)
  })

  it('is not there yet without an agent: no-agent when a family covers it, no-family before 1.8', () => {
    expect(of(null)).toEqual({ status: 'not-yet', reason: 'no-agent', coverage: [], detail: null })
    expect(of(null, null, null)).toEqual({ status: 'not-yet', reason: 'no-family', coverage: [], detail: null })
    expect(canRender(of(null))).toBe(false)
  })

  it('is an error that carries the catalog message when the agent cannot be used, coverage or not', () => {
    const error = { status: 'error', reason: 'agent-unusable', coverage: [], detail: 'jar is missing' }
    expect(of(ENTRY, 'jar is missing')).toEqual(error)
    expect(of({ ...ENTRY, coverage: ['inventory'] }, 'jar is missing')).toEqual(error)
    expect(canRender(of(ENTRY, 'jar is missing'))).toBe(false)
  })
})

describe('the problem of a listed agent', () => {
  async function agentsDir(content: Buffer | null) {
    const dir = await mkdtemp(path.join(tmpdir(), 'cubefolio-agents-test-'))
    await writeFile(
      path.join(dir, AGENTS_MANIFEST_FILE_NAME),
      JSON.stringify({ schema: 1, generatedAt: '2026-12-04T10:00:00Z', agents: [ENTRY] }),
    )
    if (content !== null) await writeFile(path.join(dir, ENTRY.jar.file), content)
    return dir
  }

  it('is null for a sound jar and for a version without agent', async () => {
    const catalog = await loadAgentCatalog(await agentsDir(JAR))
    expect(await catalog.problemOf('26.3')).toBeNull()
    expect(await catalog.problemOf('26.4')).toBeNull()
  })

  it('says that the jar is missing or modified, as choose does', async () => {
    expect(await (await loadAgentCatalog(await agentsDir(null))).problemOf('26.3')).toMatch(/is missing/)
    const shorter = await loadAgentCatalog(await agentsDir(Buffer.from('short')))
    expect(await shorter.problemOf('26.3')).toMatch(/was modified \(size/)
    const other = await loadAgentCatalog(await agentsDir(Buffer.from('A FAKE AGENT JAR')))
    const problem = await other.problemOf('26.3')
    if (problem === null) throw new Error('a modified jar must have a problem')
    expect(problem).toMatch(/SHA-256/)
    await expect(other.choose('26.3')).rejects.toThrow(problem)
  })

  it('follows the jar when it changes on the disk', async () => {
    const dir = await agentsDir(JAR)
    const jarPath = path.join(dir, ENTRY.jar.file)
    const catalog = await loadAgentCatalog(dir)
    expect(await catalog.problemOf('26.3')).toBeNull()

    await writeFile(jarPath, Buffer.from('A FAKE AGENT JAR'))
    await utimes(jarPath, new Date('2030-01-01T00:00:00Z'), new Date('2030-01-01T00:00:00Z'))
    expect(await catalog.problemOf('26.3')).toMatch(/SHA-256/)
    await rm(jarPath)
    expect(await catalog.problemOf('26.3')).toMatch(/is missing/)
    await writeFile(jarPath, JAR)
    expect(await catalog.problemOf('26.3')).toBeNull()
  })

  it('is not computed again while the jar keeps its size and date (a launch still checks it in full)', async () => {
    const dir = await agentsDir(JAR)
    const jarPath = path.join(dir, ENTRY.jar.file)
    const stamp = new Date('2030-01-01T00:00:00Z')
    await utimes(jarPath, stamp, stamp)
    const catalog = await loadAgentCatalog(dir)
    expect(await catalog.problemOf('26.3')).toBeNull()
    // Same size and date, other bytes: the list keeps its verdict, the launch refuses.
    await writeFile(jarPath, Buffer.from('A FAKE AGENT JAR'))
    await utimes(jarPath, stamp, stamp)
    expect(await catalog.problemOf('26.3')).toBeNull()
    await expect(catalog.choose('26.3')).rejects.toThrow(/SHA-256/)
    expect(await catalog.problemOf('26.3')).toMatch(/SHA-256/)
  })
})
