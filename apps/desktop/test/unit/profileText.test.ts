// The environment of a collection in words (wave U6B review R): the collection page names its mods as it
// names its packs, and the Generate / Update confirmations say which packs and mods the game starts with.
import { type CollectionProfile } from '@mas/contracts'
import { type TFunction } from 'i18next'
import { describe, expect, it } from 'vitest'
import { launchEnvironmentLines, modsText, packsText } from '../../src/renderer/screens/collections/profileText.ts'

/** A t that shows the key and its values, so the test reads which sentence is chosen. */
const t = ((key: string, values?: Record<string, unknown>) =>
  values === undefined ? key : `${key} ${JSON.stringify(values)}`) as unknown as TFunction

const sha = (digit: string): string => digit.repeat(64)
const environment = (patch: Partial<Pick<CollectionProfile, 'resourcePacks' | 'mods'>>) =>
  ({ resourcePacks: [], ...patch }) as Pick<CollectionProfile, 'resourcePacks' | 'mods'>

describe('the packs and mods of a profile (U6B review R)', () => {
  it('says "none" for the game alone, and names the mods as the packs are named', () => {
    const vanilla = environment({})
    expect(packsText(t, 'en', vanilla)).toBe('collections:detail.profile.packsNone')
    expect(modsText(t, 'en', vanilla)).toBe('collections:detail.profile.modsNone')
    const modded = environment({
      mods: [
        { sha256: sha('a'), name: 'Fabric API' },
        { sha256: sha('b'), name: 'Ruby Tools' },
      ],
    })
    expect(modsText(t, 'en', modded)).toBe(
      'collections:detail.profile.modsList {"count":2,"names":"\u2068Fabric API\u2069 and \u2068Ruby Tools\u2069"}',
    )
  })

  it('gives the confirmations no line for the game alone, a line for the packs and one for the mods', () => {
    expect(launchEnvironmentLines(t, 'en', environment({}))).toEqual([])
    const both = environment({
      resourcePacks: [{ sha256: sha('c'), name: 'Crisp' }] as CollectionProfile['resourcePacks'],
      mods: [{ sha256: sha('b'), name: 'Ruby \u202ETools' }],
    })
    expect(launchEnvironmentLines(t, 'en', both)).toEqual([
      'collections:launchEnvironment.packs {"count":1,"names":"Crisp"}',
      'collections:launchEnvironment.mods {"count":1,"names":"\u2068Ruby \u202ETools\u2069"}',
    ])
  })
})
