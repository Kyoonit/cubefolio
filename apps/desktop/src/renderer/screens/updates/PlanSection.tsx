// The plan of a waiting preview (F-402, F-403): its counters by class, its alerts (the control
// sample above all), and the elements of each class on pages, never in a frame that scrolls. New and
// updated elements open the review on themselves; failures say their element and their message.
// D-248: the failures are split, the new ones first, then those the collection acknowledged as expected
// (FailureLists), and the tiles count them apart.
// Wave U7 (D-235): how many images the preview took from the render cache shared across collections
// and how many the game checked again, and a badge on each element taken from it; nothing without cache.
// D-249: the modified elements in the plan's order or by their share of differing pixels; the review
// opens in the order shown.
import { type ExpectedFailure, type UpdateShowOutput } from '@mas/contracts'
import { ListChecks } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { DIFFERENCE_ORDERS, hasDifferences, orderByDifference, type DifferenceOrder } from '../../state/byDifference.ts'
import { selectOperationsOf } from '../../state/operationsStore.ts'
import { shallowEqual, useStore } from '../../state/useStore.ts'
import { formatDate, formatList, formatNumber } from '../collections/format.ts'
import { Banner, Section, StatTile, Tiles } from '../collections/PageParts.tsx'
import { FailureLists } from './FailureLists.tsx'
import { classBadge, comparisonLine, decisionBadge, entryName } from './reviewLogic.ts'
import {
  alertText,
  cacheUseLine,
  controlSampleAlert,
  isCachedEntry,
  entriesOfClass,
  listedClasses,
  pageOf,
  PLAN_PAGE_SIZE,
  planCounters,
  planCacheUse,
  planHeading,
  type ListedClass,
  type PlanEntry,
} from './updatesLogic.ts'
import './updates.css'

/** Keys of the control sample shown by name; the others are counted. */
const SAMPLE_NAMES = 8

export interface PlanSectionProps {
  readonly collectionId: string
  readonly show: UpdateShowOutput
  /** The review is open to this plan (staged, at this revision). */
  readonly reviewable: boolean
  /** D-248: the failures the collection acknowledged as expected. */
  readonly acknowledged: readonly ExpectedFailure[]
  /** D-248: whether they can change now (the collection is not frozen). */
  readonly canChangeExpected: boolean
}

export function PlanSection({ collectionId, show, reviewable, acknowledged, canChangeExpected }: PlanSectionProps) {
  const { t, i18n } = useTranslation('updates')
  const language = i18n.language
  const navigation = useNavigation()
  const plan = show.plan
  const classes = plan === null ? [] : listedClasses(plan.entries)
  const [chosen, setChosen] = useState<ListedClass | null>(null)
  const [page, setPage] = useState(1)
  const [order, setOrder] = useState<DifferenceOrder>('plan')
  const app = useAppState()
  // The plan on disk says the use of the cache; this window's operation only until that plan arrives.
  const operations = useStore(app.operations, (state) => selectOperationsOf(state, collectionId), shallowEqual)
  const cacheUse = plan === null ? null : planCacheUse(plan, operations, collectionId)
  if (plan === null) return null

  const counters = planCounters(plan)
  const shownClass: ListedClass | null = chosen !== null && classes.includes(chosen) ? chosen : (classes[0] ?? null)
  const listed = shownClass === null ? [] : entriesOfClass(plan.entries, shownClass)
  // D-249: the modified elements can be ordered by their share of differing pixels.
  const orderable = shownClass === 'updated' && hasDifferences(listed)
  const shownOrder: DifferenceOrder = orderable ? order : 'plan'
  const entries = orderByDifference(listed, shownOrder)
  const current = pageOf(entries, page)
  const heading = planHeading(plan)
  const sample = controlSampleAlert(plan)
  const alerts = show.alerts.filter((alert) => alert.code !== 'control-sample-mismatch' || sample === null)
  const toReview = counters.new + counters.updated
  const review = (elementKey?: string) =>
    navigation.navigate({
      screen: 'update-review',
      collectionId,
      ...(elementKey === undefined ? {} : { elementKey }),
      ...(shownOrder === 'plan' ? {} : { order: shownOrder }),
    })
  const opens = reviewable && (shownClass === 'new' || shownClass === 'updated')

  const nameCell = (entry: PlanEntry) => {
    const name = entryName(entry.key)
    return (
      <span className="mas-cell-stack">
        <span className="mas-page__mono">{breakable(name === null ? entry.key : name.id)}</span>
        {name?.variant === null || name === null ? null : (
          <span className="mas-page__muted">{t('plan.variant', { variant: name.variant })}</span>
        )}
        {isCachedEntry(entry) ? (
          <span>
            <StatusBadge status="info">{t('cache.badge')}</StatusBadge>
          </span>
        ) : null}
      </span>
    )
  }
  const columns: DataColumn<PlanEntry>[] = [
    { id: 'element', header: t('plan.columns.element'), primary: true, cell: nameCell },
    {
      id: 'category',
      header: t('plan.columns.category'),
      cell: (entry) => t(`collections:category.${entry.category}`),
    },
  ]
  if (shownClass !== 'failed') {
    columns.push({
      id: 'reasons',
      header: t('plan.columns.reasons'),
      cell: (entry) =>
        formatList(
          language,
          entry.reasons.map((reason) => t(`reasons.${reason}`)),
        ),
    })
  }
  if (shownClass === 'updated') {
    columns.push({
      id: 'comparison',
      header: t('plan.columns.comparison'),
      cell: (entry) => {
        const comparison = comparisonLine(entry)
        return comparison === null ? '' : t(comparison.key, comparison.values)
      },
    })
  }
  if (shownClass === 'new' || shownClass === 'updated') {
    columns.push({
      id: 'decision',
      header: t('plan.columns.decision'),
      cell: (entry) => (
        <StatusBadge status={decisionBadge(entry.decision)}>{t(`decision.${entry.decision ?? 'pending'}`)}</StatusBadge>
      ),
    })
  }

  const created = formatDate(language, plan.createdAt, true)
  const facts = [
    t('plan.created', { date: created }),
    plan.full ? t('plan.full') : t('plan.changedOnly'),
    ...(plan.scope.keys === null ? [] : [t('plan.scopeKeys', { count: plan.scope.keys.length })]),
    ...(plan.scope.categories === null
      ? []
      : [
          t('plan.scopeCategories', {
            categories: formatList(
              language,
              plan.scope.categories.map((category) => t(`collections:category.${category}`)),
            ),
          }),
        ]),
  ]

  return (
    <Section
      heading={t(heading.key, heading.values)}
      sub={facts.join(' · ')}
      {...(reviewable && toReview > 0
        ? {
            actions: (
              <Button
                variant={counters.pending > 0 ? 'primary' : 'secondary'}
                icon={ListChecks}
                onClick={() => review()}
              >
                {counters.pending > 0
                  ? t('plan.review.pending', { count: counters.pending })
                  : t('plan.review.again', { count: toReview })}
              </Button>
            ),
          }
        : {})}
    >
      <Tiles>
        <StatTile label={t('plan.counts.new')} value={formatNumber(language, counters.new)} />
        <StatTile label={t('plan.counts.updated')} value={formatNumber(language, counters.updated)} />
        <StatTile label={t('plan.counts.removed')} value={formatNumber(language, counters.removed)} />
        <StatTile
          label={t('plan.counts.failed')}
          value={formatNumber(language, counters.failed - counters.expectedFailed)}
        />
        {counters.expectedFailed > 0 ? (
          <StatTile label={t('plan.counts.expectedFailed')} value={formatNumber(language, counters.expectedFailed)} />
        ) : null}
        <StatTile label={t('plan.counts.unchanged')} value={formatNumber(language, counters.unchanged)} />
      </Tiles>
      {toReview > 0 ? (
        <p className="mas-page__muted">
          {t('plan.decisions', {
            pending: formatNumber(language, counters.pending),
            accepted: formatNumber(language, counters.accepted),
            rejected: formatNumber(language, counters.rejected),
          })}
        </p>
      ) : null}
      {cacheUse === null ? null : <CacheUse line={cacheUseLine(cacheUse)} />}
      {sample === null ? null : (
        <Banner tone="warning" heading={t('controlSample.title')}>
          <p className="mas-page__text">{t(sample.key, sample.values)}</p>
          <p className="mas-page__mono mas-updates-wrap">
            {breakable(formatList(language, plan.controlSample.mismatches.slice(0, SAMPLE_NAMES)))}
            {plan.controlSample.mismatches.length > SAMPLE_NAMES
              ? ` ${t('controlSample.more', { count: plan.controlSample.mismatches.length - SAMPLE_NAMES })}`
              : null}
          </p>
        </Banner>
      )}
      {alerts.map((alert, index) => {
        const text = alertText(alert)
        return (
          <Banner
            key={`${alert.code}-${index}`}
            tone="warning"
            heading={text.kind === 'key' ? t(`${text.key}.title`) : t('alerts.unknown')}
          >
            <p className="mas-page__text">{text.kind === 'key' ? t(`${text.key}.body`) : text.message}</p>
          </Banner>
        )
      })}
      {classes.length === 0 || shownClass === null ? (
        <p className="mas-page__muted">{t('plan.nothingListed', { count: counters.unchanged })}</p>
      ) : (
        <div className="mas-updates-stack">
          <SegmentedControl
            label={t('plan.classes')}
            value={shownClass}
            options={classes.map((name) => ({
              value: name,
              label:
                name === 'failed' && counters.expectedFailed > 0
                  ? t('plan.class.failedSplit', {
                      formatted: formatNumber(language, counters.failed - counters.expectedFailed),
                      expected: formatNumber(language, counters.expectedFailed),
                    })
                  : t(`plan.class.${name}`, { formatted: formatNumber(language, counters[name]) }),
            }))}
            onChange={(value) => {
              setChosen(value)
              setPage(1)
            }}
            size="sm"
          />
          <p className="mas-page__muted">
            <StatusBadge status={classBadge(shownClass)}>{t(`plan.classBadge.${shownClass}`)}</StatusBadge>{' '}
            {t(`plan.classHelp.${shownClass}`)}
          </p>
          {orderable ? (
            <SegmentedControl
              label={t('difference.order.label')}
              value={shownOrder}
              options={DIFFERENCE_ORDERS.map((value) => ({ value, label: t(`difference.order.${value}`) }))}
              onChange={(value) => {
                setOrder(value)
                setPage(1)
              }}
              size="sm"
            />
          ) : null}
          {shownClass === 'failed' ? (
            <FailureLists
              collectionId={collectionId}
              failures={failuresOf(entries)}
              acknowledged={acknowledged}
              noLongerExpected={plan.noLongerExpected ?? []}
              canChange={canChangeExpected}
              caption={t('plan.listCaption', { class: t('plan.classBadge.failed') })}
            />
          ) : (
            <DataList
              caption={t('plan.listCaption', { class: t(`plan.classBadge.${shownClass}`) })}
              columns={columns}
              rows={current.items}
              rowKey={(entry) => entry.key}
              {...(opens ? { onOpen: (entry: PlanEntry) => review(entry.key) } : {})}
              stackBelow="lg"
            />
          )}
          {shownClass !== 'failed' && current.pageCount > 1 ? (
            <Pagination
              page={current.page}
              pageCount={current.pageCount}
              onChange={setPage}
              label={t('plan.pages')}
              totalItems={current.total}
              pageSize={PLAN_PAGE_SIZE}
            />
          ) : null}
          {counters.unchanged > 0 ? (
            <p className="mas-page__muted">{t('plan.unchanged', { count: counters.unchanged })}</p>
          ) : null}
        </div>
      )}
    </Section>
  )
}

/** The failures of the plan's failed entries, in their order (an entry without its failure is left out). */
function failuresOf(entries: readonly PlanEntry[]) {
  return entries.flatMap((entry) => (entry.failure === null ? [] : [{ key: entry.key, ...entry.failure }]))
}

/** The use of the shared render cache (D-235): a line, or a warning when its check found other bytes. */
function CacheUse({ line }: { readonly line: ReturnType<typeof cacheUseLine> }) {
  const { t } = useTranslation('updates')
  return line.warning ? (
    <Banner tone="warning" heading={t('cache.mismatchTitle')}>
      <p className="mas-page__text">{t(line.key, line.values)}</p>
    </Banner>
  ) : (
    <p className="mas-page__muted" data-testid="plan-cache-use">
      {t(line.key, line.values)}
    </p>
  )
}
