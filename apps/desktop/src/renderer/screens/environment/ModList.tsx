// The mods of a collection and the mods kept (wave U6B, D-219 to D-226). Each mod: its name, whether it
// is kept and accepted to run (D-225), what its fabric.mod.json declares (version, id, the jar, the nested
// jars, the Java its classes need, the namespaces of its elements) and the classes of its elements in the
// last generation (D-226); its details on demand. Removing a mod takes it out of the list only: its jar
// stays kept (I-5). Presentational: the screen owns the list.
// Wave U6C: a NeoForge mod (D-230) shows its loader, what its neoforge.mods.toml declares (each `[[mods]]`
// entry, its dependencies with their type, range, ordering and side) and its Jar-in-Jar jars.
import {
  type FabricModRecord,
  type ModDependencyMap,
  modIdOf,
  type ModRecord,
  modVersionOf,
  type NeoForgeModRecord,
} from '@mas/contracts'
import { type TFunction } from 'i18next'
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { Button, IconButton } from '../../components/Button.tsx'
import { type Property, PropertyList } from '../../components/PropertyList.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { VisuallyHidden } from '../../components/VisuallyHidden.tsx'
import { formatBytes } from '../../shell/format.ts'
import { formatDate, formatList, formatNumber } from '../collections/format.ts'
import { type EnvLine, envText } from './environmentLogic.ts'
import {
  type EnvironmentMod,
  isolated,
  type ModAddBlock,
  modNamespaces,
  originRows,
  versionRangeLine,
} from './modsLogic.ts'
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

/** Wave U6C: the loader a mod is made for (Fabric or NeoForge), beside its state. */
function LoaderBadge({ record }: { readonly record: ModRecord | null }) {
  const { t } = useTranslation('environment')
  if (record === null) return null
  return (
    <span data-mod-loader={record.loader}>
      <StatusBadge status="idle">{t(`mods.loaderBadge.${record.loader}`)}</StatusBadge>
    </span>
  )
}

/** What fabric.mod.json declares (wave U6B). */
function fabricDetails(t: TFunction<'environment'>, language: string, record: FabricModRecord): Property[] {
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
  return [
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
  ]
}

/**
 * A Maven range as written (read from the jar: isolated, review U6C), or what an empty or blank one
 * matches (versionRangeLine).
 */
function rangeText(t: TFunction<'environment'>, range: string): string {
  const said = versionRangeLine(range)
  return said === null ? isolated(range) : envText(t, said)
}

/**
 * What neoforge.mods.toml declares (wave U6C, D-230): the language loader, each `[[mods]]` entry, every
 * dependency with its type, range, ordering and side (a client launch skips `SERVER`, D-231), and the
 * Jar-in-Jar jars, each a mod or a plain library.
 */
function neoforgeDetails(t: TFunction<'environment'>, language: string, record: NeoForgeModRecord): Property[] {
  const { neoforge } = record
  const first = neoforge.mods[0]
  const several = neoforge.mods.length > 1
  const dependencies = neoforge.mods.flatMap((entry) =>
    entry.dependencies.map((dependency) =>
      t(several ? 'mods.detail.neoforgeDependencyOf' : 'mods.detail.neoforgeDependency', {
        id: dependency.modId,
        range: rangeText(t, dependency.versionRange),
        type: t(`mods.dependencyType.${dependency.type}`),
        side: t(`mods.dependencySide.${dependency.side}`),
        ordering: t(`mods.dependencyOrdering.${dependency.ordering}`),
        owner: entry.modId,
      }),
    ),
  )
  const jarJar = record.nested.flatMap((nested) =>
    nested.jarJar === undefined
      ? []
      : [
          t(
            nested.neoforge === null || nested.neoforge === undefined
              ? 'mods.detail.jarJarLibrary'
              : 'mods.detail.jarJarMod',
            {
              artifact: isolated(`${nested.jarJar.group}:${nested.jarJar.artifact}`),
              version: isolated(nested.jarJar.version),
              range: rangeText(t, nested.jarJar.range),
              id: nested.neoforge?.mods[0]?.modId ?? '',
            },
          ),
        ],
  )
  return [
    {
      id: 'description',
      label: t('mods.detail.description'),
      value: first === undefined || first.description === '' ? t('mods.detail.noDescription') : first.description,
    },
    {
      id: 'languageLoader',
      label: t('mods.detail.languageLoader'),
      value: breakable(
        t('mods.detail.languageLoaderValue', {
          loader: neoforge.modLoader,
          range: rangeText(t, neoforge.loaderVersion),
        }),
      ),
    },
    ...(several
      ? [
          {
            id: 'entries',
            label: t('mods.detail.entries'),
            value: <Lines lines={neoforge.mods.map((entry) => `${entry.modId} ${entry.version}`)} />,
            mono: true,
          },
        ]
      : []),
    {
      id: 'dependencies',
      label: t('mods.detail.dependencies'),
      value: dependencies.length === 0 ? t('mods.detail.none') : <Lines lines={dependencies} />,
    },
    {
      id: 'jarJar',
      label: t('mods.detail.jarJar'),
      value: jarJar.length === 0 ? t('mods.detail.none') : <Lines lines={jarJar} />,
    },
    { id: 'license', label: t('mods.detail.license'), value: neoforge.license ?? t('mods.detail.noLicense') },
    { id: 'mixins', label: t('mods.detail.mixins'), value: formatNumber(language, neoforge.mixins), numeric: true },
    {
      id: 'accessTransformers',
      label: t('mods.detail.accessTransformers'),
      value: formatNumber(language, neoforge.accessTransformers),
      numeric: true,
    },
  ]
}

/** What the mod's metadata declares and what Cubefolio knows of the jar, shown on demand. */
export function ModDetails({ record }: { readonly record: ModRecord }) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  return (
    <details className="mas-env-details">
      <summary className="mas-env-details__summary">{t('mods.details')}</summary>
      <PropertyList
        items={[
          ...(record.loader === 'fabric' ? fabricDetails(t, language, record) : neoforgeDetails(t, language, record)),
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
  // A nested jar is a mod when it has its own metadata (fabric.mod.json, or neoforge.mods.toml for a
  // Jar-in-Jar jar, wave U6C); else a plain library.
  const nestedMods = record.nested.filter(
    (nested) => nested.fabric !== null || (nested.neoforge ?? null) !== null,
  ).length
  const libraries = record.nested.length - nestedMods
  const nested = [
    ...(nestedMods === 0 ? [] : [t('mods.nestedMods', { count: nestedMods })]),
    ...(libraries === 0 ? [] : [t('mods.nestedLibraries', { count: libraries })]),
  ]
  return [
    { id: 'version', label: t('mods.field.version'), value: breakable(modVersionOf(record)), mono: true },
    { id: 'id', label: t('mods.field.id'), value: breakable(modIdOf(record)), mono: true },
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

/** The mods of the collection, sorted by mod id (the loader decides the load order, D-219). */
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
                <LoaderBadge record={record} />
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
  /**
   * Wave U6C: what a kept mod's row says of its loader (the version does not launch it, or the list's mods
   * are of the other loader, D-231); null when nothing.
   */
  readonly noteOf?: (record: ModRecord) => EnvLine | null
  /** Wave U6C: false when the version does not launch the mod's loader (it cannot be added). */
  readonly addable?: (record: ModRecord) => boolean
}

/** The mods kept that the list does not hold, each with why it cannot be added now. */
export function KeptMods({ mods, version, block, max, onAdd, noteOf, addable }: KeptModsProps) {
  const { t, i18n } = useTranslation('environment')
  const language = i18n.language
  const reason = block === null ? null : t(`mods.kept.blocked.${block}`, { version, max: formatNumber(language, max) })
  return (
    <ul className="mas-env-list" aria-label={t('mods.kept.title')}>
      {mods.map((record) => {
        const note = noteOf?.(record) ?? null
        const canAdd = reason === null && (addable?.(record) ?? true)
        return (
          <li key={record.sha256} className="mas-env-pack" data-kept-mod={record.sha256}>
            <div className="mas-env-pack__head">
              <span className="mas-env-pack__name">
                <bdi>{record.name}</bdi>
              </span>
              <LoaderBadge record={record} />
              <ModBadge mod={{ record }} />
              <span className="mas-env-pack__actions">
                <Button size="sm" icon={Plus} disabled={!canAdd} onClick={() => onAdd(record)}>
                  <span aria-hidden="true">{t('mods.kept.add')}</span>
                  <VisuallyHidden>{t('mods.kept.addName', { name: record.name })}</VisuallyHidden>
                </Button>
              </span>
            </div>
            {reason === null ? null : <p className="mas-env-pack__blocked">{reason}</p>}
            {note === null ? null : (
              <p className="mas-env-pack__blocked" data-kept-mod-note="">
                {envText(t, note)}
              </p>
            )}
            <PropertyList items={modFacts(t, language, record, modNamespaces(record))} />
            <ModDetails record={record} />
          </li>
        )
      })}
    </ul>
  )
}
