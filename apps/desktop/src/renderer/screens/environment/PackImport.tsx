// Import of a resource pack (wave U6A, D-210): the system picker names a ZIP or a folder
// (dialog.choosePack), the engine checks it as untrusted input and keeps it (packs.import, a
// `pack-import` operation). Its progress is followed here; a refusal says why, in the engine's words
// when the window has none of its own; a pack kept can be added to the list at once.
import { type ResourcePackRecord } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { FileArchive, FolderInput, Plus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { selectOperation } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { progressText } from '../../shell/operationText.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Banner } from '../collections/PageParts.tsx'

type Origin = 'zip' | 'folder'

interface PackImportProps {
  /** A pack was kept (or found kept already): the screen reads its environment again. */
  readonly onKept: (record: ResourcePackRecord) => void
  /** Adds the pack kept to the list; null when it cannot be added now. */
  readonly onAdd: ((record: ResourcePackRecord) => void) | null
}

export function PackImport({ onKept, onAdd }: PackImportProps) {
  const { t, i18n } = useTranslation('environment')
  const app = useAppState()
  const [choosing, setChoosing] = useState<Origin | null>(null)
  const [operationId, setOperationId] = useState<string | null>(null)
  const [path, setPath] = useState('')
  const [refused, setRefused] = useState<{ readonly title: string; readonly error: IpcError } | null>(null)
  const selectThis = useCallback(
    (state: Parameters<typeof selectOperation>[0]) =>
      operationId === null ? null : selectOperation(state, operationId),
    [operationId],
  )
  const operation = useStore(app.operations, selectThis)
  const kept = operation?.kind === 'pack-import' && operation.state === 'succeeded' ? operation.result : null

  // The environment is read again once per pack kept.
  const reported = useRef<string | null>(null)
  useEffect(() => {
    if (kept === null || operationId === null || reported.current === operationId) return
    reported.current = operationId
    onKept(kept.pack)
  }, [kept, operationId, onKept])

  const choose = async (origin: Origin) => {
    setChoosing(origin)
    setRefused(null)
    const picked = await app.client.call('dialog.choosePack', { origin })
    if (!picked.ok) {
      setChoosing(null)
      setRefused({ title: t('import.pickerFailed'), error: picked.error })
      return
    }
    const chosen = picked.value.path
    if (chosen === null) {
      setChoosing(null)
      return
    }
    const started = await app.operations.importPack({ path: chosen, origin })
    setChoosing(null)
    if (!started.ok) {
      setRefused({ title: t('import.refused'), error: started.error })
      return
    }
    setPath(chosen)
    setOperationId(started.value.operationId)
  }

  const running = operation !== null && operation.state === 'running'
  // Ended without a pack: failed (the engine says why), cancelled or interrupted.
  const ended =
    operation !== null && operation.state !== 'running' && operation.state !== 'succeeded' ? operation : null

  return (
    <div className="mas-env-import">
      <div className="mas-page__actions">
        <Button
          icon={FileArchive}
          loading={choosing === 'zip'}
          disabled={choosing !== null || running}
          onClick={() => void choose('zip')}
        >
          {t('import.zip')}
        </Button>
        <Button
          icon={FolderInput}
          loading={choosing === 'folder'}
          disabled={choosing !== null || running}
          onClick={() => void choose('folder')}
        >
          {t('import.folder')}
        </Button>
      </div>
      <p className="mas-page__muted">{t('import.note')}</p>
      {running ? (
        <ProgressBar
          label={t('import.running', { path })}
          value={operation.progress === null || operation.progress.total === null ? null : operation.progress.done}
          max={operation.progress?.total ?? 1}
          {...(operation.progress === null ? {} : { valueText: progressText(i18n, operation.progress) })}
        />
      ) : null}
      {kept === null ? null : (
        <Banner
          tone="info"
          heading={t(kept.alreadyPresent ? 'import.present' : 'import.done', { name: kept.pack.name })}
          {...(onAdd === null
            ? {}
            : {
                actions: (
                  <Button size="sm" icon={Plus} onClick={() => onAdd(kept.pack)}>
                    {t('import.addIt')}
                  </Button>
                ),
              })}
        >
          <p>{t('import.doneBody')}</p>
        </Banner>
      )}
      {ended === null ? null : (
        <ErrorState
          size="inline"
          title={t('import.refused')}
          untouched={t('import.untouched')}
          {...(ended.error === null ? { description: t('import.stopped') } : errorProps(i18n, ended.error))}
        />
      )}
      {refused === null ? null : (
        <ErrorState
          size="inline"
          title={refused.title}
          untouched={t('import.untouched')}
          {...errorProps(i18n, refused.error)}
        />
      )}
    </div>
  )
}
