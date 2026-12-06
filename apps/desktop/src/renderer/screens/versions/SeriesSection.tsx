// One series of versions as a page of the Versions screen shows it (wave U4, D-160): its heading
// with the versions listed, the date of the newest and how many are compared, the check of the
// whole series (confirmed by the screen) or why it waits, then the cards of its versions, newest
// first. A series cut by the pages says on which side it goes on.
import { type IpcError } from '@mas/contracts/ipc'
import { ScanSearch } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { errorProps } from '../collections/errorProps.ts'
import { formatDate } from '../collections/format.ts'
import { type PageGroup, type ScanBlock } from './versionsLogic.ts'
import './versions.css'

export interface SeriesSectionProps {
  readonly group: PageGroup
  /** Why the check of the series is not offered, or null (the attestation is said above the list). */
  readonly block: ScanBlock | null
  /** Why the engine refused the check asked for this series. */
  readonly refusal: IpcError | null
  /** Asks the screen to confirm the check of the whole series. */
  readonly onCheck: (series: string) => void
  /** The cards of the versions on this page. */
  readonly children: ReactNode
}

export function SeriesSection({ group, block, refusal, onCheck, children }: SeriesSectionProps) {
  const { t, i18n } = useTranslation('versions')
  const id = useId()
  return (
    <section className="mas-versions-series" aria-labelledby={id}>
      <div className="mas-versions-series__head">
        <div className="mas-versions-series__text">
          <h3 className="mas-versions-series__title" id={id}>
            {t('series.title', { series: group.series })}
          </h3>
          <p className="mas-versions-series__facts">
            <span>{t('series.count', { count: group.total })}</span>
            <span>{t('series.newest', { date: formatDate(i18n.language, group.newest) })}</span>
            <span>{t('series.compared', { count: group.compared, total: group.total })}</span>
            {group.continued ? <span>{t('series.continued')}</span> : null}
            {group.continues ? <span>{t('series.continues')}</span> : null}
          </p>
        </div>
        <Button size="sm" icon={ScanSearch} disabled={block !== null} onClick={() => onCheck(group.series)}>
          {t('series.check')}
        </Button>
      </div>
      {block === null || block === 'license' ? null : (
        <p className="mas-page__muted">{t(block === 'inUse' ? 'scanBlocked.inUseSeries' : `scanBlocked.${block}`)}</p>
      )}
      {refusal === null ? null : <ErrorState size="inline" title={t('scan.refused')} {...errorProps(i18n, refusal)} />}
      <ul className="mas-versions-list" aria-label={t('series.list', { series: group.series })}>
        {children}
      </ul>
    </section>
  )
}
