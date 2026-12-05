// Settings › Cache (cache.ts) with the instances of wave U6A (D-215): an environment instance
// <version>__<family>__<env-id> is listed next to the shared one with its bytes (its pack copies
// included) and its lock state, cleaning is refused while a session holds it, and it is cleaned like
// the others. The instances are prepared by the real instance manager.
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { cleanCache, readCacheReport } from '../../src/minecraft/cache.ts'
import { createInstanceManager } from '../../src/minecraft/instanceManager.ts'
import { LockHeldError } from '../../src/platform/lock.ts'
import { ENV_ID, instanceFixture } from './instanceFixture.ts'

const SHARED = '1.21.11__fabric-1.21.5-1.21.11'
const OWN = `${SHARED}__${ENV_ID}`

describe('the cache and the environment instances', () => {
  it('lists them with their bytes and lock state, refuses to clean them while used, then cleans them', async () => {
    const f = await instanceFixture({ '1.21.11': 4671 })
    const pack = await f.pack('x'.repeat(10_000))
    const instances = createInstanceManager({ dataDir: f.dataDir, env: {} })
    const shared = await instances.prepare({
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
    })
    await shared.release()
    const own = await instances.prepare({
      gameVersion: '1.21.11',
      family: 'fabric-1.21.5-1.21.11',
      agentJar: f.agentJar,
      environment: { id: ENV_ID, resourcePacks: [pack] },
    })

    const report = await readCacheReport(f.dataDir)
    expect(report.instances.map((instance) => [instance.id, instance.locked])).toEqual([
      [SHARED, false],
      [OWN, true],
    ])
    const sizes = new Map(report.instances.map((instance) => [instance.id, instance.bytes]))
    expect(sizes.get(OWN)).toBeGreaterThanOrEqual((sizes.get(SHARED) ?? 0) + 10_000)

    await expect(cleanCache(f.dataDir, { parts: ['instances'] }, { confirm: true })).rejects.toBeInstanceOf(
      LockHeldError,
    )
    expect((await readCacheReport(f.dataDir)).instances).toHaveLength(2)

    await own.release()
    const listed = await cleanCache(f.dataDir, { parts: ['instances'] }, { confirm: false })
    expect(listed.removed.map((entry) => path.basename(entry.path))).toEqual([SHARED, OWN])
    const cleaned = await cleanCache(f.dataDir, { parts: ['instances'] }, { confirm: true })
    expect(cleaned.removed.map((entry) => path.basename(entry.path))).toEqual([SHARED, OWN])
    expect((await readCacheReport(f.dataDir)).instances).toEqual([])
    // The packs Cubefolio keeps are not part of the cache: never removed (I-5).
    expect((await stat(pack.path)).isFile()).toBe(true)
  })
})
