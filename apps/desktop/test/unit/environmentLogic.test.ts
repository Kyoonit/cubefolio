// The rules of the Environment screen (wave U6A, src/renderer/screens/environment/environmentLogic.ts):
// moves of the priority list, what the confirmation says (D-216), why a list cannot be saved, the
// verdict texts of the compatibility badges (D-212), and the history line `environment`.
import {
  type EnvironmentView,
  type HistoryEntry,
  type PackCompatibility,
  type ResourcePackRecord,
} from '@mas/contracts'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { historyText } from '../../src/renderer/screens/collections/historyText.ts'
import { launchEnvironmentLines, modsText } from '../../src/renderer/screens/collections/profileText.ts'
import {
  acceptOption,
  acceptPack,
  addBlock,
  addPack,
  availableOf,
  confirmationOf,
  differenceLine,
  effectiveLock,
  movePack,
  packChanges,
  refsOf,
  removePack,
  sameRefs,
  savedLine,
  saveProblems,
  verdictView,
  versionFormatLine,
} from '../../src/renderer/screens/environment/environmentLogic.ts'

const sha = (digit: string): string => digit.repeat(64)

function record(digit: string, name: string, importedAt = '2026-12-01T10:00:00.000Z'): ResourcePackRecord {
  return {
    format: 'mas.resource-pack',
    formatVersion: '1.0',
    sha256: sha(digit),
    name,
    origin: 'zip',
    importedAt,
    bytes: 1000,
    files: 10,
    metadata: { description: '', packFormat: 34, supportedFormats: null, formatRange: null, overlays: [], filter: [] },
  }
}

const COMPATIBLE: PackCompatibility = {
  verdict: 'compatible',
  reason: 'same-format',
  versionFormat: { major: 34, minor: 0 },
  packFormats: { min: { major: 34, minor: 0 }, max: { major: 34, minor: 0 } },
}
const PARTIAL: PackCompatibility = {
  verdict: 'partial',
  reason: 'older-format',
  versionFormat: { major: 34, minor: 0 },
  packFormats: { min: { major: 15, minor: 0 }, max: { major: 22, minor: 0 } },
}
const INCOMPATIBLE: PackCompatibility = {
  verdict: 'incompatible',
  reason: 'no-format',
  versionFormat: { major: 34, minor: 0 },
  packFormats: null,
}

type Pack = EnvironmentView['packs'][number]

const pack = (
  digit: string,
  name: string,
  compatibility: PackCompatibility | null = COMPATIBLE,
  allow = false,
): Pack => ({
  ref: { sha256: sha(digit), name, allowIncompatible: allow },
  record: record(digit, name),
  compatibility,
})

const A = pack('a', 'Alpha')
const B = pack('b', 'Bravo')
const C = pack('c', 'Charlie')

function view(patch: Partial<EnvironmentView> = {}): EnvironmentView {
  return {
    collectionId: 'crisp',
    name: 'Crisp',
    kind: 'custom',
    minecraftVersion: '1.21.1',
    revision: 2,
    versionFormat: { major: 34, minor: 0 },
    packLimit: null,
    packs: [A, B, C],
    available: [],
    locked: null,
    renderedWith: null,
    changedSinceRender: false,
    rendering: {
      render: {
        size: 256,
        supersample: 1,
        glint: 'frozen',
        entityScale: 'fit',
        cameras: ['default'],
        paddingPercent: 0,
      },
      sizes: null,
    },
    instance: null,
    conflicts: null,
    modSupport: {
      supported: true,
      family: 'fabric-1.20.5-1.21.1',
      loader: { kind: 'fabric', version: '0.20.1' },
      java: 21,
      modLoader: 'fabric',
      loaders: [{ kind: 'fabric', family: 'fabric-1.20.5-1.21.1', version: '0.20.1' }],
    },
    mods: [],
    availableMods: [],
    modChecks: { launchable: true, checks: [] },
    ...patch,
  }
}

const names = (packs: readonly Pack[]): string[] => packs.map((item) => item.ref.name)

describe('the priority list', () => {
  it('moves a pack up and down by one place, and stays put at either end', () => {
    expect(names(movePack([A, B, C], 1, -1))).toEqual(['Bravo', 'Alpha', 'Charlie'])
    expect(names(movePack([A, B, C], 1, 1))).toEqual(['Alpha', 'Charlie', 'Bravo'])
    const list = [A, B, C]
    expect(movePack(list, 0, -1)).toBe(list)
    expect(movePack(list, 2, 1)).toBe(list)
  })

  it('removes a pack, adds one at the top (as Minecraft does), and accepts a partial pack', () => {
    expect(names(removePack([A, B, C], sha('b')))).toEqual(['Alpha', 'Charlie'])
    const added = addPack([A], { record: record('d', 'Delta'), compatibility: PARTIAL })
    expect(names(added)).toEqual(['Delta', 'Alpha'])
    expect(added[0]?.ref.allowIncompatible).toBe(false)
    const accepted = acceptPack(added, sha('d'), true)
    expect(accepted[0]?.ref.allowIncompatible).toBe(true)
    expect(accepted[1]).toBe(A)
  })

  it('compares two lists by identity, order and acceptance', () => {
    expect(sameRefs(refsOf([A, B]), refsOf([A, B]))).toBe(true)
    expect(sameRefs(refsOf([A, B]), refsOf([B, A]))).toBe(false)
    expect(sameRefs(refsOf([A]), refsOf([pack('a', 'Alpha', COMPATIBLE, true)]))).toBe(false)
  })

  it('offers the packs kept that the list does not hold, newest first, removed ones included', () => {
    const D = { record: record('d', 'Delta', '2026-12-03T10:00:00.000Z'), compatibility: COMPATIBLE }
    const offered = availableOf(view({ available: [D] }), [A, C])
    expect(offered.map((item) => item.record.name)).toEqual(['Delta', 'Bravo'])
  })
})

describe('what changes', () => {
  it('names the packs added (with their place), removed, moved and accepted', () => {
    const D = pack('d', 'Delta', PARTIAL, true)
    const changes = packChanges(refsOf([A, B, C]), refsOf([D, B, C]))
    expect(changes.added).toEqual([{ ref: D.ref, position: 1 }])
    expect(changes.removed.map((ref) => ref.name)).toEqual(['Alpha'])
    expect(changes.moved).toEqual([])
    expect(changes.accepted.map((ref) => ref.name)).toEqual(['Delta'])
  })

  it('counts as moved only the packs whose order against the others changed', () => {
    const changes = packChanges(refsOf([A, B, C]), refsOf([B, C, A]))
    expect(changes.moved.map((move) => [move.ref.name, move.from, move.to])).toEqual([['Alpha', 1, 3]])
    expect(packChanges(refsOf([A, B]), refsOf([B, A])).moved).toHaveLength(1)
    expect(packChanges(refsOf([A, B, C]), refsOf([B, C])).moved).toEqual([])
  })

  it('names a pack no longer accepted', () => {
    const saved = refsOf([pack('a', 'Alpha', PARTIAL, true)])
    const changes = packChanges(saved, refsOf([pack('a', 'Alpha', PARTIAL, false)]))
    expect(changes.unaccepted.map((ref) => ref.name)).toEqual(['Alpha'])
    expect(changes.accepted).toEqual([])
  })
})

describe('the confirmation (I-6, D-216)', () => {
  it('says what changes, that nothing is rendered now, and that the next update renders everything again', () => {
    const D = pack('d', 'Delta', PARTIAL, true)
    const confirmation = confirmationOf(view(), [D, C, B])
    expect(confirmation.title).toEqual({ key: 'confirm.title', values: { name: 'Crisp' } })
    const affects = confirmation.affects.map((line) => line.key)
    expect(affects).toEqual([
      'confirm.added',
      'confirm.removed',
      'confirm.moved',
      'confirm.accepted',
      'confirm.file',
      'confirm.rerender',
    ])
    expect(confirmation.affects[0]?.values).toEqual({ name: 'Delta', position: 1 })
    expect(confirmation.untouched.map((line) => line.key)).toEqual([
      'confirm.untouched.images',
      'confirm.untouched.packs',
      'confirm.untouched.minecraft',
    ])
  })

  it('says the first generation renders with the packs when the collection has none yet', () => {
    const confirmation = confirmationOf(view({ revision: 0, packs: [] }), [A])
    expect(confirmation.affects.at(-1)?.key).toBe('confirm.rerenderFirst')
  })

  // The settings fingerprint covers the packs' SHA-256 in order, not their acceptance (D-216).
  it('says nothing is rendered again when only an acceptance changes, and names it for later versions', () => {
    const ahead = [pack('a', 'Alpha', COMPATIBLE, true), B, C]
    const confirmation = confirmationOf(view(), ahead)
    expect(confirmation.affects.map((line) => line.key)).toEqual([
      'confirm.acceptedAhead',
      'confirm.file',
      'confirm.noRerender',
    ])
    expect(confirmation.affects[0]?.values).toEqual({ name: 'Alpha', version: '1.21.1' })

    const withdrawn = confirmationOf(view({ packs: ahead }), [A, B, C])
    expect(withdrawn.affects.map((line) => line.key)).toEqual([
      'confirm.unacceptedAhead',
      'confirm.file',
      'confirm.noRerender',
    ])
    // Moved as well: every element is rendered again.
    expect(confirmationOf(view(), [B, pack('a', 'Alpha', COMPATIBLE, true), C]).affects.at(-1)?.key).toBe(
      'confirm.rerender',
    )
  })

  it('says what the saved list renders again, in the banner after saving', () => {
    expect(savedLine(view(), refsOf([B, A, C])).key).toBe('save.savedBody')
    expect(savedLine(view(), refsOf([pack('a', 'Alpha', COMPATIBLE, true), B, C])).key).toBe('save.savedAcceptance')
    expect(savedLine(view({ revision: 0 }), refsOf([pack('a', 'Alpha', COMPATIBLE, true), B, C])).key).toBe(
      'save.savedBody',
    )
  })
})

describe('accepting a pack (D-216: a standing permission)', () => {
  it('is offered on every pack the version can load: required when partial, ahead when compatible', () => {
    expect(acceptOption(pack('f', 'Fox', PARTIAL))).toEqual({
      required: true,
      hint: { key: 'packs.acceptRequired', values: {} },
    })
    expect(acceptOption(A)).toEqual({ required: false, hint: { key: 'packs.acceptAhead', values: {} } })
    expect(acceptOption(pack('u', 'Unchecked', null))).toEqual({
      required: false,
      hint: { key: 'packs.acceptAhead', values: {} },
    })
    expect(acceptOption(pack('d', 'Delta', INCOMPATIBLE))).toBeNull()
    expect(acceptOption({ ...pack('e', 'Echo'), record: null, compatibility: null })).toBeNull()
  })

  it('is off for a pack added, and a compatible pack saves without it', () => {
    const added = addPack([], { record: record('g', 'Golf'), compatibility: COMPATIBLE })
    expect(added[0]?.ref.allowIncompatible).toBe(false)
    expect(saveProblems(view(), added)).toEqual([])
    expect(saveProblems(view(), acceptPack(added, sha('g'), true))).toEqual([])
  })
})

describe('why a list cannot be saved', () => {
  it('refuses an incompatible pack, a partial pack not accepted and a pack no longer kept', () => {
    const missing: Pack = { ...pack('e', 'Echo'), record: null, compatibility: null }
    const problems = saveProblems(view(), [pack('d', 'Delta', INCOMPATIBLE), pack('f', 'Fox', PARTIAL), missing])
    expect(problems.map((line) => line.key)).toEqual(['problem.incompatible', 'problem.notAccepted', 'problem.missing'])
    expect(saveProblems(view(), [pack('f', 'Fox', PARTIAL, true)])).toEqual([])
  })

  it('applies the limits of the version: texture packs (D-213), one pack in 1.6.x (D-214), 32 at most', () => {
    expect(saveProblems(view({ packLimit: 'texture-packs', versionFormat: null }), [A])[0]?.key).toBe(
      'problem.texturePacks',
    )
    expect(saveProblems(view({ packLimit: 'one-pack' }), [A, B])[0]?.key).toBe('problem.onePack')
    expect(saveProblems(view({ packLimit: 'one-pack' }), [A])).toEqual([])
    const many = Array.from({ length: 33 }, (_, index): Pack => {
      const one = pack('a', `P${index}`)
      return { ...one, ref: { ...one.ref, sha256: index.toString(16).padStart(64, '0') } }
    })
    expect(saveProblems(view(), many).some((line) => line.key === 'problem.tooMany')).toBe(true)
  })

  it('refuses packs while the format of the version is not known, but allows an empty list', () => {
    expect(saveProblems(view({ versionFormat: null }), [A])[0]?.key).toBe('problem.versionFormatUnknown')
    expect(saveProblems(view({ versionFormat: null }), [])).toEqual([])
  })

  it('says why a pack cannot be added', () => {
    expect(addBlock(view(), [A], null)).toBeNull()
    expect(addBlock(view(), [A], 'staged')).toBe('locked')
    expect(addBlock(view({ packLimit: 'texture-packs' }), [], null)).toBe('texture-packs')
    expect(addBlock(view({ packLimit: 'one-pack' }), [A], null)).toBe('one-pack')
    expect(addBlock(view({ packLimit: 'one-pack' }), [], null)).toBeNull()
  })

  it('takes a running operation as a lock when the engine did not report one yet', () => {
    expect(effectiveLock(null, true)).toBe('busy')
    expect(effectiveLock('frozen', true)).toBe('frozen')
    expect(effectiveLock(null, false)).toBeNull()
  })
})

describe('the words of a verdict (D-212)', () => {
  it('gives the badge, the verdict and its reason with the formats as the game writes them', () => {
    const partial = verdictView(PARTIAL, record('d', 'Delta'), '1.21.1')
    expect(partial.badge).toBe('warning')
    expect(partial.label.key).toBe('verdict.partial')
    expect(partial.reason).toEqual({
      key: 'reason.older-format.range',
      values: { version: '1.21.1', format: '34', min: '15', max: '22' },
    })
    const minor = verdictView(
      {
        verdict: 'compatible',
        reason: 'declared-range',
        versionFormat: { major: 69, minor: 0 },
        packFormats: { min: { major: 65, minor: 0 }, max: { major: 75, minor: 0 } },
      },
      record('d', 'Delta'),
      '1.21.9',
    )
    expect(minor.badge).toBe('ok')
    expect(minor.reason.values).toEqual({ version: '1.21.9', format: '69.0', min: '65.0', max: '75.0' })
    expect(verdictView(INCOMPATIBLE, record('d', 'Delta'), '1.21.1').reason.key).toBe('reason.no-format.none')
  })

  it('says when a pack is no longer kept, and when its compatibility is not checked yet', () => {
    expect(verdictView(null, null, '1.21.1').label.key).toBe('verdict.missing')
    expect(verdictView(null, record('d', 'Delta'), '26.4').label.key).toBe('verdict.unchecked')
  })

  it('writes the format of the version, or why it is not known', () => {
    expect(versionFormatLine(view())).toEqual({ key: 'version.format.known', values: { format: '34' } })
    expect(versionFormatLine(view({ versionFormat: null })).key).toBe('version.format.unknown')
    expect(versionFormatLine(view({ versionFormat: null, packLimit: 'texture-packs' })).key).toBe(
      'version.format.texturePacks',
    )
  })

  it('says how far the image is from the vanilla one', () => {
    const vanilla = {
      collectionId: 'v',
      name: 'Vanilla',
      path: 'a.png',
      sha256: 'a'.repeat(64),
      bytes: 312,
      differentPixels: 64,
      pixels: 256,
    }
    expect(differenceLine(vanilla, 'en')).toEqual({
      key: 'vanilla.different',
      values: { count: 64, pixels: '256', percent: '25%' },
    })
    expect(differenceLine({ ...vanilla, differentPixels: 0 }, 'en').key).toBe('vanilla.same')
    expect(differenceLine({ ...vanilla, differentPixels: null, pixels: null }, 'en').key).toBe('vanilla.notCompared')
  })
})

describe('the history line `environment`', () => {
  const entry = (params: Record<string, number>): HistoryEntry => ({
    at: '2026-12-05T10:00:00.000Z',
    operation: 'environment',
    revision: 2,
    minecraftVersion: '1.21.1',
    report: null,
    summary: 'Resource packs changed',
    summaryCode: 'environment',
    summaryParams: params,
  })

  it('says how many packs the collection now renders with, then what changed', () => {
    const text = historyText(entry({ packs: 2, added: 1, removed: 0, moved: 1 }))
    expect(text).toEqual({
      kind: 'lines',
      head: { key: 'historySummary.head.environment', values: { count: 2 } },
      parts: [
        { key: 'historySummary.part.packsAdded', values: { count: 1 } },
        { key: 'historySummary.part.packsMoved', values: { count: 1 } },
      ],
    })
  })

  it('says the game alone when no pack is left, and falls back to the engine sentence on bad values', () => {
    const none = historyText(entry({ packs: 0, added: 0, removed: 2, moved: 0 }))
    expect(none.kind === 'lines' && none.head.key).toBe('historySummary.head.environmentNone')
    expect(historyText(entry({ packs: 1 }))).toEqual({ kind: 'engine', message: 'Resource packs changed' })
  })

  it('adds the mods (wave U6B) only when the line carries them: how many now, added, removed', () => {
    const text = historyText(entry({ packs: 2, added: 0, removed: 0, moved: 0, mods: 3, modsAdded: 1, modsRemoved: 0 }))
    expect(text.kind === 'lines' && text.parts).toEqual([
      { key: 'historySummary.part.mods', values: { count: 3 } },
      { key: 'historySummary.part.modsAdded', values: { count: 1 } },
    ])
    const none = historyText(entry({ packs: 0, added: 0, removed: 0, moved: 0, mods: 0, modsAdded: 0, modsRemoved: 2 }))
    expect(none.kind === 'lines' && none.parts).toEqual([
      { key: 'historySummary.part.modsNone', values: {} },
      { key: 'historySummary.part.modsRemoved', values: { count: 2 } },
    ])
    // A line of mods with a value missing is the engine's sentence.
    expect(historyText(entry({ packs: 1, added: 0, removed: 0, moved: 0, mods: 1 })).kind).toBe('engine')
  })

  it('has a sentence for each key the mods use', () => {
    const parts = (
      JSON.parse(
        readFileSync(new URL('../../src/renderer/i18n/locales/en/collections.json', import.meta.url), 'utf8'),
      ) as { historySummary: { part: Record<string, string> } }
    ).historySummary.part
    for (const key of [
      'mods_one',
      'mods_other',
      'modsNone',
      'modsAdded_one',
      'modsAdded_other',
      'modsRemoved_one',
      'modsRemoved_other',
    ]) {
      expect(typeof parts[key], key).toBe('string')
    }
  })
})

describe('the conflict table headings', () => {
  // `conflicts[].overrides` counts dependency FILES a source wins while a source below holds them too
  // (D-218), not images: the window must say so, as the command line's "files overridden" does.
  const words = (
    JSON.parse(
      readFileSync(new URL('../../src/renderer/i18n/locales/en/environment.json', import.meta.url), 'utf8'),
    ) as {
      conflicts: { wins: string; files: string; overrides: string }
    }
  ).conflicts

  it('names images for the elements won, files for the files held and overridden', () => {
    expect(words.wins).toMatch(/^Images\b/)
    expect(words.files).toMatch(/^Files\b/)
    expect(words.overrides).toMatch(/^Files\b/)
  })
})

describe('the collection page and the Generate / Update confirmations name the loader of the mods (wave U6C)', () => {
  // A t that echoes the key and its values, as in profileText.test.ts.
  const echo = ((key: string, values?: Record<string, unknown>) =>
    values === undefined ? key : `${key} ${JSON.stringify(values)}`) as unknown as Parameters<typeof modsText>[0]
  const mods = [{ sha256: 'a'.repeat(64), name: 'Copper Golems' }]

  it('says Fabric mods as in U6B, and NeoForge mods with their own sentences', () => {
    expect(modsText(echo, 'en', { resourcePacks: [], mods })).toMatch(/^collections:detail\.profile\.modsList /)
    expect(modsText(echo, 'en', { resourcePacks: [], mods, modLoader: 'neoforge' })).toMatch(
      /^collections:detail\.profile\.modsListNeoforge /,
    )
    expect(launchEnvironmentLines(echo, 'en', { resourcePacks: [], mods, modLoader: 'neoforge' })).toEqual([
      'collections:launchEnvironment.modsNeoforge {"count":1,"names":"⁨Copper Golems⁩"}',
    ])
    expect(launchEnvironmentLines(echo, 'en', { resourcePacks: [] })).toEqual([])
  })

  it('has the NeoForge sentences in collections.json', () => {
    const words = JSON.parse(
      readFileSync(new URL('../../src/renderer/i18n/locales/en/collections.json', import.meta.url), 'utf8'),
    ) as { detail: { profile: Record<string, string> }; launchEnvironment: Record<string, string> }
    for (const key of ['modsListNeoforge_one', 'modsListNeoforge_other']) {
      expect(words.detail.profile[key], key).toContain('NeoForge')
    }
    expect(words.launchEnvironment['modsNeoforge_other']).toContain('NeoForge')
  })
})
