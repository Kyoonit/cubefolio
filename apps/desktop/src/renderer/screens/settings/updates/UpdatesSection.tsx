// Updates of the application (wave 10, section 6.5): the installed version, the channel, the two
// automatic settings, a check whose result is always shown, then what the phase offers: download
// with its progress, install and restart or when the application closes. An installation refused
// while a long operation runs says which one and that it will be proposed again. The main process
// does all of it; this only shows its state (appUpdate.state) and asks. Release notes are plain text.
import { UPDATE_CHANNELS, type UpdateChannel } from '@mas/contracts'
import { type UpdateErrorCode, type UpdateState } from '@mas/contracts/ipc'
import { Download, Info, RefreshCw, RotateCw, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/Button.tsx'
import { Checkbox } from '../../../components/Checkbox.tsx'
import { ErrorState } from '../../../components/ErrorState.tsx'
import { Icon } from '../../../components/Icon.tsx'
import { ProgressBar } from '../../../components/ProgressBar.tsx'
import { Skeleton, SkeletonGroup } from '../../../components/Skeleton.tsx'
import { StatusBadge } from '../../../components/StatusBadge.tsx'
import { useAppState } from '../../../state/appStateContext.ts'
import { selectUpdateSettings } from '../../../state/settingsStore.ts'
import { shallowEqual, useStore } from '../../../state/useStore.ts'
import { formatBytes, formatDateTime, formatPercent } from '../../../shell/format.ts'
import { InstallConfirm } from '../../../shell/InstallConfirm.tsx'
import { operationTitle, stageLabel } from '../../../shell/operationText.ts'
import { Segmented } from '../../../shell/Segmented.tsx'
import { useNameOf } from '../../../shell/useNameOf.ts'
import { InlineError, SettingRow, SettingsSection } from '../SettingsParts.tsx'
import {
  canCheck,
  downloadShare,
  updateErrorDetail,
  waitingOf,
  waitsForHigherStable,
  type Waiting,
} from './updatesLogic.ts'
import './updates.css'

export function UpdatesSection() {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const view = useStore(app.appUpdate)
  const settings = useStore(app.settings, selectUpdateSettings, shallowEqual)
  const saving = useStore(app.settings, (state) => state.saving)
  const live = useStore(app.operations, (state) => state.active)
  const update = view.state.data

  return (
    <SettingsSection id="updates" title={t('updates.title')} description={t('updates.description')}>
      {update === null ? (
        view.state.status === 'error' && view.state.error !== null ? (
          <InlineError title={t('updates.unreadable')} error={view.state.error} />
        ) : (
          <SkeletonGroup label={t('loading')}>
            <Skeleton lines={3} />
          </SkeletonGroup>
        )
      ) : (
        <>
          <SettingRow label={t('updates.installed')} hint={update.installedVersion} mono />
          <SettingRow label={t('updates.channel.label')} hint={t(`updates.channel.hint.${settings.channel}`)}>
            <Segmented<UpdateChannel>
              label={t('updates.channel.label')}
              value={settings.channel}
              disabled={saving}
              options={UPDATE_CHANNELS.map((value) => ({ value, label: t(`updates.channel.${value}`) }))}
              onChange={(channel) => void app.settings.updateUpdates({ channel })}
            />
          </SettingRow>
          {waitsForHigherStable(update, settings.channel) ? (
            <p className="mas-panel__note" data-testid="updates-no-downgrade">
              <Icon icon={Info} size="sm" />
              <span>{t('updates.channel.noDowngrade', { version: update.installedVersion })}</span>
            </p>
          ) : null}
          <Checkbox
            label={t('updates.autoCheck.label')}
            description={t('updates.autoCheck.hint')}
            checked={settings.autoCheck}
            disabled={saving}
            onChange={(autoCheck) => void app.settings.updateUpdates({ autoCheck })}
          />
          <Checkbox
            label={t('updates.autoDownload.label')}
            description={t('updates.autoDownload.hint')}
            checked={settings.autoDownload}
            disabled={saving}
            onChange={(autoDownload) => void app.settings.updateUpdates({ autoDownload })}
          />
          <div className="mas-panel__actions">
            <Button
              icon={RefreshCw}
              loading={view.pending === 'check' || update.phase === 'checking'}
              disabled={!canCheck(update, view.pending !== null)}
              onClick={() => void app.appUpdate.check()}
            >
              {t('updates.check')}
            </Button>
          </div>
          <UpdateStatus update={update} waiting={waitingOf(update, view.refusal, live)} />
          {view.actionError === null ? null : (
            <InlineError title={t('updates.actionFailed')} error={view.actionError} />
          )}
        </>
      )}
    </SettingsSection>
  )
}

function UpdateStatus({ update, waiting }: { readonly update: UpdateState; readonly waiting: Waiting | null }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const pending = useStore(app.appUpdate, (state) => state.pending)
  const language = i18n.language
  const checkedAt =
    update.lastCheckedAt === null
      ? null
      : t('updates.checkedAt', { time: formatDateTime(update.lastCheckedAt, language) })
  const version = update.available?.version ?? ''
  const detail = updateErrorDetail(update)

  switch (update.phase) {
    case 'unavailable':
      return (
        <div className="mas-updates__status" data-phase="unavailable">
          <p className="mas-panel__note">
            <Icon icon={Info} size="sm" />
            <span>{t(`updates.unavailable.${update.unavailableReason ?? 'development'}`)}</span>
          </p>
        </div>
      )
    case 'idle':
      return (
        <div className="mas-updates__status" data-phase="idle">
          <p className="mas-panel__text">{t('updates.idle')}</p>
        </div>
      )
    case 'checking':
      return (
        <div className="mas-updates__status" data-phase="checking">
          <p className="mas-panel__text" role="status">
            {t('updates.checking')}
          </p>
        </div>
      )
    case 'up-to-date':
      return (
        <div className="mas-updates__status" data-phase="up-to-date">
          <p className="mas-updates__line" role="status">
            <StatusBadge status="ok">{t('updates.upToDate.badge')}</StatusBadge>
            <span>{t('updates.upToDate.text', { version: update.installedVersion })}</span>
          </p>
          {checkedAt === null ? null : <p className="mas-panel__text">{checkedAt}</p>}
        </div>
      )
    case 'error':
      return (
        <div className="mas-updates__status" data-phase="error">
          {update.error === null ? null : (
            <ErrorState
              size="inline"
              title={t(`updates.error.${update.error.code}.title`)}
              description={t(`updates.error.${update.error.code}.description`)}
              untouched={t('updates.error.untouched', { version: update.installedVersion })}
              code={update.error.code}
              {...(detail === undefined ? {} : { detail })}
            />
          )}
          <RetryNote code={update.error?.code ?? null} nextRetryAt={update.nextRetryAt} />
          {checkedAt === null ? null : <p className="mas-panel__text">{checkedAt}</p>}
        </div>
      )
    case 'installing':
      return (
        <div className="mas-updates__status" data-phase="installing">
          <p className="mas-updates__line" role="status">
            <StatusBadge status="running">{t('updates.installing.badge')}</StatusBadge>
            <span>{t('updates.installing.text', { version })}</span>
          </p>
        </div>
      )
    case 'available':
    case 'downloading':
    case 'downloaded':
      break
  }

  const available = update.available
  const progress = update.progress
  const share = downloadShare(progress)
  return (
    <div className="mas-updates__status" data-phase={update.phase}>
      <p className="mas-updates__line" role="status">
        <StatusBadge status={update.phase === 'downloaded' ? 'ok' : 'new'}>
          {t(`updates.phase.${update.phase}`)}
        </StatusBadge>
        <span className="mas-updates__headline">{t('updates.available.headline', { version })}</span>
        {available?.prerelease === true ? (
          <StatusBadge status="warning">{t('updates.available.prerelease')}</StatusBadge>
        ) : null}
      </p>
      {available === null || available.releaseDate === null ? null : (
        <p className="mas-panel__text">
          {t('updates.available.released', { date: formatDateTime(available.releaseDate, language) })}
        </p>
      )}
      {update.phase === 'downloading' && progress !== null ? (
        <ProgressBar
          label={t('updates.downloading', { version })}
          value={share}
          max={1}
          valueText={t('updates.progress', {
            done: formatBytes(progress.transferred, language),
            total: formatBytes(progress.total, language),
            percent: formatPercent(share ?? 0, language),
            speed: formatBytes(progress.bytesPerSecond, language),
          })}
        />
      ) : null}
      {available === null ? null : (
        <>
          <p className="mas-updates__notes-title">{t('updates.notes.title')}</p>
          <p className="mas-updates__notes" data-testid="updates-notes">
            {available.notes.trim() === '' ? t('updates.notes.none') : available.notes}
          </p>
        </>
      )}
      {update.phase === 'available' ? (
        <div className="mas-panel__actions">
          <Button
            variant="primary"
            icon={Download}
            loading={pending === 'download'}
            onClick={() => void app.appUpdate.download()}
          >
            {t('updates.download')}
          </Button>
        </div>
      ) : null}
      {update.phase === 'downloaded' ? <Downloaded update={update} waiting={waiting} /> : null}
    </div>
  )
}

function RetryNote({
  code,
  nextRetryAt,
}: {
  readonly code: UpdateErrorCode | null
  readonly nextRetryAt: string | null
}) {
  const { t, i18n } = useTranslation('settings')
  if (code !== 'network' || nextRetryAt === null) return null
  return (
    <p className="mas-panel__note" data-testid="updates-retry">
      <Icon icon={Info} size="sm" />
      <span>{t('updates.error.retry', { time: formatDateTime(nextRetryAt, i18n.language) })}</span>
    </p>
  )
}

function Downloaded({ update, waiting }: { readonly update: UpdateState; readonly waiting: Waiting | null }) {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const pending = useStore(app.appUpdate, (state) => state.pending)
  // Installing closes the window: it is confirmed first (UI_DESIGN, section 5, rule 5).
  const [asking, setAsking] = useState(false)
  return (
    <>
      <p className="mas-panel__note">
        <Icon icon={ShieldCheck} size="sm" />
        <span>{t('updates.downloaded.checked')}</span>
      </p>
      {update.proposeInstall ? (
        <p className="mas-panel__note" data-testid="updates-proposal">
          <Icon icon={Info} size="sm" />
          <span>{t('updates.waiting.proposed')}</span>
        </p>
      ) : null}
      {waiting === null ? null : <WaitingNote waiting={waiting} />}
      <div className="mas-panel__actions">
        <Button variant="primary" icon={RotateCw} loading={pending === 'install-now'} onClick={() => setAsking(true)}>
          {t('updates.install.now')}
        </Button>
        <Button
          loading={pending === 'install-on-quit'}
          disabled={update.installOnQuit}
          onClick={() => void app.appUpdate.install('on-quit')}
        >
          {t('updates.install.onQuit')}
        </Button>
      </div>
      {update.installOnQuit ? (
        <p className="mas-panel__note" data-testid="updates-on-quit">
          <Icon icon={Info} size="sm" />
          <span>{t('updates.install.onQuitPlanned')}</span>
        </p>
      ) : null}
      <InstallConfirm open={asking} onInstalled={() => setAsking(false)} onCancel={() => setAsking(false)} />
    </>
  )
}

/** Why the installation waits: the operations that run (named as everywhere) and a game client of the studio. */
function WaitingNote({ waiting }: { readonly waiting: Waiting }) {
  const { t, i18n } = useTranslation('settings')
  const nameOf = useNameOf()
  return (
    <div className="mas-updates__status" role="status" data-testid="updates-waiting">
      <p className="mas-updates__line">
        <StatusBadge status="warning">{t('updates.waiting.badge')}</StatusBadge>
        <span className="mas-updates__headline">{t('updates.waiting.title')}</span>
      </p>
      <p className="mas-panel__text">{t('updates.waiting.explain')}</p>
      {waiting.operations.length === 0 && !waiting.studio ? null : (
        <ul className="mas-updates__operations">
          {waiting.operations.map((operation) => (
            <li key={operation.id}>
              {t('updates.waiting.operation', {
                title: operationTitle(i18n, operation, nameOf),
                stage: stageLabel(i18n, operation),
              })}
            </li>
          ))}
          {waiting.studio ? <li>{t('updates.waiting.studio')}</li> : null}
        </ul>
      )}
    </div>
  )
}
