// `mas mods` and the Fabric mods of `mas environment` and `mas update preview` (wave U6B, D-219 to
// D-227): commands run through `run` on a data folder and a library of the test (environmentFixture.ts),
// mod jars built by the test (nothing from the game nor any real mod, I-4), every --json output checked
// against its contract schema. A collection without mods prints and writes as before (U6A).
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  CollectionManifestSchema,
  EnvironmentDiagnosticsSchema,
  EnvironmentElementsSchema,
  EnvironmentViewSchema,
  ModChecksSchema,
  ModImportSchema,
  ModsListSchema,
  UpdatePreviewSchema,
  modIdOf,
  modVersionOf,
  type ModRecord,
} from '@mas/contracts'
import {
  collectionFolder,
  dataFolders,
  environmentId,
  openLibrary,
  setCollectionEnvironment,
  storePaths,
} from '@mas/core'
import { describe, expect, it } from 'vitest'
import {
  AGENT_FAMILY,
  cliFixture,
  JAVA_MAJOR,
  LOADER_VERSION,
  ORNITHE_VERSION,
  PACK_FORMAT,
  VERSION,
  type CliFixture,
} from './environmentFixture.ts'
import { modItems } from '../src/commands/environment.ts'
import { UsageError } from '../src/commands/shared.ts'

const ACCEPT = '--accept-license-ownership'
/** A class file header of Java 21 (major 65): what classVersion reads. */
const CLASS_21 = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65])
const PNG = 'not really a png'

const fabric = (id: string, extra: Readonly<Record<string, unknown>> = {}) => ({
  schemaVersion: 1,
  id,
  version: '1.0.0',
  name: id.charAt(0).toUpperCase() + id.slice(1),
  environment: '*',
  ...extra,
})

/** The resource loader of Fabric API (D-224), a mod with textures that needs it, a mod with a missing dependency. */
async function jars(fixture: CliFixture) {
  return {
    loader: await fixture.modJar('resource-loader', fabric('fabric-resource-loader-v0'), { 'x/L.class': CLASS_21 }),
    gems: await fixture.modJar(
      'gems',
      fabric('gems', {
        depends: { minecraft: '1.21.4', fabricloader: '>=0.15', 'fabric-resource-loader-v0': '*', java: '>=21' },
      }),
      { 'x/G.class': CLASS_21, 'assets/gems/textures/item/ruby.png': PNG },
    ),
    needy: await fixture.modJar('needy', fabric('needy', { depends: { missing_lib: '>=1.0' } }), {
      'x/N.class': CLASS_21,
    }),
    forge: await fixture.modJar('forgey', null, {
      'META-INF/mods.toml': 'modLoader="javafml"\n[[mods]]\nmodId="forgey"\nversion="1.0"\n',
    }),
  }
}

/** The version file of VERSION where the store keeps it, with its Java (the ModGame's javaMajor). */
async function installVersionFile(fixture: CliFixture): Promise<void> {
  const file = storePaths(dataFolders(fixture.dataDir).store).versionJson(VERSION)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(
    file,
    JSON.stringify({ id: VERSION, javaVersion: { component: 'java-runtime-delta', majorVersion: JAVA_MAJOR } }),
  )
}

async function importAll(fixture: CliFixture, ...files: string[]): Promise<Record<string, ModRecord>> {
  const result = await fixture.mas('mods', 'import', ...files, '--json')
  const output = ModImportSchema.parse(JSON.parse(result.stdout))
  expect(output.refused).toEqual([])
  expect(result.code).toBe(0)
  return Object.fromEntries(output.imported.map(({ mod }) => [modIdOf(mod), mod]))
}

async function manifestOf(fixture: CliFixture, id: string) {
  const dir = collectionFolder(await openLibrary(fixture.root), id)
  return CollectionManifestSchema.parse(JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')))
}

async function collectionBytes(fixture: CliFixture, id: string): Promise<string> {
  return readFile(path.join(collectionFolder(await openLibrary(fixture.root), id), 'collection.json'), 'utf8')
}

const listed = async (fixture: CliFixture) =>
  ModsListSchema.parse(JSON.parse((await fixture.mas('mods', 'list', '--json')).stdout)).mods

describe('mas mods', () => {
  it('says that no mod is kept yet', async () => {
    const fixture = await cliFixture()
    const text = await fixture.mas('mods', 'list')
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('No mod is kept yet')
    expect(await listed(fixture)).toEqual([])
  })

  it('keeps each Fabric jar and refuses the others, each with its code and what to do', async () => {
    const fixture = await cliFixture()
    const { gems, loader, forge } = await jars(fixture)
    const notJar = path.join(fixture.parent, 'sources', 'readme.jar')
    await writeFile(notJar, 'not a zip archive')

    const json = await fixture.mas('mods', 'import', gems, forge, loader, notJar, '--json')
    expect(json.code).toBe(1)
    const output = ModImportSchema.parse(JSON.parse(json.stdout))
    expect(output.imported.map(({ mod, alreadyPresent }) => [modIdOf(mod), alreadyPresent])).toEqual([
      ['gems', false],
      ['fabric-resource-loader-v0', false],
    ])
    expect(output.refused.map((refusal) => [path.basename(refusal.file), refusal.code])).toEqual([
      ['forgey.jar', 'loader-not-supported'],
      ['readme.jar', 'not-a-jar'],
    ])
    expect(output.refused[0]?.modId).toBe('forgey')
    expect(json.stderr).toContain('[loader-not-supported]')
    // Wave U6C (D-229): the store names Forge as not supported, the advice the builds that are.
    expect(json.stderr).toContain(
      'Forge is not supported, only Fabric and NeoForge mods; use the NeoForge or Fabric build of the mod',
    )
    // Said once (U6B R wording).
    expect(json.stderr.split('not supported')).toHaveLength(2)
    expect(json.stderr).toContain('[not-a-jar]')

    const gemsRecord = output.imported[0]?.mod
    expect(gemsRecord?.classVersion?.java).toBe(21)
    expect(gemsRecord?.assetNamespaces).toEqual(['gems'])
    expect(gemsRecord?.approvedAt).toBeNull()

    // The same jar again: nothing written; in words this time.
    const again = await fixture.mas('mods', 'import', gems)
    expect(again.code).toBe(0)
    expect(again.stdout).toContain('The mod "Gems" is already kept')
    expect(again.stdout).toContain(`--mod ${gemsRecord?.sha256.slice(0, 12)}`)

    const text = await fixture.mas('mods', 'list')
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('2 Fabric mods kept')
    expect(text.stdout).toContain('gems 1.0.0')
    expect(text.stdout).toContain('need Java 21')
    expect(text.stdout).toContain('not yet: approved by mas environment set --yes')
    expect((await listed(fixture)).map((mod) => modIdOf(mod)).sort()).toEqual(['fabric-resource-loader-v0', 'gems'])

    expect((await fixture.mas('mods', 'import')).code).toBe(2)
    expect((await fixture.mas('mods', 'remove')).code).toBe(2)
  })

  it('prints conflicts and breaks, and escapes the bidirectional characters a jar gives (U6B review)', async () => {
    const fixture = await cliFixture()
    const rlo = String.fromCharCode(0x202e)
    const trap = await fixture.modJar(
      'trap',
      fabric('trap', {
        version: `1.0${rlo}`,
        name: `Trap${rlo}Name`,
        breaks: { gems: `2.0${rlo}` },
        conflicts: { other: '*' },
      }),
      { 'x/T.class': CLASS_21 },
    )
    // Fabric Loader refuses this range: the refusal quotes it, escaped.
    const refused = await fixture.modJar('refused', fabric('refused', { breaks: { gems: `<2.0${rlo}` } }))
    const text = await fixture.mas('mods', 'import', trap, refused)
    expect(text.code).toBe(1)
    expect(text.stdout).not.toContain(rlo)
    expect(text.stderr).not.toContain(rlo)
    expect(text.stderr).toContain('[invalid-mod-metadata]')
    expect(text.stderr).toContain('<2.0<U+202E>')
    expect(text.stdout).toContain('Kept the mod "TrapName"')
    expect(text.stdout).toContain('trap 1.0<U+202E>')
    const lines = text.stdout.split('\n').map((line) => line.trim().replace(/\s+/g, ' '))
    expect(lines).toContain('breaks gems 2.0<U+202E>')
    expect(lines).toContain('conflicts other *')
    const list = await fixture.mas('mods', 'list')
    expect(list.stdout).not.toContain(rlo)
    // The JSON keeps the version as the jar gives it: it is data, read by Fabric Loader's rules.
    expect(modVersionOf((await listed(fixture))[0] as ModRecord)).toBe(`1.0${rlo}`)
  })
})

describe('mas environment with mods', () => {
  it('warns before the first launch, sets and approves the mods with --yes, writes collection.json 1.2', async () => {
    const fixture = await cliFixture()
    await installVersionFile(fixture)
    await fixture.addCollection('modded')
    const { gems, loader } = await jars(fixture)
    const mods = await importAll(fixture, gems, loader)
    const gemsSha = mods['gems']?.sha256 ?? ''
    const loaderSha = mods['fabric-resource-loader-v0']?.sha256 ?? ''
    const before = await collectionBytes(fixture, 'modded')

    // A mod by the first digits of its SHA-256, another by its jar file.
    const args = ['environment', 'set', '--collection', 'modded', '--mod', gemsSha.slice(0, 10), '--mod', loader]
    const asked = await fixture.mas(...args)
    expect(asked.code).toBe(1)
    expect(asked.stdout).toContain('Would set the Fabric mods of modded')
    expect(asked.stdout).toContain('2 added, 0 removed')
    expect(asked.stdout).toContain('renders every element again')
    expect(asked.stdout).toContain('Warning: these mods have never been launched by Cubefolio')
    expect(asked.stdout).toContain('is not a sandbox')
    expect(asked.stdout).toContain('Checks of the mods: no problem found')
    expect(asked.stderr).toContain('nothing was changed')
    expect(await collectionBytes(fixture, 'modded')).toBe(before)
    expect((await listed(fixture)).every((mod) => mod.approvedAt === null)).toBe(true)

    const done = await fixture.mas(...args, '--yes', '--json')
    expect(done.code).toBe(0)
    expect(done.stderr).toContain('--yes approves them to run')
    const view = EnvironmentViewSchema.parse(JSON.parse(done.stdout))
    expect(view.modSupport).toEqual({
      supported: true,
      family: AGENT_FAMILY,
      loader: { kind: 'fabric', version: LOADER_VERSION },
      java: JAVA_MAJOR,
      // Wave U6C (D-231): the collection's loader and the loaders of the version.
      modLoader: 'fabric',
      loaders: [{ kind: 'fabric', family: AGENT_FAMILY, version: LOADER_VERSION }],
    })
    expect(view.mods.map((mod) => mod.ref.sha256).sort()).toEqual([gemsSha, loaderSha].sort())
    expect(view.modChecks).toEqual({ launchable: true, checks: [] })
    const manifest = await manifestOf(fixture, 'modded')
    expect(manifest.formatVersion).toBe('1.2')
    expect(manifest.profile.mods?.map((ref) => ref.sha256)).toEqual([gemsSha, loaderSha].sort())
    expect((await listed(fixture)).every((mod) => mod.approvedAt === '2026-12-05T10:00:00Z')).toBe(true)

    const same = await fixture.mas(...args)
    expect(same.code).toBe(0)
    expect(same.stdout).toContain('Nothing to change')

    const shown = await fixture.mas('environment', 'show', '--collection', 'modded')
    expect(shown.code).toBe(0)
    expect(shown.stdout).toContain(`Fabric mods: Fabric Loader ${LOADER_VERSION}, family ${AGENT_FAMILY}, Java 21`)
    expect(shown.stdout).not.toContain('Fabric mods: Fabric mods:')
    expect(shown.stdout).toContain(`Gems  mod-${gemsSha.slice(0, 12)}  gems 1.0.0`)
    expect(shown.stdout).toContain('Checks of the mods: no problem found')

    // --no-mods: the key goes, and the format with it.
    const none = await fixture.mas('environment', 'set', '--collection', 'modded', '--no-mods', '--yes')
    expect(none.code).toBe(0)
    const cleared = await manifestOf(fixture, 'modded')
    expect(cleared.formatVersion).toBe('1.0')
    expect(cleared.profile.mods).toBeUndefined()
  })

  it('saves a mod whose dependency is missing, and its checks say what to do', async () => {
    const fixture = await cliFixture({ preparedFamily: AGENT_FAMILY })
    await installVersionFile(fixture)
    await fixture.addCollection('modded')
    const { needy } = await jars(fixture)
    const { needy: record } = await importAll(fixture, needy)
    const sha = record?.sha256 ?? ''

    const given = await fixture.mas('environment', 'checks', '--collection', 'modded', '--mod', sha, '--json')
    expect(given.code).toBe(1)
    const checks = ModChecksSchema.parse(JSON.parse(given.stdout))
    expect(checks.launchable).toBe(false)
    expect(checks.checks.map((check) => [check.code, check.subject])).toContainEqual([
      'missing-dependency',
      'missing_lib',
    ])

    const set = await fixture.mas('environment', 'set', '--collection', 'modded', '--mod', sha, '--yes')
    expect(set.code).toBe(0)
    expect(set.stdout).toContain('[missing-dependency]')
    expect(set.stdout).toContain('import missing_lib >=1.0 yourself')
    expect(set.stdout).toContain('a generation is refused until then')

    const text = await fixture.mas('environment', 'checks', '--collection', 'modded')
    expect(text.code).toBe(1)
    expect(text.stdout).toContain('a generation is refused before any launch (1 error')
    expect(text.stdout).toContain('error [missing-dependency]')

    // The generation is refused before any launch, with every check named.
    const preview = await fixture.mas('update', 'preview', '--collection', 'modded', ACCEPT, '--json')
    expect(preview.code).toBe(1)
    const output = UpdatePreviewSchema.parse(JSON.parse(preview.stdout))
    expect(output.collections[0]?.error?.code).toBe('mod-checks')
    expect(preview.stderr).toContain('[mod-checks]')
    expect(preview.stderr).toContain('mas environment checks --collection modded')
    // A sentence and its advice: never ".;" (U6B R wording).
    expect(preview.stderr).not.toContain('.;')
    expect(output.collections[0]?.error?.message).not.toContain('.;')
    expect(fixture.launched).toHaveLength(0)
  })

  it('refuses mods on a version whose agent does not run Fabric Loader, and bad options', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('old', ORNITHE_VERSION)
    await fixture.addCollection('modded')
    const { gems } = await jars(fixture)
    const { gems: record } = await importAll(fixture, gems)
    const sha = record?.sha256 ?? ''
    const before = await collectionBytes(fixture, 'old')

    const refused = await fixture.mas('environment', 'set', '--collection', 'old', '--mod', sha, '--yes')
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('[mods-not-supported]')
    expect(refused.stderr).toContain('--no-mods')
    expect(await collectionBytes(fixture, 'old')).toBe(before)
    expect((await listed(fixture))[0]?.approvedAt).toBeNull()

    const planned = await fixture.mas('environment', 'set', '--collection', 'old', '--mod', sha)
    expect(planned.code).toBe(1)
    expect(planned.stdout).toContain('It would be refused: [mods-not-supported]')

    const both = await fixture.mas('environment', 'set', '--collection', 'modded', '--mod', sha, '--no-mods')
    expect(both.code).toBe(2)
    const unknown = await fixture.mas('environment', 'set', '--collection', 'modded', '--mod', 'abcdef012345', '--yes')
    expect(unknown.code).toBe(1)
    expect(unknown.stderr).toContain('no mod kept starts with abcdef012345')
    const notKept = await fixture.modJar('other', fabric('other'))
    const file = await fixture.mas('environment', 'set', '--collection', 'modded', '--mod', notKept, '--yes')
    expect(file.code).toBe(1)
    expect(file.stderr).toContain('is not kept yet: import it first')
    const twice = await fixture.mas(
      'environment',
      'set',
      '--collection',
      'modded',
      '--mod',
      sha,
      '--mod',
      gems,
      '--yes',
    )
    expect(twice.code).toBe(1)
    expect(twice.stderr).toContain('is given twice')
  })

  it('launches the environment instance with the mods, refuses a mod never approved', async () => {
    const fixture = await cliFixture({ preparedFamily: AGENT_FAMILY })
    await installVersionFile(fixture)
    await fixture.addCollection('modded')
    await fixture.addCollection('waiting')
    const { gems, loader } = await jars(fixture)
    const mods = await importAll(fixture, gems, loader)
    const refs = Object.values(mods)
      .map((mod) => ({ sha256: mod.sha256, name: mod.name }))
      .sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1))

    // Written without the command line's confirmation: never approved (D-225).
    await setCollectionEnvironment(fixture.root, 'waiting', { resourcePacks: [], mods: refs })
    const refused = await fixture.mas('update', 'preview', '--collection', 'waiting', ACCEPT)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('[mod-not-approved]')
    expect(refused.stderr).toContain('mas environment set --collection waiting --yes')
    expect(fixture.launched).toHaveLength(0)

    // `set --yes` without options keeps the environment and approves its mods.
    const approved = await fixture.mas('environment', 'set', '--collection', 'waiting', '--yes')
    expect(approved.code).toBe(0)
    expect(approved.stdout).toContain('approved to run')
    expect(approved.stdout).toContain('Next: nothing to render for it')

    const args = refs.flatMap((ref) => ['--mod', ref.sha256])
    expect((await fixture.mas('environment', 'set', '--collection', 'modded', ...args, '--yes')).code).toBe(0)
    const preview = await fixture.mas('update', 'preview', '--collection', 'modded', ACCEPT, '--json')
    // The game is launched with the mods; the fake agent then announces its own family `fake`, which
    // the workflow refuses after the launch (environmentFixture.ts, FixtureOptions).
    const output = UpdatePreviewSchema.parse(JSON.parse(preview.stdout))
    expect(output.collections[0]?.error?.code).toBe('agent-mismatch')
    expect(preview.stderr).toContain('and 2 Fabric mods')
    expect(fixture.launched[0]?.environment).toEqual({
      id: environmentId([], refs),
      resourcePacks: [],
      mods: refs.map((ref) => ({
        path: path.join(fixture.dataDir, 'environments', 'mods', `${ref.sha256}.jar`),
        sha256: ref.sha256,
      })),
    })

    const instance = `${VERSION}__${AGENT_FAMILY}__${environmentId([], refs)}`
    const logs = path.join(fixture.dataDir, 'instances', instance, 'game', 'logs')
    await mkdir(logs, { recursive: true })
    await writeFile(
      path.join(logs, 'latest.log'),
      '[10:00:00] [main/INFO]: Loading Minecraft 1.21.4 with Fabric Loader 0.20.1\n' +
        '[10:00:01] [Render thread/ERROR]: Something failed in gems\n',
    )
    const diagnostics = await fixture.mas('environment', 'diagnostics', '--collection', 'modded', '--json')
    expect(diagnostics.code).toBe(0)
    const report = EnvironmentDiagnosticsSchema.parse(JSON.parse(diagnostics.stdout))
    expect(report.logFolder).not.toBeNull()
    for (const ref of refs) expect(report.text).toContain(ref.sha256)
    expect(report.text).toContain('Something failed in gems')
    expect(report.text).not.toContain(fixture.parent)
    const plain = await fixture.mas('environment', 'diagnostics', '--collection', 'modded')
    expect(plain.code).toBe(0)
    expect(plain.stdout).toBe(report.text.endsWith('\n') ? report.text : `${report.text}\n`)
    expect(plain.stderr).toContain("The game's logs:")
  })
})

describe('collections without mods, as before', () => {
  it('prints no mod line and writes the same bytes as U6A', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('plain')
    await fixture.addCollection('packed')
    const shown = await fixture.mas('environment', 'show', '--collection', 'plain')
    expect(shown.code).toBe(0)
    expect(shown.stdout).not.toContain('Fabric')
    expect(shown.stdout).not.toContain('mod-')
    const collection = await fixture.mas('collection', 'show', 'plain')
    expect(collection.stdout).not.toContain('Mods')

    const folder = await fixture.packFolder('Shiny', PACK_FORMAT, { 'assets/minecraft/textures/item/diamond.png': 'x' })
    const pack = (await fixture.mas('packs', 'import', folder, '--json')).stdout
    const sha = (JSON.parse(pack) as { pack: { sha256: string } }).pack.sha256
    const set = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', sha, '--yes')
    expect(set.code).toBe(0)
    expect(set.stdout).toContain('Set the resource packs of packed')
    const manifest = await manifestOf(fixture, 'packed')
    expect(manifest.formatVersion).toBe('1.1')
    expect('mods' in manifest.profile).toBe(false)
    expect(await collectionBytes(fixture, 'packed')).not.toContain('"mods"')

    // A mod kept does not change a vanilla collection's commands, only what show lists as available.
    const { gems } = await jars(fixture)
    await importAll(fixture, gems)
    const preview = await fixture.mas('update', 'preview', '--collection', 'packed', '--collection', 'plain', ACCEPT)
    expect(preview.code).toBe(0)
    expect(fixture.launched[0]?.environment !== undefined && 'mods' in fixture.launched[0].environment).toBe(false)
    expect(fixture.launched[1] !== undefined && 'environment' in fixture.launched[1]).toBe(false)
    // The elements of the integrated images, each with its class (D-226): the game's, in the files.
    expect((await fixture.mas('update', 'accept', '--collection', 'plain', '--all-new')).code).toBe(0)
    expect((await fixture.mas('update', 'integrate', '--collection', 'plain', '--yes')).code).toBe(0)
    const elements = await fixture.mas('environment', 'elements', '--collection', 'plain', '--json')
    expect(elements.code).toBe(0)
    const page = EnvironmentElementsSchema.parse(JSON.parse(elements.stdout))
    expect(page.total).toBeGreaterThan(0)
    expect(page.items.every((item) => item.namespace === 'minecraft' && item.mod === null)).toBe(true)
    const elementsText = await fixture.mas(
      'environment',
      'elements',
      '--collection',
      'plain',
      '--namespace',
      'minecraft',
    )
    expect(elementsText.code).toBe(0)
    expect(elementsText.stdout).toContain('Elements of plain in the namespace minecraft by origin')
    expect((await fixture.mas('environment', 'elements', '--collection', 'plain', '--origin', 'drawn')).code).toBe(2)
    const none = await fixture.mas('environment', 'elements', '--collection', 'packed', '--namespace', 'gems')
    expect(none.code).toBe(0)
    expect(none.stdout).toContain('No element of packed in the namespace gems')

    const checks = await fixture.mas('environment', 'checks', '--collection', 'plain')
    expect(checks.code).toBe(0)
    expect(checks.stdout).toContain('No mod to check')
  })
})

describe('pure pieces', () => {
  it('reads --mod and --no-mods', () => {
    expect(modItems(undefined, false, '/w')).toBeUndefined()
    expect(modItems([], true, '/w')).toEqual([])
    expect(modItems(['mod-ABCDEF0123'], false, '/w')).toEqual([
      { digits: 'abcdef0123', file: null, given: 'mod-ABCDEF0123' },
    ])
    expect(modItems(['gems.jar'], false, '/w')?.[0]?.file).toBe(path.resolve('/w', 'gems.jar'))
    expect(() => modItems(['abc'], true, '/w')).toThrow(UsageError)
    expect(() => modItems([' '], false, '/w')).toThrow(UsageError)
  })
})
