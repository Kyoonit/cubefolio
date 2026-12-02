// The operation running on a collection, followed live from the operations store: for a
// generation its steps, its progress and what is done and left; for the others their stage and
// progress. Cancelling asks first and goes through operations.cancel.
import { type OperationSnapshot } from '@mas/contracts/ipc'
import { Check, CircleX } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Icon } from '../../components/Icon.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { elapsedBetween, formatDuration, formatNumber } from './format.ts'
import { progressView, stepViews } from './generationLogic.ts'
import { Card } from './PageParts.tsx'
import { errorProps } from './errorProps.ts'
import './screens.css'

export interface OperationPanelProps {
  readonly operation: OperationSnapshot
  /** The name of the collection, for the confirmation. */
  readonly name: string
}

export function OperationPanel({ operation, name }: OperationPanelProps) {
  const { t, i18n } = useTranslation('collections')
  const language = i18n.language
  const app = useAppState()
  const cancelling = useStore(app.operations, (state) => isCancelling(state, operation.id))
  const cancelError = useStore(app.operations, (state) => state.cancelErrors[operation.id] ?? null)
  const [asking, setAsking] = useState(false)

  const progress = progressView(operation)
  const isGeneration = operation.kind === 'generate'
  const unitText = (count: number) => t(`unit.${progress?.unit ?? 'elements'}`, { count })
  const valueText =
    progress === null
      ? undefined
      : progress.total === null
        ? unitText(progress.done)
        : t('operation.progressOf', {
            done: formatNumber(language, progress.done),
            total: unitText(progress.total),
          })

  const confirmCancel = async () => {
    await app.operations.cancel(operation.id)
    setAsking(false)
  }

  return (
    <Card tone="accent">
      <div className="mas-card__row">
        <h2 className="mas-card__title">{t('operation.title', { kind: t(`operationKind.${operation.kind}`) })}</h2>
        <StatusBadge status="running">
          {cancelling ? t('operation.stopping') : t(`stage.${operation.stage}`)}
        </StatusBadge>
      </div>
      {isGeneration && operation.stage !== 'stopping' ? (
        <ol className="mas-steps-line" aria-label={t('operation.steps')}>
          {stepViews(operation.stage).map((item) => (
            <li key={item.id} className="mas-steps-line__step" data-state={item.state}>
              {item.state === 'done' ? <Icon icon={Check} size="sm" /> : null}
              <span>{t(`step.${item.id}`)}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <ProgressBar
        label={t(`stage.${operation.stage}`)}
        value={progress?.value ?? null}
        max={progress?.max ?? 1}
        {...(valueText === undefined ? {} : { valueText })}
      />
      <dl className="mas-facts">
        {progress === null ? null : (
          <div className="mas-facts__pair">
            <dt className="mas-facts__label">{t('operation.done')}</dt>
            <dd className="mas-facts__value mas-num">{formatNumber(language, progress.done)}</dd>
          </div>
        )}
        {progress === null || progress.remaining === null ? null : (
          <div className="mas-facts__pair">
            <dt className="mas-facts__label">{t('operation.remaining')}</dt>
            <dd className="mas-facts__value mas-num">{formatNumber(language, progress.remaining)}</dd>
          </div>
        )}
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('operation.elapsed')}</dt>
          <dd className="mas-facts__value mas-num">
            {formatDuration(language, elapsedBetween(operation.startedAt, operation.updatedAt))}
          </dd>
        </div>
      </dl>
      {cancelError === null ? null : (
        <ErrorState size="inline" title={t('operation.cancelFailed')} {...errorProps(i18n, cancelError)} />
      )}
      <div className="mas-page__actions">
        <Button icon={CircleX} disabled={cancelling} loading={cancelling} onClick={() => setAsking(true)}>
          {isGeneration ? t('operation.cancelGeneration') : t('operation.cancel')}
        </Button>
        {isGeneration ? <p className="mas-page__muted">{t('operation.cancelHint')}</p> : null}
      </div>
      <ConfirmDialog
        open={asking}
        title={t('operation.confirm.title', { kind: t(`operationKind.${operation.kind}`), name })}
        description={isGeneration ? t('operation.confirm.generation') : t('operation.confirm.other')}
        affects={[t('operation.confirm.stops')]}
        untouched={
          isGeneration
            ? [t('operation.confirm.collection'), t('operation.confirm.rendered'), t('impact.minecraft')]
            : [t('operation.confirm.transactional'), t('impact.minecraft')]
        }
        confirmLabel={isGeneration ? t('operation.cancelGeneration') : t('operation.cancel')}
        cancelLabel={t('operation.confirm.keep')}
        tone="danger"
        busy={cancelling}
        onConfirm={() => void confirmCancel()}
        onCancel={() => setAsking(false)}
      />
    </Card>
  )
}
