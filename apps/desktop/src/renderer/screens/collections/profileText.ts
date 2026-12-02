// The profile of a collection in words, for the detail and the wizard's recap.
import { ASSET_CATEGORIES, type CollectionProfile } from '@mas/contracts'
import { type TFunction } from 'i18next'
import { type Property } from '../../components/PropertyList.tsx'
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
    { id: 'entities', label: t('collections:profile.entities'), value: entitiesText(t, language, profile) },
    {
      id: 'names',
      label: t('collections:profile.names'),
      value: formatList(language, [...profile.languages]),
      mono: true,
    },
  ]
}
