// The failures of a collection's update, split (D-248): the new failures first, counted as failures,
// each with "Mark as expected…" and, for a code that failed several times, one action for the whole
// group; then the failures the collection acknowledged as expected, quieter, counted apart, never left
// out (I-8), each with "No longer expected…"; then the acknowledgements no longer used because their
// element rendered, kept until taken back (I-5). Each change is confirmed and says no image is produced
// or replaced (I-1): only how a failure is counted changes.
import { type ExpectedFailure } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { CheckCheck, Undo2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { errorProps } from '../collections/errorProps.ts'
import { formatNumber } from '../collections/format.ts'
import { acknowledgementsOf, codeGroups, sharedCode, splitShown, type ShownFailure } from './expectedLogic.ts'
import { FailureReason } from './FailureReason.tsx'
import { entryName } from './reviewLogic.ts'
import { pageOf, PLAN_PAGE_SIZE } from './updatesLogic.ts'
import './updates.css'

type Asking =
  | { readonly kind: 'expect'; readonly failures: readonly ShownFailure[] }
  | { readonly kind: 'unexpect'; readonly keys: readonly string[] }

export interface FailureListsProps {
  readonly collectionId: string
  /** Every failure shown, in its order: the split is made here. */
  readonly failures: readonly ShownFailure[]
  /** The collection's acknowledgements (CollectionDetail.expectedFailures). */
  readonly acknowledged: readonly ExpectedFailure[]
  /** Elements that rendered although an acknowledgement waits for their failure. */
  readonly noLongerExpected?: readonly string[]
  /** Whether acknowledgements can change now (not frozen, no operation on the collection). */
  readonly canChange: boolean
  /** Said under the title of the new failures (what they mean where they are shown); none when the page says it. */
  readonly body?: ReactNode
  /** Actions on the new failures (a render again, for instance), after their list. */
  readonly actions?: ReactNode
  /** The caption of the lists (for assistive technologies). */
  readonly caption: string
}

const elementCell = (failure: { readonly key: string }) => {
  const name = entryName(failure.key)
  return (
    <span className="mas-cell-stack">
      <span className="mas-page__mono">{breakable(name === null ? failure.key : name.id)}</span>
      {name === null || name.variant === null ? null : (
        <span className="mas-page__muted mas-page__mono">{breakable(name.variant)}</span>
      )}
    </span>
  )
}

export function FailureLists({
  collectionId,
  failures,
  acknowledged,
  noLongerExpected = [],
  canChange,
  body,
  actions,
  caption,
}: FailureListsProps) {
  const { t, i18n } = useTranslation('updates')
  const language = i18n.language
  const app = useAppState()
  const { fresh, expected } = splitShown(failures, acknowledged)
  const unused = acknowledgementsOf(noLongerExpected, acknowledged)
  const [freshPage, setFreshPage] = useState(1)
  const [expectedPage, setExpectedPage] = useState(1)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)
  const freshShown = pageOf(fresh, freshPage)
  const expectedShown = pageOf(expected, expectedPage)
  const groups = codeGroups(fresh)

  const ask = (next: Asking) => {
    setError(null)
    setAsking(next)
  }
  const confirm = async () => {
    if (asking === null) return
    setBusy(true)
    const outcome =
      asking.kind === 'expect'
        ? await app.client.call('collections.expectFailures', {
            id: collectionId,
            failures: asking.failures.map(({ key, code }) => ({ key, code })),
            confirm: true,
          })
        : await app.client.call('collections.unexpectFailures', {
            id: collectionId,
            keys: [...asking.keys],
            confirm: true,
          })
    setBusy(false)
    setAsking(null)
    if (!outcome.ok) setError(outcome.error)
  }

  const freshColumns: DataColumn<ShownFailure>[] = [
    { id: 'element', header: t('plan.columns.element'), primary: true, cell: elementCell },
    {
      id: 'failure',
      header: t('plan.columns.failure'),
      cell: (failure) => <FailureReason code={failure.code} message={failure.message} />,
    },
    ...(canChange
      ? [
          {
            id: 'expect',
            header: t('expected.columns.expect'),
            cell: (failure: ShownFailure) => (
              <Button size="sm" variant="quiet" onClick={() => ask({ kind: 'expect', failures: [failure] })}>
                {t('expected.mark')}
              </Button>
            ),
          },
        ]
      : []),
  ]
  const expectedColumns: DataColumn<ShownFailure>[] = [
    { id: 'element', header: t('plan.columns.element'), primary: true, cell: elementCell },
    {
      id: 'failure',
      header: t('plan.columns.failure'),
      cell: (failure) => <FailureReason code={failure.code} message={failure.message} />,
    },
    ...(canChange
      ? [
          {
            id: 'unexpect',
            header: t('expected.columns.unexpect'),
            cell: (failure: ShownFailure) => (
              <Button size="sm" variant="quiet" onClick={() => ask({ kind: 'unexpect', keys: [failure.key] })}>
                {t('expected.unmark')}
              </Button>
            ),
          },
        ]
      : []),
  ]

  const count = asking === null ? 0 : asking.kind === 'expect' ? asking.failures.length : asking.keys.length
  const code = asking?.kind === 'expect' ? sharedCode(asking.failures) : null

  return (
    <div className="mas-updates-stack" data-testid="failure-lists">
      {fresh.length === 0 ? null : (
        <div className="mas-updates-stack" data-testid="failures-new">
          <p className="mas-card__title">{t('expected.newTitle', { count: fresh.length })}</p>
          {body === undefined ? null : <p className="mas-page__muted">{body}</p>}
          {canChange && groups.length > 0 ? (
            <div className="mas-page__actions">
              {groups.map((group) => (
                <Button
                  key={group.code}
                  size="sm"
                  variant="secondary"
                  icon={CheckCheck}
                  onClick={() => ask({ kind: 'expect', failures: group.failures })}
                >
                  {t('expected.markGroup', { count: group.failures.length, code: group.code })}
                </Button>
              ))}
            </div>
          ) : null}
          <DataList
            caption={caption}
            columns={freshColumns}
            rows={freshShown.items}
            rowKey={(failure) => failure.key}
            stackBelow="lg"
          />
          {freshShown.pageCount > 1 ? (
            <Pagination
              page={freshShown.page}
              pageCount={freshShown.pageCount}
              onChange={setFreshPage}
              label={t('plan.pages')}
              totalItems={freshShown.total}
              pageSize={PLAN_PAGE_SIZE}
            />
          ) : null}
          {actions}
        </div>
      )}
      {expected.length === 0 ? null : (
        <div className="mas-updates-stack mas-updates-expected" data-testid="failures-expected">
          <p className="mas-card__title">
            {t('expected.title', { count: expected.length, formatted: formatNumber(language, expected.length) })}
          </p>
          <p className="mas-page__muted">{t('expected.body')}</p>
          <DataList
            caption={t('expected.caption')}
            columns={expectedColumns}
            rows={expectedShown.items}
            rowKey={(failure) => failure.key}
            stackBelow="lg"
          />
          {expectedShown.pageCount > 1 ? (
            <Pagination
              page={expectedShown.page}
              pageCount={expectedShown.pageCount}
              onChange={setExpectedPage}
              label={t('plan.pages')}
              totalItems={expectedShown.total}
              pageSize={PLAN_PAGE_SIZE}
            />
          ) : null}
        </div>
      )}
      {unused.length === 0 ? null : (
        <div className="mas-updates-stack mas-updates-expected" data-testid="failures-no-longer-expected">
          <p className="mas-card__title">{t('expected.unusedTitle', { count: unused.length })}</p>
          <p className="mas-page__muted">{t('expected.unusedBody')}</p>
          <ul className="mas-updates-lines">
            {unused.map((failure) => (
              <li key={failure.key}>
                <span className="mas-page__mono">{breakable(entryName(failure.key)?.id ?? failure.key)}</span>{' '}
                <span className="mas-page__muted mas-page__mono">{breakable(failure.code)}</span>
              </li>
            ))}
          </ul>
          {canChange ? (
            <div className="mas-page__actions">
              <Button
                size="sm"
                variant="secondary"
                icon={Undo2}
                onClick={() => ask({ kind: 'unexpect', keys: unused.map((failure) => failure.key) })}
              >
                {t('expected.unmarkUnused', { count: unused.length })}
              </Button>
            </div>
          ) : null}
        </div>
      )}
      {error === null ? null : <ErrorState size="inline" title={t('expected.refused')} {...errorProps(i18n, error)} />}
      <ConfirmDialog
        open={asking !== null}
        title={
          asking?.kind === 'unexpect'
            ? t('expected.confirmUnmark.title', { count })
            : t('expected.confirmMark.title', { count })
        }
        description={
          asking?.kind === 'unexpect' ? t('expected.confirmUnmark.description') : t('expected.confirmMark.description')
        }
        affects={
          asking?.kind === 'unexpect'
            ? [t('expected.confirmUnmark.affects', { count }), t('expected.confirmUnmark.next')]
            : [
                code === null
                  ? t('expected.confirmMark.affects', { count })
                  : t('expected.confirmMark.affectsCode', { count, code }),
                t('expected.confirmMark.next'),
              ]
        }
        untouched={[t('expected.untouched.images'), t('expected.untouched.others'), t('preview.confirm.minecraft')]}
        confirmLabel={asking?.kind === 'unexpect' ? t('expected.unmarkAction') : t('expected.markAction')}
        busy={busy}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(null)}
      />
    </div>
  )
}
