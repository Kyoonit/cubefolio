// The mods of a collection and the mods kept (wave U6B, D-219 to D-226). Each mod: its name, whether it
// is kept and accepted to run (D-225), what its fabric.mod.json declares (version, id, the jar, the nested
// jars, the Java its classes need, the namespaces of its elements) and the classes of its elements in the
// last generation (D-226); its details on demand. Removing a mod takes it out of the list only: its jar
// stays kept (I-5). Presentational: the screen owns the list.
import { type ModDependencyMap, type ModRecord } from '@mas/contracts'
import { type TFunction } from 'i18next'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button, IconButton } from '../../components/Button.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { VisuallyHidden } from '../../components/VisuallyHidden.tsx'
import { formatBytes } from '../../shell/format.ts'
import { formatDate, formatList, formatNumber } from '../collections/format.ts'
import { type EnvironmentMod, type ModAddBlock, modNamespaces, originRows } from './modsLogic.ts'
import './environment.css'

/** A SHA-256: 64 hexadecimal digits with no place to break, shown as code, which may wrap anywhere. */
function Sha256({ value }: { readonly value: string }) {
  return <code className="mas-env-sha">{value}</code>
}

function Lines({ lines }: { readonly lines: readonly string[] }) {
  return (
    <span className="mas-env-lines">
      {lines.map((line, index) => (
        <span key={`${index}-${line}`}>{breakable(line)}</span>
      ))}
    </span>
  )
}

/** The badge of a mod of the list: no longer kept, never launched (D-225), or accepted. */
function ModBadge({ mod }: { readonly mod: Pick<EnvironmentMod, 'record'> }) {
  const { t } = useTranslation('environment')
  if (mod.record === null) return <StatusBadge status="error">{t('mods.badge.missing')}</StatusBadge>
  if (mod.record.approvedAt === null) return <StatusBadge status="warning">{t('mods.badge.notApproved')}</StatusBadge>
  return <StatusBadge status="ok">{t('mods.badge.approved')}</StatusBadge>
}

/** What fabric.mod.json declares and what Cubefolio knows of the jar, shown on demand. */
export function ModDetails({ record }: { readonly record: ModRecord }) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const { fabric } = record
  const dependencies = (map: ModDependencyMap) => {
    const entries = Object.entries(map)
    if (entries.length === 0) return t('mods.detail.none')
    return (
      <Lines
        lines={entries.map(([id, predicates]) =>
          t('mods.detail.dependency', { id, versions: predicates.join(' || ') }),
        )}
      />
    )
  }
  const side = fabric.environment === '*' ? 'both' : fabric.environment
  return (
    <details className="mas-env-details">
      <summary className="mas-env-details__summary">{t('mods.details')}</summary>
      <PropertyList
        items={[
          {
            id: 'description',
            label: t('mods.detail.description'),
            value: fabric.description === '' ? t('mods.detail.noDescription') : fabric.description,
          },
          { id: 'side', label: t('mods.detail.environment'), value: t(`mods.side.${side}`) },
          { id: 'depends', label: t('mods.detail.depends'), value: dependencies(fabric.depends) },
          { id: 'recommends', label: t('mods.detail.recommends'), value: dependencies(fabric.recommends) },
          { id: 'suggests', label: t('mods.detail.suggests'), value: dependencies(fabric.suggests) },
          { id: 'breaks', label: t('mods.detail.breaks'), value: dependencies(fabric.breaks) },
          { id: 'conflicts', label: t('mods.detail.conflicts'), value: dependencies(fabric.conflicts) },
          {
            id: 'provides',
            label: t('mods.detail.provides'),
            value: fabric.provides.length === 0 ? t('mods.detail.none') : <Lines lines={fabric.provides} />,
          },
          {
            id: 'entrypoints',
            label: t('mods.detail.entrypoints'),
            value: fabric.entrypoints.length === 0 ? t('mods.detail.none') : formatList(language, fabric.entrypoints),
          },
          { id: 'mixins', label: t('mods.detail.mixins'), value: formatNumber(language, fabric.mixins), numeric: true },
          ...(record.classVersion === null
            ? []
            : [{ id: 'class', label: t('mods.detail.classFile'), value: breakable(record.classVersion.file) }]),
          { id: 'imported', label: t('mods.detail.imported'), value: formatDate(language, record.importedAt, true) },
          { id: 'size', label: t('mods.detail.size'), value: formatBytes(record.bytes, language), numeric: true },
          { id: 'files', label: t('mods.detail.files'), value: t('mods.detail.filesValue', { count: record.files }) },
          {
            id: 'approved',
            label: t('mods.detail.approved'),
            value:
              record.approvedAt === null
                ? t('mods.detail.approvedNever')
                : formatDate(language, record.approvedAt, true),
          },
          { id: 'sha256', label: t('mods.detail.sha256'), value: <Sha256 value={record.sha256} /> },
        ]}
      />
    </details>
  )
}

/** The facts of a mod kept: version, id, jar, nested jars, Java needed, namespaces. */
function modFacts(t: TFunction<'environment'>, language: string, record: ModRecord, namespaces: readonly string[]) {
  const nestedMods = record.nested.filter((nested) => nested.fabric !== null).length
  const libraries = record.nested.length - nestedMods
  const nested = [
    ...(nestedMods === 0 ? [] : [t('mods.nestedMods', { count: nestedMods })]),
    ...(libraries === 0 ? [] : [t('mods.nestedLibraries', { count: libraries })]),
  ]
  return [
    { id: 'version', label: t('mods.field.version'), value: breakable(record.fabric.version), mono: true },
    { id: 'id', label: t('mods.field.id'), value: breakable(record.fabric.id), mono: true },
    { id: 'file', label: t('mods.field.file'), value: breakable(record.fileName) },
    {
      id: 'nested',
      label: t('mods.field.nested'),
      value: nested.length === 0 ? t('mods.nestedNone') : formatList(language, nested),
    },
    {
      id: 'java',
      label: t('mods.field.java'),
      value:
        record.classVersion === null
          ? t('mods.noClass')
          : t('mods.javaValue', { java: record.classVersion.java, major: record.classVersion.classMajor }),
    },
    {
      id: 'namespaces',
      label: t('mods.field.namespaces'),
      value: namespaces.length === 0 ? t('mods.noNamespace') : <Lines lines={namespaces} />,
      mono: true,
    },
  ]
}

interface ModListProps {
  readonly mods: readonly EnvironmentMod[]
  /** The list cannot change (frozen, staged, busy): rows are read only. */
  readonly locked: boolean
  readonly onRemove: (sha256: string) => void
}

/** The mods of the collection, sorted by mod id (Fabric Loader decides the load order, D-219). */
export function ModList({ mods, locked, onRemove }: ModListProps) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const [announce, setAnnounce] = useState('')
  return (
    <>
      <ul className="mas-env-list" aria-label={t('mods.caption')}>
        {mods.map((mod) => {
          const { ref, record } = mod
          const name = record?.name ?? ref.name
          const elements = mod.elements === null ? null : originRows(mod.elements).filter((row) => row.count > 0)
          return (
            <li key={ref.sha256} className="mas-env-pack" data-mod={ref.sha256}>
              <div className="mas-env-pack__head">
                <span className="mas-env-pack__name">
                  <bdi>{name}</bdi>
                </span>
                <ModBadge mod={mod} />
                <span className="mas-env-pack__actions">
                  <IconButton
                    icon={X}
                    label={t('mods.remove', { name })}
                    size="sm"
                    disabled={locked}
                    onClick={() => {
                      setAnnounce(t('mods.removed', { name }))
                      onRemove(ref.sha256)
                    }}
                  />
                </span>
              </div>
              {record === null ? (
                <>
                  <p className="mas-env-pack__blocked">{t('mods.reason.missing')}</p>
                  <Sha256 value={ref.sha256} />
                </>
              ) : (
                <>
                  {record.approvedAt === null ? (
                    <p className="mas-env-pack__blocked">{t('mods.reason.notApproved')}</p>
                  ) : null}
                  <PropertyList
                    items={[
                      ...modFacts(t, language, record, mod.namespaces),
                      {
                        id: 'elements',
                        label: t('mods.field.elements'),
                        value:
                          elements === null ? (
                            t('mods.elementsNone')
                          ) : elements.length === 0 ? (
                            t('mods.elementsEmpty')
                          ) : (
                            <Lines
                              lines={elements.map((row) =>
                                t('mods.elementsValue', {
                                  label: t(`elements.origins.${row.origin}.label`),
                                  count: row.count,
                                }),
                              )}
                            />
                          ),
                      },
                    ]}
                  />
                  <ModDetails record={record} />
                </>
              )}
            </li>
          )
        })}
      </ul>
      <div aria-live="polite">
        <VisuallyHidden>{announce}</VisuallyHidden>
      </div>
    </>
  )
}

interface KeptModsProps {
  readonly mods: readonly ModRecord[]
  readonly version: string
  /** Why no mod can be added now; null when one can. */
  readonly block: ModAddBlock | null
  readonly max: number
  readonly onAdd: (record: ModRecord) => void
}

/** The mods kept that the list does not hold, each with why it cannot be added now. */
export function KeptMods({ mods, version, block, max, onAdd }: KeptModsProps) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const reason = block === null ? null : t(`mods.kept.blocked.${block}`, { version, max: formatNumber(language, max) })
  return (
    <ul className="mas-env-list" aria-label={t('mods.kept.title')}>
      {mods.map((record) => (
        <li key={record.sha256} className="mas-env-pack" data-kept-mod={record.sha256}>
          <div className="mas-env-pack__head">
            <span className="mas-env-pack__name">
              <bdi>{record.name}</bdi>
            </span>
            <ModBadge mod={{ record }} />
            <span className="mas-env-pack__actions">
              <Button size="sm" icon={Plus} disabled={reason !== null} onClick={() => onAdd(record)}>
                <span aria-hidden="true">{t('mods.kept.add')}</span>
                <VisuallyHidden>{t('mods.kept.addName', { name: record.name })}</VisuallyHidden>
              </Button>
            </span>
          </div>
          {reason === null ? null : <p className="mas-env-pack__blocked">{reason}</p>}
          <PropertyList items={modFacts(t, language, record, modNamespaces(record))} />
          <ModDetails record={record} />
        </li>
      ))}
    </ul>
  )
}
