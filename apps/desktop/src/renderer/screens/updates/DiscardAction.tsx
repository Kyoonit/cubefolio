// Discarding the waiting preview (F-406): a button, its confirmation (what is thrown away, what stays
// as it is) and the refusal of the engine, if any. The collection itself is never touched.
import { type CollectionDetail } from '@mas/contracts/ipc'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { discardImpact, stagedSummary } from '../collections/generationLogic.ts'
import { lineText } from '../collections/reasonText.ts'

export interface DiscardActionProps {
  readonly detail: CollectionDetail
  readonly name: string
  /** The words of the button; "Discard this preview" by default. */
  readonly label?: string
  readonly variant?: 'danger' | 'secondary' | 'quiet'
}

export function DiscardAction({ detail, name, label, variant = 'quiet' }: DiscardActionProps) {
  const { t, i18n } = useTranslation('updates')
  const app = useAppState()
  const id = detail.show.collection.id
  const startError = useStore(app.operations, (state) => state.startError)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState(false)

  const summary = stagedSummary(detail)
  const impact = summary === null ? null : discardImpact(detail, summary)
  const refusal =
    refused && startError !== null && startError.command === 'collections.discard' ? startError.error : null

  const confirm = async () => {
    setBusy(true)
    const outcome = await app.operations.discardConfirmed(id)
    setBusy(false)
    setAsking(false)
    setRefused(!outcome.ok)
  }

  return (
    <>
      <Button variant={variant} icon={Trash2} onClick={() => setAsking(true)}>
        {label ?? t('discard.action')}
      </Button>
      {refusal === null ? null : (
        <ErrorState
          size="inline"
          title={t('discard.refused')}
          {...errorProps(i18n, refusal)}
          untouched={t('discard.untouched')}
        />
      )}
      <ConfirmDialog
        open={asking}
        tone="danger"
        title={t('discard.confirm.title', { name })}
        description={
          summary === null
            ? t('discard.confirm.descriptionUnknown')
            : t('discard.confirm.description', { version: summary.version })
        }
        affects={impact === null ? [t('discard.confirm.everything')] : impact.affects.map((line) => lineText(t, line))}
        untouched={
          impact === null
            ? [t('discard.confirm.collection'), t('preview.confirm.minecraft')]
            : impact.untouched.map((line) => lineText(t, line))
        }
        confirmLabel={t('discard.confirm.action')}
        busy={busy}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      />
    </>
  )
}
