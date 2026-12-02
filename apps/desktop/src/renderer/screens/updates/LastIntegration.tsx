// The latest integration of a collection (F-407): what it did (when it was just made), its report,
// the new and updated elements in Explorer, and the elements whose render failed, listed with their
// message and rendered again on request (collections.regenerate, confirmed). A render again is only
// possible once nothing waits: the engine refuses it while a preview is staged.
import { type UpdateIntegrateOutput } from '@mas/contracts'
import { type CollectionDetail } from '@mas/contracts/ipc'
import { FileText, RotateCcw, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { DataList, type DataColumn } from '../../components/DataList.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Pagination } from '../../components/Pagination.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { detailProps, errorProps } from '../collections/errorProps.ts'
import { formatDate } from '../collections/format.ts'
import { Card, Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { FailureReason } from './FailureReason.tsx'
import { entryName } from './reviewLogic.ts'
import { integrationResult, pageOf, PLAN_PAGE_SIZE } from './updatesLogic.ts'
import { useStartOperation } from './useStartOperation.ts'
import './updates.css'

type Failure = { readonly key: string; readonly code: string; readonly message: string }

export interface LastIntegrationProps {
  readonly detail: CollectionDetail
  readonly reportId: string
  readonly at: string
  readonly version: string
  /** The result of the integration just made in this window, if it is that one. */
  readonly result: UpdateIntegrateOutput | null
  /** Whether a render again can start now (no operation, licence attested, not frozen). */
  readonly canRegenerate: boolean
}

export function LastIntegration({ detail, reportId, at, version, result, canRegenerate }: LastIntegrationProps) {
  const { t, i18n } = useTranslation('updates')
  const language = i18n.language
  const navigation = useNavigation()
  const id = detail.show.collection.id
  const report = useEngineQuery('reports.get', { collectionId: id, reportId })
  const start = useStartOperation(id)
  const [page, setPage] = useState(1)
  const [asking, setAsking] = useState(false)

  const failures: readonly Failure[] = report.data?.report.lists.failed ?? []
  const current = pageOf(failures, page)
  const lines = result === null ? [] : integrationResult(result)

  const confirm = async () => {
    await start.regenerate(failures.map((failure) => failure.key))
    setAsking(false)
  }

  const columns: DataColumn<Failure>[] = [
    {
      id: 'element',
      header: t('plan.columns.element'),
      primary: true,
      mono: true,
      cell: (failure) => entryName(failure.key)?.id ?? failure.key,
    },
    {
      id: 'failure',
      header: t('plan.columns.failure'),
      cell: (failure) => <FailureReason code={failure.code} message={failure.message} />,
    },
  ]

  return (
    <Section
      heading={result === null ? t('last.heading') : t('last.headingJustDone')}
      sub={t('last.sub', { version, date: formatDate(language, at, true) })}
    >
      <Card>
        {lines.length === 0 ? null : (
          <ul className="mas-updates-lines">
            {lines.map((line) => (
              <li key={line.key}>{t(line.key, line.values)}</li>
            ))}
          </ul>
        )}
        {result?.revision === null || result === null ? null : (
          <p className="mas-page__muted">{t('last.revision', { revision: result.revision })}</p>
        )}
        <div className="mas-page__actions">
          <Button
            variant="secondary"
            icon={FileText}
            onClick={() => navigation.navigate({ screen: 'report', collectionId: id, reportId })}
          >
            {t('last.report')}
          </Button>
          <Button
            variant="quiet"
            icon={Search}
            onClick={() =>
              navigation.navigate({
                screen: 'explorer',
                collectionId: id,
                preset: { filters: { lastUpdate: ['new', 'updated'] } },
              })
            }
          >
            {t('last.explorer')}
          </Button>
        </div>
      </Card>
      {report.data === null && report.status === 'error' && report.error !== null ? (
        <ErrorState
          size="inline"
          title={t('last.reportError')}
          description={t('last.reportErrorBody')}
          code={report.error.code}
          {...detailProps(i18n, report.error)}
          action={<Button onClick={report.reload}>{t('common:actions.retry')}</Button>}
        />
      ) : report.data === null ? (
        <SkeletonGroup label={t('last.loading')}>
          <Skeleton lines={2} />
        </SkeletonGroup>
      ) : failures.length === 0 ? null : (
        <div className="mas-updates-stack">
          <p className="mas-card__title">{t('last.failures.title', { count: failures.length })}</p>
          <p className="mas-page__muted">{t('last.failures.body')}</p>
          <DataList
            caption={t('last.failures.caption')}
            columns={columns}
            rows={current.items}
            rowKey={(failure) => failure.key}
            stackBelow="md"
          />
          {current.pageCount > 1 ? (
            <Pagination
              page={current.page}
              pageCount={current.pageCount}
              onChange={setPage}
              label={t('plan.pages')}
              totalItems={current.total}
              pageSize={PLAN_PAGE_SIZE}
            />
          ) : null}
          {start.error === null ? null : (
            <ErrorState
              size="inline"
              title={t('last.failures.refused')}
              {...errorProps(i18n, start.error)}
              untouched={t('preview.untouched')}
            />
          )}
          <div className="mas-page__actions">
            <Button
              variant="primary"
              icon={RotateCcw}
              disabled={!canRegenerate}
              loading={start.starting}
              onClick={() => {
                start.clearError()
                setAsking(true)
              }}
            >
              {t('last.failures.action', { count: failures.length })}
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={asking}
        title={t('last.failures.confirm.title', { count: failures.length })}
        description={t('last.failures.confirm.description', { version: detail.show.collection.minecraftVersion })}
        affects={[
          t('last.failures.confirm.renders', {
            count: failures.length,
            version: detail.show.collection.minecraftVersion,
          }),
          t('preview.confirm.staged'),
        ]}
        untouched={[
          t('preview.confirm.library'),
          t('preview.confirm.otherCollections'),
          t('preview.confirm.minecraft'),
        ]}
        confirmLabel={t('last.failures.confirm.action')}
        busy={start.starting}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(false)}
      />
    </Section>
  )
}
