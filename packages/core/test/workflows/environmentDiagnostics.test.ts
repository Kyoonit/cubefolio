// "Copy diagnostics" (wave U6B, D-227): the plain text of a collection's environment, its sections,
// the checks in their sentences, the game log's tail given by the caller; the data folder written
// `<data>` and the home `~` (both separators, the case of a Windows path ignored), nothing of the
// user's absolute paths left; the text bounded to the contract's limit.
import { EnvironmentDiagnosticsSchema } from '@mas/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  anonymizePaths,
  DIAGNOSTICS_LOG_MAX_CHARS,
  DIAGNOSTICS_MAX_CHARS,
  describeModCheck,
  type EnvironmentAccess,
  environmentDiagnostics,
  setEnvironment,
} from '../../src/index.ts'
import { tempLibrary } from '../library/libraryFixture.ts'
import { IMAGES, integrated, type PackSet, packSet, refOf } from './environmentFixture.ts'
import { MOD_GAME, type ModSet, modRefOf, modSet } from './modWorkflowFixture.ts'

let packs: PackSet
let mods: ModSet
let root: string

const HOME = 'C:\\Users\\Jane Doe'
const DATA = 'C:\\Users\\Jane Doe\\AppData\\Local\\Cubefolio'
const LOG_FOLDER = `${DATA}\\instances\\1.21.4__fabric__env-0123456789ab\\logs`

beforeAll(async () => {
  packs = await packSet()
  mods = await modSet()
  root = await tempLibrary()
  await integrated(root, {
    id: 'modded',
    name: 'Modded',
    elements: [{ key: 'inventory/minecraft:stone', path: 'blocks/stone.png', image: IMAGES.stone }],
  })
  await setEnvironment(
    root,
    'modded',
    { resourcePacks: [refOf(packs.soft)], mods: [modRefOf(mods.gems), modRefOf(mods.needs)], confirm: true },
    access(),
  )
}, 60_000)

function access(overrides: Partial<EnvironmentAccess> = {}): EnvironmentAccess {
  return {
    store: packs.store,
    clientJar: packs.jar,
    modStore: mods.store,
    modGame: MOD_GAME,
    instance: () => Promise.resolve({ id: '1.21.4__fabric__env-0123456789ab', bytes: 2048 }),
    logFolder: LOG_FOLDER,
    logTail: () =>
      Promise.resolve(
        [
          '[12:00:00] [main/INFO]: Loading Minecraft 1.21.4 with Fabric Loader 0.20.1',
          `[12:00:01] [main/ERROR]: Could not read C:/Users/jane doe/AppData/Local/Cubefolio/mods/x.jar`,
          `[12:00:02] [main/WARN]: Home is ${HOME}\\.minecraft, not ${HOME}2\\other`,
        ].join('\n'),
      ),
    dataDir: DATA,
    homeDir: HOME,
    ...overrides,
  }
}

describe('the diagnostics of an environment', () => {
  it('gives every section, the checks in their sentences and the log, with the paths anonymized', async () => {
    const result = await environmentDiagnostics(root, { collectionId: 'modded' }, access())
    expect(EnvironmentDiagnosticsSchema.parse(result)).toEqual(result)
    expect(result.logFolder).toBe(LOG_FOLDER)
    const { text } = result
    for (const line of [
      'Collection: Modded (modded), custom, revision 1',
      'Minecraft: 1.21.4',
      'Agent family: fabric-1.21.2-1.21.4',
      'Loader: Fabric Loader 0.20.1',
      'Java: 21',
      'Resource packs (1, top first):',
      `- Soft Light, SHA-256 ${packs.soft.sha256}: compatible (same-format)`,
      'Mods (2):',
      `- U6B Gems (u6b_gems 1.0.0), file u6b-gems-1.0.0.jar`,
      `  SHA-256: ${mods.gems.sha256}`,
      '  depends: minecraft ~1.21.4; fabricloader >=0.16',
      '  recommends: u6b_resource_loader *',
      '  depends: minecraft ~1.21.4; fabricloader >=0.16; u6b_absent_lib >=1.0',
      'Instance: 1.21.4__fabric__env-0123456789ab, 2048 bytes',
      'Logs folder: <data>\\instances\\1.21.4__fabric__env-0123456789ab\\logs',
      '[12:00:01] [main/ERROR]: Could not read <data>/mods/x.jar',
      // The home, not a longer folder that starts like it.
      `[12:00:02] [main/WARN]: Home is ~\\.minecraft, not ${HOME}2\\other`,
    ]) {
      expect(text.split('\n')).toContain(line)
    }
    expect(text).toMatch(
      /^ {2}nested: META-INF\/jars\/u6b-gems-core\.jar: u6b_gems_core 1\.0\.0, SHA-256 [0-9a-f]{64}$/m,
    )
    expect(text).toContain('Checks: a generation is refused (1 error)')
    const view = result.text.split('\n').filter((line) => line.startsWith('- [error] missing-dependency: '))
    expect(view).toHaveLength(1)
    expect(view[0]).toContain('u6b_absent_lib')
    // The sentences are describeModCheck's.
    expect(text).toContain(
      describeModCheck({
        code: 'missing-dependency',
        level: 'error',
        effect: 'no-launch',
        mod: { sha256: mods.needs.sha256, id: 'u6b_needs_absent', name: 'Needs Absent', version: '1.0.0' },
        file: 'needs-absent.jar',
        subject: 'u6b_absent_lib',
        expected: '>=1.0',
        found: null,
      }),
    )
    // No absolute path of the user is left (the "2" folder is someone else's name, kept on purpose).
    expect(text.replaceAll(`${HOME}2`, '')).not.toMatch(/jane doe/i)
    expect(text).not.toContain(root)
  })

  it('says when nothing was launched, and bounds the log and the text', async () => {
    const quiet = await environmentDiagnostics(
      root,
      { collectionId: 'modded' },
      access({ logFolder: null, logTail: undefined, instance: undefined }),
    )
    expect(quiet.logFolder).toBeNull()
    expect(quiet.text).toContain('Instance: never prepared')
    expect(quiet.text).toContain('Logs folder: none (the environment was never launched)')
    expect(quiet.text).toContain('Game log: nothing to show')

    const line = `[12:00:00] [main/ERROR]: ${'x'.repeat(990)}\n`
    const huge = line.repeat(Math.ceil((DIAGNOSTICS_MAX_CHARS * 2) / line.length))
    const long = await environmentDiagnostics(
      root,
      { collectionId: 'modded' },
      access({ logTail: () => Promise.resolve(`FIRST LINE\n${huge}LAST LINE`) }),
    )
    expect(long.text.length).toBeLessThanOrEqual(DIAGNOSTICS_MAX_CHARS)
    expect(long.text).toContain('LAST LINE')
    expect(long.text).not.toContain('FIRST LINE')
    expect(long.text).toMatch(/\(\d+ earlier characters left out\)\n\[12:00:00\]/)
    expect(long.text.length).toBeLessThan(DIAGNOSTICS_LOG_MAX_CHARS + 20_000)
  })
})

describe('anonymized paths', () => {
  it('writes the data folder <data> and the home ~, whatever the separators and the case on Windows', () => {
    const folders = { dataDir: 'C:\\Users\\Ann\\AppData\\Roaming\\Cubefolio\\', homeDir: 'C:\\Users\\Ann' }
    expect(
      anonymizePaths(
        'a C:\\Users\\Ann\\AppData\\Roaming\\Cubefolio\\x b c:/users/ann/AppData/Roaming/Cubefolio/y c C:\\Users\\Ann\\z d C:\\Users\\Anna',
        folders,
      ),
    ).toBe('a <data>\\x b <data>/y c ~\\z d C:\\Users\\Anna')
    // A POSIX home keeps its case; a root alone is never replaced.
    expect(anonymizePaths('/home/ann/x /home/Ann/y', { homeDir: '/home/ann' })).toBe('~/x /home/Ann/y')
    expect(anonymizePaths('/a/b', { homeDir: '/' })).toBe('/a/b')
  })
})
