// The priority list of a collection's packs and the packs kept (wave U6A). Each pack: its name, a
// compatibility badge with its reason in words (D-212), the acceptance toggle on every pack the version
// can load (required for a partial pack; ahead, for a later version, on a compatible one, D-216), buttons
// that move it up and down (keyboard and pointer alike: no drag and drop to learn, nothing that only
// a mouse can do), remove, and its details on demand. Presentational: the screen owns the list.
import { MAX_RESOURCE_PACKS, type ResourcePackRecord } from '@mas/contracts'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, IconButton } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { VisuallyHidden } from '../../components/VisuallyHidden.tsx'
import { formatBytes } from '../../shell/format.ts'
import { formatDate, formatNumber } from '../collections/format.ts'
import {
  acceptOption,
  type AddBlock,
  type AvailablePack,
  canAdd,
  declaredLines,
  type EnvironmentPack,
  envText,
  overlayLine,
  verdictView,
} from './environmentLogic.ts'
import './environment.css'

/** The compatibility of a pack with the version: badge, then the reason in words. */
export function PackVerdict({
  pack,
  version,
}: {
  readonly pack: Pick<EnvironmentPack, 'record' | 'compatibility'>
  readonly version: string
}) {
  const { t } = useTranslation('environment')
  const verdict = verdictView(pack.compatibility, pack.record, version)
  return (
    <div className="mas-env-verdict">
      <span>
        <StatusBadge status={verdict.badge}>{envText(t, verdict.label)}</StatusBadge>
      </span>
      <p className="mas-env-verdict__reason">{envText(t, verdict.reason)}</p>
    </div>
  )
}

/** What Cubefolio knows of a kept pack: what pack.mcmeta declares, and the file it keeps. */
export function PackDetails({ record }: { readonly record: ResourcePackRecord }) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const { metadata } = record
  return (
    <details className="mas-env-details">
      <summary className="mas-env-details__summary">{t('packs.details')}</summary>
      <PropertyList
        items={[
          {
            id: 'description',
            label: t('details.description'),
            value: metadata.description === '' ? t('details.noDescription') : metadata.description,
          },
          {
            id: 'declared',
            label: t('details.declared.label'),
            value: <Lines lines={declaredLines(metadata).map((line) => envText(t, line))} />,
          },
          {
            id: 'overlays',
            label: t('details.overlays'),
            value:
              metadata.overlays.length === 0 ? (
                t('details.noOverlay')
              ) : (
                <Lines lines={metadata.overlays.map((overlay) => envText(t, overlayLine(overlay)))} />
              ),
          },
          {
            id: 'filter',
            label: t('details.filterLabel'),
            value:
              metadata.filter.length === 0
                ? t('details.noFilter')
                : t('details.filter', { count: metadata.filter.length }),
          },
          {
            id: 'origin',
            label: t('details.origin'),
            value: t(record.origin === 'zip' ? 'details.originZip' : 'details.originFolder'),
          },
          { id: 'imported', label: t('details.imported'), value: formatDate(language, record.importedAt, true) },
          { id: 'size', label: t('details.size'), value: formatBytes(record.bytes, language), numeric: true },
          { id: 'files', label: t('details.files'), value: t('details.filesValue', { count: record.files }) },
          { id: 'sha256', label: t('details.sha256'), value: <Sha256 value={record.sha256} /> },
        ]}
      />
    </details>
  )
}

/** A SHA-256: 64 hexadecimal digits with no place to break, shown as code, which may wrap anywhere. */
function Sha256({ value }: { readonly value: string }) {
  return <code className="mas-env-sha">{value}</code>
}

function Lines({ lines }: { readonly lines: readonly string[] }) {
  return (
    <span className="mas-env-lines">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  )
}

interface PackListProps {
  readonly packs: readonly EnvironmentPack[]
  readonly version: string
  /** The list cannot change (frozen, staged, busy): rows are read only. */
  readonly locked: boolean
  readonly onMove: (index: number, delta: -1 | 1) => void
  readonly onRemove: (sha256: string) => void
  readonly onAccept: (sha256: string, allow: boolean) => void
}

/**
 * The packs of the collection, top first. After a move the focus stays on the same button of the
 * same pack (the other one when it reached an end), and the new position is announced.
 */
export function PackList({ packs, version, locked, onMove, onRemove, onAccept }: PackListProps) {
  const { t } = useTranslation('environment')
  const listRef = useRef<HTMLOListElement>(null)
  const pending = useRef<{ readonly sha256: string; readonly direction: 'up' | 'down' } | null>(null)
  const [announce, setAnnounce] = useState('')

  useLayoutEffect(() => {
    const target = pending.current
    const list = listRef.current
    if (target === null || list === null) return
    pending.current = null
    const row = list.querySelector<HTMLElement>(`[data-pack="${target.sha256}"]`)
    const other = target.direction === 'up' ? 'down' : 'up'
    const button =
      row?.querySelector<HTMLButtonElement>(`[data-move="${target.direction}"] button:not(:disabled)`) ??
      row?.querySelector<HTMLButtonElement>(`[data-move="${other}"] button:not(:disabled)`)
    button?.focus()
  }, [packs])

  const move = (index: number, delta: -1 | 1) => {
    const pack = packs[index]
    if (pack === undefined) return
    pending.current = { sha256: pack.ref.sha256, direction: delta === -1 ? 'up' : 'down' }
    setAnnounce(t('packs.moved', { name: pack.ref.name, position: index + delta + 1, total: packs.length }))
    onMove(index, delta)
  }

  return (
    <>
      <ol ref={listRef} className="mas-env-list" aria-label={t('packs.caption')}>
        {packs.map((pack, index) => {
          const { ref } = pack
          const accept = acceptOption(pack)
          return (
            <li key={ref.sha256} className="mas-env-pack" data-pack={ref.sha256}>
              <div className="mas-env-pack__head">
                <span
                  className="mas-env-pack__position mas-num"
                  aria-label={t('packs.position', { position: index + 1 })}
                >
                  {index + 1}
                </span>
                <span className="mas-env-pack__name">{ref.name}</span>
                <span className="mas-env-pack__actions">
                  <span data-move="up">
                    <IconButton
                      icon={ArrowUp}
                      label={t('packs.up', { name: ref.name })}
                      size="sm"
                      disabled={locked || index === 0}
                      onClick={() => move(index, -1)}
                    />
                  </span>
                  <span data-move="down">
                    <IconButton
                      icon={ArrowDown}
                      label={t('packs.down', { name: ref.name })}
                      size="sm"
                      disabled={locked || index === packs.length - 1}
                      onClick={() => move(index, 1)}
                    />
                  </span>
                  <IconButton
                    icon={X}
                    label={t('packs.remove', { name: ref.name })}
                    size="sm"
                    disabled={locked}
                    onClick={() => {
                      setAnnounce(t('packs.removed', { name: ref.name }))
                      onRemove(ref.sha256)
                    }}
                  />
                </span>
              </div>
              <PackVerdict pack={pack} version={version} />
              {accept === null ? null : (
                <Checkbox
                  label={
                    <>
                      <span aria-hidden="true">{t('packs.accept')}</span>
                      <VisuallyHidden>{t('packs.acceptName', { name: ref.name })}</VisuallyHidden>
                    </>
                  }
                  description={envText(t, accept.hint)}
                  checked={ref.allowIncompatible}
                  disabled={locked}
                  onChange={(checked) => onAccept(ref.sha256, checked)}
                />
              )}
              {pack.record === null ? <Sha256 value={ref.sha256} /> : <PackDetails record={pack.record} />}
            </li>
          )
        })}
      </ol>
      <div aria-live="polite">
        <VisuallyHidden>{announce}</VisuallyHidden>
      </div>
    </>
  )
}

interface KeptPacksProps {
  readonly packs: readonly AvailablePack[]
  readonly version: string
  /** Why no pack can be added now; null when one can. */
  readonly block: AddBlock | null
  readonly onAdd: (pack: AvailablePack) => void
}

/** The packs kept that the list does not hold, each with its verdict and why it cannot be added. */
export function KeptPacks({ packs, version, block, onAdd }: KeptPacksProps) {
  const { t, i18n } = useTranslation('environment')
  return (
    <ul className="mas-env-list">
      {packs.map((pack) => {
        const { record } = pack
        const reason =
          block !== null
            ? t(`kept.blocked.${block}`, { version, max: formatNumber(i18n.language, MAX_RESOURCE_PACKS) })
            : canAdd(pack)
              ? null
              : t('kept.blocked.incompatible', { version })
        return (
          <li key={record.sha256} className="mas-env-pack">
            <div className="mas-env-pack__head">
              <span className="mas-env-pack__name">{record.name}</span>
              <span className="mas-env-pack__actions">
                <Button size="sm" icon={Plus} disabled={reason !== null} onClick={() => onAdd(pack)}>
                  <span aria-hidden="true">{t('kept.add')}</span>
                  <VisuallyHidden>{t('kept.addName', { name: record.name })}</VisuallyHidden>
                </Button>
              </span>
            </div>
            <PackVerdict pack={{ record, compatibility: pack.compatibility }} version={version} />
            {reason === null ? null : <p className="mas-env-pack__blocked">{reason}</p>}
            <PackDetails record={record} />
          </li>
        )
      })}
    </ul>
  )
}
