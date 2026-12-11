// D-247: the installed packs in the data folder. A pack is written whole or not at all, checked again
// at every start, and only the folder in use is kept.
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { checkPack, sha256Hex } from '../../../src/main/agentPacks/packCheck.ts'
import { planPack } from '../../../src/main/agentPacks/packPlan.ts'
import {
  chooseAgents,
  installPack,
  PackInstallError,
  readBundled,
  removeOtherPacks,
  stampOf,
  versionFolder,
} from '../../../src/main/agentPacks/packStore.ts'
import {
  APP_VERSION,
  BUNDLED_AT,
  PACK_AT,
  agent,
  bytesOf,
  changedAgent,
  createSigner,
  jarBytes,
  manifestOf,
  rulesFor,
  writeAgents,
} from './harness.ts'

const signer = createSigner()
const rules = rulesFor([signer.publicKey])
const roots: string[] = []
let dataDir = ''
let bundledDir = ''
const bundledManifest = manifestOf(BUNDLED_AT, [agent('26.2'), agent('26.3')])
const packManifest = manifestOf(PACK_AT, [agent('26.3'), agent('26.4'), changedAgent('26.2')])

beforeEach(async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'cubefolio-packs-test-'))
  roots.push(root)
  dataDir = path.join(root, 'data')
  bundledDir = path.join(root, 'resources', 'agents')
  await writeAgents(bundledDir, bundledManifest)
})

afterAll(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true })
})

async function install(
  manifest = packManifest,
  download: (file: string, size: number) => Promise<Uint8Array> = releaseDownload,
) {
  const bytes = bytesOf(manifest)
  const signature = signer.sign(bytes)
  const check = checkPack(bytes, signature, rules)
  if (!check.ok) throw new Error(check.error.message)
  const bundled = await readBundled(bundledDir)
  const plan = planPack(check.manifest, bundled.manifest, bundled.manifest)
  const progress: number[] = []
  const dir = await installPack({
    dataDir,
    appVersion: APP_VERSION,
    manifestBytes: bytes,
    signatureText: signature,
    manifest: check.manifest,
    jars: plan.jars,
    bundledDir,
    inUseDir: bundledDir,
    download,
    rules,
    onProgress: (done) => progress.push(done),
  })
  return { dir, plan, progress }
}

/** The release serves the jars of the pack (built with the same synthetic bytes). */
function releaseDownload(file: string): Promise<Uint8Array> {
  const entry = packManifest.agents.find((agent) => agent.jar.file === file)
  if (entry === undefined) return Promise.reject(new Error(`not in the release: ${file}`))
  return Promise.resolve(entry === packManifest.agents[2] ? jarBytes(file, '-b') : jarBytes(file))
}

describe('installPack', () => {
  it('writes the pack in its dated folder: copies the bundled jars, downloads the others', async () => {
    const downloads: string[] = []
    const { dir, plan, progress } = await install(packManifest, (file, size) => {
      downloads.push(file)
      return releaseDownload(file).then((bytes) => (bytes.length <= size ? bytes : new Uint8Array()))
    })
    expect(dir).toBe(path.join(versionFolder(dataDir, APP_VERSION), stampOf(PACK_AT)))
    expect(plan.jars.filter((jar) => jar.from === 'bundle').map((jar) => jar.file)).toEqual([agent('26.3').jar.file])
    expect(downloads).toEqual([agent('26.4').jar.file, changedAgent('26.2').jar.file])
    expect((await readdir(dir)).sort()).toEqual(
      ['agents.json', 'agents.json.sig', ...packManifest.agents.map((entry) => entry.jar.file)].sort(),
    )
    expect(await readFile(path.join(dir, 'agents.json'))).toEqual(bytesOf(packManifest))
    expect(progress.at(-1)).toBe(3)
    // Nothing is left beside it.
    expect(await readdir(versionFolder(dataDir, APP_VERSION))).toEqual([stampOf(PACK_AT)])
  })

  it('refuses a jar that does not match its hash and leaves nothing behind', async () => {
    const wrong = async (file: string) => Buffer.from(`${Buffer.from(await releaseDownload(file)).toString()}!`)
    await expect(install(packManifest, wrong)).rejects.toMatchObject({ code: 'jar' })
    await expect(install(packManifest, wrong)).rejects.toBeInstanceOf(PackInstallError)
    expect(await readdir(versionFolder(dataDir, APP_VERSION))).toEqual([])
  })
})

describe('chooseAgents', () => {
  it('gives the bundled agents when no pack is installed', async () => {
    const bundled = await readBundled(bundledDir)
    const choice = await chooseAgents({ dataDir, appVersion: APP_VERSION, bundled, rules })
    expect(choice).toMatchObject({ dir: bundledDir, source: 'bundled', fallback: null })
    // The engine is given the SHA-256 of the manifest read (D-247): it refuses another one.
    expect(bundled.sha256).toBe(sha256Hex(await readFile(path.join(bundledDir, 'agents.json'))))
    expect(choice.sha256).toBe(bundled.sha256)
  })

  it('gives the newest installed pack once checked again, and removes the others', async () => {
    const { dir } = await install()
    const versionDir = versionFolder(dataDir, APP_VERSION)
    const older = path.join(versionDir, stampOf('2026-12-09T10:00:00.000Z'))
    await mkdir(older, { recursive: true })
    await mkdir(path.join(versionDir, '.tmp-left'), { recursive: true })
    const otherVersion = path.join(versionFolder(dataDir, '1.0.0-beta.4'), stampOf(PACK_AT))
    await mkdir(otherVersion, { recursive: true })
    const bundled = await readBundled(bundledDir)
    const choice = await chooseAgents({ dataDir, appVersion: APP_VERSION, bundled, rules })
    expect(choice).toMatchObject({ dir, source: 'pack', fallback: null })
    expect(choice.manifest.generatedAt).toBe(PACK_AT)
    expect(choice.sha256).toBe(sha256Hex(await readFile(path.join(dir, 'agents.json'))))
    expect(await readdir(versionDir)).toEqual([stampOf(PACK_AT)])
    expect(await readdir(path.join(dataDir, 'agent-packs'))).toEqual([APP_VERSION])
  })

  it('falls back to the bundled agents, with the reason, when an installed jar was altered', async () => {
    const { dir } = await install()
    await writeFile(path.join(dir, agent('26.4').jar.file), 'altered')
    const bundled = await readBundled(bundledDir)
    const choice = await chooseAgents({ dataDir, appVersion: APP_VERSION, bundled, rules })
    expect(choice).toMatchObject({ dir: bundledDir, source: 'bundled', fallback: { code: 'jar' } })
    // The pack that failed is removed: it can be installed again from the release.
    expect(await readdir(versionFolder(dataDir, APP_VERSION))).toEqual([])
  })

  it('falls back when the signature no longer verifies (another key set)', async () => {
    await install()
    const bundled = await readBundled(bundledDir)
    const choice = await chooseAgents({
      dataDir,
      appVersion: APP_VERSION,
      bundled,
      rules: rulesFor([createSigner().publicKey]),
    })
    expect(choice).toMatchObject({ source: 'bundled', fallback: { code: 'signature' } })
  })
})

// Audit: the clean-up removes what the packs folder holds. A packs folder (or a version folder, or
// an entry) that is a link or a junction is never followed: what it points to is never emptied, and
// no pack is read from it or written through it.
describe('links in the packs folder', () => {
  /** A folder outside the packs, holding files that must survive. */
  async function precious(): Promise<string> {
    const target = path.join(path.dirname(dataDir), 'precious')
    await mkdir(path.join(target, APP_VERSION, stampOf('2026-12-01T00:00:00.000Z')), { recursive: true })
    await writeFile(path.join(target, 'keep.txt'), 'mine')
    await writeFile(path.join(target, APP_VERSION, 'keep.txt'), 'mine too')
    return target
  }
  const contents = async (target: string) => [
    ...(await readdir(target)).sort(),
    ...(await readdir(path.join(target, APP_VERSION))).sort(),
  ]

  it('leaves alone a packs folder that is a junction, and what it points to', async () => {
    const target = await precious()
    const before = await contents(target)
    await mkdir(dataDir, { recursive: true })
    await symlink(target, path.join(dataDir, 'agent-packs'), 'junction')
    const logs: string[] = []
    await removeOtherPacks(dataDir, APP_VERSION, null, (message) => logs.push(message))
    expect(await contents(target)).toEqual(before)
    expect(logs.join('\n')).toMatch(/is a link/)
  })

  it('leaves alone a version folder or an entry that is a junction', async () => {
    const target = await precious()
    const before = await contents(target)
    await mkdir(path.join(dataDir, 'agent-packs'), { recursive: true })
    await symlink(target, path.join(dataDir, 'agent-packs', APP_VERSION), 'junction')
    await symlink(target, path.join(dataDir, 'agent-packs', '1.0.0-beta.4'), 'junction')
    await removeOtherPacks(dataDir, APP_VERSION, null)
    expect(await contents(target)).toEqual(before)
  })

  it('uses the bundled agents and installs nothing when the packs folder is a junction', async () => {
    const target = await precious()
    const before = await contents(target)
    await mkdir(dataDir, { recursive: true })
    await symlink(target, path.join(dataDir, 'agent-packs'), 'junction')
    const bundled = await readBundled(bundledDir)
    const choice = await chooseAgents({ dataDir, appVersion: APP_VERSION, bundled, rules })
    expect(choice).toMatchObject({ dir: bundledDir, source: 'bundled', fallback: { code: 'disk' } })
    await expect(install()).rejects.toMatchObject({ code: 'disk' })
    expect(await contents(target)).toEqual(before)
  })
})
