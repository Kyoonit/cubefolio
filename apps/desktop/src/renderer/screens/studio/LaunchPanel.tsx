// Launching a render from the studio: a collection, then everything or only some render types or
// categories. A collection never integrated has a first generation (collections.generate, of
// everything); the others render chosen elements again (collections.regenerate), staged like a
// preview and decided in Updates. Each launch says why it is not offered, and asks first.
import { ASSET_CATEGORIES, RENDER_TYPES } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { Play } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { Select } from '../../components/Select.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { type CollectionRow } from '../../state/collectionsStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatList } from '../collections/format.ts'
import { Section } from '../collections/PageParts.tsx'
import { launchEnvironmentLines } from '../collections/profileText.ts'
import { useCollectionEnvironment } from '../collections/useCollectionEnvironment.ts'
import {
  isFirstGeneration,
  LAUNCH_MODES,
  launchBlock,
  launchRequest,
  launchScope,
  toggled,
  type LaunchChoice,
  type LaunchContext,
  type LaunchRequest,
} from './studioLogic.ts'
import './studio.css'

export interface LaunchPanelProps {
  readonly rows: readonly CollectionRow[]
  readonly choice: LaunchChoice
  readonly onChange: (choice: LaunchChoice) => void
  readonly context: LaunchContext
  /** The list of collections is still read. */
  readonly loading: boolean
}

export function LaunchPanel({ rows, choice, onChange, context, loading }: LaunchPanelProps) {
  const { t, i18n } = useTranslation('studio')
  const app = useAppState()
  const navigation = useNavigation()
  const [confirming, setConfirming] = useState<LaunchRequest | null>(null)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)
  // Wave U6B (review R): the packs and mods the game starts with, read while the launch is confirmed.
  const chosenEnvironment = useCollectionEnvironment(confirming === null ? null : (choice.collectionId ?? null))

  if (rows.length === 0) {
    return (
      <Section heading={t('launch.title')} sub={t('launch.sub')}>
        {loading ? (
          <SkeletonGroup label={t('launch.loading')}>
            <Skeleton lines={3} />
          </SkeletonGroup>
        ) : (
          <EmptyState
            title={t('launch.noCollections.title')}
            description={t('launch.noCollections.body')}
            action={
              <Button variant="primary" onClick={() => navigation.navigate({ screen: 'collection-new' })}>
                {t('launch.noCollections.action')}
              </Button>
            }
          />
        )}
      </Section>
    )
  }

  const row = rows.find((item) => item.id === choice.collectionId) ?? null
  const first = row !== null && isFirstGeneration(row)
  const block = launchBlock(choice, row, context)
  const request = launchRequest(choice, row)
  const scope = launchScope(choice, row)
  const name = row?.collection.name ?? row?.id ?? ''
  const version = row?.collection.minecraftVersion ?? ''
  const environment = chosenEnvironment === null ? [] : launchEnvironmentLines(t, i18n.language, chosenEnvironment)
  const everything = scope === null || scope.kind === 'all'
  const what = everything
    ? t('launch.what.all')
    : scope.kind === 'renders'
      ? t('launch.what.renders', {
          list: formatList(
            i18n.language,
            scope.renders.map((render) => t(`collections:view.${render}.label`)),
          ),
        })
      : t('launch.what.categories', {
          list: formatList(
            i18n.language,
            scope.categories.map((category) => t(`collections:category.${category}`)),
          ),
        })

  const start = async (chosen: LaunchRequest) => {
    setStarting(true)
    setError(null)
    const outcome =
      chosen.command === 'collections.generate'
        ? await app.operations.generate(chosen.payload.id)
        : await app.client.call('collections.regenerate', chosen.payload)
    setStarting(false)
    setConfirming(null)
    if (!outcome.ok) setError(outcome.error)
  }

  const firstLaunch = confirming?.command === 'collections.generate'

  return (
    <Section heading={t('launch.title')} sub={t('launch.sub')}>
      <div className="mas-studio-launch">
        <Select
          label={t('launch.collection')}
          value={choice.collectionId ?? ''}
          options={[
            ...(row === null ? [{ value: '', label: t('launch.chooseCollection'), disabled: true }] : []),
            ...rows.map((item) => ({
              value: item.id,
              label: t('launch.collectionOption', {
                name: item.collection.name ?? item.id,
                version: item.collection.minecraftVersion ?? t('launch.unknownVersion'),
              }),
            })),
          ]}
          onChange={(collectionId) => onChange({ ...choice, collectionId })}
        />
        {row === null ? null : (
          <p className="mas-page__muted">
            {first ? t('launch.firstHint', { version }) : t('launch.regenerateHint', { version })}
          </p>
        )}
        <SegmentedControl
          label={t('launch.mode')}
          value={first ? 'all' : choice.mode}
          options={LAUNCH_MODES.map((mode) => ({
            value: mode,
            label: t(`launch.modes.${mode}`),
            disabled: first && mode !== 'all',
          }))}
          onChange={(mode) => onChange({ ...choice, mode })}
          disabled={row === null}
        />
        {first || choice.mode === 'all' ? null : (
          <fieldset className="mas-studio-launch__choices">
            <legend className="mas-studio-launch__legend">
              {choice.mode === 'renders' ? t('launch.rendersLegend') : t('launch.categoriesLegend')}
            </legend>
            <div className="mas-studio-launch__options">
              {choice.mode === 'renders'
                ? RENDER_TYPES.map((render) => (
                    <Checkbox
                      key={render}
                      label={t(`collections:view.${render}.label`)}
                      checked={choice.renders.includes(render)}
                      onChange={(on) =>
                        onChange({ ...choice, renders: toggled(RENDER_TYPES, choice.renders, render, on) })
                      }
                    />
                  ))
                : ASSET_CATEGORIES.map((category) => (
                    <Checkbox
                      key={category}
                      label={t(`collections:category.${category}`)}
                      checked={choice.categories.includes(category)}
                      onChange={(on) =>
                        onChange({
                          ...choice,
                          categories: toggled(ASSET_CATEGORIES, choice.categories, category, on),
                        })
                      }
                    />
                  ))}
            </div>
          </fieldset>
        )}
        <div className="mas-page__actions">
          <Button
            variant="primary"
            icon={Play}
            disabled={block !== null || starting || request === null}
            loading={starting}
            onClick={() => setConfirming(request)}
          >
            {first ? t('launch.startFirst') : t('launch.start')}
          </Button>
          {block === null ? null : <p className="mas-page__muted">{t(`blocked.${block}`, { version })}</p>}
          {block === 'license' ? (
            <Button size="sm" variant="quiet" onClick={() => navigation.navigate({ screen: 'settings' })}>
              {t('blocked.licenseAction')}
            </Button>
          ) : null}
          {block === 'staged' && row !== null ? (
            <Button
              size="sm"
              variant="quiet"
              onClick={() => navigation.navigate({ screen: 'updates', collectionId: row.id })}
            >
              {t('blocked.stagedAction')}
            </Button>
          ) : null}
        </div>
        {error === null ? null : (
          <ErrorState
            size="inline"
            title={t('launch.refused')}
            untouched={t('launch.refusedUntouched')}
            {...errorProps(i18n, error)}
          />
        )}
      </div>
      <ConfirmDialog
        open={confirming !== null}
        title={
          firstLaunch
            ? t('launch.confirm.titleFirst', { name })
            : everything
              ? t('launch.confirm.titleAll', { name })
              : t('launch.confirm.title', { name, what })
        }
        description={t('launch.confirm.description', { version })}
        affects={
          firstLaunch
            ? [
                t('launch.confirm.prepare', { version }),
                ...environment,
                t('launch.confirm.renderAll'),
                t('launch.confirm.staged'),
              ]
            : [
                ...environment,
                everything ? t('launch.confirm.renderAll') : t('launch.confirm.renderChosen', { what }),
                t('launch.confirm.staged'),
                t('launch.confirm.review'),
              ]
        }
        untouched={[t('launch.confirm.library'), t('launch.confirm.minecraft')]}
        confirmLabel={firstLaunch ? t('launch.startFirst') : t('launch.start')}
        cancelLabel={t('common:actions.cancel')}
        busy={starting}
        onConfirm={() => {
          if (confirming !== null) void start(confirming)
        }}
        onCancel={() => setConfirming(null)}
      />
    </Section>
  )
}
