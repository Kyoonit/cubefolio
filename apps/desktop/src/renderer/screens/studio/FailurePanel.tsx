// The failures of the last run, grouped by cause (the agent's error code, largest group first),
// each with its elements and their message, and the relaunch of the elements listed: a
// regeneration of those keys, asked first, staged like a preview.
// D-248: the groups of failures the collection acknowledged as expected come after the new ones,
// quieter and counted apart; a render again leaves them out unless the owner ticks them.
import { type IpcError, type StudioSnapshot } from '@mas/contracts/ipc'
import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ConfirmDialog } from '../../components/ConfirmDialog.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { useNavigation } from '../../navigation/navigation.ts'
import { errorKey, isTranslatedError } from '../../shell/errors.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { type CollectionRow } from '../../state/collectionsStore.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Section } from '../collections/PageParts.tsx'
import { elementLabel, failureSelection, relaunchBlock, unlistedOf, type LaunchContext } from './studioLogic.ts'
import './studio.css'

export interface FailurePanelProps {
  readonly snapshot: StudioSnapshot
  /** The collection of the last run, when the list of collections knows it. */
  readonly row: CollectionRow | null
  readonly context: LaunchContext
}

export function FailurePanel({ snapshot, row, context }: FailurePanelProps) {
  const { t, i18n } = useTranslation('studio')
  const app = useAppState()
  const navigation = useNavigation()
  const [asking, setAsking] = useState(false)
  const [starting, setStarting] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)
  const [withExpected, setWithExpected] = useState(false)
  const selection = failureSelection(snapshot.errors, withExpected)

  if (snapshot.errors.length === 0) {
    return (
      <Section heading={t('failures.title')}>
        <p className="mas-page__muted">{t('failures.none')}</p>
      </Section>
    )
  }

  const block = relaunchBlock(row, context)
  const name = row?.collection.name ?? snapshot.operation?.collectionId ?? ''
  const causeOf = (code: string): string => (isTranslatedError(i18n, code) ? i18n.t(errorKey(code)) : code)

  const relaunch = async () => {
    if (row === null) return
    setStarting(true)
    setError(null)
    const outcome = await app.client.call('collections.regenerate', { id: row.id, keys: [...selection.keys] })
    setStarting(false)
    setAsking(false)
    if (!outcome.ok) setError(outcome.error)
  }

  return (
    <Section
      heading={t('failures.title')}
      sub={
        selection.expected === 0
          ? t('failures.sub', { count: selection.total - (withExpected ? selection.expected : 0) })
          : t('failures.subExpected', {
              count: selection.total - (withExpected ? selection.expected : 0),
              expected: selection.expected,
            })
      }
    >
      <ul className="mas-studio-failures">
        {snapshot.errors.map((group) => (
          <li key={`${group.code}-${String(group.expected)}`} className="mas-studio-failures__group">
            <div className="mas-studio-failures__head">
              {group.expected ? (
                <StatusBadge status="info">{t('failures.countExpected', { count: group.count })}</StatusBadge>
              ) : (
                <StatusBadge status="error">{t('failures.count', { count: group.count })}</StatusBadge>
              )}
              <span className="mas-studio-failures__cause">{causeOf(group.code)}</span>
              <span className="mas-studio-failures__code mas-mono">{breakable(group.code)}</span>
            </div>
            <ul className="mas-studio-failures__items">
              {group.items.map((item) => (
                <li key={item.key} className="mas-studio-failures__item">
                  <span className="mas-studio-failures__key mas-mono">{breakable(elementLabel(item.key))}</span>
                  <span className="mas-studio-failures__message">{breakable(item.message)}</span>
                </li>
              ))}
            </ul>
            {unlistedOf(group) === 0 ? null : (
              <p className="mas-page__muted">{t('failures.unlisted', { count: unlistedOf(group) })}</p>
            )}
          </li>
        ))}
      </ul>
      {selection.expected === 0 ? null : (
        <Checkbox
          label={t('failures.withExpected', { count: selection.expected })}
          checked={withExpected}
          onChange={setWithExpected}
        />
      )}
      <div className="mas-page__actions">
        <Button
          icon={RotateCcw}
          disabled={block !== null || starting || selection.keys.length === 0}
          loading={starting}
          onClick={() => setAsking(true)}
        >
          {t('failures.relaunch', { count: selection.keys.length })}
        </Button>
        {block === null ? null : (
          <p className="mas-page__muted">
            {t(`blocked.${block}`, { version: row?.collection.minecraftVersion ?? '' })}
          </p>
        )}
        {block === 'staged' && row !== null ? (
          <Button
            size="sm"
            variant="quiet"
            onClick={() => navigation.navigate({ screen: 'updates', collectionId: row.id })}
          >
            {t('blocked.stagedAction')}
          </Button>
        ) : null}
      </div>
      {selection.keys.length < selection.total ? (
        <p className="mas-page__muted">
          {t('failures.partial', { listed: selection.keys.length, total: selection.total })}
        </p>
      ) : null}
      {error === null ? null : (
        <ErrorState
          size="inline"
          title={t('failures.refused')}
          untouched={t('launch.refusedUntouched')}
          {...errorProps(i18n, error)}
        />
      )}
      <ConfirmDialog
        open={asking}
        title={t('failures.confirm.title', { count: selection.keys.length, name })}
        description={t('failures.confirm.description', { version: row?.collection.minecraftVersion ?? '' })}
        affects={[t('failures.confirm.render', { count: selection.keys.length }), t('launch.confirm.staged')]}
        untouched={[t('launch.confirm.library'), t('launch.confirm.minecraft')]}
        confirmLabel={t('failures.relaunch', { count: selection.keys.length })}
        cancelLabel={t('common:actions.cancel')}
        busy={starting}
        onConfirm={() => void relaunch()}
        onCancel={() => setAsking(false)}
      />
    </Section>
  )
}
