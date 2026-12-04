// The sizes of wave U3 in the window (D-153, D-154): the one preset list, the choice of several sizes
// in the new-collection wizard (the largest rendered, the ratio warning, the payload of
// collections.create), the sizes of an export (the override sent, the sprite sheets that keep one
// size, the profile form), their words, and the "Reduce animations" preference of Settings.
import {
  BUILT_IN_EXPORT_PROFILES,
  CollectionProfileSchema,
  ExportProfileSchema,
  SETTINGS_SCHEMA_VERSION,
  SIZE_PRESETS,
  type ExportProfile,
  type Settings,
  type VersionsList,
} from '@mas/contracts'
import { describe, expect, it } from 'vitest'
import {
  buildCreatePayload,
  chooseSize,
  initialDraft,
  renderStepErrors,
  sizeChoices as wizardSizeChoices,
  unevenDraftSizes,
  type WizardDraft,
} from '../../src/renderer/screens/collections/wizardLogic.ts'
import {
  draftOf,
  newDraft,
  preferredProfile,
  profileFacts,
  profileOfDraft,
  sizesConflict,
  sizesFact,
  type ListedProfile,
} from '../../src/renderer/screens/exports/exportLogic.ts'
import {
  exportSizeOptions,
  exportSizesOverride,
  initialExportChoice,
  masterSize,
  orderedExportSizes,
  sizeFolders,
  sizeOptions,
  sizeRatio,
  sizesText,
  toggleExportSize,
  toggleSize,
  unevenSizes,
} from '../../src/renderer/screens/exports/sizeLogic.ts'
import {
  reduceMotionOf,
  sizeChoices as settingsSizeChoices,
} from '../../src/renderer/screens/settings/settingsLogic.ts'

const builtIn = (name: string): ExportProfile => {
  const found = BUILT_IN_EXPORT_PROFILES.find((profile) => profile.name === name)
  if (found === undefined) throw new Error(`no built-in profile ${name}`)
  return found
}

describe('the one list of sizes', () => {
  it('offers SIZE_PRESETS everywhere, plus a size a file holds outside them', () => {
    expect(sizeOptions()).toEqual([...SIZE_PRESETS])
    expect(sizeOptions([300])).toEqual([16, 32, 48, 64, 128, 256, 300, 512, 1024, 2048])
    expect(sizeOptions([512, 512])).toEqual([...SIZE_PRESETS])
    expect(settingsSizeChoices(512)).toEqual([...SIZE_PRESETS])
    expect(settingsSizeChoices(300)).toContain(300)
    expect(wizardSizeChoices({ sizes: [96, 512] })).toEqual([16, 32, 48, 64, 96, 128, 256, 512, 1024, 2048])
  })

  it('toggles a size, keeps the list ascending and each size once', () => {
    expect(toggleSize([512], 64, true)).toEqual([64, 512])
    expect(toggleSize([64, 512], 64, true)).toEqual([64, 512])
    expect(toggleSize([64, 512], 512, false)).toEqual([64])
    expect(masterSize([64, 512, 128])).toBe(512)
    expect(masterSize([])).toBeNull()
  })

  it('finds the derived sizes whose ratio to the largest is not a whole number', () => {
    expect(unevenSizes([16, 64, 512])).toEqual([])
    expect(unevenSizes([48, 64, 512])).toEqual([48])
    expect(unevenSizes([48, 300, 1024])).toEqual([48, 300])
    expect(unevenSizes([512])).toEqual([])
    expect(sizeRatio(512, 48)).toBe(10.67)
    expect(sizeRatio(512, 64)).toBe(8)
  })
})

const VERSIONS = {
  versions: [{ id: '26.3', type: 'release', supported: true, family: 'v26', install: 'complete' }],
} as unknown as VersionsList

function readyDraft(): WizardDraft {
  return { ...initialDraft(), version: '26.3', name: 'Icons', id: 'icons' }
}

describe('the wizard: several sizes', () => {
  it('starts from one size, the render size of Settings or of the default profile', () => {
    const draft = initialDraft({ ...initialDraft().render, size: 256 })
    expect(draft.sizes).toEqual([256])
    expect(draft.render.size).toBe(256)
  })

  it('makes the largest size chosen the size the game renders', () => {
    let draft = chooseSize(readyDraft(), 1024, true)
    expect(draft.sizes).toEqual([512, 1024])
    expect(draft.render.size).toBe(1024)
    draft = chooseSize(draft, 1024, false)
    expect(draft.render.size).toBe(512)
    draft = chooseSize(chooseSize(draft, 64, true), 48, true)
    expect(draft.sizes).toEqual([48, 64, 512])
    expect(draft.render.size).toBe(512)
    expect(unevenDraftSizes(draft)).toEqual([48])
  })

  it('asks for one size at least, warns without blocking for an uneven ratio', () => {
    const none = chooseSize(readyDraft(), 512, false)
    expect(none.sizes).toEqual([])
    expect(renderStepErrors(none).size?.key).toBe('wizard.errors.sizesNone')
    const uneven = chooseSize(readyDraft(), 48, true)
    expect(renderStepErrors(uneven)).toEqual({})
  })

  it('sends `sizes` to collections.create only for two sizes or more', () => {
    const context = { versions: VERSIONS, taken: new Set<string>() }
    const one = buildCreatePayload(readyDraft(), context)
    expect(one).not.toBeNull()
    expect(one?.profile).not.toHaveProperty('sizes')
    const several = buildCreatePayload(chooseSize(chooseSize(readyDraft(), 64, true), 128, true), context)
    expect(several?.profile.sizes).toEqual([64, 128, 512])
    expect(several?.profile.render.size).toBe(512)
    expect(CollectionProfileSchema.safeParse(several?.profile).success).toBe(true)
  })
})

describe('the sizes of an export', () => {
  it('offers the presets up to the collection size, the larger ones disabled', () => {
    const options = exportSizeOptions(512)
    expect(options.map((option) => option.value)).toEqual([...SIZE_PRESETS])
    expect(options.filter((option) => option.disabled).map((option) => option.value)).toEqual([1024, 2048])
    expect(options.find((option) => option.source)?.value).toBe(512)
    expect(exportSizeOptions(300).find((option) => option.source)?.value).toBe(300)
    expect(exportSizeOptions(null)[0]).toEqual({ value: 'source', disabled: false, source: true })
  })

  it('starts a choice from the profile, the source size resolved when known', () => {
    expect(initialExportChoice(['source'], exportSizeOptions(512))).toEqual([512])
    expect(initialExportChoice([128], exportSizeOptions(512))).toEqual([128])
    expect(initialExportChoice([2048], exportSizeOptions(512))).toEqual([])
    expect(initialExportChoice(['source'], exportSizeOptions(null))).toEqual(['source'])
  })

  it('orders the sizes as the engine takes them and toggles them', () => {
    expect(orderedExportSizes([128, 'source', 16, 128])).toEqual(['source', 16, 128])
    expect(toggleExportSize([64], 16, true)).toEqual([16, 64])
    expect(toggleExportSize([16, 64], 64, false)).toEqual([16])
  })

  it('builds the override of the request: none, the collection sizes, or the choice', () => {
    expect(exportSizesOverride('profile', [64], [64, 512])).toBeUndefined()
    expect(exportSizesOverride('collection', [], [512, 64])).toEqual([64, 512])
    expect(exportSizesOverride('collection', [], null)).toBeNull()
    expect(exportSizesOverride('choose', [128, 64], null)).toEqual([64, 128])
    expect(exportSizesOverride('choose', [128], null)).toEqual([128])
    expect(exportSizesOverride('choose', [], null)).toBeNull()
  })

  it('refuses several sizes with sprite sheets, explaining it', () => {
    const sprites = builtIn('sprites-64')
    expect(sizesConflict(sprites, [16, 64])?.key).toBe('panel.sizes.spritesOne')
    expect(sizesConflict(sprites, [32])).toBeNull()
    expect(sizesConflict(sprites, undefined)).toBeNull()
    expect(sizesConflict(builtIn('web'), [16, 64])).toBeNull()
  })

  it('says the sizes in words and names their folders', () => {
    expect(sizesFact(['source'])).toEqual({ key: 'describe.sizeSource', values: {} })
    expect(sizesFact([256])).toEqual({ key: 'describe.size', values: { size: 256 } })
    expect(sizesFact([128, 16])).toEqual({ key: 'describe.sizes', values: { sizes: '16 and 128' } })
    expect(sizesFact([16, 32, 64, 128])).toEqual({ key: 'describe.sizes', values: { sizes: '16, 32, 64, and 128' } })
    expect(sizesFact([64, 'source'])).toEqual({ key: 'describe.sizesWithSource', values: { sizes: '64' } })
    expect(sizesText('en', [128, 'source', 16], (size) => (size === 'source' ? 'source' : `${String(size)} px`))).toBe(
      'source, 16 px, and 128 px',
    )
    expect(sizeFolders([128, 16])).toEqual(['16px/', '128px/'])
  })
})

describe('export profiles of several sizes', () => {
  const several = ExportProfileSchema.parse({ name: 'all', size: 'source', sizes: [16, 64, 'source'] })

  it('describes a profile by its sizes', () => {
    expect(profileFacts(several)[0]).toEqual({ key: 'describe.sizesWithSource', values: { sizes: '16, 64' } })
    expect(profileFacts(builtIn('web'))[0]).toEqual({ key: 'describe.size', values: { size: 128 } })
  })

  it('proposes first a profile none of whose sizes enlarges the images', () => {
    const big = ExportProfileSchema.parse({ name: 'big', size: 'source', sizes: [64, 1024] })
    const listed: ListedProfile[] = [
      { builtIn: false, profile: big },
      { builtIn: false, profile: several },
    ]
    expect(preferredProfile(listed, 512)?.profile.name).toBe('all')
  })

  it('keeps one size as `size` and several as `sizes` when a form is saved', () => {
    const taken = new Set<string>()
    const draft = draftOf(several)
    expect(draft.sizes).toEqual(['source', '16', '64'])
    const saved = profileOfDraft(draft, taken, 'all')
    expect(saved.ok && saved.profile.sizes).toEqual(['source', 16, 64])
    expect(saved.ok && saved.profile.size).toBe('source')
    const one = profileOfDraft({ ...newDraft(taken), sizes: ['256'] }, taken, null)
    expect(one.ok && one.profile.size).toBe(256)
    expect(one.ok && 'sizes' in one.profile).toBe(false)
  })

  it('explains a form without size, or with sprite sheets of several sizes', () => {
    const taken = new Set<string>()
    const none = profileOfDraft({ ...newDraft(taken), sizes: [] }, taken, null)
    expect(!none.ok && none.problems.sizes?.key).toBe('form.errors.sizesMissing')
    const sprites = profileOfDraft(
      { ...draftOf(builtIn('sprites-64'), 'my-sheets', null), sizes: ['32', '64'] },
      taken,
      null,
    )
    expect(!sprites.ok && sprites.problems.sizes?.key).toBe('form.errors.spritesOneSize')
  })
})

describe('Settings: reduce animations', () => {
  it('reads settings.desktop.reduceMotion, off by default', () => {
    const base: Settings = { schema: SETTINGS_SCHEMA_VERSION }
    expect(reduceMotionOf(base)).toBe(false)
    expect(reduceMotionOf({ ...base, desktop: { reduceMotion: true } })).toBe(true)
    expect(reduceMotionOf({ ...base, desktop: { reduceMotion: false } })).toBe(false)
  })
})
