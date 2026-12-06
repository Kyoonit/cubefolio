// `mas packs` and `mas environment` (wave U6A, D-210, D-216, D-218), and the environment of a collection
// when `mas update preview` prepares its game (D-215, D-217): commands run through `run` on a data
// folder and a library of the test (environmentFixture.ts), every --json output checked against its
// contract schema.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  AssetSourcesViewSchema,
  CollectionManifestSchema,
  EnvironmentOverridesSchema,
  EnvironmentViewSchema,
  PackImportSchema,
  PacksListSchema,
  UpdatePreviewSchema,
  type ResourcePackRecord,
} from '@mas/contracts'
import {
  collectionFolder,
  createCollection,
  dataFolders,
  environmentId,
  openLibrary,
  setCollectionResourcePacks,
  storePaths,
  type ResolvedEnvironment,
} from '@mas/core'
import { buildStoredZip, syntheticClientJarFiles } from '@mas/core/testing'
import { describe, expect, it } from 'vitest'
import {
  cliFixture,
  DIAMOND_TEXTURE,
  PACK_FORMAT,
  testProfile,
  VERSION,
  type CliFixture,
} from './environmentFixture.ts'
import { packItems } from '../src/commands/environment.ts'
import { instanceEnvironmentOf } from '../src/commands/environmentShared.ts'
import { UsageError } from '../src/commands/shared.ts'

const ACCEPT = '--accept-license-ownership'
/** A later release in the tests, whose synthetic jar names a newer resource pack format. */
const NEWER = '1.21.5'
const NEWER_FORMAT = 55

/** The client jar of `version` where the store keeps it (synthetic, its pack format in version.json). */
async function installVersion(fixture: CliFixture, version: string, packFormat: number): Promise<void> {
  const files = syntheticClientJarFiles(version)
  files.set(
    'version.json',
    new Uint8Array(Buffer.from(JSON.stringify({ id: version, pack_version: { resource: packFormat, data: 71 } }))),
  )
  const jar = storePaths(dataFolders(fixture.dataDir).store).clientJar(version)
  await mkdir(path.dirname(jar), { recursive: true })
  await writeFile(jar, buildStoredZip(files))
}

async function manifestOf(fixture: CliFixture, id: string) {
  const dir = collectionFolder(await openLibrary(fixture.root), id)
  return CollectionManifestSchema.parse(JSON.parse(await readFile(path.join(dir, 'collection.json'), 'utf8')))
}

/** Imports `source` and returns its record (the command's --json output). */
async function imported(fixture: CliFixture, source: string): Promise<ResourcePackRecord> {
  const result = await fixture.mas('packs', 'import', source, '--json')
  expect(result.stderr).toBe('')
  expect(result.code).toBe(0)
  return PackImportSchema.parse(JSON.parse(result.stdout)).pack
}

/** A compatible pack (format 46) that replaces the diamond texture, and a pack made for 1.20.5 (34). */
async function twoPacks(fixture: CliFixture) {
  const shiny = await imported(
    fixture,
    await fixture.packFolder('Shiny', PACK_FORMAT, { [DIAMOND_TEXTURE]: 'not really a png' }),
  )
  const old = await imported(fixture, await fixture.packZip('Old pack', 34))
  return { shiny, old }
}

describe('mas packs', () => {
  it('says that no pack is kept yet', async () => {
    const fixture = await cliFixture()
    const text = await fixture.mas('packs', 'list')
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('No resource pack is kept yet')
    const json = await fixture.mas('--json', 'packs', 'list')
    expect(PacksListSchema.parse(JSON.parse(json.stdout))).toEqual({ packs: [] })
  })

  it('imports a folder (found to be one) and a ZIP, once each, and lists them', async () => {
    const fixture = await cliFixture()
    const folder = await fixture.packFolder('Shiny', PACK_FORMAT, { [DIAMOND_TEXTURE]: 'x' })
    const first = await fixture.mas('packs', 'import', folder, '--json')
    expect(first.code).toBe(0)
    const kept = PackImportSchema.parse(JSON.parse(first.stdout))
    expect(kept.alreadyPresent).toBe(false)
    expect(kept.pack.origin).toBe('folder')
    expect(kept.pack.name).toBe('Shiny')

    const again = await fixture.mas('packs', 'import', 'Shiny', '--folder')
    expect(again.code).toBe(0)
    expect(again.stdout).toContain('already kept')
    expect(again.stdout).toContain(kept.pack.sha256)

    const zip = await fixture.packZip('Old pack', 34)
    const text = await fixture.mas('packs', 'import', zip)
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('Kept the resource pack "Old pack"')
    expect(text.stdout).toContain('pack_format 34')

    const list = PacksListSchema.parse(JSON.parse((await fixture.mas('packs', 'list', '--json')).stdout))
    expect(list.packs.map((pack) => pack.name).sort()).toEqual(['Old pack', 'Shiny'])
    const listed = await fixture.mas('packs', 'list')
    expect(listed.stdout).toContain('2 resource packs kept')
    expect(listed.stdout).toContain(kept.pack.sha256)
  })

  it('refuses what is not a pack, with the code and what to do', async () => {
    const fixture = await cliFixture()
    const empty = path.join(fixture.parent, 'sources', 'empty')
    await mkdir(empty, { recursive: true })
    await writeFile(path.join(empty, 'readme.txt'), 'no pack here')
    const noMeta = await fixture.mas('packs', 'import', empty)
    expect(noMeta.code).toBe(1)
    expect(noMeta.stderr).toContain('[no-pack-mcmeta]')

    const zip = await fixture.packZip('Zipped', PACK_FORMAT)
    const notFolder = await fixture.mas('packs', 'import', zip, '--folder')
    expect(notFolder.code).toBe(1)
    expect(notFolder.stderr).toContain('[not-a-folder]')

    const missing = await fixture.mas('packs', 'import', 'nowhere.zip')
    expect(missing.code).toBe(1)
    expect(missing.stderr).toContain('[not-found]')

    const usage = await fixture.mas('packs', 'import')
    expect(usage.code).toBe(2)
  })
})

describe('mas environment', () => {
  it('shows the environment: the version format, the packs kept and their compatibility', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const { shiny, old } = await twoPacks(fixture)
    const json = await fixture.mas('environment', 'show', '--collection', 'packed', '--json')
    expect(json.code).toBe(0)
    const view = EnvironmentViewSchema.parse(JSON.parse(json.stdout))
    expect(view.versionFormat).toEqual({ major: PACK_FORMAT, minor: 0 })
    expect(view.packs).toEqual([])
    expect(view.locked).toBeNull()
    expect(view.instance).toBeNull()
    const verdicts = Object.fromEntries(view.available.map((item) => [item.record.sha256, item.compatibility?.verdict]))
    expect(verdicts).toEqual({ [shiny.sha256]: 'compatible', [old.sha256]: 'partial' })

    const text = await fixture.mas('environment', 'show', '--collection', 'packed')
    expect(text.code).toBe(0)
    expect(text.stdout).toContain('none: the game alone')
    expect(text.stdout).toContain('partial')
    expect(text.stdout).toContain(old.sha256.slice(0, 12))
  })

  it('says what would change without --yes, then sets the packs with it', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const { shiny, old } = await twoPacks(fixture)
    const packs = `${shiny.sha256.slice(0, 12)},pack-${old.sha256.slice(0, 12)}:accept`

    const asked = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', packs)
    expect(asked.code).toBe(1)
    expect(asked.stdout).toContain('Would set the resource packs of packed')
    expect(asked.stdout).toContain('2 added, 0 removed, 0 moved')
    expect(asked.stdout).toContain('renders every element again')
    expect(asked.stderr).toContain('nothing was changed')
    expect((await manifestOf(fixture, 'packed')).profile.resourcePacks).toEqual([])

    const done = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', packs, '--yes', '--json')
    expect(done.stderr).toBe('')
    expect(done.code).toBe(0)
    const view = EnvironmentViewSchema.parse(JSON.parse(done.stdout))
    expect(view.packs.map((pack) => [pack.ref.name, pack.ref.allowIncompatible, pack.compatibility?.verdict])).toEqual([
      ['Shiny', false, 'compatible'],
      ['Old pack', true, 'partial'],
    ])
    const manifest = await manifestOf(fixture, 'packed')
    expect(manifest.formatVersion).toBe('1.1')
    expect(manifest.profile.resourcePacks.map((ref) => ref.sha256)).toEqual([shiny.sha256, old.sha256])

    const same = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', packs)
    expect(same.code).toBe(0)
    expect(same.stdout).toContain('Nothing to change')

    const dropped = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', 'none', '--yes')
    expect(dropped.code).toBe(0)
    expect(dropped.stdout).toContain('none: the game alone')
    expect((await manifestOf(fixture, 'packed')).formatVersion).toBe('1.0')
  })

  it('refuses a pack made for another version until it is accepted, and names unknown packs', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const { old } = await twoPacks(fixture)
    const refused = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', old.sha256, '--yes')
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('[pack-not-accepted]')
    expect(refused.stderr).toContain(':accept')
    expect((await manifestOf(fixture, 'packed')).profile.resourcePacks).toEqual([])

    const unknown = await fixture.mas(
      'environment',
      'set',
      '--collection',
      'packed',
      '--packs',
      'abcdef012345',
      '--yes',
    )
    expect(unknown.code).toBe(1)
    expect(unknown.stderr).toContain('no pack kept starts with abcdef012345')

    const malformed = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', 'shiny', '--yes')
    expect(malformed.code).toBe(2)
    const empty = await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', 'a,,b', '--yes')
    expect(empty.code).toBe(2)
  })

  it('names the instance of the environment and its disk use', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const { shiny } = await twoPacks(fixture)
    await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', shiny.sha256, '--yes')
    const id = `1.21.4__fake__${environmentId([{ sha256: shiny.sha256, name: 'Shiny', allowIncompatible: false }])}`
    await mkdir(path.join(fixture.dataDir, 'instances', id, 'game'), { recursive: true })
    await writeFile(path.join(fixture.dataDir, 'instances', id, 'game', 'options.txt'), '0123456789')
    const view = EnvironmentViewSchema.parse(
      JSON.parse((await fixture.mas('environment', 'show', '--collection', 'packed', '--json')).stdout),
    )
    expect(view.instance).toEqual({ id, bytes: 10 })
  })
})

describe('pure pieces', () => {
  it('reads --packs: none or empty, digits with pack- and :accept, refuses the rest', () => {
    expect(packItems('none')).toEqual([])
    expect(packItems(' ')).toEqual([])
    expect(packItems('ABCDEF0123, pack-0123456789ab:accept')).toEqual([
      { digits: 'abcdef0123', accept: false, given: 'ABCDEF0123' },
      { digits: '0123456789ab', accept: true, given: 'pack-0123456789ab:accept' },
    ])
    expect(() => packItems('abc')).toThrow(UsageError)
    expect(() => packItems('0123456789:yes')).toThrow(UsageError)
    expect(() => packItems(`${'a'.repeat(65)}`)).toThrow(UsageError)
  })

  it('asks the game to accept a pack only when the version itself calls it partial (lot C)', () => {
    const compatibility = (verdict: 'compatible' | 'partial') => ({
      verdict,
      reason: verdict === 'compatible' ? ('same-format' as const) : ('older-format' as const),
      versionFormat: { major: PACK_FORMAT, minor: 0 },
      packFormats: null,
    })
    const pack = (sha: string, verdict: 'compatible' | 'partial') =>
      ({
        ref: { sha256: sha.repeat(64), name: sha, allowIncompatible: true },
        record: { sha256: sha.repeat(64) },
        zipPath: `${sha}.zip`,
        compatibility: compatibility(verdict),
        sourceId: `pack-${sha.repeat(12)}`,
      }) as unknown as ResolvedEnvironment['packs'][number]
    const environment = {
      id: 'env-0123456789ab',
      version: '1.21.4',
      packs: [pack('a', 'compatible'), pack('b', 'partial')],
    }
    expect(instanceEnvironmentOf(environment).resourcePacks.map((item) => item.acceptIncompatible)).toEqual([
      false,
      true,
    ])
  })
})

describe('mas update preview with an environment', () => {
  it('launches the environment instance with its packs, and the game alone without packs', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    await fixture.addCollection('plain')
    const { shiny, old } = await twoPacks(fixture)
    const set = await fixture.mas(
      'environment',
      'set',
      '--collection',
      'packed',
      '--packs',
      `${shiny.sha256}, ${old.sha256}:accept`,
      '--yes',
    )
    expect(set.code).toBe(0)

    const preview = await fixture.mas(
      'update',
      'preview',
      '--collection',
      'packed',
      '--collection',
      'plain',
      ACCEPT,
      '--json',
    )
    const output = UpdatePreviewSchema.parse(JSON.parse(preview.stdout))
    expect(output.collections.map((item) => [item.collectionId, item.status, item.error])).toEqual([
      ['packed', 'done', null],
      ['plain', 'done', null],
    ])
    expect(preview.code).toBe(0)
    expect(fixture.launched).toHaveLength(2)
    const [packed, plain] = fixture.launched
    const refs = [
      { sha256: shiny.sha256, name: 'Shiny', allowIncompatible: false },
      { sha256: old.sha256, name: 'Old pack', allowIncompatible: true },
    ]
    expect(packed?.environment).toEqual({
      id: environmentId(refs),
      resourcePacks: [
        {
          path: path.join(fixture.dataDir, 'environments', 'packs', `${shiny.sha256}.zip`),
          sha256: shiny.sha256,
          acceptIncompatible: false,
        },
        {
          path: path.join(fixture.dataDir, 'environments', 'packs', `${old.sha256}.zip`),
          sha256: old.sha256,
          acceptIncompatible: true,
        },
      ],
    })
    expect(plain !== undefined && 'environment' in plain).toBe(false)

    // Integrated, the images name their sources: the overrides and the conflict view read them.
    expect((await fixture.mas('update', 'accept', '--collection', 'packed', '--all-new')).code).toBe(0)
    expect((await fixture.mas('update', 'integrate', '--collection', 'packed', '--yes')).code).toBe(0)
    const overrides = EnvironmentOverridesSchema.parse(
      JSON.parse((await fixture.mas('environment', 'overrides', '--collection', 'packed', '--json')).stdout),
    )
    expect(overrides.items.map((item) => [item.key, item.winner])).toEqual([
      ['inventory/minecraft:diamond', `pack-${shiny.sha256.slice(0, 12)}`],
    ])
    const asset = AssetSourcesViewSchema.parse(
      JSON.parse(
        (
          await fixture.mas(
            'environment',
            'asset',
            '--collection',
            'packed',
            '--key',
            'inventory/minecraft:diamond',
            '--json',
          )
        ).stdout,
      ),
    )
    expect(asset.files.find((file) => file.path === DIAMOND_TEXTURE)?.providers).toEqual([
      `pack-${shiny.sha256.slice(0, 12)}`,
      'minecraft',
    ])
    const text = await fixture.mas(
      'environment',
      'asset',
      '--collection',
      'packed',
      '--key',
      'inventory/minecraft:diamond',
    )
    expect(text.code).toBe(0)
    expect(text.stdout).toMatch(new RegExp(`winner +pack-${shiny.sha256.slice(0, 12)} \\(Shiny\\)`))
    const shown = await fixture.mas('environment', 'show', '--collection', 'packed')
    expect(shown.stdout).toContain('Shiny, Old pack, then Minecraft 1.21.4')
  })

  it('refuses a collection whose pack is no longer kept, before any game is launched', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const gone = 'ab'.repeat(32)
    await setCollectionResourcePacks(fixture.root, 'packed', [{ sha256: gone, name: 'Gone', allowIncompatible: false }])
    const preview = await fixture.mas('update', 'preview', '--collection', 'packed', ACCEPT, '--json')
    expect(preview.code).toBe(1)
    const output = UpdatePreviewSchema.parse(JSON.parse(preview.stdout))
    expect(output.collections[0]?.error?.code).toBe('pack-missing')
    expect(output.collections[0]?.error?.name).toBe('EnvironmentError')
    expect(preview.stderr).toContain('[pack-missing]')
    expect(preview.stderr).toContain('mas packs import')
    expect(fixture.launched).toHaveLength(0)
  })

  // D-216: an acceptance is a standing permission. A pack made for 1.21.4 is partial for a newer
  // release; accepted ahead (on 1.21.4, where it is compatible), the update to that release renders
  // with it; not accepted, the update names the pack, the version and the command that accepts it.
  it('renders an update to a version that calls a pack partial only once it is accepted, ahead', async () => {
    const fixture = await cliFixture()
    await createCollection(fixture.root, {
      id: 'cur',
      name: 'cur',
      kind: 'current',
      minecraftVersion: VERSION,
      profile: testProfile(),
    })
    await installVersion(fixture, NEWER, NEWER_FORMAT)
    const { shiny } = await twoPacks(fixture)
    const short = shiny.sha256.slice(0, 12)

    const accepted = await fixture.mas(
      'environment',
      'set',
      '--collection',
      'cur',
      '--packs',
      `${short}:accept`,
      '--yes',
    )
    expect(accepted.code).toBe(0)
    expect((await manifestOf(fixture, 'cur')).profile.resourcePacks).toEqual([
      { sha256: shiny.sha256, name: 'Shiny', allowIncompatible: true },
    ])
    const view = EnvironmentViewSchema.parse(
      JSON.parse((await fixture.mas('environment', 'show', '--collection', 'cur', '--json')).stdout),
    )
    expect(view.packs[0]?.compatibility?.verdict).toBe('compatible')

    // Only the acceptance changes: same packs, same order, so nothing is rendered again for it.
    const asked = await fixture.mas('environment', 'set', '--collection', 'cur', '--packs', short)
    expect(asked.code).toBe(1)
    expect(asked.stdout).not.toContain('renders every element again')
    expect(asked.stdout).toContain('the images stay as they are')
    const dropped = await fixture.mas('environment', 'set', '--collection', 'cur', '--packs', short, '--yes')
    expect(dropped.code).toBe(0)
    expect(dropped.stdout).not.toContain('renders every element again')

    const refused = await fixture.mas('update', 'preview', '--collection', 'cur', '--version', NEWER, ACCEPT)
    expect(refused.code).toBe(1)
    expect(refused.stderr).toContain('[pack-not-accepted]')
    expect(refused.stderr).toContain('Shiny')
    expect(refused.stderr).toContain(NEWER)
    expect(refused.stderr).toContain(`mas environment set --collection cur --packs ${short}:accept --yes`)
    expect(fixture.launched).toHaveLength(0)

    expect(
      (await fixture.mas('environment', 'set', '--collection', 'cur', '--packs', `${short}:accept`, '--yes')).code,
    ).toBe(0)
    const preview = await fixture.mas('update', 'preview', '--collection', 'cur', '--version', NEWER, ACCEPT, '--json')
    const output = UpdatePreviewSchema.parse(JSON.parse(preview.stdout))
    expect(output.collections.map((item) => [item.collectionId, item.status, item.error])).toEqual([
      ['cur', 'done', null],
    ])
    // The game of the newer version asks for it, so it is listed as accepted there (lot C).
    expect(fixture.launched[0]?.environment?.resourcePacks.map((pack) => pack.acceptIncompatible)).toEqual([true])
  })

  it('refuses a pack whose filter cannot be read, naming the pack, before any game is launched', async () => {
    const fixture = await cliFixture()
    await fixture.addCollection('packed')
    const folder = await fixture.packFolder('Filtered', PACK_FORMAT)
    await writeFile(
      path.join(folder, 'pack.mcmeta'),
      JSON.stringify({
        pack: { pack_format: PACK_FORMAT, description: 'A filter Java reads and JavaScript does not' },
        filter: { block: [{ path: 'a++' }] },
      }),
    )
    const pack = await imported(fixture, folder)
    expect(
      (await fixture.mas('environment', 'set', '--collection', 'packed', '--packs', pack.sha256, '--yes')).code,
    ).toBe(0)
    const preview = await fixture.mas('update', 'preview', '--collection', 'packed', ACCEPT)
    expect(preview.code).toBe(1)
    expect(preview.stderr).toContain('[pack-unreadable]')
    expect(preview.stderr).toContain('Filtered')
    expect(fixture.launched).toHaveLength(0)
  })
})
