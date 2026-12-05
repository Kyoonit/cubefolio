// The rules of the Mods section of the Environment screen (wave U6B, src/renderer/screens/environment/
// modsLogic.ts): the draft set of mods, what environment.set carries (D-219, D-225), why a list cannot be
// saved, the checks grouped and said in words (D-222), the jars dropped on the section, the result of an
// import (D-220), and the confirmation with the warning before the first launch of a mod (D-225).
import {
  type EnvironmentView,
  MAX_MOD_IMPORT_FILES,
  MOD_CHECK_RULES,
  type ModCheck,
  type ModCheckCode,
  type ModImportRefusal,
  type ModRecord,
} from '@mas/contracts'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  confirmationOf,
  firstLaunchWarning,
  savedLine,
} from '../../src/renderer/screens/environment/environmentLogic.ts'
import {
  addMods,
  availableModsOf,
  checkText,
  elementNamespaces,
  type EnvironmentMod,
  fileName,
  groupChecks,
  isolated,
  modAddBlock,
  modNamespaces,
  modOfRecord,
  modRefsOf,
  modSaveProblems,
  modsRequest,
  modSupportLines,
  namespaceCandidates,
  originRows,
  refusalText,
  refusingErrors,
  removeMod,
  sameModSet,
  splitDropped,
  unapprovedMods,
} from '../../src/renderer/screens/environment/modsLogic.ts'

const sha = (digit: string): string => digit.repeat(64)

function record(
  digit: string,
  id: string,
  patch: Partial<ModRecord> = {},
  importedAt = '2026-12-01T10:00:00.000Z',
): ModRecord {
  return {
    format: 'mas.mod',
    formatVersion: '1.0',
    sha256: sha(digit),
    fileName: `${id}-1.0.jar`,
    name: `Mod ${id}`,
    importedAt,
    bytes: 1000,
    files: 10,
    loader: 'fabric',
    fabric: {
      id,
      version: '1.0.0',
      name: `Mod ${id}`,
      description: '',
      environment: '*',
      depends: {},
      recommends: {},
      suggests: {},
      breaks: {},
      conflicts: {},
      provides: [],
      jars: [],
      entrypoints: [],
      mixins: 0,
    },
    nested: [],
    classVersion: null,
    assetNamespaces: [],
    approvedAt: '2026-12-01T10:05:00.000Z',
    ...patch,
  }
}

const mod = (rec: ModRecord, elements: EnvironmentMod['elements'] = null): EnvironmentMod => ({
  ...modOfRecord(rec),
  elements,
})

const API = record('a', 'fabric-api', {
  name: 'Fabric API',
  fabric: { ...record('a', 'fabric-api').fabric, provides: ['fabric'] },
  nested: [
    {
      path: ['META-INF/jars/fabric-resource-loader-v0.jar'],
      sha256: sha('f'),
      bytes: 10,
      fabric: { ...record('f', 'fabric-resource-loader-v0').fabric },
    },
    { path: ['META-INF/jars/library.jar'], sha256: sha('e'), bytes: 10, fabric: null },
  ],
  assetNamespaces: ['fabric-api'],
})
const RUBY = record('b', 'rubytools', { name: 'Ruby Tools', assetNamespaces: ['rubytools'] })
const PIPES = record('c', 'copperpipes', { name: 'Copper Pipes', approvedAt: null }, '2026-12-03T10:00:00.000Z')

const SUPPORT: EnvironmentView['modSupport'] = {
  supported: true,
  family: 'fabric-26',
  loader: { kind: 'fabric', version: '0.20.1' },
  java: 25,
}

function view(patch: Partial<EnvironmentView> = {}): EnvironmentView {
  return {
    collectionId: 'crisp',
    name: 'Crisp',
    kind: 'custom',
    minecraftVersion: '26.2',
    revision: 2,
    versionFormat: { major: 81, minor: 0 },
    packLimit: null,
    packs: [],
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
    modSupport: SUPPORT,
    mods: [mod(API), mod(RUBY)],
    availableMods: [PIPES],
    modChecks: { launchable: true, checks: [] },
    ...patch,
  }
}

function check(code: ModCheckCode, patch: Partial<ModCheck> = {}): ModCheck {
  return {
    code,
    ...MOD_CHECK_RULES[code],
    mod: { sha256: sha('b'), id: 'rubytools', name: 'Ruby Tools', version: '1.0.0' },
    file: 'rubytools-1.0.jar',
    subject: null,
    expected: null,
    found: null,
    ...patch,
  }
}

const ids = (mods: readonly EnvironmentMod[]): string[] => mods.map((item) => item.record?.fabric.id ?? item.ref.name)

describe('the draft set of mods', () => {
  it('is a set sorted by mod id: adding twice keeps one, removing leaves the others', () => {
    const added = addMods([mod(RUBY)], [PIPES, API, RUBY])
    expect(ids(added)).toEqual(['copperpipes', 'fabric-api', 'rubytools'])
    expect(ids(removeMod(added, sha('a')))).toEqual(['copperpipes', 'rubytools'])
  })

  it('gives the namespaces of a mod just added: its asset folders only, never ids that hold no element (U6B R)', () => {
    expect(modNamespaces(API)).toEqual(['fabric-api'])
    expect(modNamespaces(PIPES)).toEqual([])
    const added = modOfRecord(PIPES)
    expect(added.ref).toEqual({ sha256: sha('c'), name: 'Copper Pipes' })
    expect(added.elements).toBeNull()
  })

  it('compares sets whatever their order, and writes the refs in SHA-256 order (sortModRefs)', () => {
    expect(sameModSet(modRefsOf([mod(RUBY), mod(API)]), modRefsOf([mod(API), mod(RUBY)]))).toBe(true)
    expect(sameModSet(modRefsOf([mod(API)]), modRefsOf([mod(API), mod(RUBY)]))).toBe(false)
    expect(modRefsOf([mod(RUBY), mod(API)]).map((ref) => ref.sha256)).toEqual([sha('a'), sha('b')])
  })

  it('offers the mods kept that the draft lacks, the saved ones removed included, newest first', () => {
    const draft = [mod(API)]
    expect(availableModsOf(view(), draft).map((item) => item.fabric.id)).toEqual(['copperpipes', 'rubytools'])
    expect(availableModsOf(view(), [...draft, mod(RUBY), mod(PIPES)])).toEqual([])
  })

  it('says why no mod can be added: locked, not supported, full', () => {
    expect(modAddBlock(view(), [], 'frozen')).toBe('locked')
    expect(modAddBlock(view({ modSupport: { ...SUPPORT, supported: false } }), [], null)).toBe('not-supported')
    expect(modAddBlock(view(), [], null)).toBeNull()
  })
})

describe('the namespace filter of the elements (U6B R, D-226)', () => {
  it('asks the game and every namespace a mod names, each once, the game first', () => {
    const withIds = { ...mod(API), namespaces: ['fabric', 'fabric-api', 'fabric-resource-loader-v0'] }
    expect(namespaceCandidates([withIds, mod(RUBY), mod(RUBY)])).toEqual([
      'minecraft',
      'fabric',
      'fabric-api',
      'fabric-resource-loader-v0',
      'rubytools',
    ])
  })

  it('offers only the namespaces whose elements exist, keeping the one chosen', () => {
    const totals = new Map([
      ['minecraft', 2384],
      ['fabric', 0],
      ['fabric-resource-loader-v0', 0],
      ['rubytools', 8],
    ])
    expect(elementNamespaces(totals, null)).toEqual(['minecraft', 'rubytools'])
    expect(elementNamespaces(totals, 'fabric')).toEqual(['minecraft', 'fabric', 'rubytools'])
    expect(elementNamespaces(new Map(), null)).toEqual([])
  })
})

describe('what environment.set carries (D-219, D-225)', () => {
  it('carries the draft when it changed, and nothing when the mods stay as they are', () => {
    expect(modsRequest(view(), null)).toBeUndefined()
    expect(modsRequest(view(), [mod(RUBY), mod(PIPES)])).toEqual([
      { sha256: sha('b'), name: 'Ruby Tools' },
      { sha256: sha('c'), name: 'Copper Pipes' },
    ])
    expect(modsRequest(view(), [])).toEqual([])
  })

  it('carries the saved list unchanged when one of its mods was never accepted, so that saving accepts it', () => {
    const waiting = view({ mods: [mod(API), mod(PIPES)] })
    expect(modsRequest(waiting, null)?.map((ref) => ref.name)).toEqual(['Fabric API', 'Copper Pipes'])
    expect(unapprovedMods(waiting.mods).map((item) => item.ref.name)).toEqual(['Copper Pipes'])
  })

  it('never carries mods for a version that takes none, unless the list is emptied', () => {
    const none = view({ modSupport: { ...SUPPORT, supported: false }, mods: [] })
    expect(modsRequest(none, null)).toBeUndefined()
    expect(modsRequest(none, [])).toEqual([])
  })
})

describe('why a list of mods cannot be saved (environment.set refuses mods-not-supported and mod-missing)', () => {
  it('refuses a mod no longer kept, and mods on a version that takes none', () => {
    const missing: EnvironmentMod = {
      ref: { sha256: sha('d'), name: 'Gone' },
      record: null,
      namespaces: [],
      elements: null,
    }
    expect(modSaveProblems(view(), [mod(API), missing]).map((line) => [line.key, line.values])).toEqual([
      ['mods.problem.missing', { name: 'Gone' }],
    ])
    expect(modSaveProblems(view({ modSupport: { ...SUPPORT, supported: false } }), [mod(API)])[0]?.key).toBe(
      'mods.problem.notSupported',
    )
    expect(modSaveProblems(view({ modSupport: { ...SUPPORT, supported: false } }), [])).toEqual([])
  })

  it('lets a list be saved while a dependency is still to import: the checks say the generation is refused', () => {
    expect(modSaveProblems(view(), [mod(API), mod(PIPES)])).toEqual([])
    const checks = [check('missing-dependency'), check('not-approved'), check('server-only')]
    expect(refusingErrors(checks).map((item) => item.code)).toEqual(['missing-dependency'])
  })
})

describe('the checks (D-222)', () => {
  it('are grouped errors, warnings and notes, in the engine order', () => {
    const groups = groupChecks([check('conflicts'), check('missing-dependency'), check('missing-suggested')])
    expect(groups.error.map((item) => item.code)).toEqual(['missing-dependency'])
    expect(groups.warning.map((item) => item.code)).toEqual(['conflicts'])
    expect(groups.info.map((item) => item.code)).toEqual(['missing-suggested'])
  })

  it('say the problem, the effect and the solution by code, with the mod, the file, expected and found', () => {
    const text = checkText(
      check('dependency-version', { subject: 'fabric-api', expected: '>=0.110.0', found: '0.92.1' }),
      view(),
    )
    expect(text.problem).toEqual({
      key: 'mods.check.dependency-version.problem',
      // The mod's name isolated (U6B review P3-6).
      values: { name: isolated('Ruby Tools'), id: 'rubytools', subject: 'fabric-api', minecraft: '26.2' },
    })
    expect(text.solution.key).toBe('mods.check.dependency-version.solution')
    expect(text.effect.key).toBe('mods.effect.no-launch')
    expect([text.file, text.expected, text.found]).toEqual(['rubytools-1.0.jar', '>=0.110.0', '0.92.1'])
    // A check of the whole environment names no mod: the sentence takes the subject or nothing.
    const whole = checkText(check('no-resource-loader', { mod: null, file: null }), view())
    expect(whole.problem.values['name']).toBe('')
    expect(whole.effect.key).toBe('mods.effect.missing-files')
  })

  it('has a problem and a solution sentence for every code, and a sentence for every effect', () => {
    const words = JSON.parse(
      readFileSync(new URL('../../src/renderer/i18n/locales/en/environment.json', import.meta.url), 'utf8'),
    ) as { mods: { check: Record<string, { problem: string; solution: string }>; effect: Record<string, string> } }
    for (const code of Object.keys(MOD_CHECK_RULES)) {
      expect(typeof words.mods.check[code]?.problem, code).toBe('string')
      expect(typeof words.mods.check[code]?.solution, code).toBe('string')
      // Never an offer to download: the user imports the jar (D-37).
      expect(words.mods.check[code]?.solution ?? '', code).not.toMatch(/\bdownload(s|ed|ing)? it\b/i)
    }
    for (const effect of new Set(Object.values(MOD_CHECK_RULES).map((rule) => rule.effect))) {
      expect(typeof words.mods.effect[effect], effect).toBe('string')
    }
  })
})

describe('the mod support of the version', () => {
  it('names the loader and the Java of a version on Fabric Loader', () => {
    const lines = modSupportLines(view())
    expect(lines.reason).toBeNull()
    expect(lines.loader).toEqual({ key: 'mods.support.loader', values: { version: '0.20.1' } })
    expect(lines.java).toEqual({ key: 'mods.support.java', values: { java: 25, version: '26.2' } })
    expect(modSupportLines(view({ modSupport: { ...SUPPORT, java: null } })).java?.key).toBe('mods.support.javaUnknown')
  })

  it('says why a version takes no mod: its agent runs Ornithe, or it has no agent', () => {
    const ornithe = view({
      minecraftVersion: '1.12.2',
      modSupport: {
        supported: false,
        family: 'legacy-1.9-1.12',
        loader: { kind: 'ornithe', version: '0.20.1' },
        java: 8,
      },
    })
    expect(modSupportLines(ornithe).reason).toEqual({
      key: 'mods.support.ornithe',
      values: { version: '1.12.2', family: 'legacy-1.9-1.12' },
    })
    const none = view({ modSupport: { supported: false, family: null, loader: null, java: null } })
    expect(modSupportLines(none).reason?.key).toBe('mods.support.noAgent')
  })
})

describe('jars dropped on the section and the result of an import (D-220)', () => {
  it('keeps the .jar files with a path, refuses the others by name, and stops at the most one import takes', () => {
    const split = splitDropped([
      { name: 'ruby.jar', path: 'D:\\Mods\\ruby.jar' },
      { name: 'notes.txt', path: 'D:\\Mods\\notes.txt' },
      { name: 'PIPES.JAR', path: 'D:\\Mods\\PIPES.JAR' },
      { name: 'ruby.jar', path: 'D:\\Mods\\ruby.jar' },
      { name: 'web.jar', path: '' },
    ])
    expect(split).toEqual({
      jars: ['D:\\Mods\\ruby.jar', 'D:\\Mods\\PIPES.JAR'],
      notJar: ['notes.txt'],
      noPath: ['web.jar'],
      beyond: 0,
    })
    const many = Array.from({ length: MAX_MOD_IMPORT_FILES + 3 }, (_, index) => ({
      name: `m${String(index)}.jar`,
      path: `D:\\m${String(index)}.jar`,
    }))
    expect(splitDropped(many).jars).toHaveLength(MAX_MOD_IMPORT_FILES)
    expect(splitDropped(many).beyond).toBe(3)
  })

  it('says each refusal by its code, the loader and the mod id of a NeoForge or Forge mod', () => {
    const refusal = (patch: Partial<ModImportRefusal>): ModImportRefusal => ({
      file: 'D:\\Mods\\backpacks-1.4.jar',
      code: 'loader-not-supported',
      message: 'a NeoForge mod',
      loader: 'neoforge',
      modId: 'backpacks',
      detail: null,
      ...patch,
    })
    expect(refusalText(refusal({}))).toEqual({
      file: 'backpacks-1.4.jar',
      path: 'D:\\Mods\\backpacks-1.4.jar',
      line: {
        key: 'mods.refusal.loader-not-supported.neoforge',
        values: { file: 'backpacks-1.4.jar', modId: 'backpacks' },
      },
      detail: null,
    })
    expect(refusalText(refusal({ loader: 'forge', modId: null })).line.key).toBe(
      'mods.refusal.loader-not-supported.forge-unnamed',
    )
    const corrupt = refusalText(refusal({ code: 'invalid-mod-metadata', loader: null, modId: null, detail: 'depends' }))
    expect([corrupt.line.key, corrupt.detail]).toEqual(['mods.refusal.invalid-mod-metadata', 'depends'])
    expect(fileName('/home/x/mods/a.jar')).toBe('a.jar')
  })
})

describe('the confirmation with mods (I-6, D-225)', () => {
  it('names the mods added and removed, the warning before a first launch, and what the checks still refuse', () => {
    const draft = [mod(API), mod(PIPES)]
    const confirmation = confirmationOf(view(), [], {
      draft,
      checks: [check('missing-dependency'), check('not-approved')],
    })
    expect(confirmation.title.key).toBe('confirm.titleEnvironment')
    expect(confirmation.affects.map((line) => line.key)).toEqual([
      'confirm.modAdded',
      'confirm.modRemoved',
      'confirm.modApproved',
      'confirm.modErrors',
      'confirm.file',
      'confirm.rerender',
    ])
    expect(confirmation.affects.find((line) => line.key === 'confirm.modErrors')?.values).toEqual({ count: 1 })
    expect(confirmation.warning?.map((line) => line.key)).toEqual([
      'confirm.warning.title',
      'confirm.warning.code',
      'confirm.warning.sandbox',
      'confirm.warning.trust',
    ])
    // Each mod name is isolated (FSI … PDI), so a right-to-left override in it cannot reorder the sentence.
    expect(confirmation.warning?.[0]?.values).toEqual({ names: '\u2068Copper Pipes\u2069', count: 1 })
    expect(confirmation.untouched.map((line) => line.key)).toContain('confirm.untouched.mods')
  })

  it('renders nothing again for an acceptance alone, and gives no warning once every mod is accepted', () => {
    const waiting = view({ mods: [mod(API), mod(PIPES)] })
    const accept = confirmationOf(waiting, [], { draft: null, checks: [] })
    expect(accept.affects.map((line) => line.key)).toEqual([
      'confirm.modApproved',
      'confirm.file',
      'confirm.noRerender',
    ])
    expect(confirmationOf(view(), [], { draft: [mod(RUBY), mod(API)], checks: [] }).warning).toBeNull()
    // Packs alone: the U6A confirmation, word for word.
    expect(confirmationOf(view(), []).title.key).toBe('confirm.title')
    expect(confirmationOf(view(), []).warning).toBeNull()
    expect(savedLine(view(), [], modRefsOf([mod(API)])).key).toBe('save.savedBodyMods')
    expect(savedLine(view(), [], modRefsOf([mod(API), mod(RUBY)])).key).toBe('save.savedAcceptance')
  })
})

describe('mod names shown safely (U6B review P3-6: bidi and control characters)', () => {
  it('isolates every mod name of the confirmation and the warning, the override kept inside', () => {
    const trap = record('d', 'trap', { name: 'Safe \u202Erav.exe', approvedAt: null })
    const confirmation = confirmationOf(view(), [], { draft: [mod(API), mod(RUBY), mod(trap)], checks: [] })
    const values = confirmation.affects.filter((line) => line.key.startsWith('confirm.mod')).map((l) => l.values)
    expect(values).toEqual([{ name: '\u2068Safe \u202Erav.exe\u2069' }, { name: '\u2068Safe \u202Erav.exe\u2069' }])
    expect(firstLaunchWarning(['A', 'B\u202E'])?.[0]?.values).toEqual({
      names: '\u2068A\u2069, \u2068B\u202E\u2069',
      count: 2,
    })
    expect(isolated('Ruby Tools')).toBe('\u2068Ruby Tools\u2069')
  })

  it('says the first generation renders with the packs and mods when the save carries mods (U6B R)', () => {
    const first = view({ revision: 0, mods: [] })
    expect(confirmationOf(first, [], { draft: [mod(RUBY)], checks: [] }).affects.at(-1)?.key).toBe(
      'confirm.rerenderFirstEnvironment',
    )
    expect(confirmationOf(first, []).affects.at(-1)?.key).toBe('confirm.rerenderFirst')
  })
})

describe('the classes of the elements (D-226)', () => {
  it('lists every class in its order, with zero for a class the counts leave out', () => {
    expect(originRows({ 'in-files': 12, 'not-renderable': 2 })).toEqual([
      { origin: 'in-files', count: 12 },
      { origin: 'registered', count: 0 },
      { origin: 'generated', count: 0 },
      { origin: 'environment', count: 0 },
      { origin: 'not-renderable', count: 2 },
    ])
  })
})
