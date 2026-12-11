// The latest integration of a collection (F-407): what it did (when it was just made), its report,
// the new and updated elements in Explorer, and the elements whose render failed, listed with their
// message and rendered again on request (collections.regenerate, confirmed). A render again is only
// possible once nothing waits: the engine refuses it while a preview is staged.
// D-248: the failures are split, the new ones first, then those the collection acknowledged as expected
// (FailureLists); "Render again" takes the new ones only, unless the owner ticks the expected ones too.
import { type UpdateIntegrateOutput } from '@mas/contracts'
import { type CollectionDetail } from '@mas/contracts/ipc'
import { FileText, RotateCcw, Search } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { detailProps, errorProps } from '../collections/errorProps.ts'
import { formatDate } from '../collections/format.ts'
import { Card, Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { splitShown } from './expectedLogic.ts'
import { FailureLists } from './FailureLists.tsx'
import { integrationResult } from './updatesLogic.ts'
import { useStartOperation } from './useStartOperation.ts'
import './updates.css'

type Failure = {
  readonly key: string
  readonly code: string
  readonly message: string
  /** Acknowledged as expected when the report was written (D-248). */
  readonly expected?: true | undefined
}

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
  const [asking, setAsking] = useState(false)
  const [withExpected, setWithExpected] = useState(false)

  const failures: readonly Failure[] = report.data?.report.lists.failed ?? []
  const split = splitShown(failures, detail.expectedFailures)
  const again = withExpected ? failures : split.fresh
  const reportExpected = failures.filter((failure) => failure.expected === true).length
  const lines = result === null ? [] : integrationResult(result, reportExpected)

  const confirm = async () => {
    await start.regenerate(again.map((failure) => failure.key))
    setAsking(false)
  }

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
          <FailureLists
            collectionId={id}
            failures={failures}
            acknowledged={detail.expectedFailures}
            canChange={!detail.show.collection.frozen}
            body={t('last.failures.body')}
            caption={t('last.failures.caption')}
          />
          {start.error === null ? null : (
            <ErrorState
              size="inline"
              title={t('last.failures.refused')}
              {...errorProps(i18n, start.error)}
              untouched={t('preview.untouched')}
            />
          )}
          {split.expected.length === 0 ? null : (
            <Checkbox
              label={t('expected.regenerateExpected', { count: split.expected.length })}
              checked={withExpected}
              onChange={setWithExpected}
            />
          )}
          {again.length === 0 ? null : (
            <div className="mas-page__actions">
              <Button
                variant="primary"
                icon={RotateCcw}
                disabled={!canRegenerate || again.length === 0}
                loading={start.starting}
                onClick={() => {
                  start.clearError()
                  setAsking(true)
                }}
              >
                {t('last.failures.action', { count: again.length })}
              </Button>
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        open={asking}
        title={t('last.failures.confirm.title', { count: again.length })}
        description={t('last.failures.confirm.description', { version: detail.show.collection.minecraftVersion })}
        affects={[
          t('last.failures.confirm.renders', {
            count: again.length,
            version: detail.show.collection.minecraftVersion,
          }),
          t('preview.confirm.staged'),
        ]}
        untouched={[
          ...(withExpected || split.expected.length === 0
            ? []
            : [t('last.failures.confirm.expectedLeft', { count: split.expected.length })]),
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
