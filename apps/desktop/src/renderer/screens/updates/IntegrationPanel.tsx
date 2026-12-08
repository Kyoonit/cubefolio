// Integrating the waiting preview (F-405): what it would add, replace, archive and mark removed, and
// what it leaves alone, read from the engine before anything is written (updates.integrationSummary);
// then an explicit confirmation and collections.integrate. Elements rejected or failed are not
// integrated. D-246: while elements are still undecided, the first choice accepts them and integrates
// (`acceptPending`, its summary read the same way); integrating only the decided ones is the second,
// and its confirmation says plainly when no image goes in.
import { type UpdateShowOutput } from '@mas/contracts'
import { type CollectionDetail } from '@mas/contracts/ipc'
import { Check, ListChecks } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Banner, Card, Section } from '../collections/PageParts.tsx'
import { useEngineQuery } from '../collections/useEngineQuery.ts'
import { DiscardAction } from './DiscardAction.tsx'
import { integratedCount, integrationImpact } from './updatesLogic.ts'
import './updates.css'

export interface IntegrationPanelProps {
  readonly detail: CollectionDetail
  readonly show: UpdateShowOutput
  readonly name: string
}

export function IntegrationPanel({ detail, show, name }: IntegrationPanelProps) {
  const { t, i18n } = useTranslation('updates')
  const app = useAppState()
  const navigation = useNavigation()
  const id = detail.show.collection.id
  const summary = useEngineQuery('updates.integrationSummary', { id }, ['library.changed'])
  const withPending = useEngineQuery('updates.integrationSummary', { id, acceptPending: true }, ['library.changed'])
  const startError = useStore(app.operations, (state) => state.startError)
  const [asking, setAsking] = useState<'all' | 'decided' | null>(null)
  const [busy, setBusy] = useState(false)
  const [refused, setRefused] = useState(false)

  const data = summary.data
  const impact = data === null ? null : integrationImpact(data, detail)
  const pending = data?.counts.pending ?? show.plan?.counts.pending ?? 0
  const integrated = data === null ? 0 : integratedCount(data)
  const allData = withPending.data
  const allImpact = allData === null ? null : integrationImpact(allData, detail)
  const allIntegrated = allData === null ? 0 : integratedCount(allData)
  const shownImpact = asking === 'all' ? allImpact : impact
  const shownCount = asking === 'all' ? allIntegrated : integrated
  const version = (asking === 'all' ? allData?.version : data?.version) ?? ''
  const refusal =
    refused && startError !== null && startError.command === 'collections.integrate' ? startError.error : null

  const confirm = async () => {
    setBusy(true)
    const outcome = await app.operations.integrateConfirmed(
      id,
      asking === 'all' && pending > 0 ? { acceptPending: true } : undefined,
    )
    setBusy(false)
    setAsking(null)
    setRefused(!outcome.ok)
  }

  const review = (
    <Button
      variant="secondary"
      icon={ListChecks}
      onClick={() => navigation.navigate({ screen: 'update-review', collectionId: id })}
    >
      {t('integration.review')}
    </Button>
  )

  return (
    <Section heading={t('integration.heading')} sub={t('integration.sub')}>
      <Card>
        {data === null && summary.status === 'error' && summary.error !== null ? (
          <ErrorState
            size="inline"
            title={t('integration.summaryError')}
            {...errorProps(i18n, summary.error)}
            untouched={t('integration.untouchedError')}
            action={<Button onClick={summary.reload}>{t('common:actions.retry')}</Button>}
          />
        ) : impact === null ? (
          <SkeletonGroup label={t('integration.loading')}>
            <Skeleton lines={4} />
          </SkeletonGroup>
        ) : (
          <div className="mas-updates-impact">
            <div className="mas-updates-stack">
              <p className="mas-card__title">{t('integration.affects')}</p>
              <ul className="mas-updates-lines">
                {impact.affects.map((line) => (
                  <li key={line.key}>{t(line.key, line.values)}</li>
                ))}
              </ul>
            </div>
            <div className="mas-updates-stack">
              <p className="mas-card__title">{t('integration.untouched')}</p>
              <ul className="mas-updates-lines">
                {impact.untouched.map((line) => (
                  <li key={line.key}>{t(line.key, line.values)}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {pending > 0 ? (
          <Banner tone="info" heading={t('integration.pending.title', { count: pending })}>
            <p className="mas-page__text">{t('integration.pending.body', { count: pending })}</p>
          </Banner>
        ) : null}
        {refusal === null ? null : (
          <ErrorState
            size="inline"
            title={t('integration.refused')}
            {...errorProps(i18n, refusal)}
            untouched={t('integration.untouchedError')}
          />
        )}
        <div className="mas-page__actions">
          {pending > 0 ? (
            <Button variant="primary" icon={Check} disabled={allData === null} onClick={() => setAsking('all')}>
              {t('integration.acceptAll', { count: pending })}
            </Button>
          ) : (
            <Button variant="primary" icon={Check} disabled={data === null} onClick={() => setAsking('decided')}>
              {t('integration.action')}
            </Button>
          )}
          {(show.plan?.counts.new ?? 0) + (show.plan?.counts.updated ?? 0) > 0 ? review : null}
          {pending > 0 ? (
            <Button variant="quiet" disabled={data === null} onClick={() => setAsking('decided')}>
              {t('integration.decidedOnly')}
            </Button>
          ) : null}
          <DiscardAction detail={detail} name={name} />
        </div>
      </Card>
      <ConfirmDialog
        open={asking !== null && shownImpact !== null}
        title={t('integration.confirm.title', { name })}
        description={[
          asking === 'all' && pending > 0 ? t('integration.confirm.acceptsPending', { count: pending }) : null,
          shownCount === 0 && asking === 'decided' && pending > 0
            ? t('integration.confirm.descriptionNone', { version })
            : t('integration.confirm.description', { version, count: shownCount }),
        ]
          .filter((part) => part !== null)
          .join(' ')}
        affects={shownImpact === null ? [] : shownImpact.affects.map((line) => t(line.key, line.values))}
        untouched={shownImpact === null ? [] : shownImpact.untouched.map((line) => t(line.key, line.values))}
        confirmLabel={
          pending === 0
            ? t('integration.confirm.action')
            : asking === 'all'
              ? t('integration.confirm.acceptAll')
              : t('integration.confirm.decidedOnly')
        }
        busy={busy}
        onConfirm={() => void confirm()}
        onCancel={() => setAsking(null)}
      />
    </Section>
  )
}
