// First step of the wizard: the name and id of the collection, its kind, and its version of
// Minecraft from versions.list. A version that cannot be rendered stays listed, disabled, with why
// (its support status, wave U4); a partly supported one says which renders are proven.
import { COLLECTION_KINDS, type VersionsList } from '@mas/contracts'
import { useTranslation } from 'react-i18next'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { Switch } from '../../components/Switch.tsx'
import { TextField } from '../../components/TextField.tsx'
import { EngineText } from '../versions/EngineText.tsx'
import { SupportBadge, useRenderList } from '../versions/SupportStatus.tsx'
import { ChoiceGroup } from './ChoiceGroup.tsx'
import { FolderPreview, type FolderCheck } from './FolderPreview.tsx'
import { formatDate } from './format.ts'
import { Section } from './PageParts.tsx'
import { errorProps } from './errorProps.ts'
import { errorOf } from './reasonText.ts'
import './screens.css'
import { type EngineQuery } from './useEngineQuery.ts'
import {
  chooseKind,
  chooseVersion,
  setId,
  setName,
  versionChoices,
  type StepErrors,
  type VersionChoice,
  type WizardDraft,
} from './wizardLogic.ts'

export interface VersionFilters {
  readonly showSnapshots: boolean
  readonly showAll: boolean
}

export interface VersionStepProps {
  readonly draft: WizardDraft
  readonly onChange: (draft: WizardDraft) => void
  readonly errors: StepErrors
  readonly versions: EngineQuery<VersionsList>
  readonly taken: ReadonlySet<string>
  /** The folder the name gives, asked from the engine (D-139). */
  readonly folder: FolderCheck
  readonly filters: VersionFilters
  readonly onFilters: (filters: VersionFilters) => void
}

export function VersionStep({
  draft,
  onChange,
  errors,
  versions,
  taken,
  folder,
  filters,
  onFilters,
}: VersionStepProps) {
  const { t, i18n } = useTranslation('collections')
  const renderList = useRenderList()
  const list = versions.data
  const latestRelease = list?.catalog.latest.release ?? null
  const choices = list === null ? null : versionChoices(list, { ...filters, keep: draft.version })

  const pick = (id: string) => {
    const version = list?.versions.find((item) => item.id === id)
    if (version === undefined) return
    const defaultName = t('wizard.defaultName', { version: id })
    onChange(chooseVersion(draft, { id, type: version.type, latestRelease, defaultName }, taken))
  }

  const meta = (choice: VersionChoice) => (
    <>
      {choice.latest === 'release' ? <StatusBadge status="new">{t('wizard.version.latestRelease')}</StatusBadge> : null}
      {choice.latest === 'snapshot' ? (
        <StatusBadge status="new">{t('wizard.version.latestSnapshot')}</StatusBadge>
      ) : null}
      {choice.type === 'release' ? null : <StatusBadge status="info">{t(`versionType.${choice.type}`)}</StatusBadge>}
      {choice.support.status === 'supported' ? null : <SupportBadge status={choice.support.status} />}
      {choice.installed ? <StatusBadge status="ok">{t('wizard.version.installed')}</StatusBadge> : null}
    </>
  )

  /** Under a version that can be chosen: its family, and what is proven when only a part is. */
  const description = (choice: VersionChoice): string => {
    const family = t('wizard.version.supported', { family: choice.family ?? '' })
    return choice.support.status === 'partial'
      ? `${family} ${t('versions:support.partial', { kinds: renderList(choice.support.coverage) })}`
      : family
  }

  /** Why a version cannot be chosen. */
  const reason = (choice: VersionChoice) => {
    const why = t(`wizard.version.reason.${choice.support.reason ?? 'no-agent'}`, { family: choice.family ?? '' })
    return choice.support.detail === null ? (
      why
    ) : (
      <>
        {why} <EngineText text={choice.support.detail} />
      </>
    )
  }

  return (
    <div className="mas-wizard">
      <div className="mas-wizard__fields">
        <TextField
          label={t('wizard.version.name')}
          value={draft.name}
          onChange={(name) => onChange(setName(draft, name, taken))}
          hint={
            <>
              {t('wizard.version.nameHint')}
              <FolderPreview folder={folder} onUse={(name) => onChange(setName(draft, name, taken))} />
            </>
          }
          {...errorOf(t, errors.name)}
          required
        />
        <TextField
          label={t('wizard.version.id')}
          value={draft.id}
          onChange={(id) => onChange(setId(draft, id, taken))}
          hint={t('wizard.version.idHint')}
          {...errorOf(t, errors.id)}
          mono
          required
        />
      </div>

      <ChoiceGroup
        legend={t('wizard.version.kind')}
        value={draft.kind}
        options={COLLECTION_KINDS.map((kind) => ({
          value: kind,
          label: t(`kind.${kind}`),
          description: t(`kindDescription.${kind}`),
        }))}
        onChange={(kind) => onChange(chooseKind(draft, kind))}
        hint={t('wizard.version.kindHint')}
      />

      <Section
        heading={t('wizard.version.title')}
        sub={
          list === null
            ? t('wizard.version.sub')
            : t('wizard.version.catalog', {
                date: formatDate(i18n.language, list.catalog.fetchedAt, true),
              })
        }
      >
        <div className="mas-wizard__checks">
          <Switch
            label={t('wizard.version.showSnapshots')}
            checked={filters.showSnapshots}
            onChange={(showSnapshots) => onFilters({ ...filters, showSnapshots })}
          />
          <Switch
            label={t('wizard.version.showAll')}
            description={t('wizard.version.showAllHint')}
            checked={filters.showAll}
            onChange={(showAll) => onFilters({ ...filters, showAll })}
          />
        </div>
        {choices === null ? (
          versions.status === 'error' && versions.error !== null ? (
            <ErrorState
              size="inline"
              title={t('wizard.version.error.title')}
              untouched={t('wizard.version.error.untouched')}
              {...errorProps(i18n, versions.error)}
              action={<Button onClick={versions.reload}>{t('common:actions.retry')}</Button>}
            />
          ) : (
            <SkeletonGroup label={t('wizard.version.loading')}>
              <Skeleton lines={6} />
            </SkeletonGroup>
          )
        ) : (
          <ChoiceGroup
            legend={t('wizard.version.legend')}
            layout="list"
            value={draft.version}
            options={choices.choices.map((choice) => ({
              value: choice.id,
              label: (
                <span className="mas-page__mono">
                  <BreakableText text={choice.id} fit />
                </span>
              ),
              meta: meta(choice),
              disabled: !choice.supported,
              ...(choice.supported ? { description: description(choice) } : { reason: reason(choice) }),
            }))}
            onChange={pick}
            {...(choices.hidden > 0 ? { hint: t('wizard.version.hidden', { count: choices.hidden }) } : {})}
            {...errorOf(t, errors.version)}
          />
        )}
      </Section>
    </div>
  )
}
