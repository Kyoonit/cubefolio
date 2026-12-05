// Wave U6C (D-228 to D-234): the engine for NeoForge collections, over the test backend whose 26.3
// also has a NeoForge agent (family neoforge-26, NeoForge 26.3.0.119; its game draws squares and loads
// nothing). NeoForge jars are kept, a jar of two loaders and a Forge jar refused with their codes; the
// view names the loaders a version offers and the collection's; a NeoForge list is saved as
// collection.json 1.3 and launched with the NeoForge agent (its file name and mod id given to the mod
// order); a list of both loaders is refused `wrong-loader`; a version without NeoForge agent refuses
// NeoForge mods before any launch; a launch FancyModLoader refuses ends with FML's sentence; the
// diagnostics read NeoForge's lines of the instance log; NeoForge install failures get their own codes.
// A Fabric collection on the same engine keeps the version's own agent. Every jar is made by the test
// (I-4), never downloaded.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { modIdOf, type ModRef } from '@mas/contracts'
import type { OperationSnapshot } from '@mas/contracts/ipc'
import {
  DownloadError,
  environmentId,
  fabricLogTail,
  NeoForgeInstallError,
  neoforgeLogTail,
  readCollectionManifest,
  type CrashEvidence,
} from '@mas/core'
import { buildStoredZip, encodeTestPng, iconImage } from '@mas/core/testing'
import { expect, test } from 'vitest'
import { agentFor, neoforgeAgentFor, withLaunchRefusal } from '../../../src/engine/backend.ts'
import { ipcErrorOf, launchRefusals } from '../../../src/engine/errors.ts'
import { versionsList } from '../../../src/engine/catalogCommands.ts'
import { createTestBackend, TEST_AGENT, TEST_NEOFORGE_AGENT } from '../../../src/engine/testing/testBackend.ts'
import { startTestEngine, type TestEngine } from './engineHarness.ts'

const VERSION = '26.3'

const ERRORS_JSON = new URL('../../../src/renderer/i18n/locales/en/errors.json', import.meta.url)

const bytes = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'))

/** A neoforge.mods.toml of one mod, with the fields FancyModLoader requires. */
function modsToml(modId: string, dependencies = ''): Uint8Array {
  return bytes(
    [
      'modLoader = "javafml"',
      'loaderVersion = "[1,)"',
      'license = "MIT"',
      '[[mods]]',
      `modId = "${modId}"`,
      'version = "1.0.0"',
      `displayName = "Mod ${modId}"`,
      dependencies,
      '',
    ].join('\n'),
  )
}

async function writeJar(engine: TestEngine, name: string, files: Record<string, Uint8Array>): Promise<string> {
  const file = path.join(engine.root, 'inputs', name)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, buildStoredZip(new Map(Object.entries(files))))
  return file
}

const glowJar = (engine: TestEngine) =>
  writeJar(engine, 'glow.jar', {
    'META-INF/neoforge.mods.toml': modsToml('glow_lib'),
    'assets/glow_lib/textures/item/glow.png': encodeTestPng(iconImage(16, [240, 220, 40])),
  })

/** A NeoForge mod that needs a mod the environment never has. */
const golemsJar = (engine: TestEngine) =>
  writeJar(engine, 'golems.jar', {
    'META-INF/neoforge.mods.toml': modsToml(
      'copper_golems',
      '[[dependencies.copper_golems]]\nmodId = "absent_lib"\ntype = "required"\nversionRange = "[1,)"',
    ),
  })

const rubyJar = (engine: TestEngine) =>
  writeJar(engine, 'ruby.jar', {
    'fabric.mod.json': bytes(JSON.stringify({ schemaVersion: 1, id: 'ruby_tools', version: '1.0.0' })),
  })

async function importMods(engine: TestEngine, paths: string[]): Promise<OperationSnapshot> {
  const { operationId } = await engine.call('mods.import', { paths })
  return engine.finished(operationId)
}

function importedOf(snapshot: OperationSnapshot) {
  if (snapshot.kind !== 'mod-import' || snapshot.result === null) {
    throw new Error(`not a succeeded import: ${snapshot.state} ${snapshot.error?.code ?? ''}`)
  }
  return snapshot.result
}

async function keptMod(engine: TestEngine, jar: Promise<string>): Promise<ModRef> {
  const result = importedOf(await importMods(engine, [await jar]))
  const mod = result.imported[0]?.mod
  if (mod === undefined) throw new Error(`refused: ${JSON.stringify(result.refused)}`)
  return { sha256: mod.sha256, name: mod.name }
}

async function install(engine: TestEngine, version = VERSION): Promise<void> {
  const done = await engine.finished((await engine.call('versions.install', { version })).operationId)
  expect(done.state).toBe('succeeded')
}

const FABRIC_SUPPORT = { kind: 'fabric', family: 'fake', version: '0.20.1' } as const
const NEOFORGE_SUPPORT = { kind: 'neoforge', family: 'neoforge-26', version: '26.3.0.119' } as const

test('NeoForge jars are kept; a jar of two loaders and a Forge jar are refused with their codes', async () => {
  const engine = await startTestEngine({ neoforge: true })
  const glow = await glowJar(engine)
  const dual = await writeJar(engine, 'dual.jar', {
    'META-INF/neoforge.mods.toml': modsToml('dual_mod'),
    'fabric.mod.json': bytes(JSON.stringify({ schemaVersion: 1, id: 'dual_mod', version: '1.0.0' })),
  })
  const forge = await writeJar(engine, 'forge.jar', { 'META-INF/mods.toml': modsToml('forgemod') })

  const result = importedOf(await importMods(engine, [glow, dual, forge]))
  expect(result.imported.map((item) => [modIdOf(item.mod), item.mod.loader, item.mod.formatVersion])).toEqual([
    ['glow_lib', 'neoforge', '1.1'],
  ])
  expect(result.refused.map((item) => [path.basename(item.file), item.code, item.loader])).toEqual([
    ['dual.jar', 'several-loaders', null],
    ['forge.jar', 'loader-not-supported', 'forge'],
  ])
  const codes = (JSON.parse(await readFile(ERRORS_JSON, 'utf8')) as { codes: Record<string, unknown> }).codes
  expect(typeof codes['several-loaders']).toBe('string')
})

test(
  'a NeoForge collection is shown with its loader, saved as 1.3 and launched with the NeoForge agent',
  { timeout: 60_000 },
  async () => {
    const engine = await startTestEngine({ neoforge: true })
    await engine.newCollection('golems', { version: VERSION })
    await install(engine)
    const glow = await keptMod(engine, glowJar(engine))

    // The version offers both loaders; the collection, without mods, is a Fabric one.
    const before = await engine.call('environment.get', { collectionId: 'golems' })
    expect(before.modSupport).toEqual({
      supported: true,
      family: 'fake',
      loader: { kind: 'fabric', version: '0.20.1' },
      java: 21,
      modLoader: 'fabric',
      loaders: [FABRIC_SUPPORT, NEOFORGE_SUPPORT],
    })

    const saved = await engine.call('environment.set', {
      collectionId: 'golems',
      resourcePacks: [],
      mods: [glow],
      confirm: true,
    })
    expect(saved.modSupport).toEqual({
      supported: true,
      family: 'neoforge-26',
      loader: { kind: 'neoforge', version: '26.3.0.119' },
      java: 21,
      modLoader: 'neoforge',
      loaders: [FABRIC_SUPPORT, NEOFORGE_SUPPORT],
    })
    expect(saved.modChecks.launchable).toBe(true)
    const { path: dir } = await engine.call('paths.folder', { target: 'collection', collectionId: 'golems' })
    const manifest = await readCollectionManifest(dir)
    expect(manifest.formatVersion).toBe('1.3')
    expect(manifest.profile.modLoader).toBe('neoforge')
    const detail = await engine.call('collections.get', { id: 'golems' })
    expect(detail.show.collection.profile.modLoader).toBe('neoforge')

    // Generated with the NeoForge agent: its family, its mod id and its file name in mods/.
    await engine.generateAndIntegrate('golems')
    const prepared = engine.backend.preparations.at(-1)
    expect(prepared?.loader).toBe('neoforge')
    expect(prepared?.access.agent.family).toBe('neoforge-26')
    expect(prepared?.access.modOrder).toEqual({ agentModId: 'mas_agent', agentFileName: 'mas-agent-neoforge-26.jar' })
    expect(prepared?.access.environment?.modLoader).toBe('neoforge')
    expect(prepared?.instance?.id).toBe(environmentId([], [glow]))

    // The instance of the NeoForge family: its log is read with NeoForge's filter.
    const after = await engine.call('environment.get', { collectionId: 'golems' })
    expect(after.instance).toBeNull() // the fake game writes no instance folder
    const logs = path.join(
      engine.dirs.data,
      'instances',
      `${VERSION}__neoforge-26__${environmentId([], [glow])}`,
      'game',
      'logs',
    )
    const log = [
      '[10:00:00] [main/INFO]: ModLauncher running: args [--launchTarget, forgeclient, --fml.fmlVersion, 12.0.17]',
      '[10:00:01] [main/INFO]: Some unrelated line',
      '[10:00:02] [main/ERROR]: Something failed badly',
      '',
    ].join('\n')
    await mkdir(logs, { recursive: true })
    await writeFile(path.join(logs, 'latest.log'), log)
    const diagnostics = await engine.call('environment.diagnostics', { collectionId: 'golems' })
    expect(diagnostics.logFolder).toBe(logs)
    const neoforgeLines = neoforgeLogTail(log, 200)
    expect(neoforgeLines).not.toBe(fabricLogTail(log, 200))
    for (const line of neoforgeLines.split('\n')) expect(diagnostics.text).toContain(line)
    expect(diagnostics.text).not.toContain('Some unrelated line')
    expect(await engine.call('paths.folder', { target: 'environment-logs', collectionId: 'golems' })).toEqual({
      path: logs,
    })

    // A Fabric collection of the same version keeps the version's own agent, without mod order.
    await engine.newCollection('ruby', { version: VERSION })
    const ruby = await keptMod(engine, rubyJar(engine))
    await engine.call('environment.set', { collectionId: 'ruby', resourcePacks: [], mods: [ruby], confirm: true })
    await engine.generateAndIntegrate('ruby')
    const fabric = engine.backend.preparations.at(-1)
    expect(fabric?.loader).toBeUndefined()
    expect(fabric?.access.agent.family).toBe('fake')
    expect(fabric !== undefined && 'modOrder' in fabric.access).toBe(false)
    expect(fabric?.access.environment).not.toHaveProperty('modLoader')
    const rubyManifest = await readCollectionManifest(
      (await engine.call('paths.folder', { target: 'collection', collectionId: 'ruby' })).path,
    )
    expect(rubyManifest.formatVersion).toBe('1.2')
    expect(rubyManifest.profile).not.toHaveProperty('modLoader')
  },
)

test('a list of both loaders is refused wrong-loader, nothing written', async () => {
  const engine = await startTestEngine({ neoforge: true })
  await engine.newCollection('mixed', { version: VERSION })
  const glow = await keptMod(engine, glowJar(engine))
  const ruby = await keptMod(engine, rubyJar(engine))
  const refused = await engine.refusal('environment.set', {
    collectionId: 'mixed',
    resourcePacks: [],
    mods: [glow, ruby],
    confirm: true,
  })
  expect(refused.code).toBe('wrong-loader')
  expect(refused.detail).toContain('check wrong-loader:')
  expect((await engine.call('environment.get', { collectionId: 'mixed' })).mods).toEqual([])
})

test('NeoForge mods failing their checks, or on a version without NeoForge agent, never launch', async () => {
  const engine = await startTestEngine({ neoforge: true })
  // 26.2 has no NeoForge agent here: a NeoForge list is refused before anything is written.
  await engine.newCollection('old', { version: '26.2' })
  const glow = await keptMod(engine, glowJar(engine))
  const unsupported = await engine.refusal('environment.set', {
    collectionId: 'old',
    resourcePacks: [],
    mods: [glow],
    confirm: true,
  })
  expect(unsupported.code).toBe('mods-not-supported')
  expect(unsupported.message).toContain('NeoForge')
  // The detail tells the check in NeoForge's words too, never Fabric Loader's (review U6C, minor 3).
  expect(unsupported.detail).toContain('check mods-not-supported:')
  expect(unsupported.detail).toContain('NeoForge capture agent')
  expect(unsupported.detail).not.toContain('Fabric')
  const view = await engine.call('environment.get', { collectionId: 'old' })
  expect(view.mods).toEqual([])
  expect(view.modSupport).toMatchObject({ modLoader: 'fabric', loaders: [FABRIC_SUPPORT] })
  const checks = await engine.call('environment.modChecks', { collectionId: 'old', mods: [glow] })
  expect(checks.launchable).toBe(false)
  expect(checks.checks.map((check) => check.code)).toContain('mods-not-supported')

  // A missing required dependency: FancyModLoader's words in the detail, nothing prepared.
  await engine.newCollection('golems', { version: VERSION })
  const golems = await keptMod(engine, golemsJar(engine))
  await engine.call('environment.set', { collectionId: 'golems', resourcePacks: [], mods: [golems], confirm: true })
  const refused = await engine.refusal('collections.generate', { id: 'golems' })
  expect(refused.code).toBe('mod-checks')
  expect(refused.detail).toContain('check missing-dependency:')
  expect(refused.detail).toContain('absent_lib')
  expect(engine.backend.preparations).toHaveLength(0)
})

test(
  'a launch FancyModLoader refuses ends with its sentence and says to fix the mods',
  { timeout: 60_000 },
  async () => {
    const sentence = 'Mod copper_golems requires absent_lib 1 or above'
    const engine = await startTestEngine({ neoforge: true, neoforgeRefusal: sentence })
    await engine.newCollection('refused', { version: VERSION })
    await install(engine)
    const glow = await keptMod(engine, glowJar(engine))
    await engine.call('environment.set', { collectionId: 'refused', resourcePacks: [], mods: [glow], confirm: true })
    const failed = await engine.finished((await engine.call('collections.generate', { id: 'refused' })).operationId)
    expect(failed.state).toBe('failed')
    expect(failed.error?.code).toBe('neoforge-launch-refused')
    expect(failed.error?.message).toContain('NeoForge refused to start Minecraft 26.3')
    expect(failed.error?.message).toContain(sentence)
    expect(failed.error?.detail).toContain('latest.log')
    expect(failed.error?.detail).toContain('fix the mods')
    expect(failed.error?.detail).not.toMatch(/run again|try again/i)
    const codes = (JSON.parse(await readFile(ERRORS_JSON, 'utf8')) as { codes: Record<string, string> }).codes
    expect(codes['neoforge-launch-refused']).toMatch(/fix the mods/i)
    expect(codes['neoforge-launch-refused']).not.toMatch(/run again|try again|generate again/i)
  },
)

test('the refusals of both loaders reach the operation; other crashes do not', () => {
  const told: string[] = []
  const failed: string[] = []
  const events = withLaunchRefusal({ onFailed: (error) => failed.push(error.message) }, (crash) =>
    told.push(crash.kind),
  )
  for (const kind of ['fabric-loader', 'neoforge-loader', 'crash-report'] as const) {
    const crash = { kind, file: null, summary: kind } as CrashEvidence
    events?.onFailed?.({ message: kind, crash } as never)
  }
  expect(told).toEqual(['fabric-loader', 'neoforge-loader'])
  expect(failed).toEqual(['fabric-loader', 'neoforge-loader', 'crash-report'])

  // Fabric's refusal keeps its U6B code and sentence.
  const fabric = launchRefusals('26.2')
  fabric.onLaunchRefused({ kind: 'fabric-loader', file: null, summary: 'missing fabric-api' })
  expect(ipcErrorOf(fabric.explain(new Error('render failed'))).code).toBe('fabric-launch-refused')
})

test('NeoForge install failures have their own codes; other downloads keep theirs', async () => {
  const codes = (JSON.parse(await readFile(ERRORS_JSON, 'utf8')) as { codes: Record<string, unknown> }).codes
  const processor = ipcErrorOf(
    new NeoForgeInstallError(
      '21.1.268',
      'NeoForge 21.1.268 for Minecraft 1.21.1: processor net.neoforged.installertools:binarypatcher ended with code 1; see C:\\data\\minecraft\\versions\\neoforge-21.1.268\\mas-neoforge-processors.log',
    ),
  )
  expect(processor.code).toBe('neoforge-install-failed')
  expect(processor.detail).toContain('NeoForge: 21.1.268')
  expect(typeof codes['neoforge-install-failed']).toBe('string')

  const url = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/21.1.268/neoforge-21.1.268-installer.jar'
  const refused = ipcErrorOf(
    new DownloadError('download failed', 'C:\\data\\x.jar', [{ url, attempt: 3, reason: 'HTTP 403' }]),
  )
  expect(refused.code).toBe('neoforge-download-failed')
  expect(refused.detail).toContain('host: maven.neoforged.net')
  expect(refused.detail).toContain('HTTP 403')
  expect(typeof codes['neoforge-download-failed']).toBe('string')

  const mojang = ipcErrorOf(
    new DownloadError('download failed', null, [
      { url: 'https://piston-data.mojang.com/v1/objects/a/client.jar', attempt: 3, reason: 'HTTP 500' },
    ]),
  )
  expect(mojang.code).toBe('download')
  expect(mojang.detail ?? '').not.toContain('host:')
})

test("the version's own agent and its NeoForge agent are told apart", () => {
  const agents = {
    agentsOf: (version: string) => [TEST_NEOFORGE_AGENT, TEST_AGENT].filter((e) => e.gameVersions.includes(version)),
  }
  expect(agentFor(agents, '26.3')).toBe(TEST_AGENT)
  expect(neoforgeAgentFor(agents, '26.3')).toBe(TEST_NEOFORGE_AGENT)
  expect(neoforgeAgentFor(agents, '26.2')).toBeNull()
})

test('versions.list warns of a NeoForge agent jar missing or modified (problemOf with neoforge)', async () => {
  const backend = createTestBackend({ neoforge: true })
  const dataDir = path.join(await mkdtemp(path.join(tmpdir(), 'mas-u6c-list-')), 'data')
  const services = await backend.services(dataDir)
  const asked: (string | undefined)[] = []
  const agents = {
    ...services.agents,
    problemOf: (version: string, loader?: 'neoforge') => {
      asked.push(loader)
      return Promise.resolve(
        loader === 'neoforge' && version === VERSION ? 'the NeoForge agent jar was modified' : null,
      )
    },
  }
  const warnings: string[] = []
  const list = await versionsList({ ...services, agents }, dataDir, false, (message) => warnings.push(message))
  expect(asked).toContain('neoforge')
  expect(warnings.some((message) => message.includes('NeoForge agent') && message.includes(VERSION))).toBe(true)
  expect(warnings.some((message) => message.includes('the NeoForge agent jar was modified'))).toBe(true)
  // The version's own agent is unaffected: it still renders without mods.
  expect(list.versions.find((version) => version.id === VERSION)?.supported).toBe(true)
})
