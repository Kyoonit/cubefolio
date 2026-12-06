// How an export ended (wave 09): what was written and where, the previous export sent to the Recycle
// Bin or left aside (never deleted for good, D-93), the notes of the engine, and the opening of the folder (or of the folder of the ZIP
// file). An export that failed or was cancelled says why and that nothing valid-looking is left.
// Wave U3: the size or sizes written, the `<N>px/` folders, and whether it is kept in step.
import type { ExportRunOutput } from '@mas/contracts'
import { type IpcError, type OperationSnapshot } from '@mas/contracts/ipc'
import { FolderOpen, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { formatBytes } from '../../shell/format.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatDuration, formatNumber } from '../collections/format.ts'
import { sizesFact, type TextOf } from './exportLogic.ts'
import { exportWarnings } from './exportWarnings.ts'
import './exports.css'
import { SizeFolders } from './ExportSummary.tsx'

export interface ExportResultProps {
  /** A finished export. */
  readonly operation: OperationSnapshot
  /** Back to the choices of the export, to export again. */
  readonly onAgain: () => void
  /** The export was asked to be kept in step with the collection (wave U3, D-155). */
  readonly keptInStep?: boolean
}

/**
 * Where the replaced export went (D-93): the Recycle Bin, under its `.replaced-<date>` name, or aside
 * at that path with the reason, or `unconfirmed` (gone, the Recycle Bin not confirmed). A result from
 * before 29/11/2026 only gives the path.
 */
function PreviousExportNote({ result }: { readonly result: ExportRunOutput }) {
  const { t } = useTranslation('exports')
  if (result.previous === null) return null
  const where = result.previousExport ?? null
  if (where?.place === 'recycle-bin' || where?.place === 'unconfirmed') {
    return (
      <p className="mas-page__muted">
        {t(where.place === 'recycle-bin' ? 'result.previousRecycled' : 'result.previousUnconfirmed')}{' '}
        <span className="mas-page__mono">{breakable(baseName(where.path))}</span>
      </p>
    )
  }
  return (
    <div>
      <p className="mas-page__muted">
        {t(where === null ? 'result.previous' : 'result.previousAside')}{' '}
        <span className="mas-page__mono">{breakable(result.previous)}</span>
      </p>
      {where === null || where.reason === null ? null : (
        <p className="mas-page__muted">{t(`result.previousWhy.${where.reason}`)}</p>
      )}
    </div>
  )
}

/** The last part of a path, whatever its separators. */
function baseName(file: string): string {
  return (
    file
      .split(/[\\/]/)
      .filter((part) => part !== '')
      .pop() ?? file
  )
}

export function ExportResult({ operation, onAgain, keptInStep = false }: ExportResultProps) {
  const { t, i18n } = useTranslation('exports')
  const say = (item: TextOf) => t(item.key, item.values)
  const language = i18n.language
  const app = useAppState()
  const [openError, setOpenError] = useState<IpcError | null>(null)
  const result = operation.kind === 'export' && operation.state === 'succeeded' ? operation.result : null

  const again = (
    <Button variant="quiet" icon={RotateCcw} onClick={onAgain}>
      {t('result.again')}
    </Button>
  )

  if (result === null) {
    const cancelled = operation.state === 'cancelled'
    return (
      <ErrorState
        size="inline"
        title={cancelled ? t('result.cancelled') : t('result.failed')}
        untouched={t('result.untouched')}
        {...(operation.error === null
          ? { description: cancelled ? t('problem.cancelled') : t('result.noReason') }
          : errorProps(i18n, operation.error))}
        action={again}
      />
    )
  }

  const open = async () => {
    setOpenError(null)
    const outcome = await app.client.call('shell.openExport', { path: result.destination })
    if (!outcome.ok) setOpenError(outcome.error)
    else if (!outcome.value.opened) setOpenError({ code: 'not-opened', message: t('result.notOpened') })
  }
  const { counts, sizes } = result.manifest

  return (
    <div className="mas-export-result" role="status">
      <p className="mas-export-result__title">
        <StatusBadge status="ok">{t('result.done')}</StatusBadge>
        <span>{t('result.title', { count: counts.assets })}</span>
      </p>
      <dl className="mas-facts">
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('summary.files')}</dt>
          <dd className="mas-facts__value mas-num">{formatNumber(language, counts.files)}</dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('result.written')}</dt>
          <dd className="mas-facts__value mas-num">{formatBytes(counts.bytes, language)}</dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{t('result.duration')}</dt>
          <dd className="mas-facts__value mas-num">{formatDuration(language, result.durationMs)}</dd>
        </div>
        <div className="mas-facts__pair">
          <dt className="mas-facts__label">{sizes === undefined ? t('summary.imageSize') : t('summary.imageSizes')}</dt>
          <dd className="mas-facts__value mas-num">{say(sizesFact(sizes ?? [result.manifest.size]))}</dd>
        </div>
      </dl>
      {sizes === undefined ? null : <SizeFolders sizes={sizes} />}
      <p className="mas-export-summary__label">{result.zip ? t('result.zipFile') : t('result.folder')}</p>
      <p className="mas-page__mono mas-export-summary__path">{breakable(result.destination)}</p>
      <PreviousExportNote result={result} />
      {keptInStep ? <p className="mas-page__muted">{t('result.kept')}</p> : null}
      {result.warnings.length === 0 ? null : (
        <div>
          <p className="mas-export-summary__label">{t('result.warnings')}</p>
          <ul className="mas-export-summary__list">
            {exportWarnings(i18n, result).map((line, position) => (
              <li key={result.warnings[position]} className="mas-export-summary__problem">
                {line.kind === 'text' ? (
                  line.text
                ) : (
                  // An engine sentence the window has no words for: in English, as its detail (UI-02).
                  <span className="mas-page__muted mas-page__mono">
                    {breakable(t('collections:list.fact.engineDetail', { detail: line.message }))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {openError === null ? null : (
        <ErrorState size="inline" title={t('result.openFailed')} {...errorProps(i18n, openError)} />
      )}
      <div className="mas-page__actions">
        <Button variant="primary" icon={FolderOpen} onClick={() => void open()}>
          {result.zip ? t('result.openZip') : t('result.open')}
        </Button>
        {again}
      </div>
    </div>
  )
}
