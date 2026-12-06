// The comparator of any two versions or snapshots (wave U7, D-236): choose the older and the newer
// version (swap them), confirm like a check of asset changes (what is compared, what is downloaded
// from Mojang, what is not touched), follow the comparison as an operation (progress, cancel), then
// read its summary and every file that differs: its change, the dimensions and the transparency of
// each PNG on both sides, flagged when they changed. The files are filtered and paged; the table
// becomes cards when it does not fit, never a frame that scrolls. Nothing is kept: the comparison
// lives in its operation, shown here until it is put away.
import { type ImageFacts, type VersionsDiff, type VersionsDiffFile } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { ArrowLeft, ArrowLeftRight, GitCompareArrows, Settings, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { ProgressBar } from '../../components/ProgressBar.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { Select } from '../../components/Select.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { formatBytes } from '../../shell/format.ts'
import { progressText, stageLabel } from '../../shell/operationText.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { isCancelling } from '../../state/operationsStore.ts'
import { selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatNumber } from '../collections/format.ts'
import { Banner, Section, StatTile, Tiles } from '../collections/PageParts.tsx'
import '../collections/screens.css'
import { isGameRunning } from '../studio/studioLogic.ts'
import {
  changeBadge,
  COMPARE_CHANGE_FILTERS,
  COMPARE_PAGE_SIZE,
  compareBlock,
  compareStatus,
  currentCompare,
  defaultPair,
  fileCounts,
  filesPage,
  imageSide,
  isReversed,
  missingOf,
  NO_FILTERS,
  swapped,
  type CompareFilters,
  type ComparePair,
  type CompareSnapshot,
} from './compareLogic.ts'
import { ChangeSummary } from './VersionChanges.tsx'
import { SCAN_BYTES_PER_VERSION, versionsInUse } from './versionsLogic.ts'
import './versions.css'

/** The two versions of a pair, for the words that name them. */
const names = (pair: ComparePair) => ({ older: pair.older, newer: pair.newer })

/** The comparison put away last, kept while the window lives. */
let dismissedCompare: string | null = null

export function CompareVersionsScreen() {
  const { t, i18n } = useTranslation('versions')
  const app = useAppState()
  const navigation = useNavigation()
  const catalog = useStore(app.versions, (state) => state.catalog)
  const rows = useStore(app.versions, (state) => state.rows)
  const installs = useStore(app.versions, (state) => state.installs)
  const scans = useStore(app.versions, (state) => state.scans)
  // The pair each comparison started from this window was asked for (its result names it too).
  const compares = useStore(app.versions, (state) => state.compares)
  const collections = useStore(app.collections, (state) => state.rows)
  const active = useStore(app.operations, (state) => state.active)
  const recent = useStore(app.operations, (state) => state.recent)
  const licensed = useStore(app.settings, selectLicenseAttested)
  const clientVersion = useStore(app.studio, (state) => {
    const snapshot = state.snapshot.data
    return snapshot !== null && isGameRunning(snapshot.state) ? snapshot.version : null
  })
  const [chosen, setChosen] = useState<ComparePair | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [starting, setStarting] = useState(false)
  const [refusal, setRefusal] = useState<IpcError | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(dismissedCompare)

  useEffect(() => {
    void app.versions.load()
  }, [app])

  const latestRelease = catalog.data?.catalog.latest.release ?? null
  const fallback = useMemo(() => defaultPair(rows, latestRelease), [rows, latestRelease])
  const pair = chosen ?? fallback
  const operation = currentCompare(active, recent, dismissed)

  // A comparison downloads game files: the versions read again once it ends, whatever its end.
  const endedId = operation !== null && operation.state !== 'running' ? operation.id : null
  const reloaded = useRef<string | null>(null)
  useEffect(() => {
    if (endedId !== null && reloaded.current !== endedId) {
      reloaded.current = endedId
      void app.versions.load()
    }
  }, [app, endedId])

  const back = (
    <div>
      <Button variant="quiet" size="sm" icon={ArrowLeft} onClick={() => navigation.navigate({ screen: 'versions' })}>
        {t('compare.back')}
      </Button>
    </div>
  )
  const header = <ScreenHeader title={t('compare.title')} description={t('compare.subtitle')} />

  if (catalog.data === null) {
    return (
      <div className="mas-page">
        {back}
        {header}
        {catalog.status === 'error' && catalog.error !== null ? (
          <ErrorState
            title={t('catalog.failed')}
            untouched={t('catalog.untouched')}
            {...errorProps(i18n, catalog.error)}
            action={<Button onClick={() => void app.versions.load()}>{t('common:actions.retry')}</Button>}
          />
        ) : (
          <SkeletonGroup label={t('catalog.loading')}>
            <Skeleton variant="block" />
            <Skeleton lines={4} />
          </SkeletonGroup>
        )}
      </div>
    )
  }

  const inUse = versionsInUse({ active, collections, installs, scans, compares, clientVersion })
  const block = pair === null ? null : compareBlock({ licensed, active, inUse }, pair)
  const missing = pair === null ? [] : missingOf(rows, pair)
  const options = [...rows]
    .sort((a, b) => Date.parse(b.releaseTime) - Date.parse(a.releaseTime))
    .map((row) => ({ value: row.id, label: row.id }))

  const start = async (asked: ComparePair) => {
    setStarting(true)
    const outcome = await app.client.call('versions.compare', asked)
    setStarting(false)
    setConfirming(false)
    if (outcome.ok) {
      app.versions.compareStarted(outcome.value.operationId, asked)
      setRefusal(null)
    } else {
      setRefusal(outcome.error)
    }
  }

  const putAway = (id: string) => {
    dismissedCompare = id
    setDismissed(id)
  }

  return (
    <div className="mas-page">
      {back}
      {header}
      {licensed ? null : (
        <Banner
          tone="info"
          heading={t('compare.licence.title')}
          actions={
            <Button size="sm" icon={Settings} onClick={() => navigation.navigate({ screen: 'settings' })}>
              {t('installBlocked.licenseAction')}
            </Button>
          }
        >
          <p>{t('compare.licence.body')}</p>
        </Banner>
      )}

      <Section heading={t('compare.pick.title')} sub={t('compare.pick.sub')}>
        {pair === null ? (
          <p className="mas-page__muted">{t('compare.pick.tooFew')}</p>
        ) : (
          <div className="mas-compare-pick">
            <div className="mas-compare-pick__fields">
              <div className="mas-compare-pick__field">
                <Select
                  label={t('compare.pick.older')}
                  value={pair.older}
                  options={options}
                  onChange={(older) => setChosen({ ...pair, older })}
                />
              </div>
              <div className="mas-compare-pick__swap">
                <Button variant="quiet" icon={ArrowLeftRight} onClick={() => setChosen(swapped(pair))}>
                  {t('compare.pick.swap')}
                </Button>
              </div>
              <div className="mas-compare-pick__field">
                <Select
                  label={t('compare.pick.newer')}
                  value={pair.newer}
                  options={options}
                  onChange={(newer) => setChosen({ ...pair, newer })}
                />
              </div>
            </div>
            {isReversed(rows, pair) && pair.older !== pair.newer ? (
              <p className="mas-page__muted">{t('compare.pick.reversed', names(pair))}</p>
            ) : null}
            <p className="mas-page__muted">
              {missing.length === 0
                ? t('compare.pick.inCache')
                : t('compare.pick.download', {
                    count: missing.length,
                    each: formatBytes(SCAN_BYTES_PER_VERSION, i18n.language),
                    versions: new Intl.ListFormat(i18n.language, { type: 'conjunction' }).format(missing),
                  })}
            </p>
            <div className="mas-page__actions">
              <Button
                variant="primary"
                icon={GitCompareArrows}
                disabled={block !== null}
                onClick={() => setConfirming(true)}
              >
                {t('compare.pick.start')}
              </Button>
              {block === null || block === 'license' ? null : (
                <p className="mas-page__muted">{t(`compare.blocked.${block}`)}</p>
              )}
            </div>
          </div>
        )}
        {refusal === null ? null : (
          <ErrorState
            size="inline"
            title={t('compare.refused')}
            untouched={t('compare.untouched')}
            {...errorProps(i18n, refusal)}
          />
        )}
      </Section>

      {operation === null ? (
        <EmptyState icon={GitCompareArrows} title={t('compare.empty.title')} description={t('compare.empty.body')} />
      ) : (
        <CompareOutcome operation={operation} asked={compares[operation.id] ?? null} onPutAway={putAway} />
      )}

      <ConfirmDialog
        open={confirming && pair !== null}
        title={pair === null ? '' : t('compare.confirm.title', names(pair))}
        description={t('compare.confirm.description')}
        affects={
          pair === null
            ? []
            : [
                t('compare.confirm.what', names(pair)),
                missing.length === 0
                  ? t('compare.confirm.downloadNone')
                  : t('compare.confirm.download', {
                      count: missing.length,
                      size: formatBytes(missing.length * SCAN_BYTES_PER_VERSION, i18n.language),
                    }),
                t('compare.confirm.kept'),
              ]
        }
        untouched={[t('check.confirm.collections'), t('check.confirm.render'), t('check.confirm.minecraft')]}
        confirmLabel={t('compare.confirm.start')}
        cancelLabel={t('common:actions.cancel')}
        busy={starting}
        onConfirm={() => {
          if (pair !== null) void start(pair)
        }}
        onCancel={() => setConfirming(false)}
      />
    </div>
  )
}

interface CompareOutcomeProps {
  readonly operation: CompareSnapshot
  readonly asked: ComparePair | null
  readonly onPutAway: (id: string) => void
}

/** The comparison running or ended: its progress and cancel, its error, or its result. */
function CompareOutcome({ operation, asked, onPutAway }: CompareOutcomeProps) {
  const { t, i18n } = useTranslation('versions')
  const app = useAppState()
  const cancelling = useStore(app.operations, (state) => isCancelling(state, operation.id))
  const running = operation.state === 'running'
  const result = operation.state === 'succeeded' ? operation.result : null
  const pair: ComparePair | null =
    result === null ? asked : { older: result.summary.against, newer: result.summary.version }
  const putAway = running ? null : (
    <div className="mas-page__actions">
      <Button size="sm" variant="quiet" onClick={() => onPutAway(operation.id)}>
        {t('compare.dismiss')}
      </Button>
    </div>
  )

  if (result !== null && pair !== null) {
    return (
      <>
        <CompareResult result={result} pair={pair} />
        {putAway}
      </>
    )
  }

  return (
    <section className="mas-versions-scan" aria-label={t('compare.operation')}>
      <div className="mas-versions-scan__head">
        <h2 className="mas-versions-scan__title">{t('compare.operation')}</h2>
        <StatusBadge status={compareStatus(operation)}>{t(`common:status.${operation.state}`)}</StatusBadge>
        {pair === null ? null : (
          <span className="mas-versions-scan__what">
            <BreakableText text={t('compare.pair', names(pair))} />
          </span>
        )}
      </div>
      {running ? (
        <>
          <ProgressBar
            label={stageLabel(i18n, operation)}
            value={operation.progress === null || operation.progress.total === null ? null : operation.progress.done}
            max={Math.max(1, operation.progress?.total ?? 1)}
            {...(operation.progress === null ? {} : { valueText: progressText(i18n, operation.progress) })}
          />
          <p className="mas-page__muted">{t('compare.keepsNothing')}</p>
          <div className="mas-page__actions">
            <Button
              size="sm"
              variant="quiet"
              icon={X}
              disabled={cancelling}
              loading={cancelling}
              onClick={() => void app.operations.cancel(operation.id)}
            >
              {cancelling ? t('compare.cancelling') : t('compare.cancel')}
            </Button>
          </div>
        </>
      ) : null}
      {operation.state === 'cancelled' ? <p className="mas-page__muted">{t('compare.cancelled')}</p> : null}
      {operation.error === null ? null : (
        <ErrorState
          size="inline"
          title={t('compare.failed')}
          untouched={t('compare.untouched')}
          {...errorProps(i18n, operation.error)}
        />
      )}
      {putAway}
    </section>
  )
}

/** The summary of a comparison, then its files filtered and paged, a table that becomes cards. */
function CompareResult({ result, pair }: { readonly result: VersionsDiff; readonly pair: ComparePair }) {
  const { t, i18n } = useTranslation('versions')
  const language = i18n.language
  const [filters, setFilters] = useState<CompareFilters>(NO_FILTERS)
  const [page, setPage] = useState(1)
  const counts = useMemo(() => fileCounts(result.files), [result.files])
  const shown = filesPage(result.files, filters, page)
  const filter = (next: Partial<CompareFilters>) => {
    setFilters((current) => ({ ...current, ...next }))
    setPage(1)
  }

  // A side without facts is absent from its version, or there but unreadable (its problem is shown).
  const sidesText = (file: VersionsDiffFile, say: (facts: ImageFacts) => string): string => {
    if (file.image === undefined) return t('compare.files.notImage')
    const side = (which: 'before' | 'after') => {
      const facts = imageSide(file, which)
      return facts === 'absent'
        ? t('compare.files.none')
        : facts === 'unreadable'
          ? t('compare.files.unreadable')
          : say(facts)
    }
    return t('compare.files.beforeAfter', { before: side('before'), after: side('after') })
  }
  const dimensionsText = (file: VersionsDiffFile): string => sidesText(file, (facts) => t('compare.files.size', facts))
  const alphaText = (file: VersionsDiffFile): string => sidesText(file, (facts) => t(`compare.alpha.${facts.alpha}`))
  const flagged = (text: string, changed: boolean) => (
    <span className="mas-compare-files__fact">
      <span>{text}</span>
      {changed ? <StatusBadge status="changed">{t('compare.files.changed')}</StatusBadge> : null}
    </span>
  )

  const columns: DataColumn<VersionsDiffFile>[] = [
    {
      id: 'path',
      header: t('compare.files.path'),
      primary: true,
      cell: (file) => (
        <span className="mas-cell-stack">
          <BreakableText className="mas-page__mono" text={file.path} mono />
          {(file.image?.problem ?? null) === null ? null : (
            <span className="mas-page__muted">
              {t('compare.files.problem', { problem: file.image?.problem ?? '' })}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'change',
      header: t('compare.files.change'),
      cell: (file) => <StatusBadge status={changeBadge(file.change)}>{t(`compare.change.${file.change}`)}</StatusBadge>,
    },
    {
      id: 'dimensions',
      header: t('compare.files.dimensions'),
      cell: (file) => flagged(dimensionsText(file), file.image?.dimensions === 'changed'),
    },
    {
      id: 'transparency',
      header: t('compare.files.transparency'),
      cell: (file) => flagged(alphaText(file), file.image?.transparency === 'changed'),
    },
  ]

  return (
    <Section heading={t('compare.result.title', names(pair))} sub={t('compare.result.sub')}>
      <div className="mas-versions-changes">
        <ChangeSummary summary={result.summary} />
      </div>
      <Tiles>
        <StatTile label={t('compare.result.files')} value={formatNumber(language, counts.all)} />
        <StatTile label={t('compare.result.images')} value={formatNumber(language, counts.images)} />
        <StatTile label={t('compare.result.dimensions')} value={formatNumber(language, counts.dimensions)} />
        <StatTile label={t('compare.result.transparency')} value={formatNumber(language, counts.transparency)} />
      </Tiles>
      {counts.problems === 0 ? null : (
        <p className="mas-page__muted">{t('compare.result.problems', { count: counts.problems })}</p>
      )}
      {/* Nothing differs: the summary above says it. */}
      {counts.all === 0 ? null : (
        <div className="mas-compare-files">
          <div className="mas-compare-files__filters">
            <SegmentedControl
              label={t('compare.filters.change')}
              value={filters.change}
              options={COMPARE_CHANGE_FILTERS.map((value) => ({
                value,
                label: t(`compare.filters.${value}`, { formatted: formatNumber(language, counts[value]) }),
              }))}
              onChange={(change) => filter({ change })}
              size="sm"
            />
            <Checkbox
              label={t('compare.filters.dimensions', { formatted: formatNumber(language, counts.dimensions) })}
              checked={filters.dimensions}
              onChange={(dimensions) => filter({ dimensions })}
            />
            <Checkbox
              label={t('compare.filters.transparency', { formatted: formatNumber(language, counts.transparency) })}
              checked={filters.transparency}
              onChange={(transparency) => filter({ transparency })}
            />
          </div>
          {shown.total === 0 ? (
            <div className="mas-page__actions">
              <p className="mas-page__muted">{t('compare.filters.none')}</p>
              <Button size="sm" onClick={() => filter(NO_FILTERS)}>
                {t('compare.filters.reset')}
              </Button>
            </div>
          ) : (
            <>
              <p className="mas-page__muted">{t('compare.files.count', { count: shown.total })}</p>
              <DataList
                caption={t('compare.files.caption', names(pair))}
                columns={columns}
                rows={shown.items}
                rowKey={(file) => file.path}
                stackBelow="lg"
              />
              {shown.pageCount > 1 ? (
                <Pagination
                  page={shown.page}
                  pageCount={shown.pageCount}
                  onChange={setPage}
                  label={t('compare.files.pages')}
                  totalItems={shown.total}
                  pageSize={COMPARE_PAGE_SIZE}
                />
              ) : null}
            </>
          )}
        </div>
      )}
    </Section>
  )
}
