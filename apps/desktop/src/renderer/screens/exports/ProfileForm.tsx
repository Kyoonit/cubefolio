// The form of a personal export profile (wave 09): its name and label, the size or sizes (wave U3: one
// folder `<N>px/` per size) and folders of the images, what the export writes, the sprite sheets, the elements it keeps and the languages of the
// names. Each field says what to change in the user's words (exportLogic.ts); the profile is checked
// at last by the contract (ExportProfileSchema), then saved by the engine, which may still refuse it.
import {
  ASSET_CATEGORIES,
  ASSET_STATUSES,
  ASSET_TYPES,
  EXPORT_FORMATS,
  EXPORT_LAYOUTS,
  RENDER_TYPES,
  SPRITE_GROUPINGS,
  type ExportProfile,
} from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { CircleAlert } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Icon } from '../../components/Icon.tsx'
import { Select } from '../../components/Select.tsx'
import { TextField } from '../../components/TextField.tsx'
import { errorProps } from '../collections/errorProps.ts'
import { SizeChecks } from './SizeChecks.tsx'
import { sizeOptions } from './sizeLogic.ts'
import {
  profileOfDraft,
  toggled,
  type DraftField,
  type DraftProblems,
  type ProfileDraft,
  type TextOf,
} from './exportLogic.ts'
import './exports.css'

/** Checkboxes under one legend, wrapping on as many lines as they need. */
function CheckGroup({
  legend,
  error,
  children,
}: {
  readonly legend: ReactNode
  readonly error?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <fieldset className="mas-export-checks" data-invalid={error === undefined ? undefined : true}>
      <legend className="mas-export-checks__legend">{legend}</legend>
      <div className="mas-export-checks__options">{children}</div>
      {error === undefined ? null : (
        <p className="mas-field__error">
          <Icon icon={CircleAlert} size="sm" />
          <span>{error}</span>
        </p>
      )}
    </fieldset>
  )
}

export interface ProfileFormProps {
  readonly title: ReactNode
  readonly initial: ProfileDraft
  /** The profile edited, which may keep its name; null for a new one. */
  readonly replaces: string | null
  /** Names taken, built-in and personal. */
  readonly taken: ReadonlySet<string>
  readonly busy: boolean
  /** Why the engine refused the last save. */
  readonly error: IpcError | null
  readonly onSave: (profile: ExportProfile) => void
  readonly onCancel: () => void
}

export function ProfileForm({ title, initial, replaces, taken, busy, error, onSave, onCancel }: ProfileFormProps) {
  const { t, i18n } = useTranslation('exports')
  const [draft, setDraft] = useState(initial)
  const [tried, setTried] = useState(false)
  const [openedPixels] = useState(() =>
    initial.sizes.filter((size) => size !== 'source' && /^\d+$/.test(size)).map(Number),
  )
  const outcome = profileOfDraft(draft, taken, replaces)
  const problems: DraftProblems = outcome.ok ? {} : outcome.problems
  const shownError = (field: DraftField): { error?: string } => {
    const problem: TextOf | undefined = problems[field]
    // The name is checked as it is typed; the other fields once a save was tried.
    if (problem === undefined || (!tried && field !== 'name')) return {}
    return { error: t(problem.key, problem.values) }
  }
  const set = <K extends keyof ProfileDraft>(field: K, value: ProfileDraft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }))

  // The presets, and a size written by hand outside them (offered so that it can be kept or removed;
  // one the form opened with stays offered once unticked).
  const pixels = draft.sizes.filter((size) => size !== 'source' && /^\d+$/.test(size)).map(Number)
  const sizes: string[] = ['source', ...sizeOptions([...openedPixels, ...pixels]).map(String)]
  const sprites = draft.formats.includes('sprites')

  return (
    <form
      className="mas-inline-form mas-export-form"
      onSubmit={(event) => {
        event.preventDefault()
        setTried(true)
        if (outcome.ok) onSave(outcome.profile)
      }}
    >
      <h3 className="mas-export-panel__subtitle">{title}</h3>
      <div className="mas-inline-form__fields">
        <TextField
          label={t('form.name.label')}
          value={draft.name}
          onChange={(value) => set('name', value)}
          hint={t('form.name.hint')}
          {...shownError('name')}
          mono
          required
        />
        <TextField
          label={t('form.label.label')}
          value={draft.label}
          onChange={(value) => set('label', value)}
          hint={t('form.label.hint')}
          {...shownError('label')}
        />
        <Select
          label={t('form.layout.label')}
          value={draft.layout}
          options={EXPORT_LAYOUTS.map((layout) => ({ value: layout, label: t(`form.layout.${layout}`) }))}
          onChange={(value) => set('layout', value)}
        />
      </div>
      <SizeChecks<string>
        legend={t('form.size.label')}
        options={sizes.map((size) => ({
          value: size,
          label: size === 'source' ? t('form.size.source') : t('describe.size', { size }),
        }))}
        chosen={draft.sizes}
        onToggle={(size, on) =>
          set(
            'sizes',
            sizes.filter((item) => (item === size ? on : draft.sizes.includes(item))),
          )
        }
        hint={t('form.size.hint')}
        {...shownError('sizes')}
      />
      <CheckGroup legend={t('form.formats.legend')} {...shownError('formats')}>
        {EXPORT_FORMATS.map((format) => (
          <Checkbox
            key={format}
            label={t(`form.formats.${format}`)}
            checked={draft.formats.includes(format)}
            onChange={(on) => set('formats', toggled(draft.formats, format, on, EXPORT_FORMATS))}
          />
        ))}
      </CheckGroup>
      <Checkbox
        label={t('form.zip.label')}
        description={t('form.zip.description')}
        checked={draft.zip}
        onChange={(on) => set('zip', on)}
      />
      {sprites ? (
        <fieldset className="mas-export-checks">
          <legend className="mas-export-checks__legend">{t('form.sprites.legend')}</legend>
          <div className="mas-inline-form__fields">
            <TextField
              label={t('form.sprites.tile')}
              value={draft.tile}
              onChange={(value) => set('tile', value)}
              {...shownError('tile')}
              mono
            />
            <TextField
              label={t('form.sprites.columns')}
              value={draft.columns}
              onChange={(value) => set('columns', value)}
              {...shownError('columns')}
              mono
            />
            <TextField
              label={t('form.sprites.maxSheetSize')}
              value={draft.maxSheetSize}
              onChange={(value) => set('maxSheetSize', value)}
              {...shownError('maxSheetSize')}
              mono
            />
            <Select
              label={t('form.sprites.groupBy')}
              value={draft.groupBy}
              options={SPRITE_GROUPINGS.map((grouping) => ({
                value: grouping,
                label: t(`form.sprites.grouping.${grouping}`),
              }))}
              onChange={(value) => set('groupBy', value)}
            />
          </div>
        </fieldset>
      ) : null}
      <CheckGroup legend={t('form.include.types')} {...shownError('types')}>
        {ASSET_TYPES.map((type) => (
          <Checkbox
            key={type}
            label={t(`explorer:values.types.${type}`)}
            checked={draft.types.includes(type)}
            onChange={(on) => set('types', toggled(draft.types, type, on, ASSET_TYPES))}
          />
        ))}
      </CheckGroup>
      <CheckGroup legend={t('form.include.renders')} {...shownError('renders')}>
        {RENDER_TYPES.map((render) => (
          <Checkbox
            key={render}
            label={t(`explorer:values.renders.${render}`)}
            checked={draft.renders.includes(render)}
            onChange={(on) => set('renders', toggled(draft.renders, render, on, RENDER_TYPES))}
          />
        ))}
      </CheckGroup>
      <CheckGroup legend={t('form.include.categories')} {...shownError('categories')}>
        {ASSET_CATEGORIES.map((category) => (
          <Checkbox
            key={category}
            label={t(`explorer:values.categories.${category}`)}
            checked={draft.categories.includes(category)}
            onChange={(on) => set('categories', toggled(draft.categories, category, on, ASSET_CATEGORIES))}
          />
        ))}
      </CheckGroup>
      <CheckGroup legend={t('form.include.statuses')} {...shownError('statuses')}>
        {ASSET_STATUSES.map((status) => (
          <Checkbox
            key={status}
            label={t(`explorer:values.statuses.${status}`)}
            checked={draft.statuses.includes(status)}
            onChange={(on) => set('statuses', toggled(draft.statuses, status, on, ASSET_STATUSES))}
          />
        ))}
      </CheckGroup>
      <Checkbox
        label={t('form.include.variants')}
        description={t('form.include.variantsHint')}
        checked={draft.variants}
        onChange={(on) => set('variants', on)}
      />
      <TextField
        label={t('form.languages.label')}
        value={draft.languages}
        onChange={(value) => set('languages', value)}
        hint={t('form.languages.hint')}
        {...shownError('languages')}
        mono
      />
      {tried && problems.profile !== undefined ? (
        <p className="mas-field__error">
          <Icon icon={CircleAlert} size="sm" />
          <span>{t(problems.profile.key, problems.profile.values)}</span>
        </p>
      ) : null}
      {error === null ? null : (
        <ErrorState
          size="inline"
          title={t('settings.saveFailed')}
          untouched={t('settings.untouched')}
          {...errorProps(i18n, error)}
        />
      )}
      <div className="mas-page__actions">
        <Button variant="primary" type="submit" loading={busy} disabled={busy || (tried && !outcome.ok)}>
          {t('form.save')}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          {t('common:actions.cancel')}
        </Button>
      </div>
    </form>
  )
}
