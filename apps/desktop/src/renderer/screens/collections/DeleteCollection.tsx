// Deleting a collection (D-243): a destructive button on the collection's page, and the dialog that
// confirms it (Cancel first and by default, "Delete" to confirm). It says what goes to the Recycle
// Bin and what stays. Once deleted: a notice, and back to the list. A refusal of the engine is shown
// under the header; a deletion cut after the folder went to the Recycle Bin says so plainly (I-8).
import { type IpcError } from '@mas/contracts/ipc'
import { Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { deletionLines, type DeletionSubject } from './deleteLogic.ts'
import { errorProps } from './errorProps.ts'

/** The button and its dialog; `disabled` when the engine does not offer the deletion now. */
export function DeleteCollectionButton({
  id,
  subject,
  disabled,
  onRefused,
}: {
  readonly id: string
  readonly subject: DeletionSubject
  readonly disabled: boolean
  /** The engine's refusal, shown by the page; null when a new attempt starts. */
  readonly onRefused: (error: IpcError | null) => void
}) {
  const { t } = useTranslation('collections')
  const app = useAppState()
  const navigation = useNavigation()
  const pending = useStore(app.collections, (state) => state.pending === 'delete')
  const [open, setOpen] = useState(false)
  const lines = deletionLines(t, subject)

  const confirm = async () => {
    onRefused(null)
    const outcome = await app.collections.delete(id)
    setOpen(false)
    if (!outcome.ok) {
      onRefused(outcome.error)
      return
    }
    app.notifications.notify('success', {
      type: 'collection-deleted',
      name: subject.name,
      folder: outcome.value.folder === 'missing' ? 'missing' : 'recycle-bin',
    })
    navigation.navigate({ screen: 'collections' })
  }

  return (
    <>
      <Button variant="danger" icon={Trash2} disabled={disabled || pending} onClick={() => setOpen(true)}>
        {t('detail.actions.delete')}
      </Button>
      <ConfirmDialog
        open={open}
        tone="danger"
        title={lines.title}
        description={lines.description}
        affects={lines.affects}
        untouched={lines.untouched}
        confirmLabel={t('forms.delete.confirm')}
        cancelLabel={t('common:actions.cancel')}
        busy={pending}
        onConfirm={() => void confirm()}
        onCancel={() => setOpen(false)}
      />
    </>
  )
}

/** The refusal of a deletion, under the page's header. */
export function DeleteRefusal({ error }: { readonly error: IpcError }) {
  const { t, i18n } = useTranslation('collections')
  const incomplete = error.code === 'delete-incomplete'
  return (
    <ErrorState
      size="inline"
      title={t(incomplete ? 'forms.delete.incomplete' : 'forms.delete.refused')}
      {...(incomplete ? {} : { untouched: t('forms.delete.untouched') })}
      {...errorProps(i18n, error)}
    />
  )
}
