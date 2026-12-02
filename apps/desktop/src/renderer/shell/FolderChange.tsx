// The library folder change shared by the first run, the missing-folder screen and Settings:
// `choose()` opens the system dialog; a folder other than the current one opens the confirmation
// (docs/UI_DESIGN.md, section 5, rule 5), and only a confirmed change sends library.setFolder.
// The old folder is left as it is: nothing is copied, moved or deleted.
import { type IpcError } from '@mas/contracts/ipc'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../components/ConfirmDialog.tsx'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { afterChoosing } from './folderPaths.ts'

export interface FolderChange {
  readonly choose: () => void
  /** The system dialog or the change is on its way. */
  readonly busy: boolean
  /** Why the last choice or change failed. */
  readonly error: IpcError | null
  /** The confirmation dialog, to render once in the screen. */
  readonly dialog: ReactNode
}

export function useFolderChange(): FolderChange {
  const app = useAppState()
  const { t } = useTranslation('shell')
  const status = useStore(app.library, (state) => state.status.data)
  const pending = useStore(app.library, (state) => state.pending)
  const settingsPath = useStore(app.settings, (state) => state.view.data?.paths.libraryDir ?? null)
  const [proposed, setProposed] = useState<string | null>(null)
  const [error, setError] = useState<IpcError | null>(null)
  const current = status?.path ?? settingsPath

  const choose = (): void => {
    setError(null)
    void app.library.chooseFolder().then((outcome) => {
      if (!outcome.ok) {
        setError(outcome.error)
        return
      }
      const next = afterChoosing(current, outcome.value)
      if (next === 'reload') void app.library.load()
      if (next === 'confirm') setProposed(outcome.value)
    })
  }

  const confirm = (): void => {
    if (proposed === null) return
    void app.library.setFolderConfirmed(proposed).then((outcome) => {
      setProposed(null)
      if (!outcome.ok) setError(outcome.error)
    })
  }

  const collections = status?.state === 'ready' ? (status.collections ?? 0) : 0
  const dialog = (
    <ConfirmDialog
      open={proposed !== null}
      title={t('folderChange.title')}
      description={t('folderChange.description', { from: current ?? '', to: proposed ?? '' })}
      affects={[t('folderChange.affects.open'), t('folderChange.affects.create')]}
      untouched={[
        collections > 0
          ? t('folderChange.untouched.collections', { count: collections })
          : t('folderChange.untouched.folder'),
        t('folderChange.untouched.nothingMoved'),
      ]}
      confirmLabel={t('folderChange.confirm')}
      busy={pending === 'set-folder'}
      onConfirm={confirm}
      onCancel={() => setProposed(null)}
    />
  )

  return { choose, busy: pending === 'choose-folder' || pending === 'set-folder', error, dialog }
}
