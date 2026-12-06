// Isolated instances (instanceManager.ts). The game alone keeps its shared folder
// <version>__<family> and the options.txt it always had, byte for byte. Wave U6A (D-215): an
// environment gets its own folder <version>__<family>__<env-id>, game/resourcepacks/ holds exactly
// its packs, each copied from the pack Cubefolio keeps and checked against its SHA-256, and options.txt
// names them in the version's own option names at every launch (D-214). The client jars and the packs
// are made by the test (no game file).
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createInstanceManager } from '../../src/minecraft/instanceManager.ts'
import { InstanceError } from '../../src/minecraft/types.ts'
import { InstanceLockedError } from '../../src/minecraft/types.ts'
import { isLockHeld } from '../../src/platform/lock.ts'
import { AGENT, copyName, ENV_ID, instanceFixture as fixture } from './instanceFixture.ts'

/** options.txt of 1.21.11 (fabric-1.21.5-1.21.11) written on a fresh instance before wave U6A. */
const VANILLA_1_21_11 = [
  'version:4671',
  'pauseOnLostFocus:false',
  'onboardAccessibility:false',
  'tutorialStep:none',
  'skipMultiplayerWarning:true',
  'joinedFirstServer:true',
  'narrator:0',
  'renderDistance:2',
  'particles:2',
  'fullscreen:false',
  'soundCategory_master:0.0',
  'maxFps:260',
  'enableVsync:false',
  'lang:en_us',
].join('\n')

/** options.txt of 1.8.9 (legacy-1.8), whose client jar has no version.json. */
const VANILLA_1_8_9 = [
  'pauseOnLostFocus:false',
  'onboardAccessibility:false',
  'tutorialStep:none',
  'skipMultiplayerWarning:true',
  'joinedFirstServer:true',
  'narrator:0',
  'renderDistance:2',
  'particles:2',
  'fullscreen:false',
  'soundCategory_master:0.0',
  'maxFps:260',
  'enableVsync:false',
  'lang:en_US',
].join('\n')

const sorted = async (dir: string) => (await readdir(dir)).sort()

describe('the game alone (no environment)', () => {
  it('keeps the shared folder and writes the same options.txt bytes as before wave U6A', async () => {
    const f = await fixture({ '1.21.11': 4671, '1.8.9': null })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })

    const modern = await instances.prepare({
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
    })
    await modern.release()
    expect(modern.dir).toBe(path.join(f.dataDir, 'instances', '1.21.11__fabric-1.21.5-1.21.11'))
    expect(modern.gameDir).toBe(path.join(modern.dir, 'game'))
    expect(await readFile(path.join(modern.gameDir, 'options.txt'), 'utf8')).toBe(`${VANILLA_1_21_11}\n`)
    expect(await sorted(modern.gameDir)).toEqual(['crash-reports', 'logs', 'mods', 'options.txt', 'saves'])
    expect(await sorted(modern.modsDir)).toEqual([AGENT])

    const legacy = await instances.prepare({ gameVersion: '1.8.9', family: 'legacy-1.8', agentJar: f.agentJar })
    await legacy.release()
    expect(legacy.dir).toBe(path.join(f.dataDir, 'instances', '1.8.9__legacy-1.8'))
    expect(await readFile(path.join(legacy.gameDir, 'options.txt'), 'utf8')).toBe(`${VANILLA_1_8_9}\n`)
    expect(await sorted(path.join(f.dataDir, 'instances'))).toEqual([
      '1.21.11__fabric-1.21.5-1.21.11',
      '1.8.9__legacy-1.8',
    ])
  })

  it('leaves a pack line the user wrote, as before', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const gameDir = path.join(f.dataDir, 'instances', '1.21.11__fabric-1.21.5-1.21.11', 'game')
    await mkdir(gameDir, { recursive: true })
    await writeFile(path.join(gameDir, 'options.txt'), 'version:4671\nresourcePacks:["vanilla"]\n')
    const prepared = await instances.prepare({
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
    })
    await prepared.release()
    const text = await readFile(path.join(gameDir, 'options.txt'), 'utf8')
    expect(text).toBe(`version:4671\nresourcePacks:["vanilla"]\n${VANILLA_1_21_11.split('\n').slice(1).join('\n')}\n`)
  })
})

describe('an environment instance (D-215)', () => {
  it('gets its own folder, its packs copied and checked, and their lines in options.txt', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const top = await f.pack('pack top')
    const accepted = await f.pack('pack made for another version', true)
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const prepared = await instances.prepare({
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [top, accepted] },
    })
    await prepared.release()

    expect(prepared.dir).toBe(path.join(f.dataDir, 'instances', `1.21.11__fabric-1.21.5-1.21.11__${ENV_ID}`))
    const packsDir = path.join(prepared.gameDir, 'resourcepacks')
    expect(await sorted(packsDir)).toEqual([copyName(top), copyName(accepted)].sort())
    expect(await readFile(path.join(packsDir, copyName(top)), 'utf8')).toBe('pack top')
    expect(await readFile(path.join(packsDir, copyName(accepted)), 'utf8')).toBe('pack made for another version')
    expect(await sorted(prepared.modsDir)).toEqual([AGENT])
    expect(await readFile(path.join(prepared.gameDir, 'options.txt'), 'utf8')).toBe(
      `${VANILLA_1_21_11}\n` +
        `resourcePacks:["vanilla","file/${copyName(accepted)}","file/${copyName(top)}"]\n` +
        `incompatibleResourcePacks:["file/${copyName(accepted)}"]\n`,
    )
  })

  it('copies a corrupted copy again, keeps a right one, removes every other entry and rewrites the lines', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const first = await f.pack('first pack')
    const second = await f.pack('second pack')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const spec = {
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [first, second] },
    }
    const once = await instances.prepare(spec)
    await once.release()
    const packsDir = path.join(once.gameDir, 'resourcepacks')
    const keptBefore = (await stat(path.join(packsDir, copyName(second)))).mtimeMs

    await writeFile(path.join(packsDir, copyName(first)), 'first pack, damaged')
    await writeFile(path.join(packsDir, 'old.zip'), 'a pack of an earlier environment')
    await mkdir(path.join(packsDir, 'folder pack'), { recursive: true })
    await writeFile(path.join(packsDir, 'folder pack', 'pack.mcmeta'), '{}')
    await writeFile(path.join(packsDir, `.${copyName(first)}.0a0b0c0d0e0f.tmp`), 'left by a crash')
    const options = path.join(once.gameDir, 'options.txt')
    await writeFile(
      options,
      (await readFile(options, 'utf8')).replace(/^resourcePacks:.*$/m, 'resourcePacks:["vanilla"]'),
    )

    const twice = await instances.prepare(spec)
    await twice.release()
    expect(await sorted(packsDir)).toEqual([copyName(first), copyName(second)].sort())
    expect(await readFile(path.join(packsDir, copyName(first)), 'utf8')).toBe('first pack')
    expect((await stat(path.join(packsDir, copyName(second)))).mtimeMs).toBe(keptBefore)
    expect(await readFile(options, 'utf8')).toContain(
      `resourcePacks:["vanilla","file/${copyName(second)}","file/${copyName(first)}"]\n`,
    )
  })

  it('writes the option names of 1.6.4 and 1.8.9', async () => {
    const f = await fixture({ '1.6.4': null, '1.8.9': null })
    const pack = await f.pack('a pack')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const environment = { id: ENV_ID, resourcePacks: [pack] }

    const old = await instances.prepare({
      gameVersion: '1.6.4',
      family: 'legacy-1.6',
      agentJar: f.agentJar,
      environment,
    })
    await old.release()
    const oldText = await readFile(path.join(old.gameDir, 'options.txt'), 'utf8')
    expect(oldText.endsWith(`lang:en_US\nskin:${copyName(pack)}\n`)).toBe(true)
    expect(oldText).not.toContain('resourcePacks')

    const legacy = await instances.prepare({
      gameVersion: '1.8.9',
      family: 'legacy-1.8',
      agentJar: f.agentJar,
      environment,
    })
    await legacy.release()
    expect(await readFile(path.join(legacy.gameDir, 'options.txt'), 'utf8')).toBe(
      `${VANILLA_1_8_9}\nresourcePacks:["${copyName(pack)}"]\nincompatibleResourcePacks:[]\n`,
    )
  })

  it('locks its own folder: a second launch of the environment waits, the game alone does not', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const pack = await f.pack('a pack')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const spec = {
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [pack] },
    }
    const held = await instances.prepare(spec)
    expect(await isLockHeld(path.join(held.dir, 'instance.lock'))).toBe(true)
    await expect(instances.prepare(spec)).rejects.toBeInstanceOf(InstanceLockedError)
    const alone = await instances.prepare({
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
    })
    await alone.release()
    await held.release()
    expect(await isLockHeld(path.join(held.dir, 'instance.lock'))).toBe(false)
  })

  it('refuses a kept pack that does not match its SHA-256, or is missing, and releases the lock', async () => {
    const f = await fixture({ '1.21.11': 4671 })
    const pack = await f.pack('a pack')
    await writeFile(pack.path, 'a pack changed behind Cubefolio')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const base = { gameVersion: '1.21.11', family: 'fabric-1.21.5-1.21.11', agentJar: f.agentJar }
    const dir = path.join(f.dataDir, 'instances', `1.21.11__fabric-1.21.5-1.21.11__${ENV_ID}`)

    await expect(instances.prepare({ ...base, environment: { id: ENV_ID, resourcePacks: [pack] } })).rejects.toThrow(
      /does not match its SHA-256/,
    )
    expect(await readdir(path.join(dir, 'game', 'resourcepacks'))).toEqual([])
    expect(await isLockHeld(path.join(dir, 'instance.lock'))).toBe(false)

    const missing = {
      ...pack,
      path: path.join(path.dirname(pack.path), `${'f'.repeat(64)}.zip`),
      sha256: 'f'.repeat(64),
    }
    await expect(instances.prepare({ ...base, environment: { id: ENV_ID, resourcePacks: [missing] } })).rejects.toThrow(
      /is not kept/,
    )
  })

  it('refuses before writing anything: texture packs, two packs in 1.6.x, a bad id, no pack', async () => {
    const f = await fixture({ '1.5.2': null, '1.6.4': null, '1.21.11': 4671 })
    const a = await f.pack('pack a')
    const b = await f.pack('pack b')
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const refused = [
      { gameVersion: '1.5.2', family: 'legacy-1.3-1.5', environment: { id: ENV_ID, resourcePacks: [a] } },
      { gameVersion: '1.6.4', family: 'legacy-1.6', environment: { id: ENV_ID, resourcePacks: [a, b] } },
      {
        gameVersion: '1.21.11',
        family: 'fabric-1.21.5-1.21.11',
        environment: { id: 'env-0123456789AB', resourcePacks: [a] },
      },
      { gameVersion: '1.21.11', family: 'fabric-1.21.5-1.21.11', environment: { id: '../env', resourcePacks: [a] } },
      { gameVersion: '1.21.11', family: 'fabric-1.21.5-1.21.11', environment: { id: ENV_ID, resourcePacks: [] } },
      { gameVersion: '1.21.11', family: 'fabric-1.21.5-1.21.11', environment: { id: ENV_ID, resourcePacks: [a, a] } },
    ]
    for (const spec of refused) {
      await expect(instances.prepare({ ...spec, agentJar: f.agentJar })).rejects.toBeInstanceOf(InstanceError)
    }
    await expect(readdir(path.join(f.dataDir, 'instances'))).rejects.toThrow(/ENOENT/)
  })
})
