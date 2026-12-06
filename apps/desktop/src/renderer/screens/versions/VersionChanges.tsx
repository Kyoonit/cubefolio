// The asset changes of one version (wave U4, item 4.3, D-159): the verdict of its last comparison,
// the version it was compared with and when, what changed among the files that can change an image
// (by kind of file) and among the others; for "needs renderer adaptation", its signals, said to be
// signals only. Without a comparison: "Check changes" (confirmed by the screen), or why it waits.
// What the last check could not compare, and why the engine refused one, are said here too.
import { type AssetChangeSummary, type AssetCounts } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { ScanSearch } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { errorProps } from '../collections/errorProps.ts'
import { formatDate } from '../collections/format.ts'
import { EngineText } from './EngineText.tsx'
import { changesBadge, type ScanBlock } from './versionsLogic.ts'
import './versions.css'

/** "6 added, 2 modified": the counts that are not zero, in the language's list form. */
export function useCountsText(): (counts: AssetCounts) => string {
  const { t, i18n } = useTranslation('versions')
  return (counts) => {
    const parts = (['added', 'modified', 'removed'] as const)
      .filter((key) => counts[key] > 0)
      .map((key) => t(`changes.${key}`, { count: counts[key] }))
    if (parts.length === 0) return t('changes.noCount')
    return new Intl.ListFormat(i18n.language, { style: 'short', type: 'unit' }).format(parts)
  }
}

export function ChangeSummary({ summary }: { readonly summary: AssetChangeSummary }) {
  const { t, i18n } = useTranslation('versions')
  const counts = useCountsText()
  const { added, modified, removed } = summary.visual
  return (
    <>
      <div className="mas-versions-changes__verdict">
        <StatusBadge status={changesBadge(summary.class)}>{t(`changes.class.${summary.class}`)}</StatusBadge>
        <span className="mas-versions-changes__against">
          {t('changes.against', {
            version: summary.against,
            date: formatDate(i18n.language, summary.comparedAt),
          })}
        </span>
      </div>
      {added + modified + removed === 0 ? (
        <p className="mas-versions-changes__line">{t('changes.noVisual')}</p>
      ) : (
        <>
          <p className="mas-versions-changes__line">{t('changes.visual', { counts: counts(summary.visual) })}</p>
          <ul className="mas-versions-changes__groups" aria-label={t('changes.groups')}>
            {summary.groups.map((group) => (
              <li key={group.group} className="mas-versions-changes__group">
                <span className="mas-versions-changes__group-name">{t(`changes.group.${group.group}`)}</span>{' '}
                <span className="mas-num">{counts(group)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mas-versions-changes__line mas-versions-changes__line--muted">
        {t('changes.other', { counts: counts(summary.other) })}
      </p>
      {summary.adaptation.length === 0 ? null : (
        <div className="mas-versions-signals">
          <p className="mas-versions-signals__title">{t('changes.signals')}</p>
          <ul className="mas-versions-signals__list">
            {summary.adaptation.map((signal) => (
              <li key={signal.reason}>
                {t(`changes.signal.${signal.reason}`)}{' '}
                {signal.values.map((value, index) => (
                  <span key={value}>
                    {index === 0 ? null : ', '}
                    <BreakableText text={value} mono />
                  </span>
                ))}
              </li>
            ))}
          </ul>
          <p className="mas-versions-signals__note">{t('changes.signalsOnly')}</p>
        </div>
      )}
    </>
  )
}

export interface VersionChangesProps {
  readonly changes: AssetChangeSummary | null
  /** Why a check of this version is not offered now (the attestation is said once by the card). */
  readonly block: ScanBlock | null
  /** Why the last check could not compare this version, if it could not. */
  readonly failure: string | null
  /** Why the engine refused the check asked for this version. */
  readonly refusal: IpcError | null
  /** Asks the screen to confirm the check of this version. */
  readonly onCheck: () => void
}

export function VersionChanges({ changes, block, failure, refusal, onCheck }: VersionChangesProps) {
  const { t, i18n } = useTranslation('versions')
  return (
    <div className="mas-versions-changes">
      <p className="mas-versions-card__label">{t('changes.title')}</p>
      {changes === null ? (
        <p className="mas-versions-changes__line mas-versions-changes__line--muted">{t('changes.none')}</p>
      ) : (
        <ChangeSummary summary={changes} />
      )}
      {failure === null ? null : (
        <p className="mas-versions-changes__failure">
          {t('changes.failed')} <EngineText text={failure} />
        </p>
      )}
      {refusal === null ? null : <ErrorState size="inline" title={t('scan.refused')} {...errorProps(i18n, refusal)} />}
      {changes !== null ? null : (
        <div className="mas-versions-changes__check">
          <Button size="sm" icon={ScanSearch} disabled={block !== null} onClick={onCheck}>
            {t('actions.check')}
          </Button>
          {block === null || block === 'license' ? null : (
            <p className="mas-page__muted">{t(`scanBlocked.${block}`)}</p>
          )}
        </div>
      )}
    </div>
  )
}
