// Updates of the application (wave 10, section 6.5): the installed version, the channel, the two
// automatic settings, a check whose result is always shown, then what the phase offers: download
// with its progress, install and restart or when the application closes. An installation refused
// while a long operation runs says which one and that it will be proposed again. The main process
// does all of it; this only shows its state (appUpdate.state) and asks. Wave U2: the release notes
// are parsed blocks (ReleaseNotesView), a failed installation has its panel above the status, the
// errors that the release page gets around offer it, and the window names what to open, never an
// address (appUpdate.open). D-247: the capture agents follow, checked with the same button.
import { defaultUpdateChannel, UPDATE_CHANNELS, type UpdateChannel } from '@mas/contracts'
import { type UpdateState } from '@mas/contracts/ipc'
import { Download, ExternalLink, Info, RefreshCw, RotateCw, ShieldCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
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
import { AgentsPackPanel } from './AgentsPackPanel.tsx'
import { InstallFailurePanel } from './InstallFailurePanel.tsx'
import { ReleaseNotesView } from './ReleaseNotesView.tsx'
import {
  canCheck,
  downloadResumes,
  downloadShare,
  offersReleasePage,
  retryNoteOf,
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
  const now = useNowUntil(update?.error?.code === 'rate-limited' ? update.nextRetryAt : null)
  // With no channel chosen, the one of the installed version (a pre-release follows beta).
  const channel = settings.channel ?? defaultUpdateChannel(update?.installedVersion ?? '')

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
          <SettingRow label={t('updates.channel.label')} hint={t(`updates.channel.hint.${channel}`)}>
            <Segmented<UpdateChannel>
              label={t('updates.channel.label')}
              value={channel}
              disabled={saving}
              options={UPDATE_CHANNELS.map((value) => ({ value, label: t(`updates.channel.${value}`) }))}
              onChange={(channel) => void app.settings.updateUpdates({ channel })}
            />
          </SettingRow>
          {waitsForHigherStable(update, channel) ? (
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
          {update.installFailure === null ? null : (
            <InstallFailurePanel
              failure={update.installFailure}
              dismissing={view.pending === 'dismiss-failure'}
              onOpenLog={() => void app.appUpdate.open({ target: 'installer-log' })}
              onOpenReleasePage={() =>
                void app.appUpdate.open({ target: 'release-page', version: update.installFailure?.version ?? null })
              }
              onDismiss={() => void app.appUpdate.dismissFailure()}
            />
          )}
          <div className="mas-panel__actions">
            <Button
              icon={RefreshCw}
              loading={view.pending === 'check' || update.phase === 'checking'}
              disabled={!canCheck(update, view.pending !== null, now)}
              onClick={() => void app.appUpdate.check()}
            >
              {t('updates.check')}
            </Button>
          </div>
          <UpdateStatus update={update} waiting={waitingOf(update, view.refusal, live)} />
          {view.notOpened === null ? null : (
            <p className="mas-panel__note" role="status" data-testid="updates-not-opened">
              <Icon icon={Info} size="sm" />
              <span>{t(`updates.notOpened.${view.notOpened}`)}</span>
            </p>
          )}
          {view.actionError === null ? null : (
            <InlineError title={t('updates.actionFailed')} error={view.actionError} />
          )}
          <AgentsPackPanel />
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
  const openReleasePage = (): void =>
    void app.appUpdate.open({ target: 'release-page', version: update.available?.version ?? null })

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
            <span>
              {t(waitsForHigherStable(update, update.channel) ? 'updates.upToDate.noStable' : 'updates.upToDate.text', {
                version: update.installedVersion,
              })}
            </span>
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
              {...(offersReleasePage(update)
                ? {
                    action: (
                      <Button icon={ExternalLink} loading={pending === 'open'} onClick={openReleasePage}>
                        {t('updates.releasePage')}
                      </Button>
                    ),
                  }
                : {})}
            />
          )}
          <RetryNote update={update} />
          {offersReleasePage(update) ? <p className="mas-panel__text">{t('updates.error.releasePageHint')}</p> : null}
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
  const resumes = downloadResumes(update)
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
      {available?.source === 'mirror' ? (
        <p className="mas-panel__note" data-testid="updates-mirror">
          <Icon icon={ShieldCheck} size="sm" />
          <span>{t('updates.available.mirror')}</span>
        </p>
      ) : null}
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
      {resumes > 0 ? (
        <p className="mas-panel__note" data-testid="updates-resumes">
          <Icon icon={Info} size="sm" />
          <span>{t('updates.resumed', { count: resumes })}</span>
        </p>
      ) : null}
      {available === null ? null : (
        <ReleaseNotesView
          notes={available.notes}
          onOpenLink={(noteVersion, link) =>
            void app.appUpdate.open({ target: 'note-link', version: noteVersion, link })
          }
          onOpenReleasePage={() => void app.appUpdate.open({ target: 'release-page', version: available.version })}
        />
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

/** When the next attempt comes: after a network failure or a stalled download, or once the server's wait is over. */
function RetryNote({ update }: { readonly update: UpdateState }) {
  const { t, i18n } = useTranslation('settings')
  const note = retryNoteOf(update)
  if (note === null) return null
  const time = formatDateTime(note.at, i18n.language)
  return (
    <p className="mas-panel__note" data-testid="updates-retry">
      <Icon icon={Info} size="sm" />
      <span>
        {note.kind === 'rate-limited' ? t('updates.error.waitUntil', { time }) : t('updates.error.retry', { time })}
      </span>
    </p>
  )
}

/**
 * The time now, drawn again when `until` passes (the end of the server's wait), so that "Check for
 * updates" comes back by itself even when no automatic check follows.
 */
function useNowUntil(until: string | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until === null) return
    const left = Date.parse(until) - Date.now()
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, left + 250), 2 ** 31 - 1))
    return () => clearTimeout(timer)
  }, [until])
  return now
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
