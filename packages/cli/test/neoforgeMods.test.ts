// NeoForge mods in the command line (wave U6C, D-228 to D-234): `mas mods`, `mas environment`,
// `mas collection show` and `mas update preview` on a collection whose mods are NeoForge mods. Commands run
// through `run` on the data folder and library of environmentFixture.ts; the mod jars are written by the
// test (a neoforge.mods.toml and a class header, nothing from a real mod nor the game, I-4); every --json
// output is checked against its contract schema.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  CollectionManifestSchema,
  EnvironmentDiagnosticsSchema,
  EnvironmentViewSchema,
  ModChecksSchema,
  ModImportSchema,
  ModsListSchema,
  UpdatePreviewSchema,
  modIdOf,
  type ModRecord,
} from '@mas/contracts'
import { collectionFolder, dataFolders, environmentId, openLibrary, storePaths, type SessionLauncher } from '@mas/core'
import { createFakeGame, type FakeGameProcess } from '@mas/core/testing'
import { describe, expect, it } from 'vitest'
import {
  AGENT_FAMILY,
  cliFixture,
  JAVA_MAJOR,
  LOADER_VERSION,
  NEOFORGE_AGENT_FILE,
  NEOFORGE_FAMILY,
  NEOFORGE_VERSION,
  VERSION,
  type CliFixture,
  type FixtureOptions,
} from './environmentFixture.ts'
import { neoforgeOffersText } from '../src/commands/versions.ts'
import { versionRangeText } from '../src/commands/mods.ts'
import { preparedModOrder } from '../src/commands/gameAccess.ts'

const ACCEPT = '--accept-license-ownership'
/** A class file header of Java 21 (major 65): what classVersion reads. */
const CLASS_21 = new Uint8Array([0xca, 0xfe, 0xba, 0xbe, 0, 0, 0, 65])
const TOML = 'META-INF/neoforge.mods.toml'

/** A neoforge.mods.toml of one mod, with its required dependencies (id and Maven range). */
function toml(modId: string, version: string, depends: Readonly<Record<string, string>> = {}): string {
  const lines = ['modLoader = "javafml"', 'loaderVersion = "[1,)"', 'license = "MIT"']
  lines.push('[[mods]]', `modId = "${modId}"`, `version = "${version}"`, `displayName = "NF ${modId}"`)
  for (const [id, range] of Object.entries(depends)) {
    lines.push(`[[dependencies.${modId}]]`, `modId = "${id}"`, 'type = "required"', `versionRange = "${range}"`)
  }
  return `${lines.join('\n')}\n`
}

async function jars(fixture: CliFixture) {
  return {
    gems: await fixture.modJar('nf-gems', null, {
      [TOML]: toml('u6c_gems', '1.2.3', { minecraft: '[1.21.4,1.21.5)' }),
      'x/G.class': CLASS_21,
      'assets/u6c_gems/textures/item/ruby.png': 'not really a png',
    }),
    needy: await fixture.modJar('nf-needy', null, {
      [TOML]: toml('u6c_needy', '1.0.0', { missing_lib: '[1.0,)' }),
      'x/N.class': CLASS_21,
    }),
    fabric: await fixture.modJar(
      'fabric-gems',
      { schemaVersion: 1, id: 'gems', version: '1.0.0', name: 'Gems', environment: '*' },
      { 'x/F.class': CLASS_21 },
    ),
    dual: await fixture.modJar(
      'dual',
      { schemaVersion: 1, id: 'dual', version: '1.0.0' },
      { [TOML]: toml('dual', '1.0.0') },
    ),
    forge: await fixture.modJar('forgey', null, {
      'META-INF/mods.toml':
        'modLoader="javafml"\nloaderVersion="[47,)"\nlicense="MIT"\n[[mods]]\nmodId="forgey"\nversion="1.0"\n',
    }),
  }
}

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
  return Object.fromEntries(output.imported.map(({ mod }) => [modIdOf(mod), mod]))
}

async function collectionBytes(fixture: CliFixture, id: string): Promise<string> {
  return readFile(path.join(collectionFolder(await openLibrary(fixture.root), id), 'collection.json'), 'utf8')
}

async function manifestOf(fixture: CliFixture, id: string) {
  return CollectionManifestSchema.parse(JSON.parse(await collectionBytes(fixture, id)))
}

/** A data folder whose VERSION has a NeoForge agent, a NeoForge collection `nf` set with the gems mod. */
async function neoforgeCollection(options: FixtureOptions = {}) {
  const fixture = await cliFixture({ neoforge: true, preparedFamily: AGENT_FAMILY, ...options })
  await installVersionFile(fixture)
  await fixture.addCollection('nf')
  const files = await jars(fixture)
  const mods = await importAll(fixture, files.gems, files.fabric)
  const gems = mods['u6c_gems'] as ModRecord
  const set = await fixture.mas('environment', 'set', '--collection', 'nf', '--mod', gems.sha256, '--yes')
  expect(set.code).toBe(0)
  return { fixture, files, gems, fabricMod: mods['gems'] as ModRecord }
}

describe('mas mods with NeoForge mods', () => {
  it('keeps a NeoForge jar with its loader, refuses a jar of two loaders and a Forge mod', async () => {
    const fixture = await cliFixture()
    const { gems, dual, forge } = await jars(fixture)
    const json = await fixture.mas('mods', 'import', gems, dual, forge, '--json')
    expect(json.code).toBe(1)
    const output = ModImportSchema.parse(JSON.parse(json.stdout))
    const record = output.imported[0]?.mod
    expect(record?.loader).toBe('neoforge')
    expect(record?.formatVersion).toBe('1.1')
    expect(output.refused.map((refusal) => [path.basename(refusal.file), refusal.code])).toEqual([
      ['dual.jar', 'several-loaders'],
      ['forgey.jar', 'loader-not-supported'],
    ])
    expect(json.stderr).toContain('[several-loaders]')
    expect(json.stderr).toContain('ask its author for the jar of one loader')
    expect(json.stderr).toContain('Forge is not supported')
    expect(json.stderr).toContain('use the NeoForge or Fabric build of the mod')

    const text = await fixture.mas('mods', 'list')
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('1 NeoForge mod kept')
    const lines = text.stdout.split('\n').map((line) => line.trim().replace(/\s+/g, ' '))
    expect(lines).toContain('loader NeoForge (neoforge.mods.toml, javafml [1,), license MIT)')
    expect(lines).toContain('mod u6c_gems 1.2.3')
    expect(lines).toContain('depends minecraft [1.21.4,1.21.5) (required)')
    expect((await fixture.mas('mods', 'list', '--json')).code).toBe(0)
    expect(ModsListSchema.parse(JSON.parse((await fixture.mas('mods', 'list', '--json')).stdout)).mods).toHaveLength(1)
  })

  it('lists Fabric and NeoForge mods together, each with its loader', async () => {
    const fixture = await cliFixture()
    const { gems, fabric } = await jars(fixture)
    await importAll(fixture, gems, fabric)
    const text = await fixture.mas('mods', 'list')
    expect(text.stdout).toContain('2 mods (1 Fabric, 1 NeoForge) kept')
    const lines = text.stdout.split('\n').map((line) => line.trim().replace(/\s+/g, ' '))
    expect(lines).toContain('loader Fabric (fabric.mod.json)')
  })
})

describe('mas environment with NeoForge mods', () => {
  it('sets NeoForge mods, writes collection.json 1.3, and says which loader the collection launches', async () => {
    const fixture = await cliFixture({ neoforge: true })
    await installVersionFile(fixture)
    await fixture.addCollection('nf')
    const { gems } = await jars(fixture)
    const { u6c_gems: record } = await importAll(fixture, gems)
    const sha = record?.sha256 ?? ''

    const asked = await fixture.mas('environment', 'set', '--collection', 'nf', '--mod', sha)
    expect(asked.code).toBe(1)
    expect(asked.stdout).toContain('Would set the NeoForge mods of nf')
    expect(asked.stdout).toContain('NeoForge orders them')
    expect(asked.stdout).toContain('A NeoForge mod runs its own code')
    expect(asked.stdout).toContain('Checks of the mods: no problem found')

    const done = await fixture.mas('environment', 'set', '--collection', 'nf', '--mod', sha, '--yes', '--json')
    expect(done.code).toBe(0)
    const view = EnvironmentViewSchema.parse(JSON.parse(done.stdout))
    expect(view.modSupport).toEqual({
      supported: true,
      family: NEOFORGE_FAMILY,
      loader: { kind: 'neoforge', version: NEOFORGE_VERSION },
      java: JAVA_MAJOR,
      modLoader: 'neoforge',
      loaders: [
        { kind: 'fabric', family: AGENT_FAMILY, version: LOADER_VERSION },
        { kind: 'neoforge', family: NEOFORGE_FAMILY, version: NEOFORGE_VERSION },
      ],
    })
    const manifest = await manifestOf(fixture, 'nf')
    expect(manifest.formatVersion).toBe('1.3')
    expect(manifest.profile.modLoader).toBe('neoforge')

    const shown = await fixture.mas('environment', 'show', '--collection', 'nf')
    expect(shown.code).toBe(0)
    expect(shown.stdout).toContain(`NeoForge mods: NeoForge ${NEOFORGE_VERSION}, family ${NEOFORGE_FAMILY}, Java 21`)
    expect(shown.stdout).toContain(
      `Mod loaders of ${VERSION}: Fabric Loader ${LOADER_VERSION} (${AGENT_FAMILY}), NeoForge ${NEOFORGE_VERSION} (${NEOFORGE_FAMILY})`,
    )
    expect(shown.stdout).toContain('Mods of the collection (a set; NeoForge orders them)')
    expect(shown.stdout).toContain(`NF u6c_gems  mod-${sha.slice(0, 12)}  u6c_gems 1.2.3`)

    const collection = await fixture.mas('collection', 'show', 'nf')
    expect(collection.stdout).toContain('NeoForge orders them')
  })

  it('refuses Fabric and NeoForge mods together with the wrong-loader sentences, nothing written', async () => {
    const { fixture, gems, fabricMod } = await neoforgeCollection()
    const before = await collectionBytes(fixture, 'nf')
    const args = ['environment', 'set', '--collection', 'nf', '--mod', gems.sha256, '--mod', fabricMod.sha256]
    const planned = await fixture.mas(...args)
    expect(planned.code).toBe(1)
    expect(planned.stdout).toContain('It would be refused: [wrong-loader]')
    expect(planned.stdout).toContain("this collection's mods are NeoForge mods")

    const refused = await fixture.mas(...args, '--yes')
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('[wrong-loader]')
    expect(refused.stderr).toContain('It cannot be loaded with them')
    expect(refused.stderr).toContain('nothing was changed')
    expect(await collectionBytes(fixture, 'nf')).toBe(before)
  })

  it('says a mixed list on a collection without mods mixes the two loaders, blaming neither (U6C R-4)', async () => {
    const fixture = await cliFixture({ neoforge: true })
    await installVersionFile(fixture)
    await fixture.addCollection('mix')
    const files = await jars(fixture)
    const mods = await importAll(fixture, files.gems, files.fabric)
    const before = await collectionBytes(fixture, 'mix')
    const args = ['environment', 'set', '--collection', 'mix', '--mod', mods['u6c_gems']!.sha256]
    args.push('--mod', mods['gems']!.sha256)
    const neutral =
      '[wrong-loader] the list mixes Fabric mods (Gems) and NeoForge mods (NF u6c_gems): the mods of one collection are all Fabric mods or all NeoForge mods; keep the mods of one loader'

    const planned = await fixture.mas(...args)
    expect(planned.code).toBe(1)
    expect(planned.stdout).toContain(`It would be refused: ${neutral}\n`)
    expect(planned.stdout).not.toContain("this collection's mods are")
    expect(planned.stdout).toContain('Would set the mods of mix')

    const refused = await fixture.mas(...args, '--yes')
    expect(refused.code).toBe(1)
    expect(refused.stderr).toBe(`mas environment set: ${neutral}\nmas environment set: nothing was changed\n`)
    expect(await collectionBytes(fixture, 'mix')).toBe(before)
  })

  it('says the first generation renders with the mods below when there are only mods (U6B R-5)', async () => {
    const fixture = await cliFixture({ neoforge: true })
    await installVersionFile(fixture)
    await fixture.addCollection('nf')
    const { u6c_gems: record } = await importAll(fixture, (await jars(fixture)).gems)
    const done = await fixture.mas('environment', 'set', '--collection', 'nf', '--mod', record!.sha256, '--yes')
    expect(done.code).toBe(0)
    expect(done.stdout).toContain('the first generation, with the mods below')
    expect(done.stdout).not.toContain('with the packs below')
  })

  it("checks NeoForge mods with NeoForge's sentences", async () => {
    const { fixture, files } = await neoforgeCollection()
    const { u6c_needy: needy } = await importAll(fixture, files.needy)
    const json = await fixture.mas(
      'environment',
      'checks',
      '--collection',
      'nf',
      '--mod',
      needy?.sha256 ?? '',
      '--json',
    )
    expect(json.code).toBe(1)
    const checks = ModChecksSchema.parse(JSON.parse(json.stdout))
    expect(checks.checks.map((check) => [check.code, check.subject])).toContainEqual([
      'missing-dependency',
      'missing_lib',
    ])
    const text = await fixture.mas('environment', 'checks', '--collection', 'nf', '--mod', needy?.sha256 ?? '')
    expect(text.code).toBe(1)
    expect(text.stdout).toContain('Checks of 1 NeoForge mod given for nf')
    expect(text.stdout).toContain(`NeoForge ${NEOFORGE_VERSION}, family ${NEOFORGE_FAMILY}`)
    expect(text.stdout).toContain('error [missing-dependency]')
    expect(text.stdout).not.toContain('Fabric Loader')
  })

  it('refuses NeoForge mods on a version without a NeoForge agent', async () => {
    const fixture = await cliFixture()
    await installVersionFile(fixture)
    await fixture.addCollection('nf')
    const { gems } = await jars(fixture)
    const { u6c_gems: record } = await importAll(fixture, gems)
    const before = await collectionBytes(fixture, 'nf')
    const planned = await fixture.mas('environment', 'set', '--collection', 'nf', '--mod', record?.sha256 ?? '')
    expect(planned.code).toBe(1)
    expect(planned.stdout).toContain('It would be refused: [mods-not-supported]')
    expect(planned.stdout).toContain('This version has no NeoForge capture agent, so it cannot load NeoForge mods')
    expect(await collectionBytes(fixture, 'nf')).toBe(before)
  })
})

describe('the game of a NeoForge collection', () => {
  it('prepares the version with the NeoForge agent and launches the instance with the NeoForge mods', async () => {
    const { fixture, gems } = await neoforgeCollection()
    await fixture.addCollection('plain')
    const preview = await fixture.mas(
      'update',
      'preview',
      '--collection',
      'nf',
      '--collection',
      'plain',
      ACCEPT,
      '--json',
    )
    UpdatePreviewSchema.parse(JSON.parse(preview.stdout))
    expect(fixture.prepared).toEqual([
      { version: VERSION, loader: 'neoforge' },
      { version: VERSION, loader: undefined },
    ])
    expect(preview.stderr).toContain('Preparing Minecraft 1.21.4 with NeoForge...')
    expect(preview.stderr).toContain('and 1 NeoForge mod (NF u6c_gems')
    const refs = [{ sha256: gems.sha256, name: gems.name }]
    const neoforge = fixture.launched.find((options) => options.agent.entry.family === NEOFORGE_FAMILY)
    expect(neoforge?.environment).toEqual({
      id: environmentId([], refs),
      resourcePacks: [],
      mods: [{ path: path.join(fixture.dataDir, 'environments', 'mods', `${gems.sha256}.jar`), sha256: gems.sha256 }],
    })
    // The vanilla collection of the same version: its own agent, no environment, as before.
    const plain = fixture.launched.find((options) => options.agent.entry.family !== NEOFORGE_FAMILY)
    expect(plain !== undefined && 'environment' in plain).toBe(false)
  })

  it("ends a launch FancyModLoader refuses with FML's sentence and what to fix, never 'run it again'", async () => {
    const sentence = 'Missing or unsupported mandatory dependencies: Mod ID: missing_lib, Requested by: u6c_gems'
    const launcher = (): SessionLauncher => {
      const fake = createFakeGame({ connect: false })
      return {
        async start(launch) {
          const game = (await fake.start(launch)) as FakeGameProcess
          setTimeout(() => game.crash({ kind: 'neoforge-loader', file: null, summary: sentence }), 20)
          return game
        },
      }
    }
    const { fixture } = await neoforgeCollection({ launcher })
    const preview = await fixture.mas('update', 'preview', '--collection', 'nf', ACCEPT)
    expect(preview.code).toBe(1)
    expect(preview.stderr).toContain(`NeoForge refused to start the game: ${sentence}`)
    expect(preview.stderr).toContain('fix the mods of the environment')
    expect(preview.stderr).not.toContain('run the same command again')
  })

  it("puts NeoForge's log lines in the diagnostics", async () => {
    const { fixture, gems } = await neoforgeCollection()
    const instance = `${VERSION}__${NEOFORGE_FAMILY}__${environmentId([], [{ sha256: gems.sha256, name: gems.name }])}`
    const logs = path.join(fixture.dataDir, 'instances', instance, 'game', 'logs')
    await mkdir(logs, { recursive: true })
    await writeFile(
      path.join(logs, 'latest.log'),
      '[10:00:00] [main/INFO]: Nothing to see\n' +
        '[05Dec2026 10:00:01.000] [main/ERROR] [net.neoforged.fml.loading.FMLLoader/]: Failed in u6c_gems\n',
    )
    const json = await fixture.mas('environment', 'diagnostics', '--collection', 'nf', '--json')
    expect(json.code).toBe(0)
    const report = EnvironmentDiagnosticsSchema.parse(JSON.parse(json.stdout))
    expect(report.logFolder).not.toBeNull()
    expect(report.text).toContain('Failed in u6c_gems')
    expect(report.text).toContain(`NeoForge ${NEOFORGE_VERSION}`)
  })
})

describe('pure pieces', () => {
  it('tells an empty range as matching no version, a blank one as any (Maven ranges, review U6C)', () => {
    expect(versionRangeText('')).toBe('no version')
    expect(versionRangeText(' ')).toBe('any version')
    expect(versionRangeText('[1.21,)')).toBe('[1.21,)')
  })

  it("gives the NeoForge agent's mod id and file name for FancyModLoader's order", () => {
    expect(
      preparedModOrder({
        agent: { entry: { family: NEOFORGE_FAMILY }, jarPath: path.join('x', NEOFORGE_AGENT_FILE) },
      }),
    ).toEqual({ agentModId: 'mas_agent', agentFileName: NEOFORGE_AGENT_FILE })
  })

  it('says where NeoForge is offered, or nothing without a NeoForge agent', () => {
    const fabric = { gameVersions: ['1.21.4'], family: AGENT_FAMILY, loader: { kind: 'fabric', version: '0.20.1' } }
    const neoforge = (versions: string[], version: string) => ({
      gameVersions: versions,
      family: NEOFORGE_FAMILY,
      loader: { kind: 'neoforge', version },
    })
    expect(neoforgeOffersText([fabric])).toBe('')
    expect(neoforgeOffersText([fabric, neoforge(['1.21.4'], '21.4.161'), neoforge(['1.21.1'], '21.1.268')])).toBe(
      'NeoForge mods can be rendered on: 1.21.1 (NeoForge 21.1.268), 1.21.4 (NeoForge 21.4.161).\n',
    )
    // A NeoForge agent jar missing or modified (problemOf with neoforge): its version is said unusable.
    expect(
      neoforgeOffersText([neoforge(['1.21.4'], '21.4.161'), neoforge(['1.21.1'], '21.1.268')], new Set(['1.21.4'])),
    ).toBe(
      'NeoForge mods can be rendered on: 1.21.1 (NeoForge 21.1.268), 1.21.4 (NeoForge 21.4.161, agent unusable).\n',
    )
  })
})
