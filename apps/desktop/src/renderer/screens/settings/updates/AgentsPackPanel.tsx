// The capture agents of Settings → Updates (D-247): the agents in use (bundled with the application,
// or a pack of a date), how many Minecraft versions they render, why an installed pack is not used,
// then what the check of the release of this version found. A newer pack is installed only after a
// confirmation that lists the versions it adds and the agents it changes; the engine then restarts
// on it, never while work runs (an installation or a restart refused says which work). The check
// itself is the update check of the application above (same setting, same button).
import { type AgentsPackOffer, type AgentsPackState, type UpdateBusy } from '@mas/contracts/ipc'
import { Download, Info, RotateCw, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/Button.tsx'
import { ConfirmDialog } from '../../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../../components/ErrorState.tsx'
import { Icon } from '../../../components/Icon.tsx'
import { ProgressBar } from '../../../components/ProgressBar.tsx'
import { StatusBadge } from '../../../components/StatusBadge.tsx'
import { useAppState } from '../../../state/appStateContext.ts'
import { useStore } from '../../../state/useStore.ts'
import { formatDateTime, formatNumber } from '../../../shell/format.ts'
import { operationTitle, stageLabel } from '../../../shell/operationText.ts'
import { useNameOf } from '../../../shell/useNameOf.ts'
import { InlineError } from '../SettingsParts.tsx'
import { offerSummary } from './agentsPackText.ts'

export function AgentsPackPanel() {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const view = useStore(app.agentPacks)
  const pack = view.state.data
  if (pack === null) {
    return view.state.status === 'error' && view.state.error !== null ? (
      <section className="mas-updates__agents" aria-labelledby="mas-agents-title" data-testid="agents-pack">
        <h3 id="mas-agents-title" className="mas-updates__agents-title">
          {t('updates.agents.title')}
        </h3>
        <InlineError title={t('updates.agents.unreadable')} error={view.state.error} />
      </section>
    ) : null
  }
  return (
    <section
      className="mas-updates__agents"
      aria-labelledby="mas-agents-title"
      data-testid="agents-pack"
      data-phase={pack.phase}
    >
      <h3 id="mas-agents-title" className="mas-updates__agents-title">
        {t('updates.agents.title')}
      </h3>
      <InUse pack={pack} />
      <PackStatus pack={pack} />
      {view.refusal === null ? null : <AgentsWaiting waiting={view.refusal} />}
      {view.actionError === null ? null : (
        <InlineError title={t('updates.agents.actionFailed')} error={view.actionError} />
      )}
    </section>
  )
}

function InUse({ pack }: { readonly pack: AgentsPackState }) {
  const { t, i18n } = useTranslation('settings')
  const language = i18n.language
  const inUse = pack.inUse
  if (inUse === null) {
    return <p className="mas-panel__text">{t('updates.agents.inUse.unknown')}</p>
  }
  const versions = t('updates.agents.inUse.versions', {
    count: inUse.versions,
    formatted: formatNumber(inUse.versions, language),
  })
  return (
    <>
      <p className="mas-updates__line" data-testid="agents-in-use" data-source={inUse.source}>
        <StatusBadge status={inUse.source === 'pack' ? 'new' : 'ok'}>
          {t(`updates.agents.inUse.badge.${inUse.source}`)}
        </StatusBadge>
        <span>
          {inUse.source === 'pack'
            ? t('updates.agents.inUse.pack', { date: formatDateTime(inUse.generatedAt, language), versions })
            : t('updates.agents.inUse.bundled', { versions })}
        </span>
      </p>
      {inUse.fallback === null ? null : (
        <ErrorState
          size="inline"
          title={t('updates.agents.fallback.title')}
          description={t(`updates.agents.error.${inUse.fallback.code}.description`)}
          untouched={t('updates.agents.fallback.untouched')}
          code={inUse.fallback.code}
          {...(inUse.fallback.message === '' ? {} : { detail: inUse.fallback.message })}
        />
      )}
    </>
  )
}

function PackStatus({ pack }: { readonly pack: AgentsPackState }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const pending = useStore(app.agentPacks, (state) => state.pending)
  const language = i18n.language
  const checkedAt =
    pack.lastCheckedAt === null ? null : t('updates.checkedAt', { time: formatDateTime(pack.lastCheckedAt, language) })

  switch (pack.phase) {
    case 'unavailable':
      return (
        <p className="mas-panel__note">
          <Icon icon={Info} size="sm" />
          <span>{t(`updates.agents.unavailable.${pack.unavailableReason ?? 'development'}`)}</span>
        </p>
      )
    case 'idle':
      return <p className="mas-panel__text">{t('updates.agents.idle')}</p>
    case 'checking':
      return (
        <p className="mas-panel__text" role="status">
          {t('updates.agents.checking')}
        </p>
      )
    case 'none':
      return (
        <div className="mas-updates__status" data-phase="none">
          <p className="mas-panel__text" role="status">
            {t('updates.agents.none')}
          </p>
          {checkedAt === null ? null : <p className="mas-panel__text">{checkedAt}</p>}
        </div>
      )
    case 'error':
      return (
        <div className="mas-updates__status" data-phase="error">
          {pack.error === null ? null : (
            <ErrorState
              size="inline"
              title={t(`updates.agents.error.${pack.error.code}.title`)}
              description={t(`updates.agents.error.${pack.error.code}.description`)}
              untouched={t('updates.agents.error.untouched')}
              code={pack.error.code}
              {...(pack.error.message === '' ? {} : { detail: pack.error.message })}
            />
          )}
          {checkedAt === null ? null : <p className="mas-panel__text">{checkedAt}</p>}
        </div>
      )
    case 'installing': {
      const progress = pack.progress
      return (
        <div className="mas-updates__status" data-phase="installing">
          <p className="mas-updates__line" role="status">
            <StatusBadge status="running">{t('updates.agents.installing.badge')}</StatusBadge>
            <span>{t('updates.agents.installing.text')}</span>
          </p>
          {progress === null ? null : (
            <ProgressBar
              label={t('updates.agents.installing.text')}
              value={progress.total === 0 ? null : progress.done / progress.total}
              max={1}
              valueText={t('updates.agents.installing.progress', {
                done: formatNumber(progress.done, language),
                total: formatNumber(progress.total, language),
              })}
            />
          )}
        </div>
      )
    }
    case 'installed':
      return (
        <div className="mas-updates__status" data-phase="installed">
          <p className="mas-updates__line" role="status">
            <StatusBadge status="ok">{t('updates.agents.installed.badge')}</StatusBadge>
            <span>
              {t('updates.agents.installed.text', {
                date: formatDateTime(pack.installed?.generatedAt ?? '', language),
              })}
            </span>
          </p>
          <div className="mas-panel__actions">
            <Button
              variant="primary"
              icon={RotateCw}
              loading={pending === 'restart'}
              onClick={() => void app.agentPacks.restartEngine()}
            >
              {t('updates.agents.installed.restart')}
            </Button>
          </div>
        </div>
      )
    case 'available':
      return pack.available === null ? null : <Offer offer={pack.available} />
  }
}

function Offer({ offer }: { readonly offer: AgentsPackOffer }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const pending = useStore(app.agentPacks, (state) => state.pending)
  const [asking, setAsking] = useState(false)
  const language = i18n.language
  const date = formatDateTime(offer.generatedAt, language)
  const summary = offerSummary(t, offer, language)
  return (
    <div className="mas-updates__status" data-phase="available">
      <p className="mas-updates__line" role="status">
        <StatusBadge status="new">{t('updates.agents.available.badge')}</StatusBadge>
        <span className="mas-updates__headline">{t('updates.agents.available.headline', { date })}</span>
      </p>
      <ul className="mas-updates__operations" data-testid="agents-offer">
        {summary.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <p className="mas-panel__note">
        <Icon icon={ShieldCheck} size="sm" />
        <span>{t('updates.agents.available.checked')}</span>
      </p>
      <div className="mas-panel__actions">
        <Button variant="primary" icon={Download} loading={pending === 'install'} onClick={() => setAsking(true)}>
          {t('updates.agents.available.install')}
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        title={t('updates.agents.confirm.title', { date })}
        description={t('updates.agents.confirm.description')}
        affects={[...summary, t('updates.agents.confirm.restart')]}
        untouched={[t('updates.agents.confirm.untouchedLibrary'), t('updates.agents.confirm.untouchedGame')]}
        confirmLabel={t('updates.agents.confirm.confirm')}
        busy={pending === 'install'}
        onConfirm={() => {
          setAsking(false)
          void app.agentPacks.install()
        }}
        onCancel={() => setAsking(false)}
      />
    </div>
  )
}

/** Why an installation or a restart did not run: the work that runs (named as everywhere), a game client. */
function AgentsWaiting({ waiting }: { readonly waiting: UpdateBusy }) {
  const { t, i18n } = useTranslation('settings')
  const nameOf = useNameOf()
  return (
    <div className="mas-updates__status" role="status" data-testid="agents-waiting">
      <p className="mas-updates__line">
        <StatusBadge status="warning">{t('updates.waiting.badge')}</StatusBadge>
        <span className="mas-updates__headline">{t('updates.agents.waiting.title')}</span>
      </p>
      <p className="mas-panel__text">{t('updates.agents.waiting.explain')}</p>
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
