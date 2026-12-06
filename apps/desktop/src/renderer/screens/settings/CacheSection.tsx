// The cache of the data folder (wave 07, section 6.7): what each part holds (cache.status), the
// versions of the store one by one, the Java runtimes and the game instances, the render cache shared
// across collections (wave U7, D-235: its buckets, refused buckets, entries and images), then the
// cleaning of a selection, confirmed and followed as an operation. The collections are never part of it.
import { type CacheDetail, type IpcError } from '@mas/contracts/ipc'
import { RefreshCw, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { errorMessage } from '../../shell/errors.ts'
import { formatBytes, formatNumber } from '../../shell/format.ts'
import { progressText, stageLabel } from '../../shell/operationText.ts'
import { InlineError, SettingRow, SettingsSection } from './SettingsParts.tsx'
import {
  cleanConfirmDescription,
  cleaningBlocked,
  EMPTY_CHOICE,
  keepExisting,
  rendersLocked,
  selectedBytes,
  selectionLocked,
  selectionOf,
  togglePart,
  toggleVersion,
  versionsCovered,
  type CacheChoice,
  type CachePart,
} from './settingsLogic.ts'

type CacheReading =
  | { readonly status: 'loading'; readonly data: CacheDetail | null }
  | { readonly status: 'ready'; readonly data: CacheDetail }
  | { readonly status: 'error'; readonly data: CacheDetail | null; readonly error: IpcError }

export function CacheSection() {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const [reading, setReading] = useState<CacheReading>({ status: 'loading', data: null })
  const [choice, setChoice] = useState<CacheChoice>(EMPTY_CHOICE)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState<IpcError | null>(null)
  const [operationId, setOperationId] = useState<string | null>(null)
  const followed = useStore(app.operations, (state) =>
    operationId === null ? null : (state.byId[operationId] ?? null),
  )
  const elsewhere = useStore(
    app.operations,
    (state) => state.active.find((operation) => operation.kind === 'cache-clean') ?? null,
  )
  const operation = followed ?? elsewhere
  const running = operation !== null && operation.state === 'running'

  const read = useCallback(
    (): Promise<void> =>
      app.client.call('cache.status', {}).then((outcome) => {
        if (outcome.ok) {
          setReading({ status: 'ready', data: outcome.value })
          setChoice((current) => keepExisting(current, outcome.value))
        } else {
          setReading((previous) => ({ status: 'error', data: previous.data, error: outcome.error }))
        }
      }),
    [app],
  )

  useEffect(() => {
    void read()
  }, [read])

  // Read again once the cleaning has ended, whatever its end.
  const endedId = operation !== null && operation.state !== 'running' ? operation.id : null
  useEffect(() => {
    if (endedId !== null) void read()
  }, [endedId, read])

  const load = (): void => {
    setReading((previous) => ({ status: 'loading', data: previous.data }))
    void read()
  }

  const detail = reading.data
  const selection = selectionOf(choice)
  const blocked = detail !== null && cleaningBlocked(detail)
  const rendersBusy = detail !== null && rendersLocked(detail)
  const choiceLocked = detail !== null && selectionLocked(detail, choice)
  const size = (bytes: number): string => formatBytes(bytes, i18n.language)

  const clean = (): void => {
    if (selection === null) return
    setStarting(true)
    setStartError(null)
    void app.operations.cleanCacheConfirmed(selection).then((outcome) => {
      setStarting(false)
      setConfirming(false)
      if (outcome.ok) {
        setOperationId(outcome.value.operationId)
        setChoice(EMPTY_CHOICE)
      } else {
        setStartError(outcome.error)
      }
    })
  }

  const partLabel = (part: CachePart): string => t(`cache.parts.${part}.label`)
  const affects =
    detail === null
      ? []
      : [
          ...choice.parts.map((part) =>
            t('cache.item', {
              name: partLabel(part),
              size: size(detail.status.parts.find((item) => item.part === part)?.bytes ?? 0),
            }),
          ),
          ...(versionsCovered(choice)
            ? []
            : choice.versions.map((id) =>
                t('cache.versionItem', {
                  id,
                  size: size(detail.versions.find((version) => version.id === id)?.bytes ?? 0),
                }),
              )),
          ...(choice.parts.includes('renders') ? [t('cache.renders.again')] : []),
        ]

  return (
    <SettingsSection id="cache" title={t('cache.title')} description={t('cache.description')}>
      {detail === null ? (
        reading.status === 'error' ? (
          <InlineError title={t('cache.unreadable')} error={reading.error} />
        ) : (
          <SkeletonGroup label={t('loading')}>
            <Skeleton lines={4} />
          </SkeletonGroup>
        )
      ) : (
        <>
          <SettingRow
            label={t('cache.total', { size: size(detail.status.totalBytes) })}
            hint={detail.status.dataDir}
            mono
          >
            <Button size="sm" variant="quiet" icon={RefreshCw} loading={reading.status === 'loading'} onClick={load}>
              {t('cache.refresh')}
            </Button>
          </SettingRow>
          {reading.status === 'error' ? <InlineError title={t('cache.unreadable')} error={reading.error} /> : null}
          <ul className="mas-cache">
            {detail.status.parts.map((part) => (
              <li key={part.part} className="mas-cache__part">
                <Checkbox
                  label={partLabel(part.part)}
                  description={t('cache.partDescription', {
                    description: t(`cache.parts.${part.part}.description`),
                    size: size(part.bytes),
                    count: part.files,
                  })}
                  checked={choice.parts.includes(part.part)}
                  // A locked render cache can still be unticked, so that it never blocks the rest.
                  disabled={
                    blocked || running || (part.part === 'renders' && rendersBusy && !choice.parts.includes('renders'))
                  }
                  onChange={(on) => setChoice((current) => togglePart(current, part.part, on))}
                />
                {part.part === 'renders' ? <RenderCacheFacts detail={detail} /> : null}
                {part.part === 'store' && detail.versions.length > 0 ? (
                  <ul className="mas-cache__items">
                    {detail.versions.map((version) => (
                      <li key={version.id}>
                        <Checkbox
                          label={<span className="mas-mono">{version.id}</span>}
                          description={size(version.bytes)}
                          checked={versionsCovered(choice) || choice.versions.includes(version.id)}
                          disabled={versionsCovered(choice) || blocked || running}
                          onChange={(on) => setChoice((current) => toggleVersion(current, version.id, on))}
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {part.part === 'runtimes' && detail.runtimes.length > 0 ? (
                  <ul className="mas-cache__items mas-cache__items--plain">
                    {detail.runtimes.map((runtime) => (
                      <li key={runtime.component} className="mas-cache__fact">
                        <span className="mas-mono">{runtime.component}</span>
                        <span className="mas-num">{size(runtime.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {part.part === 'instances' && detail.instances.length > 0 ? (
                  <ul className="mas-cache__items mas-cache__items--plain">
                    {detail.instances.map((instance) => (
                      <li key={instance.id} className="mas-cache__fact">
                        <span className="mas-mono">{instance.id}</span>
                        <span className="mas-num">{size(instance.bytes)}</span>
                        {instance.locked ? <StatusBadge status="running">{t('cache.inUse')}</StatusBadge> : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
          {blocked ? <p className="mas-panel__text">{t('cache.blocked')}</p> : null}
          <div className="mas-panel__actions">
            <Button
              variant="danger"
              icon={Trash2}
              disabled={selection === null || blocked || running || choiceLocked}
              onClick={() => setConfirming(true)}
            >
              {t('cache.clean')}
            </Button>
            {selection === null ? null : (
              <span className="mas-panel__text mas-num">
                {t('cache.selected', { size: size(selectedBytes(detail, choice)) })}
              </span>
            )}
          </div>
        </>
      )}
      {operation === null ? null : (
        <p className="mas-cache__operation" role="status">
          {operation.state === 'running' ? (
            <>
              <StatusBadge status="running">{t('common:status.running')}</StatusBadge>
              <span>
                {operation.progress === null
                  ? stageLabel(i18n, operation)
                  : t('cache.progress', {
                      stage: stageLabel(i18n, operation),
                      progress: progressText(i18n, operation.progress),
                    })}
              </span>
            </>
          ) : operation.state === 'succeeded' && operation.kind === 'cache-clean' ? (
            <>
              <StatusBadge status="ok">{t('common:status.succeeded')}</StatusBadge>
              <span>{t('cache.freed', { size: size(operation.result?.freedBytes ?? 0) })}</span>
            </>
          ) : (
            <>
              <StatusBadge status={operation.state === 'cancelled' ? 'cancelled' : 'error'}>
                {t(`common:status.${operation.state}`)}
              </StatusBadge>
              <span>{operation.error === null ? t('cache.notCleaned') : errorMessage(i18n, operation.error)}</span>
            </>
          )}
        </p>
      )}
      {startError === null ? null : <InlineError title={t('cache.startFailed')} error={startError} />}
      <ConfirmDialog
        open={confirming}
        tone="danger"
        title={t('cache.confirm.title')}
        description={t(`cache.confirm.${cleanConfirmDescription(choice)}`, {
          size: size(detail === null ? 0 : selectedBytes(detail, choice)),
        })}
        affects={affects}
        untouched={[t('cache.untouched.collections'), t('cache.untouched.minecraft'), t('cache.untouched.settings')]}
        confirmLabel={t('cache.confirm.confirm')}
        busy={starting}
        onConfirm={clean}
        onCancel={() => setConfirming(false)}
      />
    </SettingsSection>
  )
}

/**
 * The render cache shared across collections (wave U7, D-235): its buckets (one per exact rendering
 * context), those refused after a check found other bytes, its entries and images; why it cannot be
 * chosen while an operation renders with it.
 */
function RenderCacheFacts({ detail }: { readonly detail: CacheDetail }) {
  const { t, i18n } = useTranslation('settings')
  const renders = detail.renders
  const number = (value: number): string => formatNumber(value, i18n.language)
  return (
    <>
      <ul className="mas-cache__items mas-cache__items--plain" aria-label={t('cache.renders.facts')}>
        <li className="mas-cache__fact">
          <span>{t('cache.renders.buckets')}</span>
          <span className="mas-num">{number(renders.buckets)}</span>
        </li>
        <li className="mas-cache__fact">
          <span>{t('cache.renders.refused')}</span>
          <span className="mas-num">{number(renders.refusedBuckets)}</span>
        </li>
        <li className="mas-cache__fact">
          <span>{t('cache.renders.entries')}</span>
          <span className="mas-num">{number(renders.entries)}</span>
        </li>
        <li className="mas-cache__fact">
          <span>{t('cache.renders.images')}</span>
          <span className="mas-num">{number(renders.images)}</span>
        </li>
      </ul>
      {renders.refusedBuckets > 0 ? <p className="mas-panel__text">{t('cache.renders.refusedNote')}</p> : null}
      {renders.locked ? (
        <p className="mas-panel__text">
          <StatusBadge status="running">{t('cache.inUse')}</StatusBadge> {t('cache.renders.locked')}
        </p>
      ) : null}
    </>
  )
}
