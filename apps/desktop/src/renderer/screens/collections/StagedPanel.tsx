// The images waiting in the staging area: what they are, then their integration in bulk or their
// discard, each after a confirmation that says what will be touched and what will not
// (`collections.integrate` / `collections.discard` with `confirm: true`). Their review one by one
// is in Updates, which the panel opens. D-245: integrating here accepts first what nobody decided on
// (`acceptPending`), and what an integration left out is shown as such, to discard.
import { type CollectionDetail } from '@mas/contracts/ipc'
import { Check, ListChecks, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { type UnavailableReason } from './availability.ts'
import { discardImpact, integratedImages, integrationImpact, type StagedSummary } from './generationLogic.ts'
import { Card, ReasonList } from './PageParts.tsx'
import { errorProps } from './errorProps.ts'
import { lineText, reasonText } from './reasonText.ts'
import './screens.css'

export interface StagedPanelProps {
  readonly detail: CollectionDetail
  readonly summary: StagedSummary
  readonly integrateReason: UnavailableReason | null
  readonly discardReason: UnavailableReason | null
}

type Asking = 'integrate' | 'discard' | null

export function StagedPanel({ detail, summary, integrateReason, discardReason }: StagedPanelProps) {
  const { t, i18n } = useTranslation('collections')
  const app = useAppState()
  const navigation = useNavigation()
  const id = detail.show.collection.id
  const name = detail.show.collection.name
  const startError = useStore(app.operations, (state) => state.startError)
  const [asking, setAsking] = useState<Asking>(null)
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<Asking>(null)

  const start = async (which: 'integrate' | 'discard') => {
    setSending(true)
    const outcome =
      which === 'integrate'
        ? await app.operations.integrateConfirmed(id, { acceptPending: true })
        : await app.operations.discardConfirmed(id)
    setSending(false)
    setAsking(null)
    setSent(outcome.ok ? null : which)
  }

  const first = detail.show.collection.revision === 0
  const leftOver = summary.leftOver
  const integration = integrationImpact(detail, summary)
  const discard = discardImpact(detail, summary)
  const refused =
    sent !== null && startError !== null && startError.command === `collections.${sent}` ? startError.error : null
  const reasons = [
    ...(integrateReason === null || leftOver
      ? []
      : [{ id: 'integrate', action: t('staged.integrate'), reason: reasonText(t, integrateReason) }]),
    ...(discardReason === null
      ? []
      : [{ id: 'discard', action: t('staged.discard'), reason: reasonText(t, discardReason) }]),
  ]

  return (
    <Card tone="accent">
      <div className="mas-card__row">
        <h2 className="mas-card__title">
          {leftOver ? t('staged.titleLeftOver') : first ? t('staged.titleFirst') : t('staged.title')}
        </h2>
        <StatusBadge status={leftOver ? 'warning' : 'changed'}>
          {leftOver ? t('status.leftOver') : t('status.staged')}
        </StatusBadge>
      </div>
      <p className="mas-page__text">
        {leftOver
          ? t('staged.leftOver', { count: summary.total, version: summary.version })
          : `${t('staged.summary', { count: summary.total, version: summary.version })} ${t('staged.unchanged')}`}
      </p>
      <ul className="mas-chips" aria-label={t('staged.counts')}>
        {summary.newImages > 0 || !leftOver ? (
          <li className="mas-chip mas-chip--fixed">{t('staged.new', { count: summary.newImages })}</li>
        ) : null}
        {summary.updatedImages > 0 ? (
          <li className="mas-chip mas-chip--fixed">{t('staged.updated', { count: summary.updatedImages })}</li>
        ) : null}
        {summary.removed > 0 && !leftOver ? (
          <li className="mas-chip mas-chip--fixed">{t('staged.removed', { count: summary.removed })}</li>
        ) : null}
        {summary.failed - summary.expectedFailed > 0 && !leftOver ? (
          <li className="mas-chip mas-chip--fixed">
            {t('staged.failed', { count: summary.failed - summary.expectedFailed })}
          </li>
        ) : null}
        {summary.expectedFailed > 0 && !leftOver ? (
          <li className="mas-chip mas-chip--fixed">{t('staged.expectedFailed', { count: summary.expectedFailed })}</li>
        ) : null}
      </ul>
      {summary.stale && !leftOver ? <p className="mas-page__text">{t('staged.stale')}</p> : null}
      <p className="mas-page__muted">
        {leftOver ? t('staged.leftOverNext', { version: summary.version }) : t('staged.reviewLater')}
      </p>
      <div className="mas-page__actions">
        {leftOver ? null : (
          <Button
            variant="primary"
            icon={Check}
            disabled={integrateReason !== null || sending}
            onClick={() => setAsking('integrate')}
          >
            {t('staged.integrateAction')}
          </Button>
        )}
        <Button icon={Trash2} disabled={discardReason !== null || sending} onClick={() => setAsking('discard')}>
          {t('staged.discardAction')}
        </Button>
        <Button
          variant="quiet"
          icon={ListChecks}
          onClick={() => navigation.navigate({ screen: 'updates', collectionId: id })}
        >
          {t('staged.reviewInUpdates')}
        </Button>
      </div>
      <ReasonList items={reasons} />
      {refused === null ? null : (
        <ErrorState
          size="inline"
          title={sent === 'integrate' ? t('staged.integrateRefused') : t('staged.discardRefused')}
          untouched={t('staged.untouchedAfterRefusal')}
          {...errorProps(i18n, refused)}
        />
      )}
      <ConfirmDialog
        open={asking === 'integrate'}
        title={
          first
            ? t('staged.confirmIntegrate.titleFirst', { name })
            : t('staged.confirmIntegrate.title', { name, version: summary.version })
        }
        description={t('staged.confirmIntegrate.description')}
        affects={integration.affects.map((line) => lineText(t, line))}
        untouched={integration.untouched.map((line) => lineText(t, line))}
        confirmLabel={t('staged.confirmIntegrate.confirm', { count: integratedImages(summary) })}
        cancelLabel={t('staged.keepWaiting')}
        busy={sending}
        onConfirm={() => void start('integrate')}
        onCancel={() => setAsking(null)}
      />
      <ConfirmDialog
        open={asking === 'discard'}
        title={t('staged.confirmDiscard.title', { name, version: summary.version })}
        description={t('staged.confirmDiscard.description')}
        affects={discard.affects.map((line) => lineText(t, line))}
        untouched={discard.untouched.map((line) => lineText(t, line))}
        confirmLabel={t('staged.confirmDiscard.confirm')}
        cancelLabel={t('staged.keepWaiting')}
        tone="danger"
        busy={sending}
        onConfirm={() => void start('discard')}
        onCancel={() => setAsking(null)}
      />
    </Card>
  )
}
