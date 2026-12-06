// The profile of a collection in words, for the detail and the wizard's recap (its sizes, wave U3), and
// its environment (packs U6A, mods U6B) for the detail and the confirmations of a generation or update.
import { ASSET_CATEGORIES, collectionSizes, type CollectionProfile } from '@mas/contracts'
import { type TFunction } from 'i18next'
import { type Property } from '../../components/PropertyList.tsx'
import { isolated } from '../environment/modsLogic.ts'
import { formatList, formatNumber } from './format.ts'
import { RENDER_VIEWS } from './wizardLogic.ts'

export function viewsText(t: TFunction, language: string, include: CollectionProfile['include']): string {
  const views = RENDER_VIEWS.filter((view) => include[view]).map((view) => t(`collections:view.${view}.label`))
  return views.length === 0 ? t('collections:profile.nothing') : formatList(language, views)
}

export function categoriesText(t: TFunction, language: string, include: CollectionProfile['include']): string {
  if (include.categories === 'all') return t('collections:profile.allCategories')
  const chosen = ASSET_CATEGORIES.filter(
    (category) => include.categories !== 'all' && include.categories.includes(category),
  )
  return formatList(
    language,
    chosen.map((category) => t(`collections:category.${category}`)),
  )
}

export function renderText(t: TFunction, language: string, render: CollectionProfile['render']): string {
  return t('collections:profile.renderValue', {
    size: formatNumber(language, render.size),
    supersample: render.supersample,
    glint: t(`collections:glint.${render.glint}`),
    padding: formatNumber(language, render.paddingPercent),
  })
}

/**
 * The sizes of a collection in words (wave U3): "512 px" for one size; for several, the list and
 * which one Minecraft renders, the others being derived by the exports.
 */
export function collectionSizesText(
  t: TFunction,
  language: string,
  profile: Pick<CollectionProfile, 'render' | 'sizes'>,
): string {
  const px = (size: number) => t('collections:wizard.render.sizeValue', { size: formatNumber(language, size) })
  const sizes = collectionSizes(profile)
  if (sizes.length < 2) return px(profile.render.size)
  return t('collections:profile.sizesSeveral', {
    sizes: formatList(language, sizes.map(px)),
    master: px(profile.render.size),
  })
}

export function entitiesText(t: TFunction, language: string, profile: CollectionProfile): string {
  const { render, include } = profile
  if (!include.entity) return t('collections:profile.noEntities')
  return t('collections:profile.entitiesValue', {
    scale: t(`collections:scale.${render.entityScale}`),
    cameras: formatList(
      language,
      render.cameras.map((camera) => t(`collections:camera.${camera}`)),
    ),
    babies: t(include.includeBabies ? 'collections:profile.babiesIn' : 'collections:profile.babiesOut'),
    fish: t(`collections:fish.${include.tropicalFish}`),
  })
}

// `modLoader` (wave U6C, D-231): `neoforge` for NeoForge mods; absent for Fabric mods, as in U6B.
type ProfileEnvironment = Pick<CollectionProfile, 'resourcePacks' | 'mods'> & {
  readonly modLoader?: CollectionProfile['modLoader']
}

/** The resource packs of a profile (wave U6A): none, or how many and their names, top first. */
export function packsText(t: TFunction, language: string, profile: ProfileEnvironment): string {
  const packs = profile.resourcePacks
  if (packs.length === 0) return t('collections:detail.profile.packsNone')
  return t('collections:detail.profile.packsList', {
    count: packs.length,
    names: formatList(
      language,
      packs.map((pack) => pack.name),
    ),
  })
}

/**
 * The mods of a profile (wave U6B, D-219), said as the packs are: none, or how many and their names, each
 * isolated (`isolated`: a name read from a jar cannot reorder the sentence, review P3-6). Wave U6C: the
 * sentence names their loader, Fabric (`modsList`) or NeoForge (`modsListNeoforge`).
 */
export function modsText(t: TFunction, language: string, profile: ProfileEnvironment): string {
  const mods = profile.mods ?? []
  if (mods.length === 0) return t('collections:detail.profile.modsNone')
  const key = profile.modLoader === 'neoforge' ? 'modsListNeoforge' : 'modsList'
  return t(`collections:detail.profile.${key}`, {
    count: mods.length,
    names: formatList(
      language,
      mods.map((mod) => isolated(mod.name)),
    ),
  })
}

/**
 * What the confirmation of a generation or an update says of the environment (U6B review R): the packs the
 * game loads and the mods it starts with (their own code runs, D-225); nothing for the game alone, so a
 * vanilla collection's confirmation is unchanged. Wave U6C: the mods line names their loader (D-231).
 */
export function launchEnvironmentLines(t: TFunction, language: string, profile: ProfileEnvironment): string[] {
  const packs = profile.resourcePacks
  const mods = profile.mods ?? []
  const modsKey = profile.modLoader === 'neoforge' ? 'modsNeoforge' : 'mods'
  return [
    ...(packs.length === 0
      ? []
      : [
          t('collections:launchEnvironment.packs', {
            count: packs.length,
            names: formatList(
              language,
              packs.map((pack) => pack.name),
            ),
          }),
        ]),
    ...(mods.length === 0
      ? []
      : [
          t(`collections:launchEnvironment.${modsKey}`, {
            count: mods.length,
            names: formatList(
              language,
              mods.map((mod) => isolated(mod.name)),
            ),
          }),
        ]),
  ]
}

/** The lines of a profile: content, render, entities and names. */
export function profileProperties(t: TFunction, language: string, profile: CollectionProfile): Property[] {
  return [
    {
      id: 'content',
      label: t('collections:profile.content'),
      value: t('collections:profile.contentValue', {
        views: viewsText(t, language, profile.include),
        categories: categoriesText(t, language, profile.include),
      }),
    },
    { id: 'render', label: t('collections:profile.render'), value: renderText(t, language, profile.render) },
    { id: 'sizes', label: t('collections:profile.sizes'), value: collectionSizesText(t, language, profile) },
    { id: 'entities', label: t('collections:profile.entities'), value: entitiesText(t, language, profile) },
    {
      id: 'names',
      label: t('collections:profile.names'),
      value: formatList(language, [...profile.languages]),
      mono: true,
    },
  ]
}
