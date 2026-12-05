// The Mods part of the Environment screen (wave U6B, D-219 to D-225): what the version gives mods (its
// Fabric Loader and its Java, or why it takes none), the set of mods of the collection with their checks,
// the mods kept, and their import by the button or by dropping .jar files on the part. The list is edited
// here and saved by the screen's confirmation, which also gives the warning before a mod's first launch.
// Wave U6C (D-228, D-231): the loaders the version offers (Fabric Loader and/or NeoForge) and the loader of
// the list, one per collection; a kept mod of the other loader says so beside its Add button.
import {
  type EnvironmentLock,
  type EnvironmentView,
  MAX_MODS,
  type ModChecks as ModChecksValue,
  type ModImport,
  type ModRecord,
} from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { Save, ShieldCheck, Undo2 } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { Banner, Section } from '../collections/PageParts.tsx'
import { envText } from './environmentLogic.ts'
import { ModChecks } from './ModChecks.tsx'
import { ModDropZone, ModImportPanel, useModImport } from './ModImport.tsx'
import { KeptMods, ModList } from './ModList.tsx'
import {
  availableModsOf,
  type EnvironmentMod,
  keptModAddable,
  keptModNote,
  listLoader,
  modAddBlock,
  modSaveProblems,
  modSupportLines,
  type SupportLines,
  takesMods,
  type ImportOutcome,
  unapprovedMods,
} from './modsLogic.ts'
import './environment.css'

export interface DraftChecks {
  /** The checks shown: the draft's once read, else the view's. */
  readonly value: ModChecksValue | null
  readonly checking: boolean
  readonly error: IpcError | null
}

export interface ModsSectionProps {
  readonly view: EnvironmentView
  /** The list shown: the draft, else the saved one. */
  readonly mods: readonly EnvironmentMod[]
  readonly changed: boolean
  readonly lock: EnvironmentLock | null
  readonly checks: DraftChecks
  /** The packs cannot be saved as they are: neither can the mods (one environment.set carries both). */
  readonly blockedByPacks: boolean
  readonly onRemove: (sha256: string) => void
  readonly onAdd: (record: ModRecord) => void
  readonly onUndo: () => void
  readonly onSave: () => void
  /** An import ended: the screen reads the environment again, and answers what it added to the list. */
  readonly onImported: (result: ModImport) => ImportOutcome
  /** The path of a dropped file (tests and specimens); the preload bridge by default. */
  readonly pathOf?: (file: File) => string
  /** The refusal of a save asked from this part; null when none. */
  readonly saveError?: ReactNode
}

/**
 * Wave U6C (D-228, D-231): the loaders a version launches mods with (Fabric Loader and/or NeoForge, each
 * with its version and agent family), the loader of the list, and the Java.
 */
export function ModSupportList({ lines }: { readonly lines: SupportLines }) {
  const { t } = useTranslation('environment')
  return (
    <PropertyList
      items={[
        {
          id: 'loaders',
          label: t('mods.support.loadersLabel'),
          value: (
            <span className="mas-env-lines">
              {lines.loaders.map((offer) => (
                <span key={offer.key} data-mod-loader-offer="">
                  {envText(t, offer)}
                </span>
              ))}
            </span>
          ),
        },
        {
          id: 'modLoader',
          label: t('mods.support.modLoaderLabel'),
          value: lines.modLoader === null ? '' : envText(t, lines.modLoader),
        },
        {
          id: 'java',
          label: t('mods.support.javaLabel'),
          value: lines.java === null ? '' : envText(t, lines.java),
        },
      ]}
    />
  )
}

export function ModsSection(props: ModsSectionProps) {
  const { view, mods, changed, lock, checks, blockedByPacks, onRemove, onAdd, onUndo, onSave, onImported } = props
  const { t } = useTranslation('environment')
  const importer = useModImport(onImported)
  const support = modSupportLines(view, mods)
  // Wave U6C: the version launches mods with at least one loader (Fabric Loader, NeoForge).
  const supported = takesMods(view)
  const problems = modSaveProblems(view, mods)
  const available = availableModsOf(view, mods)
  const block = modAddBlock(view, mods, lock)
  const waiting = unapprovedMods(view.mods)
  const loader = listLoader(view, mods)

  if (!supported && mods.length === 0 && !changed) {
    // A version without a mod loader: why, and nothing else to offer.
    return (
      <Section heading={t('mods.title')} sub={t('mods.sub')}>
        <Banner tone="info" heading={t('mods.support.title')}>
          <p>{support.reason === null ? null : envText(t, support.reason)}</p>
        </Banner>
      </Section>
    )
  }

  return (
    <Section heading={t('mods.title')} sub={t('mods.sub')}>
      <ModDropZone
        importer={importer}
        disabled={!supported}
        {...(props.pathOf === undefined ? {} : { pathOf: props.pathOf })}
      >
        {support.reason === null ? (
          <ModSupportList lines={support} />
        ) : (
          <Banner tone="warning" heading={t('mods.support.title')}>
            <p>{envText(t, support.reason)}</p>
          </Banner>
        )}

        {mods.length === 0 ? (
          <p className="mas-page__muted">{t('mods.empty')}</p>
        ) : (
          <ModList mods={mods} locked={lock !== null} onRemove={onRemove} />
        )}

        {problems.length === 0 ? null : (
          <div className="mas-env-problems">
            <p className="mas-page__strong">{t('mods.save.problems')}</p>
            <ul className="mas-env-problems__list">
              {problems.map((problem, index) => (
                <li key={`${problem.key}-${index}`}>{envText(t, problem)}</li>
              ))}
            </ul>
          </div>
        )}

        {changed ? (
          <div className="mas-env-savebar" data-mods-savebar="">
            <p className="mas-page__strong">{t('mods.save.changed')}</p>
            {checks.checking ? <p className="mas-page__muted">{t('mods.save.checking')}</p> : null}
            <div className="mas-page__actions">
              <Button
                variant="primary"
                icon={Save}
                disabled={problems.length > 0 || lock !== null || checks.checking || blockedByPacks}
                onClick={onSave}
              >
                {t('mods.save.save')}
              </Button>
              <Button variant="quiet" icon={Undo2} onClick={onUndo}>
                {t('mods.save.undo')}
              </Button>
            </div>
          </div>
        ) : waiting.length > 0 && lock === null && supported ? (
          <div className="mas-env-savebar" data-mods-approval="">
            <p className="mas-page__strong">{t('mods.save.approval')}</p>
            <div className="mas-page__actions">
              <Button variant="primary" icon={ShieldCheck} disabled={blockedByPacks} onClick={onSave}>
                {t('mods.save.accept')}
              </Button>
            </div>
          </div>
        ) : null}
        {props.saveError ?? null}

        {mods.length === 0 && !changed ? null : (
          <ModChecks
            view={view}
            loader={loader}
            checks={checks.value}
            draft={changed}
            checking={checks.checking}
            error={checks.error}
          />
        )}

        {supported ? (
          <>
            <h3 className="mas-env-subtitle">{t('mods.kept.title')}</h3>
            <p className="mas-page__muted">{t('mods.kept.sub')}</p>
            {available.length === 0 ? (
              <p className="mas-page__muted">{t('mods.kept.empty')}</p>
            ) : (
              <KeptMods
                mods={available}
                version={view.minecraftVersion}
                block={block}
                max={MAX_MODS}
                onAdd={onAdd}
                noteOf={(record) => keptModNote(view, mods, record)}
                addable={(record) => keptModAddable(view, record)}
              />
            )}
            <ModImportPanel importer={importer} />
          </>
        ) : null}
      </ModDropZone>
    </Section>
  )
}
