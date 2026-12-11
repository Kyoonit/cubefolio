// D-247, end to end without Electron: the application's agents pack manager (main process) against
// the local test feed (scripts/release/testFeed.mjs) serving a pack signed with a test key as
// `npm run release:agents` signs it. A good pack is offered, installed and used, and used again at
// the next start; each fault of the feed is refused with its reason while the bundled agents stay
// in use. Synthetic jars only (a few bytes, never a real agent).
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type Server } from 'node:http'
import { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AgentPackManager } from '../../apps/desktop/src/main/agentPacks/agentPackManager.ts'
import { fetchPackFile, packSource } from '../../apps/desktop/src/main/agentPacks/packFetch.ts'
import { prepareAgentPacks } from '../../apps/desktop/src/main/agentPacks/startup.ts'
import { PRODUCT } from '../../apps/desktop/src/shared/product.ts'
import { publicKeyBase64 } from '../release/lib/keys.mjs'
import { buildAgentsSignature } from '../release/lib/signature.mjs'
import { createFeedServer, faultOptions, HOST } from '../release/testFeed.mjs'

const VERSION = '1.0.0-beta.5'
const BUNDLED_AT = '2026-12-08T23:24:16.191Z'
const PACK_AT = '2026-12-10T09:30:00.000Z'
const { privateKey } = generateKeyPairSync('ed25519')
const publicKey = publicKeyBase64(privateKey)

const jar = (name: string) => Buffer.from(`synthetic jar ${name}`, 'utf8')
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
function entry(version: string, file: string) {
  const bytes = jar(file)
  return {
    family: 'fabric-26.x',
    agentVersion: '1.0.0',
    renderRevision: 1,
    protocol: [1],
    gameVersions: [version],
    loader: { kind: 'fabric', version: '0.1.0' },
    jar: { file, sha256: sha256(bytes), size: bytes.length },
  }
}
const bundledManifest = { schema: 1, generatedAt: BUNDLED_AT, agents: [entry('26.3', 'mas-agent-26.3.jar')] }
const packManifest = {
  schema: 1,
  generatedAt: PACK_AT,
  agents: [entry('26.3', 'mas-agent-26.3.jar'), entry('26.4', 'mas-agent-26.4.jar')],
}
const manifestBytes = Buffer.from(`${JSON.stringify(packManifest, null, 2)}\n`, 'utf8')

describe('agents packs against the local test feed', () => {
  let root = ''
  let feedDir = ''
  let bundledDir = ''
  let runs = 0
  const servers: Server[] = []

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'mas-agent-packs-feed-'))
    feedDir = join(root, 'feed')
    bundledDir = join(root, 'resources', 'agents')
    mkdirSync(feedDir, { recursive: true })
    mkdirSync(bundledDir, { recursive: true })
    writeFileSync(join(bundledDir, 'agents.json'), `${JSON.stringify(bundledManifest, null, 2)}\n`)
    writeFileSync(join(bundledDir, 'mas-agent-26.3.jar'), jar('mas-agent-26.3.jar'))
    // The release holds agents.json, its signature and only the jar the installer does not have.
    writeFileSync(join(feedDir, 'agents.json'), manifestBytes)
    const signature = buildAgentsSignature(privateKey, { version: VERSION, manifestBytes })
    writeFileSync(join(feedDir, 'agents.json.sig'), `${JSON.stringify(signature, null, 2)}\n`)
    writeFileSync(join(feedDir, 'mas-agent-26.4.jar'), jar('mas-agent-26.4.jar'))
  })
  afterAll(() => {
    for (const server of servers) {
      server.closeAllConnections()
      server.close()
    }
    rmSync(root, { recursive: true, force: true })
  })

  /** One start of the application on its own data folder, its feed served with `fault`. */
  async function start(fault: Record<string, string> | null, dataDir = join(root, `data-${String(++runs)}`)) {
    const server = createFeedServer({
      dir: feedDir,
      fault: fault === null ? null : faultOptions(fault, new Set()),
      log: () => undefined,
      signingKey: privateKey,
    })
    servers.push(server)
    await new Promise<void>((done) => server.listen(0, HOST, done))
    const port = (server.address() as AddressInfo).port
    const setup = await prepareAgentPacks({
      packaged: true,
      keys: [publicKey],
      dataDir,
      appVersion: VERSION,
      product: PRODUCT.appUserModelId,
      bundledDir,
    })
    const restarts: string[] = []
    const source = packSource({ kind: 'generic', url: `http://${HOST}:${String(port)}/` }, VERSION)
    const manager = new AgentPackManager({
      setup,
      dataDir,
      fetchFile: (file, maxBytes) => fetchPackFile(source, file, maxBytes, { idleMs: 5_000 }),
      busy: () => ({ operations: [], studio: false }),
      restartEngine: (agents) => {
        restarts.push(agents.dir)
        return Promise.resolve(true)
      },
      now: () => new Date('2026-12-11T10:00:00.000Z'),
      emit: () => undefined,
    })
    return { manager, restarts, setup, dataDir }
  }

  it('offers a good pack, installs it, restarts the engine on it, and uses it at the next start', async () => {
    const { manager, restarts, dataDir } = await start(null)
    expect(manager.status()).toMatchObject({ phase: 'idle', inUse: { source: 'bundled', versions: 1 } })
    const checked = await manager.check()
    expect(checked).toMatchObject({
      phase: 'available',
      available: { generatedAt: PACK_AT, addedVersions: ['26.4'], download: { files: 1 }, versions: 2 },
    })
    const installed = await manager.install()
    expect(installed.refused).toBeNull()
    expect(installed.state).toMatchObject({
      phase: 'none',
      inUse: { source: 'pack', generatedAt: PACK_AT, versions: 2 },
    })
    expect(restarts).toHaveLength(1)
    expect(readdirSync(restarts[0] ?? '').sort()).toEqual([
      'agents.json',
      'agents.json.sig',
      'mas-agent-26.3.jar',
      'mas-agent-26.4.jar',
    ])
    // The next check finds nothing newer.
    expect(await manager.check()).toMatchObject({ phase: 'none' })
    // Next start: the pack is checked again and given to the engine.
    const again = await start(null, dataDir)
    expect(again.setup).toMatchObject({ kind: 'ready', choice: { source: 'pack', dir: restarts[0], fallback: null } })
  })

  it.each([
    ['agents-signature', 'signature'],
    ['agents-older', 'older'],
    ['agents-protocol', 'protocol'],
  ])('refuses the pack of --fault %s (%s) and keeps the bundled agents', async (fault, code) => {
    const { manager, restarts } = await start({ '--fault': fault })
    const state = await manager.check()
    expect(state).toMatchObject({ phase: 'error', error: { code }, available: null, inUse: { source: 'bundled' } })
    expect(restarts).toEqual([])
  })

  it.each([
    [{ '--fault': 'corrupt', '--target': '.jar', '--at': '3' }, 'jar'],
    [{ '--fault': 'agents-redirect' }, 'host'],
  ])('refuses a jar of %o (%s): nothing is installed, the bundled agents stay', async (fault, code) => {
    const { manager, restarts, dataDir } = await start(fault)
    expect(await manager.check()).toMatchObject({ phase: 'available' })
    const result = await manager.install()
    expect(result.state).toMatchObject({ phase: 'error', error: { code }, inUse: { source: 'bundled' } })
    expect(restarts).toEqual([])
    expect(readdirSync(join(dataDir, 'agent-packs', VERSION))).toEqual([])
  })
})
