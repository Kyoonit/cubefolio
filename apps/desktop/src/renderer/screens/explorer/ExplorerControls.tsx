// The controls above the grid: the control row with the instant search (marked `data-mas-search`:
// Ctrl+K and / place the cursor in it) and its "did you mean", the filters with the count of each value, the chips of the
// filters in force, the sort, the size of the thumbnails and the folding of the variants.
import {
  EXPLORER_SORTS,
  type ExplorerFacets,
  type ExplorerFilters,
  type ExplorerSearch,
  type ExplorerSort,
} from '@mas/contracts/ipc'
import { SlidersHorizontal } from 'lucide-react'
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { describedBy, Field, fieldIds } from '../../components/Field.tsx'
import { FilterChips } from '../../components/FilterChips.tsx'
import { Icon } from '../../components/Icon.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { Select, type SelectOption } from '../../components/Select.tsx'
import { Switch } from '../../components/Switch.tsx'
import { TextField } from '../../components/TextField.tsx'
import { THUMBNAIL_SIZES, type ThumbnailSize } from '../../components/Thumbnail.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { formatNumber } from '../collections/format.ts'
import {
  CHOICE_FILTERS,
  chipOfId,
  chipViews,
  choiceLabel,
  correctedText,
  dayEndIso,
  dayOfIso,
  dayStartIso,
  facetChoices,
  filterChipsOf,
  filterCount,
  filterNamesOf,
  packIdsOf,
  PROVENANCE_FILTERS,
  provenanceFilterOffered,
  type ChoiceFilter,
} from './explorerLogic.ts'

/** Time after the last key before the text is searched: each key does not start a search. */
const SEARCH_DELAY_MS = 120

/**
 * The control row above the grid (D-140): the collection, the search and the way to the gallery on
 * one line, their labels above and their controls aligned top and bottom; the hint of the search and
 * its "did you mean" under the whole row. On a narrow page the row wraps, each line still aligned
 * (explorer.css). In the document, the order is the order read: collection, search, gallery, then
 * the suggestion.
 */
export function ExplorerBar({
  initialText,
  collection,
  mode,
}: {
  readonly initialText: string
  /** The collection's select, and its "frozen" badge. */
  readonly collection: ReactNode
  /** The way to the entity gallery, or back from it. */
  readonly mode: ReactNode
}) {
  const { t } = useTranslation('explorer')
  const app = useAppState()
  const [text, setText] = useState(initialText)
  const corrected = useStore(app.explorer, (state) => state.results.data?.corrected ?? NO_CORRECTION)
  const searched = useStore(app.explorer, (state) => state.query.text)

  useEffect(() => {
    if (text === app.explorer.getState().query.text) return
    const timer = setTimeout(() => void app.explorer.setQuery({ text }), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [app, text])

  const suggestion = correctedText(searched, corrected)
  return (
    <div className="mas-explorer-bar">
      <div className="mas-explorer-bar__collection">{collection}</div>
      <div className="mas-explorer-bar__search" data-mas-search="">
        <TextField
          type="search"
          label={t('search.label')}
          placeholder={t('search.placeholder')}
          hint={t('search.hint')}
          value={text}
          onChange={setText}
          onEnter={() => void app.explorer.setQuery({ text })}
        />
      </div>
      <div className="mas-explorer-bar__mode">{mode}</div>
      {corrected.length > 0 && suggestion !== searched ? (
        <p className="mas-explorer-bar__corrected" role="status">
          <span>{t('search.corrected')}</span>{' '}
          <Button variant="quiet" size="sm" onClick={() => setText(suggestion)}>
            {t('search.didYouMean', { text: suggestion })}
          </Button>
        </p>
      ) : null}
    </div>
  )
}

const NO_CORRECTION: ExplorerSearch['corrected'] = []
const NO_SOURCES: ExplorerSearch['sources'] = []
const NO_MODS: ExplorerSearch['mods'] = []

/** A day of a date field (`yyyy-mm-dd`), between the first and last dates known. */
function DayField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  readonly label: string
  readonly value: string
  readonly min: string
  readonly max: string
  readonly onChange: (day: string) => void
}) {
  const ids = fieldIds(useId())
  return (
    <Field ids={ids} label={label}>
      <input
        id={ids.control}
        className="mas-input mas-explorer-date"
        type="date"
        value={value}
        min={min === '' ? undefined : min}
        max={max === '' ? undefined : max}
        aria-describedby={describedBy(ids, undefined, undefined)}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  )
}

export function FiltersPanel({
  facets,
  filters,
  gallery,
  sources,
  mods,
}: {
  readonly facets: ExplorerFacets
  readonly filters: ExplorerFilters
  /** The entity gallery: its type filter stays, and is not offered. */
  readonly gallery: boolean
  /** Wave U7 (D-240): what the Source, Pack and Mod filters name (`ExplorerSearch.sources`, `.mods`). */
  readonly sources: ExplorerSearch['sources']
  readonly mods: ExplorerSearch['mods']
}) {
  const { t, i18n } = useTranslation('explorer')
  const language = i18n.language
  const app = useAppState()
  const packIds = useMemo(() => packIdsOf(sources), [sources])
  const valueNames = useMemo(() => filterNamesOf(sources, mods), [sources, mods])
  const names: ChoiceFilter[] = [
    ...CHOICE_FILTERS.filter((name) => !(gallery && name === 'types')),
    ...PROVENANCE_FILTERS.filter((name) =>
      provenanceFilterOffered(facets, name, (filters[name] ?? []) as readonly string[], packIds),
    ),
  ]
  const count = filterCount(filters) - (gallery ? (filters.types?.length ?? 0) : 0)

  const choose = (name: ChoiceFilter, value: string) => {
    if (value === '') return
    // The values offered come from the engine's facets of this filter.
    void app.explorer.addFilterValue<ChoiceFilter>(name, value)
  }

  const variantOptions: SelectOption<'' | 'with' | 'without'>[] = [
    { value: '', label: t('filters.any') },
    {
      value: 'with',
      label: t('filters.choice', {
        value: t('values.variants.with'),
        number: formatNumber(language, facets.variants.with),
      }),
    },
    {
      value: 'without',
      label: t('filters.choice', {
        value: t('values.variants.without'),
        number: formatNumber(language, facets.variants.without),
      }),
    },
  ]
  const dates = facets.addedDates
  const first = dayOfIso(dates?.first)
  const last = dayOfIso(dates?.last)

  return (
    <details className="mas-explorer-filters">
      <summary className="mas-explorer-filters__summary">
        <Icon icon={SlidersHorizontal} size="sm" />
        <span>{count === 0 ? t('filters.title') : t('filters.titleCount', { count })}</span>
      </summary>
      <div className="mas-explorer-filters__body">
        {names.map((name) => {
          const chosen = (filters[name] ?? []) as readonly string[]
          const choices = facetChoices(facets, name, chosen, packIds)
          return (
            <Select
              key={name}
              label={t(`filters.names.${name}`)}
              value=""
              disabled={choices.length === 0}
              options={[
                { value: '', label: choices.length === 0 ? t('filters.none') : t('filters.add') },
                ...choices.map((choice) => ({
                  value: choice.value,
                  label: choiceLabel(t, language, name, choice, valueNames),
                })),
              ]}
              onChange={(value) => choose(name, value)}
            />
          )
        })}
        <Select
          label={t('filters.names.variants')}
          value={filters.variants ?? ''}
          options={variantOptions}
          onChange={(value) => void app.explorer.setFilter('variants', value === '' ? undefined : value)}
        />
        {dates === null ? null : (
          <>
            <DayField
              label={t('filters.names.addedFrom')}
              value={dayOfIso(filters.addedFrom)}
              min={first}
              max={last}
              onChange={(day) => void app.explorer.setFilter('addedFrom', dayStartIso(day) ?? undefined)}
            />
            <DayField
              label={t('filters.names.addedTo')}
              value={dayOfIso(filters.addedTo)}
              min={first}
              max={last}
              onChange={(day) => void app.explorer.setFilter('addedTo', dayEndIso(day) ?? undefined)}
            />
          </>
        )}
      </div>
    </details>
  )
}

export function FilterBar({ gallery }: { readonly gallery: boolean }) {
  const { t, i18n } = useTranslation('explorer')
  const app = useAppState()
  const filters = useStore(app.explorer, (state) => state.query.filters)
  const sources = useStore(app.explorer, (state) => state.results.data?.sources ?? NO_SOURCES)
  const mods = useStore(app.explorer, (state) => state.results.data?.mods ?? NO_MODS)
  const valueNames = useMemo(() => filterNamesOf(sources, mods), [sources, mods])
  const shown = filterChipsOf(filters).filter((chip) => !(gallery && chip.name === 'types'))
  return (
    <FilterChips
      label={t('filters.inForce')}
      chips={chipViews(t, i18n.language, shown, valueNames)}
      onRemove={(id) => {
        const chip = chipOfId(id)
        if (chip !== null) void app.explorer.removeFilterChip(chip)
      }}
      onClearAll={() => void app.explorer.setQuery({ filters: gallery ? { types: ['entity'] } : {} })}
    />
  )
}

export function ViewControls({
  size,
  onSize,
  gallery,
}: {
  readonly size: ThumbnailSize
  readonly onSize: (size: ThumbnailSize) => void
  readonly gallery: boolean
}) {
  const { t } = useTranslation('explorer')
  const app = useAppState()
  const sort = useStore(app.explorer, (state) => state.query.sort)
  const group = useStore(app.explorer, (state) => state.query.group)
  return (
    <div className="mas-explorer-view">
      <Select<ExplorerSort>
        label={t('view.sort')}
        value={sort}
        options={EXPLORER_SORTS.map((value) => ({ value, label: t(`view.sorts.${value}`) }))}
        onChange={(value) => void app.explorer.setQuery({ sort: value })}
      />
      <div className="mas-explorer-view__size">
        <span className="mas-explorer-view__label">{t('view.size')}</span>
        <SegmentedControl<ThumbnailSize>
          label={t('view.size')}
          size="sm"
          value={size}
          options={THUMBNAIL_SIZES.map((value) => ({ value, label: t(`view.sizes.${value}`) }))}
          onChange={onSize}
        />
      </div>
      {gallery ? null : (
        <Switch
          label={t('view.group')}
          checked={group}
          onChange={(checked) => void app.explorer.setQuery({ group: checked, groupOf: null })}
        />
      )}
    </div>
  )
}
