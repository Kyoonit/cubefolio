// Wave U6B (D-223): game/mods/ of an instance is synchronised to its declared set, never emptied and
// filled again: the agent jar and one copy per mod of the environment, cubefolio-mod-<16 hex>.jar, each
// checked by SHA-256 and kept when it is right. What Fabric Loader 0.20.1 would load from mods/ and is
// not in the set goes; what it never loads is left and logged. Fabric's rule is
// DirectoryModCandidateFinder.findCandidates/isValidFile: the entries of mods/ itself (walkFileTree,
// maxDepth 1, links followed), a regular file (Files.isRegularFile), not hidden, named "*.jar" (case
// counted: String.endsWith) and not starting with ".". The game alone and a packs-only environment end
// with the agent alone in mods/, as before. Every file is made by the test (I-4).
import { mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createInstanceManager, instanceModFileName, isFabricModFileName } from '../../src/minecraft/instanceManager.ts'
import { InstanceError } from '../../src/minecraft/types.ts'
import { isLockHeld } from '../../src/platform/lock.ts'
import { createLogger, memorySink } from '../../src/platform/logger.ts'
import { AGENT, copyName, ENV_ID, instanceFixture as fixture, modCopyName } from './instanceFixture.ts'

const VERSION = { gameVersion: '1.21.11', family: 'fabric-1.21.5-1.21.11' } as const
const SHARED = '1.21.11__fabric-1.21.5-1.21.11'
const sorted = async (dir: string) => (await readdir(dir)).sort()

/** What Fabric Loader would load from a mods/ folder (isValidFile, without the DOS hidden attribute). */
async function fabricWouldLoad(dir: string): Promise<string[]> {
  const loaded: string[] = []
  for (const name of await readdir(dir)) {
    const info = await stat(path.join(dir, name)).catch(() => null)
    if (isFabricModFileName(name) && info?.isFile() === true) loaded.push(name)
  }
  return loaded.sort()
}

describe('the Fabric rule for a file of mods/', () => {
  it('takes "*.jar", case counted, not starting with a dot', () => {
    expect(isFabricModFileName('mod.jar')).toBe(true)
    expect(isFabricModFileName('cubefolio-mod-0123456789abcdef.jar')).toBe(true)
    expect(isFabricModFileName('MOD.JAR')).toBe(false)
    expect(isFabricModFileName('mod.Jar')).toBe(false)
    expect(isFabricModFileName('.mod.jar')).toBe(false)
    expect(isFabricModFileName('mod.jar.disabled')).toBe(false)
    expect(isFabricModFileName('mod.zip')).toBe(false)
    expect(isFabricModFileName('.mod.jar.0a0b0c0d0e0f.tmp')).toBe(false)
  })

  it('names a copy by the first 16 hex of its SHA-256', () => {
    expect(instanceModFileName('0123456789abcdef'.repeat(4))).toBe('cubefolio-mod-0123456789abcdef.jar')
    expect(() => instanceModFileName('0123456789ABCDEF'.repeat(4))).toThrow(InstanceError)
    expect(() => instanceModFileName('../x')).toThrow(InstanceError)
  })
})

describe('mods/ without mods: the agent alone, as before', () => {
  it('holds the agent alone for the game alone and for a packs-only environment', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const pack = await f.pack('a pack')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const alone = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await alone.release()
    const packs = await instances.prepare({
      ...VERSION,
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [pack] },
    })
    await packs.release()
    for (const prepared of [alone, packs]) {
      expect(await sorted(prepared.modsDir)).toEqual([AGENT])
      expect(await readFile(path.join(prepared.modsDir, AGENT), 'utf8')).toBe('agent jar')
    }
    const environment = { id: ENV_ID, resourcePacks: [pack], mods: [] }
    const empty = await instances.prepare({ ...VERSION, agentJar: f.agentJar, environment })
    await empty.release()
    expect(empty.dir).toBe(packs.dir)
    expect(await sorted(empty.modsDir)).toEqual([AGENT])
  })

  it('removes what Fabric would load besides the agent, leaves and logs what it never loads', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const modsDir = path.join(f.dataDir, 'instances', SHARED, 'game', 'mods')
    await mkdir(path.join(modsDir, 'folder.jar'), { recursive: true })
    await mkdir(path.join(modsDir, 'sub'), { recursive: true })
    const before: Record<string, string> = {
      'mas-agent-test-0.0.9+old.jar': 'an earlier agent',
      'someone-elses-mod.jar': 'a mod put there by hand',
      'notes.txt': 'notes',
      'disabled-mod.jar.disabled': 'a disabled mod',
      '.hidden-by-name.jar': 'a dot file',
      'UPPER-CASE.JAR': 'not *.jar for Fabric',
      [`.${AGENT}.0a0b0c0d0e0f.tmp`]: 'a copy cut short',
      [path.join('folder.jar', 'inner.jar')]: 'inside a folder',
      [path.join('sub', 'nested.jar')]: 'inside a folder',
    }
    for (const [name, content] of Object.entries(before)) await writeFile(path.join(modsDir, name), content)
    const sink = memorySink()
    const instances = createInstanceManager({
      dataDir: f.dataDir,
      env: {},
      logger: createLogger({ scope: 'test', sink }),
    })
    const prepared = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await prepared.release()

    const left = [
      '.hidden-by-name.jar',
      'UPPER-CASE.JAR',
      'disabled-mod.jar.disabled',
      'folder.jar',
      'notes.txt',
      'sub',
    ]
    expect(await sorted(modsDir)).toEqual([...left, AGENT].sort())
    expect(await fabricWouldLoad(modsDir)).toEqual([AGENT])
    expect(await readFile(path.join(modsDir, 'sub', 'nested.jar'), 'utf8')).toBe('inside a folder')
    const warning = sink.records.find((record) => record.message.includes('never loads'))
    expect([...((warning?.['entries'] as string[] | undefined) ?? [])].sort()).toEqual(left)
    const done = sink.records.find((record) => record.message === 'instance prepared')
    expect([...((done?.['modsRemoved'] as string[] | undefined) ?? [])].sort()).toEqual(
      [`.${AGENT}.0a0b0c0d0e0f.tmp`, 'mas-agent-test-0.0.9+old.jar', 'someone-elses-mod.jar'].sort(),
    )
  })

  it('keeps a right agent copy and copies a changed agent again', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const once = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await once.release()
    const copy = path.join(once.modsDir, AGENT)
    const keptAt = (await stat(copy)).mtimeMs
    const twice = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await twice.release()
    expect((await stat(copy)).mtimeMs).toBe(keptAt)
    await writeFile(f.agentJar, 'agent jar, rebuilt')
    const thrice = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await thrice.release()
    expect(await readFile(copy, 'utf8')).toBe('agent jar, rebuilt')
  })
})

describe('an environment with mods (D-223)', () => {
  it('copies each mod next to the agent, its own folder, the options of the game alone', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const a = await f.mod('mod a')
    const b = await f.mod('mod b')
    const sink = memorySink()
    const instances = createInstanceManager({
      dataDir: f.dataDir,
      env: {},
      logger: createLogger({ scope: 'test', sink }),
    })
    const alone = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await alone.release()
    const prepared = await instances.prepare({
      ...VERSION,
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [], mods: [a, b] },
    })
    await prepared.release()

    expect(prepared.dir).toBe(path.join(f.dataDir, 'instances', `${SHARED}__${ENV_ID}`))
    expect(await sorted(prepared.modsDir)).toEqual([AGENT, modCopyName(a), modCopyName(b)].sort())
    expect(await readFile(path.join(prepared.modsDir, modCopyName(a)), 'utf8')).toBe('mod a')
    expect(await readFile(path.join(prepared.modsDir, modCopyName(b)), 'utf8')).toBe('mod b')
    expect(await readFile(path.join(prepared.gameDir, 'options.txt'), 'utf8')).toBe(
      await readFile(path.join(alone.gameDir, 'options.txt'), 'utf8'),
    )
    expect(await readdir(path.join(prepared.gameDir, 'resourcepacks'))).toEqual([])
    const done = sink.records.filter((record) => record.message === 'instance prepared').at(-1)
    expect(done?.['mods']).toBe(2)
    expect(done?.['modCopies']).toEqual({ copied: 3, kept: 0 })
  })

  it('keeps right copies, copies a damaged one again, removes a mod left out and adds a new one', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const a = await f.mod('mod a')
    const b = await f.mod('mod b')
    const c = await f.mod('mod c')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const spec = (mods: (typeof a)[]) => ({
      ...VERSION,
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [], mods },
    })
    const once = await instances.prepare(spec([a, b]))
    await once.release()
    const keptA = (await stat(path.join(once.modsDir, modCopyName(a)))).mtimeMs
    const keptAgent = (await stat(path.join(once.modsDir, AGENT))).mtimeMs
    await writeFile(path.join(once.modsDir, modCopyName(b)), 'mod b, damaged')

    const twice = await instances.prepare(spec([a, b]))
    await twice.release()
    expect((await stat(path.join(once.modsDir, modCopyName(a)))).mtimeMs).toBe(keptA)
    expect((await stat(path.join(once.modsDir, AGENT))).mtimeMs).toBe(keptAgent)
    expect(await readFile(path.join(once.modsDir, modCopyName(b)), 'utf8')).toBe('mod b')

    const thrice = await instances.prepare(spec([c, a]))
    await thrice.release()
    expect(await sorted(once.modsDir)).toEqual([AGENT, modCopyName(a), modCopyName(c)].sort())
    expect(await fabricWouldLoad(once.modsDir)).toEqual([AGENT, modCopyName(a), modCopyName(c)].sort())
  })

  it('lays packs and mods out together', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const pack = await f.pack('a pack')
    const mod = await f.mod('a mod')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const prepared = await instances.prepare({
      ...VERSION,
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [pack], mods: [mod] },
    })
    await prepared.release()
    expect(await sorted(prepared.modsDir)).toEqual([AGENT, modCopyName(mod)].sort())
    expect(await readdir(path.join(prepared.gameDir, 'resourcepacks'))).toEqual([copyName(pack)])
    expect(await readFile(path.join(prepared.gameDir, 'options.txt'), 'utf8')).toContain(
      `resourcePacks:["vanilla","file/${copyName(pack)}"]\n`,
    )
  })

  it('frees the name of a copy: the same name in other cases, a folder of that name', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const a = await f.mod('mod a')
    const b = await f.mod('mod b')
    const modsDir = path.join(f.dataDir, 'instances', `${SHARED}__${ENV_ID}`, 'game', 'mods')
    await mkdir(path.join(modsDir, modCopyName(b)), { recursive: true })
    await writeFile(path.join(modsDir, modCopyName(b), 'inside.txt'), 'x')
    await writeFile(path.join(modsDir, modCopyName(a).toUpperCase()), 'mod a')
    await writeFile(path.join(modsDir, AGENT.toUpperCase()), 'agent jar')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const prepared = await instances.prepare({
      ...VERSION,
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [], mods: [a, b] },
    })
    await prepared.release()
    expect(await sorted(modsDir)).toEqual([AGENT, modCopyName(a), modCopyName(b)].sort())
    expect(await readFile(path.join(modsDir, modCopyName(b)), 'utf8')).toBe('mod b')
    expect(await fabricWouldLoad(modsDir)).toEqual([AGENT, modCopyName(a), modCopyName(b)].sort())
  })

  it('removes a link to a jar (Fabric follows it), never the file it points to', async (context) => {
    const f = await fixture({ '1.21.11': 4671 })
    const modsDir = path.join(f.dataDir, 'instances', SHARED, 'game', 'mods')
    await mkdir(modsDir, { recursive: true })
    const outside = path.join(f.dataDir, 'outside.jar')
    await writeFile(outside, 'a jar outside the instance')
    try {
      await symlink(outside, path.join(modsDir, 'linked.jar'), 'file')
    } catch {
      context.skip() // Windows without the right to create links
    }
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const prepared = await instances.prepare({ ...VERSION, agentJar: f.agentJar })
    await prepared.release()
    expect(await sorted(modsDir)).toEqual([AGENT])
    expect(await readFile(outside, 'utf8')).toBe('a jar outside the instance')
  })

  it('refuses a kept mod that changed or is missing, leaves no copy and releases the lock', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const mod = await f.mod('a mod')
    await writeFile(mod.path, 'a mod changed behind Cubefolio')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const dir = path.join(f.dataDir, 'instances', `${SHARED}__${ENV_ID}`)
    const base = { ...VERSION, agentJar: f.agentJar }

    await expect(
      instances.prepare({ ...base, environment: { id: ENV_ID, resourcePacks: [], mods: [mod] } }),
    ).rejects.toThrow(/the kept mod .* does not match its SHA-256/)
    expect(await sorted(path.join(dir, 'game', 'mods'))).toEqual([AGENT])
    expect(await isLockHeld(path.join(dir, 'instance.lock'))).toBe(false)

    const missing = { path: path.join(path.dirname(mod.path), `${'e'.repeat(64)}.jar`), sha256: 'e'.repeat(64) }
    await expect(
      instances.prepare({ ...base, environment: { id: ENV_ID, resourcePacks: [], mods: [missing] } }),
    ).rejects.toThrow(/the mod e{64} is not kept any more/)
  })

  it('refuses before writing anything: a bad SHA-256, a mod listed twice, neither pack nor mod', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const mod = await f.mod('a mod')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const refused = [
      { id: ENV_ID, resourcePacks: [], mods: [{ ...mod, sha256: mod.sha256.toUpperCase() }] },
      { id: ENV_ID, resourcePacks: [], mods: [mod, mod] },
      { id: ENV_ID, resourcePacks: [], mods: [] },
      { id: ENV_ID, resourcePacks: [] },
    ]
    for (const environment of refused) {
      await expect(instances.prepare({ ...VERSION, agentJar: f.agentJar, environment })).rejects.toBeInstanceOf(
        InstanceError,
      )
    }
    await expect(readdir(path.join(f.dataDir, 'instances'))).rejects.toThrow(/ENOENT/)
  })
})
