// The review of a waiting update (wave 08, section 6.2; F-404, F-516), on its own page: the new and
// updated elements one by one, an updated element in the comparator (the image in the collection
// against the new one, with why it changed), a new one in the viewer. Accept, reject and skip by
// keyboard (A, R, S, ←/→, U or Ctrl+Z) or by mouse; grouped actions are confirmed first. Decisions go
// through the engine (decisionsStore): a refused one is said with its message. LIBRARY/ is never
// touched here; the end of the review leads to the integration.
// D-249: the review is ordered by the share of differing pixels of the modified elements, the pending
// ones within a threshold are accepted or rejected at once (confirmed, undoable), and the filter
// "Over N %" walks only those to check by eye.
import { breakable } from '../../components/BreakableText.tsx'
import { type RouteOf } from '../../navigation/navigation.ts'
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  Keyboard,
  ListChecks,
  SkipForward,
  Undo2,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../components/EmptyState.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { ImageComparator, type ImageComparatorProps } from '../../components/ImageComparator.tsx'
import { ImageViewer } from '../../components/ImageViewer.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { SegmentedControl } from '../../components/SegmentedControl.tsx'
import { ShortcutsHelp } from '../../components/ShortcutsHelp.tsx'
import { useShortcuts } from '../../components/shortcuts.ts'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { DIFFERENCE_ORDERS, DIFFERENCE_THRESHOLDS } from '../../state/byDifference.ts'
import { selectRow } from '../../state/collectionsStore.ts'
import {
  selectCurrent,
  selectUndoable,
  type DecisionsStoreState,
  type PlanEntryView,
} from '../../state/decisionsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatList, formatNumber } from '../collections/format.ts'
import { Banner, Card } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import {
  classBadge,
  comparisonLine,
  decisionBadge,
  differenceActions,
  differenceLines,
  differenceSummary,
  entryName,
  filterLine,
  finishedLines,
  groupActionId,
  groupActionImpact,
  groupActionLine,
  groupActions,
  orderOffered,
  positionLine,
  REVIEW_SHORTCUTS,
  reviewFilters,
  reviewImages,
  reviewPhase,
  undoLine,
  type AreaImage,
  type GroupAction,
} from './reviewLogic.ts'
import './updates.css'

export type UpdateReviewScreenProps = Omit<RouteOf<'update-review'>, 'screen'>
/** Arrows pressed on a slider, a radio group or a tab list move that control, not the review. */
function movesAControl(event: KeyboardEvent): boolean {
  const target = event.target
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) return true
  const role = target.getAttribute('role')
  return role === 'radio' || role === 'slider' || role === 'tab'
}

export function UpdateReviewScreen({ collectionId, elementKey, order }: UpdateReviewScreenProps) {
  const { t, i18n } = useTranslation('updates')
  const language = i18n.language
  const app = useAppState()
  const navigation = useNavigation()
  const state = useStore(app.decisions, (current) => current)
  const row = useStore(app.collections, (current) => selectRow(current, collectionId))
  const [group, setGroup] = useState<GroupAction | null>(null)
  const [help, setHelp] = useState(false)
  const jumped = useRef(false)

  useEffect(() => {
    void app.decisions.open(collectionId)
    // Opened from the plan's list in an order (D-249): the review follows it.
    if (order !== undefined) app.decisions.setOrder(order)
    if (app.collections.getState().list.status === 'idle') void app.collections.loadList()
  }, [app, collectionId, order])

  const mine = state.collectionId === collectionId
  const phase = mine ? reviewPhase(state) : 'loading'
  useEffect(() => {
    // Opened on one element (from the plan): once the plan is read, go to it, whatever the filter.
    if (elementKey === undefined || jumped.current || !mine || state.staged.status !== 'ready') return
    jumped.current = true
    if (!state.review.some((entry) => entry.key === elementKey)) app.decisions.setFilter('all')
    app.decisions.goToKey(elementKey)
  }, [app, elementKey, mine, state.staged.status, state.review])

  const current = mine ? selectCurrent(state) : null
  const undoStep = mine ? selectUndoable(state) : null
  const active = phase === 'reviewing' || phase === 'finished'
  useShortcuts(
    {
      a: () => {
        if (current !== null) void app.decisions.accept()
      },
      r: () => {
        if (current !== null) void app.decisions.reject()
      },
      s: () => {
        if (current !== null) app.decisions.skip()
      },
      // On a slider, a radio or a tab the arrows move the control (the overlay of the comparator).
      arrowleft: (event) => {
        if (movesAControl(event)) return false
        app.decisions.previous()
        return true
      },
      arrowright: (event) => {
        if (movesAControl(event)) return false
        app.decisions.next()
        return true
      },
      u: () => void app.decisions.undo(),
      'ctrl+z': () => void app.decisions.undo(),
    },
    { enabled: active && group === null && !help },
  )

  const name = row?.collection.name ?? collectionId
  const backToUpdates = () => navigation.navigate({ screen: 'updates', collectionId })
  const plan = mine ? (state.staged.data?.plan ?? null) : null
  const position = mine ? positionLine(state) : null

  const shortcutsButton = (
    <Button variant="quiet" icon={Keyboard} onClick={() => setHelp(true)}>
      {t('review.shortcuts.open')}
    </Button>
  )
  const top = (
    <>
      <div>
        <Button variant="quiet" size="sm" icon={ArrowLeft} onClick={backToUpdates}>
          {t('review.back', { name })}
        </Button>
      </div>
      <ScreenHeader
        title={t('review.title', { name })}
        description={
          plan === null ? t('review.descriptionLoading') : t('review.description', { version: plan.version })
        }
        {...(position === null ? {} : { meta: <span className="mas-num">{t(position.key, position.values)}</span> })}
        actions={shortcutsButton}
      />
      <ShortcutsHelp
        open={help}
        onClose={() => setHelp(false)}
        title={t('review.shortcuts.title')}
        groups={[
          {
            id: 'review',
            title: t('review.shortcuts.group'),
            shortcuts: REVIEW_SHORTCUTS.map((shortcut) => ({
              id: shortcut.id,
              keys: shortcut.keys,
              description: t(`review.shortcuts.${shortcut.id}`),
            })),
          },
        ]}
      />
    </>
  )

  if (phase === 'loading') {
    return (
      <div className="mas-page">
        {top}
        <SkeletonGroup label={t('review.loading')}>
          <Skeleton variant="block" />
          <Skeleton lines={3} />
        </SkeletonGroup>
      </div>
    )
  }
  if (phase === 'error') {
    const error = state.staged.error
    return (
      <div className="mas-page">
        {top}
        <ErrorState
          title={t('review.error.title')}
          {...(error === null ? { description: t('review.error.description') } : errorProps(i18n, error))}
          untouched={t('review.error.untouched')}
          action={<Button onClick={() => void app.decisions.refresh()}>{t('common:actions.retry')}</Button>}
        />
      </div>
    )
  }
  if (phase === 'nothing' || phase === 'not-staged' || phase === 'empty') {
    return (
      <div className="mas-page">
        {top}
        <EmptyState
          icon={ListChecks}
          title={t(`review.${phase}.title`)}
          description={t(`review.${phase}.description`)}
          action={
            <Button variant="primary" onClick={backToUpdates}>
              {t(`review.${phase}.action`)}
            </Button>
          }
        />
      </div>
    )
  }

  const counts = state.counts
  const filterOptions = reviewFilters(state).map((filter) => {
    const label = filterLine(state, filter)
    const formatted = formatNumber(language, Number(label.values['count'] ?? 0))
    return { value: filter, label: t(label.key, { ...label.values, formatted }) }
  })
  const actions = groupActions(state)

  return (
    <div className="mas-page">
      {top}
      <div className="mas-updates-review-bar">
        <div className="mas-updates-review-views">
          <SegmentedControl
            label={t('review.filter.label')}
            value={state.filter}
            options={filterOptions}
            onChange={(filter) => app.decisions.setFilter(filter)}
            size="sm"
          />
          {orderOffered(state) ? (
            <SegmentedControl
              label={t('difference.order.label')}
              value={state.order}
              options={DIFFERENCE_ORDERS.map((value) => ({ value, label: t(`difference.order.${value}`) }))}
              onChange={(value) => app.decisions.setOrder(value)}
              size="sm"
            />
          ) : null}
        </div>
        <p className="mas-page__muted mas-num">
          {t('review.counts', {
            pending: formatNumber(language, counts.all.pending),
            accepted: formatNumber(language, counts.all.accepted),
            rejected: formatNumber(language, counts.all.rejected),
          })}
        </p>
        <div className="mas-page__actions">
          <IconButton
            icon={ChevronLeft}
            label={t('review.previous')}
            size="sm"
            disabled={state.position === 0}
            onClick={() => app.decisions.previous()}
          />
          <IconButton
            icon={ChevronRight}
            label={t('review.next')}
            size="sm"
            disabled={state.position >= state.review.length}
            onClick={() => app.decisions.next()}
          />
          <Button
            variant="quiet"
            size="sm"
            icon={Undo2}
            disabled={undoStep === null}
            onClick={() => void app.decisions.undo()}
          >
            {undoStep === null
              ? t('review.undo.none')
              : t(undoLine(undoStep.action).key, undoLine(undoStep.action).values)}
          </Button>
        </div>
      </div>
      {state.error === null ? null : (
        <ErrorState
          size="inline"
          title={t('review.refused')}
          {...errorProps(i18n, state.error)}
          untouched={t('review.refusedUntouched')}
        />
      )}
      {state.sending > 0 ? (
        <p className="mas-page__muted" role="status">
          {t('review.sending', { count: state.sending })}
        </p>
      ) : null}
      {phase === 'filter-empty' ? (
        <EmptyState
          icon={ListChecks}
          title={t('review.filterEmpty.title')}
          description={t('review.filterEmpty.description')}
          action={<Button onClick={() => app.decisions.setFilter('all')}>{t('review.filterEmpty.action')}</Button>}
        />
      ) : phase === 'finished' || current === null ? (
        <Finished state={state} onIntegrate={backToUpdates} onRestart={() => app.decisions.goTo(0)} />
      ) : (
        <EntryReview
          entry={current}
          collectionId={collectionId}
          collectionVersion={state.staged.data?.minecraftVersion ?? ''}
          planVersion={plan?.version ?? ''}
        />
      )}
      <DifferenceCard
        state={state}
        onAction={setGroup}
        onReviewBeyond={() => {
          app.decisions.setFilter('beyond')
          app.decisions.goTo(0)
          window.scrollTo(0, 0)
        }}
      />
      {actions.length === 0 ? null : (
        <Card>
          <div className="mas-updates-stack">
            <p className="mas-card__title">{t('review.group.title')}</p>
            <p className="mas-page__muted">{t('review.group.body')}</p>
            <div className="mas-page__actions">
              {actions.map((action) => {
                const label = groupActionLine(action)
                return (
                  <Button
                    key={groupActionId(action)}
                    variant="secondary"
                    size="sm"
                    icon={action.decision === 'accepted' ? Check : X}
                    onClick={() => setGroup(action)}
                  >
                    {t(label.key, label.values)}
                  </Button>
                )
              })}
            </div>
          </div>
        </Card>
      )}
      <GroupDialog
        action={group}
        onCancel={() => setGroup(null)}
        onConfirm={(action) => {
          setGroup(null)
          if (action.kind === 'class') void app.decisions.decideClass(action.class, action.decision)
          else if (action.kind === 'threshold') {
            void app.decisions.decideWithin(action.keys, action.threshold, action.decision)
          } else void app.decisions.decideKeys(action.keys, action.decision)
        }}
      />
    </div>
  )
}

/**
 * D-249: decide by difference. A threshold among a few presets; how many pending modified elements
 * are within it, with the actions on them (confirmed like the grouped decisions); how many differ by
 * more or have no measure, with the filter that reviews only those. Nothing without a measured one.
 */
function DifferenceCard({
  state,
  onAction,
  onReviewBeyond,
}: {
  readonly state: DecisionsStoreState
  readonly onAction: (action: GroupAction) => void
  readonly onReviewBeyond: () => void
}) {
  const { t } = useTranslation('updates')
  const app = useAppState()
  const summary = differenceSummary(state)
  if (summary === null) return null
  const lines = differenceLines(summary)
  const actions = differenceActions(summary)
  return (
    <Card>
      <div className="mas-updates-stack" data-testid="review-by-difference">
        <p className="mas-card__title">{t('difference.title')}</p>
        <p className="mas-page__muted">{t('difference.body')}</p>
        <SegmentedControl
          label={t('difference.threshold')}
          value={String(state.threshold)}
          options={DIFFERENCE_THRESHOLDS.map((percent) => ({
            value: String(percent),
            label: t('difference.preset', { percent }),
          }))}
          onChange={(value) => app.decisions.setThreshold(Number(value))}
          size="sm"
        />
        <p className="mas-page__text">{t(lines.within.key, lines.within.values)}</p>
        {actions.length === 0 ? null : (
          <div className="mas-page__actions">
            {actions.map((action) => (
              <Button
                key={groupActionId(action)}
                variant="secondary"
                size="sm"
                icon={action.decision === 'accepted' ? Check : X}
                onClick={() => onAction(action)}
              >
                {t(`difference.action.${action.decision}`, { count: summary.within.length })}
              </Button>
            ))}
          </div>
        )}
        {lines.beyond === null ? null : (
          <>
            <p className="mas-page__text">{t(lines.beyond.key, lines.beyond.values)}</p>
            {state.filter === 'beyond' ? null : (
              <div className="mas-page__actions">
                <Button variant="secondary" size="sm" icon={Eye} onClick={onReviewBeyond}>
                  {t('difference.reviewBeyond', { count: summary.beyond })}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  )
}

function GroupDialog({
  action,
  onCancel,
  onConfirm,
}: {
  readonly action: GroupAction | null
  readonly onCancel: () => void
  readonly onConfirm: (action: GroupAction) => void
}) {
  const { t } = useTranslation('updates')
  const label = action === null ? null : groupActionLine(action)
  const impact = action === null ? null : groupActionImpact(action)
  return (
    <ConfirmDialog
      open={action !== null}
      title={label === null ? '' : t(label.key, label.values)}
      description={t('review.group.confirmDescription')}
      affects={impact === null ? [] : impact.affects.map((line) => t(line.key, line.values))}
      untouched={impact === null ? [] : impact.untouched.map((line) => t(line.key, line.values))}
      confirmLabel={t('review.group.confirm')}
      {...(action?.decision === 'rejected' ? { tone: 'danger' as const } : {})}
      onConfirm={() => {
        if (action !== null) onConfirm(action)
      }}
      onCancel={onCancel}
    />
  )
}

type ComparatorSide = ImageComparatorProps['before']

/**
 * D-246: an updated element compared with the image the collection holds, labelled with the version
 * that image was rendered with (an element left out of an update keeps an older one), not the
 * collection's own version; that one only while the record is read.
 */
function UpdatedComparator({
  collectionId,
  entryKey,
  name,
  reason,
  fallbackVersion,
  before,
  after,
}: {
  readonly collectionId: string
  readonly entryKey: string
  readonly name: string
  readonly reason: string
  readonly fallbackVersion: string
  readonly before: Omit<ComparatorSide, 'version'>
  readonly after: ComparatorSide
}) {
  const record = useEngineQuery('explorer.asset', { collectionId, key: entryKey, language: 'en' }, ['library.changed'])
  const version = record.data?.record.renderedWith ?? fallbackVersion
  return <ImageComparator shortcuts name={name} reason={reason} before={{ ...before, version }} after={after} />
}

function EntryReview({
  entry,
  collectionId,
  collectionVersion,
  planVersion,
}: {
  readonly entry: PlanEntryView
  readonly collectionId: string
  readonly collectionVersion: string
  readonly planVersion: string
}) {
  const { t, i18n } = useTranslation('updates')
  const language = i18n.language
  const app = useAppState()
  const images = reviewImages(entry)
  const name = entryName(entry.key)
  const shown = name === null ? entry.key : name.variant === null ? name.id : `${name.id} #${name.variant}`
  const reasons = formatList(
    language,
    entry.reasons.map((reason) => t(`reasons.${reason}`)),
  )
  const comparison = comparisonLine(entry)
  const src = (image: AreaImage | null) =>
    image === null ? null : app.images.collectionImage(collectionId, image.area, image.path)
  const open = (image: AreaImage | null) =>
    image === null
      ? undefined
      : () =>
          void app.client.call('shell.openImage', { collectionId, area: image.area, path: image.path, action: 'open' })

  return (
    <div className="mas-updates-review-entry">
      <div className="mas-updates-review-image">
        {entry.class === 'updated' ? (
          <UpdatedComparator
            collectionId={collectionId}
            entryKey={entry.key}
            name={shown}
            reason={reasons}
            fallbackVersion={collectionVersion}
            before={{ src: src(images.current), label: t('review.image.current'), onOpenFile: open(images.current) }}
            after={{
              src: src(images.next),
              label: t('review.image.next'),
              version: planVersion,
              onOpenFile: open(images.next),
            }}
          />
        ) : (
          <ImageViewer src={src(images.next)} alt={shown} missingLabel={t('review.image.missing')} />
        )}
      </div>
      <Card>
        <div className="mas-updates-stack">
          <p className="mas-card__title mas-page__mono mas-updates-wrap">{breakable(shown)}</p>
          <div className="mas-chips">
            <StatusBadge status={classBadge(entry.class)}>{t(`plan.classBadge.${entry.class}`)}</StatusBadge>
            <StatusBadge status={decisionBadge(entry.decision)}>
              {t(`decision.${entry.decision ?? 'pending'}`)}
            </StatusBadge>
          </div>
          <dl className="mas-facts">
            <div className="mas-facts__pair">
              <dt className="mas-facts__label">{t('review.facts.category')}</dt>
              <dd className="mas-facts__value">{t(`collections:category.${entry.category}`)}</dd>
            </div>
            {name === null ? null : (
              <div className="mas-facts__pair">
                <dt className="mas-facts__label">{t('review.facts.render')}</dt>
                <dd className="mas-facts__value mas-page__mono">{breakable(name.render)}</dd>
              </div>
            )}
            <div className="mas-facts__pair">
              <dt className="mas-facts__label">{t('review.facts.path')}</dt>
              <dd className="mas-facts__value mas-page__mono mas-updates-wrap">{breakable(entry.path)}</dd>
            </div>
            <div className="mas-facts__pair">
              <dt className="mas-facts__label">{t('review.facts.reasons')}</dt>
              <dd className="mas-facts__value">{reasons}</dd>
            </div>
            {comparison === null ? null : (
              <div className="mas-facts__pair">
                <dt className="mas-facts__label">{t('review.facts.comparison')}</dt>
                <dd className="mas-facts__value">{t(comparison.key, comparison.values)}</dd>
              </div>
            )}
          </dl>
          <div className="mas-page__actions">
            <Button variant="primary" icon={Check} onClick={() => void app.decisions.accept()}>
              {t('review.accept')}
            </Button>
            <Button variant="secondary" icon={X} onClick={() => void app.decisions.reject()}>
              {t('review.reject')}
            </Button>
            <Button variant="quiet" icon={SkipForward} onClick={() => app.decisions.skip()}>
              {t('review.skip')}
            </Button>
          </div>
          <p className="mas-page__muted">{t('review.keysHint')}</p>
        </div>
      </Card>
    </div>
  )
}

function Finished({
  state,
  onIntegrate,
  onRestart,
}: {
  readonly state: DecisionsStoreState
  readonly onIntegrate: () => void
  readonly onRestart: () => void
}) {
  const { t } = useTranslation('updates')
  const lines = finishedLines(state)
  return (
    <Banner
      tone="info"
      heading={t('review.finished.title')}
      actions={
        <>
          <Button variant="primary" icon={Check} onClick={onIntegrate}>
            {t('review.finished.integrate')}
          </Button>
          <Button variant="quiet" onClick={onRestart}>
            {t('review.finished.restart')}
          </Button>
        </>
      }
    >
      <ul className="mas-updates-lines">
        {lines.map((line) => (
          <li key={line.key}>{t(line.key, line.values)}</li>
        ))}
      </ul>
      {state.counts.all.pending > 0 ? <p className="mas-page__text">{t('review.finished.pendingNote')}</p> : null}
    </Banner>
  )
}
