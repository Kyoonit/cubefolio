// Import of mods (wave U6B, D-220): the system picker names several .jar files (dialog.chooseMods), or
// the user drops them on the Mods part; the engine checks each jar as untrusted input and keeps every
// Fabric mod, and since wave U6C every NeoForge mod (D-230), by its SHA-256 (mods.import, a `mod-import`
// operation, followed here with its progress). The result names each jar kept with its loader and each
// jar refused, with a sentence per refusal (a Forge mod names its loader and its id, D-229; a jar of two
// loaders is refused `several-loaders`). Nothing is ever downloaded (D-37).
import { MAX_MOD_IMPORT_FILES, type ModImport as ModImportResult, modIdOf, modVersionOf } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { FileUp } from 'lucide-react'
import { type DragEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { classNames } from '../../components/classNames.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectOperation } from '../../state/operationsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { progressText } from '../../shell/operationText.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatList, formatNumber } from '../collections/format.ts'
import { Banner } from '../collections/PageParts.tsx'
import { envText } from './environmentLogic.ts'
import {
  type DroppedFile,
  type DropSplit,
  type ImportOutcome,
  importOutcomeLines,
  isolated,
  refusalText,
  splitDropped,
} from './modsLogic.ts'
import './environment.css'

export interface ModImporter {
  readonly choosing: boolean
  readonly running: boolean
  readonly count: number
  readonly operation: ReturnType<typeof selectOperation>
  readonly result: ModImportResult | null
  /** What the import did to the list (null before an import ended). Wave U6C: why mods were not added. */
  readonly outcome: ImportOutcome | null
  readonly refused: { readonly title: string; readonly error: IpcError } | null
  readonly dropped: DropSplit | null
  choose(): Promise<void>
  drop(files: readonly DroppedFile[]): void
}

/**
 * The import of mods, shared by the button and the drop zone. `onImported` is told once per import
 * that ended with a result, and answers what it added to the list.
 */
export function useModImport(onImported: (result: ModImportResult) => ImportOutcome): ModImporter {
  const { t } = useTranslation('environment')
  const app = useAppState()
  const [choosing, setChoosing] = useState(false)
  const [operationId, setOperationId] = useState<string | null>(null)
  const [count, setCount] = useState(0)
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null)
  const [refused, setRefused] = useState<ModImporter['refused']>(null)
  const [dropped, setDropped] = useState<DropSplit | null>(null)
  const selectThis = useCallback(
    (state: Parameters<typeof selectOperation>[0]) =>
      operationId === null ? null : selectOperation(state, operationId),
    [operationId],
  )
  const operation = useStore(app.operations, selectThis)
  const result = operation?.kind === 'mod-import' && operation.state === 'succeeded' ? operation.result : null
  const running = operation !== null && operation.state === 'running'

  // The screen is told once per import.
  const reported = useRef<string | null>(null)
  useEffect(() => {
    if (result === null || operationId === null || reported.current === operationId) return
    reported.current = operationId
    setOutcome(onImported(result))
  }, [result, operationId, onImported])

  const start = async (paths: readonly string[]) => {
    const started = await app.operations.importMods({ paths: [...paths] })
    if (!started.ok) {
      setRefused({ title: t('mods.import.failed'), error: started.error })
      return
    }
    setCount(paths.length)
    setOutcome(null)
    setOperationId(started.value.operationId)
  }

  return {
    choosing,
    running,
    count,
    operation,
    result,
    outcome,
    refused,
    dropped,
    async choose() {
      setChoosing(true)
      setRefused(null)
      setDropped(null)
      const picked = await app.client.call('dialog.chooseMods', {})
      if (!picked.ok) {
        setChoosing(false)
        setRefused({ title: t('mods.import.pickerFailed'), error: picked.error })
        return
      }
      if (picked.value.paths.length > 0) await start(picked.value.paths)
      setChoosing(false)
    },
    drop(files) {
      if (running || choosing) return
      const split = splitDropped(files)
      setRefused(null)
      setDropped(split.notJar.length + split.noPath.length + split.beyond > 0 ? split : null)
      if (split.jars.length > 0) void start(split.jars)
    },
  }
}

interface ModDropZoneProps {
  readonly importer: ModImporter
  /** No drop is taken (the version takes no mod): the files dropped are still kept from the window. */
  readonly disabled: boolean
  /** The path of a dropped file; the window's IPC client (preload or simulated engine) by default. */
  readonly pathOf?: (file: File) => string
  readonly children: ReactNode
}

/**
 * The Mods part as a drop target for .jar files. The files never open in the window (Electron would
 * navigate to them): every drop on the part is taken here, and only jars with a path are imported.
 */
export function ModDropZone({ importer, disabled, pathOf, children }: ModDropZoneProps) {
  const { t } = useTranslation('environment')
  const { client } = useAppState()
  const pathOfFile = pathOf ?? ((file: File) => client.pathForFile(file))
  const [dragging, setDragging] = useState(false)
  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes('Files')
  return (
    <div
      className={classNames('mas-env-drop', dragging && 'mas-env-drop--dragging')}
      data-mod-drop=""
      onDragOver={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = disabled ? 'none' : 'copy'
        if (!disabled) setDragging(true)
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && event.currentTarget.contains(next)) return
        setDragging(false)
      }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return
        event.preventDefault()
        setDragging(false)
        if (disabled) return
        importer.drop(Array.from(event.dataTransfer.files).map((file) => ({ name: file.name, path: pathOfFile(file) })))
      }}
    >
      {dragging ? (
        <p className="mas-env-drop__hint" aria-hidden="true">
          {t('mods.import.dropping')}
        </p>
      ) : null}
      {children}
    </div>
  )
}

/** The import button, its progress and its result. */
export function ModImportPanel({ importer }: { readonly importer: ModImporter }) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const { operation, result, dropped, refused } = importer
  const ended =
    operation !== null && operation.state !== 'running' && operation.state !== 'succeeded' ? operation : null
  return (
    <div className="mas-env-import">
      <div className="mas-page__actions">
        <Button
          icon={FileUp}
          loading={importer.choosing}
          disabled={importer.choosing || importer.running}
          onClick={() => void importer.choose()}
        >
          {t('mods.import.button')}
        </Button>
      </div>
      <p className="mas-page__muted">{t('mods.import.drop')}</p>
      <p className="mas-page__muted">{t('mods.import.note')}</p>
      {importer.running && operation !== null ? (
        <ProgressBar
          label={t('mods.import.running', { count: importer.count })}
          value={operation.progress === null || operation.progress.total === null ? null : operation.progress.done}
          max={operation.progress?.total ?? 1}
          {...(operation.progress === null ? {} : { valueText: progressText(i18n, operation.progress) })}
        />
      ) : null}
      {dropped === null ? null : (
        <Banner tone="warning" heading={t('mods.import.dropTitle')}>
          {dropped.notJar.length === 0 ? null : (
            <p>
              {t('mods.import.notJar', {
                count: dropped.notJar.length,
                names: formatList(language, dropped.notJar),
              })}
            </p>
          )}
          {dropped.noPath.length === 0 ? null : (
            <p>
              {t('mods.import.noPath', {
                count: dropped.noPath.length,
                names: formatList(language, dropped.noPath),
              })}
            </p>
          )}
          {dropped.beyond === 0 ? null : (
            <p>
              {t('mods.import.beyond', {
                count: dropped.beyond,
                max: formatNumber(language, MAX_MOD_IMPORT_FILES),
              })}
            </p>
          )}
        </Banner>
      )}
      {result === null ? null : <ImportResult result={result} outcome={importer.outcome} />}
      {ended === null ? null : (
        <ErrorState
          size="inline"
          title={t('mods.import.failed')}
          untouched={t('mods.import.untouched')}
          {...(ended.error === null ? { description: t('mods.import.stopped') } : errorProps(i18n, ended.error))}
        />
      )}
      {refused === null ? null : (
        <ErrorState
          size="inline"
          title={refused.title}
          untouched={t('mods.import.untouched')}
          {...(refused.error.code === 'too-many-files'
            ? { description: t('mods.import.tooMany', { max: formatNumber(language, MAX_MOD_IMPORT_FILES) }) }
            : errorProps(i18n, refused.error))}
        />
      )}
    </div>
  )
}

/** Each jar kept (or found kept already) and each jar refused, with why. */
export function ImportResult({
  result,
  outcome,
}: {
  readonly result: ModImportResult
  /** What the import did to the list; null: nothing to say of it. */
  readonly outcome: ImportOutcome | null
}) {
  const { t } = useTranslation('environment')
  const kept = result.imported
  return (
    <div className="mas-env-result" data-mod-import-result="">
      <Banner tone={result.refused.length > 0 ? 'warning' : 'info'} heading={t('mods.import.done')}>
        {kept.length === 0 ? null : (
          <>
            <p className="mas-page__strong">{t('mods.import.kept', { count: kept.length })}</p>
            <ul className="mas-env-problems__list">
              {kept.map(({ mod, alreadyPresent }) => (
                <li key={mod.sha256}>
                  {t('mods.import.keptLine', {
                    name: isolated(mod.name),
                    version: modVersionOf(mod),
                    id: modIdOf(mod),
                    loader: t(`mods.loaderMod.${mod.loader}`),
                    file: mod.fileName,
                  })}
                  {alreadyPresent ? ` (${t('mods.import.present')})` : null}
                </li>
              ))}
            </ul>
            {outcome === null
              ? null
              : importOutcomeLines(outcome).map((text) => <p key={text.key}>{envText(t, text)}</p>)}
          </>
        )}
        {result.refused.length === 0 ? null : (
          <>
            <p className="mas-page__strong">{t('mods.import.refused', { count: result.refused.length })}</p>
            <ul className="mas-env-problems__list">
              {result.refused.map((refusal, index) => {
                const text = refusalText(refusal)
                return (
                  <li key={`${refusal.file}-${index}`} data-refusal={refusal.code}>
                    {envText(t, text.line)}
                    {text.detail === null ? null : (
                      <span className="mas-env-lines">
                        {breakable(t('mods.refusal.detail', { detail: text.detail }))}
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </Banner>
    </div>
  )
}
