// The exports kept in step with a collection (wave U3, D-155): where each one goes, its profile and
// sizes, since when, and how its last run after an integration ended. "Stop keeping in step" is
// confirmed and removes the line of settings.json only (exports.forget): the exported files stay.
import { type KeptOutput } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { Unlink } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { sizesFact, type TextOf } from '../exports/exportLogic.ts'
import '../exports/exports.css'
import { errorProps } from './errorProps.ts'
import { formatDate } from './format.ts'
import { Section } from './PageParts.tsx'
import { useEngineQuery } from './useEngineQuery.ts'

export interface KeptOutputsSectionProps {
  readonly collectionId: string
  /** Changes when an operation of the collection ends: the list is read again (its last runs). */
  readonly refreshKey: string
}

export function KeptOutputsSection({ collectionId, refreshKey }: KeptOutputsSectionProps) {
  const { t, i18n } = useTranslation('collections')
  const app = useAppState()
  const kept = useEngineQuery('exports.kept', { collectionId }, ['library.changed'])
  const [forgetting, setForgetting] = useState<KeptOutput | null>(null)
  const [busy, setBusy] = useState(false)
  const [forgetError, setForgetError] = useState<IpcError | null>(null)
  const { reload } = kept

  const seen = useRef(refreshKey)
  useEffect(() => {
    if (seen.current === refreshKey) return
    seen.current = refreshKey
    reload()
  }, [refreshKey, reload])

  const forget = async (output: KeptOutput) => {
    setBusy(true)
    setForgetError(null)
    const outcome = await app.client.call('exports.forget', {
      collectionId,
      destination: output.destination,
      confirm: true,
    })
    setBusy(false)
    setForgetting(null)
    if (outcome.ok) reload()
    else setForgetError(outcome.error)
  }

  let body
  if (kept.data === null) {
    body =
      kept.status === 'error' && kept.error !== null ? (
        <ErrorState
          size="inline"
          title={t('detail.kept.failed')}
          {...errorProps(i18n, kept.error)}
          action={<Button onClick={reload}>{t('common:actions.retry')}</Button>}
        />
      ) : (
        <SkeletonGroup label={t('detail.kept.loading')}>
          <Skeleton lines={2} />
        </SkeletonGroup>
      )
  } else if (kept.data.outputs.length === 0) {
    body = <p className="mas-page__muted">{t('detail.kept.empty')}</p>
  } else {
    body = (
      <ul className="mas-kept-outputs">
        {kept.data.outputs.map((output) => (
          <KeptOutputItem key={output.destination} output={output} onStop={() => setForgetting(output)} />
        ))}
      </ul>
    )
  }

  return (
    <Section heading={t('detail.kept.title')} sub={t('detail.kept.sub')}>
      {body}
      {forgetError === null ? null : (
        <ErrorState size="inline" title={t('detail.kept.stopFailed')} {...errorProps(i18n, forgetError)} />
      )}
      <ConfirmDialog
        open={forgetting !== null}
        title={t('detail.kept.confirm.title')}
        description={t('detail.kept.confirm.description', { path: forgetting?.destination ?? '' })}
        affects={[t('detail.kept.confirm.affects')]}
        untouched={[t('detail.kept.confirm.files'), t('detail.kept.confirm.collection')]}
        confirmLabel={t('detail.kept.confirm.confirm')}
        busy={busy}
        onConfirm={() => {
          if (forgetting !== null) void forget(forgetting)
        }}
        onCancel={() => setForgetting(null)}
      />
    </Section>
  )
}

/** One kept output: its destination, profile, sizes, since when, its last run and the action to stop it. */
export function KeptOutputItem({ output, onStop }: { readonly output: KeptOutput; readonly onStop: () => void }) {
  const { t, i18n } = useTranslation('collections')
  const language = i18n.language
  const say = (item: TextOf) => t(`exports:${item.key}`, item.values)
  const run = output.lastRun
  return (
    <li className="mas-kept-output">
      <p className="mas-page__mono mas-kept-output__path">{breakable(output.destination)}</p>
      <PropertyList
        items={[
          { id: 'profile', label: t('detail.kept.profile'), value: output.profile, mono: true },
          {
            id: 'sizes',
            label: t('detail.kept.sizes'),
            value: output.sizes === undefined ? t('detail.kept.sizesOfProfile') : say(sizesFact(output.sizes)),
          },
          {
            id: 'kind',
            label: t('detail.kept.kind'),
            value: output.zip ? t('detail.kept.zip') : t('detail.kept.folder'),
          },
          { id: 'since', label: t('detail.kept.since'), value: formatDate(language, output.since, true) },
        ]}
      />
      <div className="mas-kept-output__run">
        <span className="mas-page__muted">{t('detail.kept.lastRun')}</span>
        {run === null ? (
          <span>{t('detail.kept.never')}</span>
        ) : (
          <>
            <StatusBadge status={run.ok ? 'ok' : 'error'}>
              {run.ok ? t('detail.kept.ok') : t('detail.kept.runFailed')}
            </StatusBadge>
            <span>
              {t(run.ok ? 'detail.kept.okOn' : 'detail.kept.failedOn', { date: formatDate(language, run.at, true) })}
            </span>
            {run.message === null ? null : <span className="mas-page__muted">{breakable(run.message)}</span>}
          </>
        )}
      </div>
      <div className="mas-page__actions">
        <Button size="sm" icon={Unlink} onClick={onStop}>
          {t('detail.kept.stop')}
        </Button>
      </div>
    </li>
  )
}
