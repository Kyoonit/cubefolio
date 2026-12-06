// Settings (wave 07, section 6.7): the library folder, the render settings a new collection starts
// with, the game sessions, the licence, the cache, the export profiles (wave 09), the theme, the
// folders of the application and what it is. Every change applies at once; the ones that touch files
// are confirmed. No inspector here (D-75): the page takes the whole width.
import { ENTITY_SCALE_MODES, GAME_MEMORY_MB, GLINT_MODES, UI_THEMES, type UiTheme } from '@mas/contracts'
import { type ExternalLink, type IpcError, type SettingsView } from '@mas/contracts/ipc'
import {
  ExternalLink as ExternalLinkIcon,
  FolderOpen,
  FolderPlus,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PRODUCT } from '../../../shared/product.ts'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Icon } from '../../components/Icon.tsx'
import { PropertyList } from '../../components/PropertyList.tsx'
import { ScreenHeader } from '../../components/ScreenHeader.tsx'
import { Skeleton, SkeletonGroup } from '../../components/Skeleton.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { Switch } from '../../components/Switch.tsx'
import { scrollToSection, SETTINGS_SECTIONS, type SettingsSectionId } from '../../navigation/navigation.ts'
import { useAppState } from '../../state/appStateContext.ts'
import { selectThemePreference } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { libraryBadgeOf } from '../../shell/contextFacts.ts'
import { errorDetail, errorMessage } from '../../shell/errors.ts'
import { useFolderChange } from '../../shell/FolderChange.tsx'
import { formatDateTime, formatNumber } from '../../shell/format.ts'
import { Segmented } from '../../shell/Segmented.tsx'
import { ExportProfilesSection } from '../exports/ExportProfilesSection.tsx'
import { CacheSection } from './CacheSection.tsx'
import { UpdatesSection } from './updates/UpdatesSection.tsx'
import { InlineError, SettingRow, SettingsSection, useFolderOpener } from './SettingsParts.tsx'
import {
  clampMemory,
  hasOwnRenderDefaults,
  MEMORY_STEP_MB,
  memoryOf,
  reduceMotionOf,
  renderDefaultsOf,
  sizeChoices,
  SUPERSAMPLES,
  withRender,
} from './settingsLogic.ts'
import './settings.css'

export interface SettingsScreenProps {
  /** The section the page opens on (the route's `section`); the top of the page when absent. */
  readonly section?: SettingsSectionId
}

export function SettingsScreen({ section }: SettingsScreenProps) {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const view = useStore(app.settings, (state) => state.view)
  const saveError = useStore(app.settings, (state) => state.saveError)
  useOpenOnSection(section, view.data !== null)

  if (view.data === null) {
    if (view.status === 'error' && view.error !== null) {
      const detail = errorDetail(i18n, view.error)
      return (
        <div className="mas-settings">
          <ScreenHeader title={t('title')} />
          <ErrorState
            title={t('unreadable.title')}
            description={errorMessage(i18n, view.error)}
            untouched={t('unreadable.untouched')}
            code={view.error.code}
            {...(detail === undefined ? {} : { detail })}
            action={
              <Button variant="primary" icon={RefreshCw} onClick={() => void app.settings.load()}>
                {t('common:actions.retry')}
              </Button>
            }
          />
        </div>
      )
    }
    return (
      <div className="mas-settings">
        <ScreenHeader title={t('title')} />
        <SkeletonGroup label={t('loading')}>
          <Skeleton variant="block" />
          <Skeleton lines={4} />
        </SkeletonGroup>
      </div>
    )
  }

  return (
    <div className="mas-settings">
      <ScreenHeader title={t('title')} description={t('description')} />
      <nav className="mas-settings__nav" aria-label={t('nav.label')}>
        {SETTINGS_SECTIONS.map((id) => (
          <button key={id} type="button" className="mas-settings__nav-item" onClick={() => scrollToSection(id)}>
            {t(`${id}.title`)}
          </button>
        ))}
      </nav>
      {saveError === null ? null : <InlineError title={t('saveFailed')} error={saveError} />}
      <LibrarySection view={view.data} />
      <RenderingSection view={view.data} />
      <GameSection view={view.data} />
      <LicenseSection view={view.data} />
      <CacheSection />
      <ExportProfilesSection />
      <UpdatesSection />
      <AppearanceSection />
      <FoldersSection view={view.data} />
      <AboutSection />
    </div>
  )
}

/**
 * Opens the page on `section` once the sections are drawn. The shell puts the page back at the top
 * after a new screen's own effects, so this waits for the next frame; sections above it that finish
 * reading a moment later may push it down, so it looks once more shortly after.
 */
function useOpenOnSection(section: SettingsSectionId | undefined, ready: boolean): void {
  useEffect(() => {
    if (section === undefined || !ready) return
    const frame = requestAnimationFrame(() => scrollToSection(section))
    const again = setTimeout(() => {
      const box = document.getElementById(`settings-${section}`)?.getBoundingClientRect()
      if (box !== undefined && Math.abs(box.top) > window.innerHeight / 3) scrollToSection(section)
    }, 400)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(again)
    }
  }, [section, ready])
}

// ---- library

function LibrarySection({ view }: { readonly view: SettingsView }) {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const library = useStore(app.library)
  const folder = useFolderChange()
  const opener = useFolderOpener()
  const status = library.status.data
  const path = status?.path ?? view.paths.libraryDir
  const badge = libraryBadgeOf(library)
  const overridden = view.overridden.libraryDir
  const exists = status !== null && (status.state === 'ready' || status.state === 'not-initialized')

  return (
    <SettingsSection id="library" title={t('library.title')} description={t('library.description')}>
      <p className="mas-panel__path">
        <BreakableText text={path} />
      </p>
      <div className="mas-panel__actions">
        <StatusBadge status={badge.status}>
          {badge.count === undefined ? t(`shell:${badge.key}`) : t(`shell:${badge.key}`, { count: badge.count })}
        </StatusBadge>
      </div>
      {/* The engine's own words only say why a folder is unreadable; the badge says the other states. */}
      {status?.state === 'unreadable' && status.problem !== null ? (
        <p className="mas-panel__text mas-mono">{status.problem}</p>
      ) : null}
      <div className="mas-panel__actions">
        <Button icon={FolderOpen} disabled={!exists} onClick={() => opener.open('library')}>
          {t('library.open')}
        </Button>
        {overridden ? null : (
          <Button loading={folder.busy} onClick={folder.choose}>
            {t('library.change')}
          </Button>
        )}
        {status?.state === 'not-initialized' ? (
          <Button
            variant="primary"
            icon={FolderPlus}
            loading={library.pending === 'init'}
            onClick={() => void app.library.init()}
          >
            {t('library.create')}
          </Button>
        ) : null}
      </div>
      {overridden ? (
        <p className="mas-panel__note">
          <Icon icon={Info} size="sm" />
          <span>{t('library.overridden', { variable: 'MAS_LIBRARY_DIR' })}</span>
        </p>
      ) : (
        <p className="mas-panel__note">
          <Icon icon={ShieldCheck} size="sm" />
          <span>{t('library.changeNote')}</span>
        </p>
      )}
      {opener.error === null ? null : <InlineError title={t('folders.openFailed')} error={opener.error} />}
      {folder.error === null ? null : <InlineError title={t('library.changeFailed')} error={folder.error} />}
      {library.actionError === null ? null : (
        <InlineError title={t('library.actionFailed')} error={library.actionError} />
      )}
      {folder.dialog}
    </SettingsSection>
  )
}

// ---- default rendering

function RenderingSection({ view }: { readonly view: SettingsView }) {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const saving = useStore(app.settings, (state) => state.saving)
  const render = renderDefaultsOf(view.settings)
  const save = (next: typeof render | null): void => void app.settings.update({ renderDefaults: next })

  return (
    <SettingsSection id="rendering" title={t('rendering.title')} description={t('rendering.description')}>
      <SettingRow label={t('rendering.size.label')} hint={t('rendering.size.hint')}>
        <Segmented
          label={t('rendering.size.label')}
          value={String(render.size)}
          disabled={saving}
          options={sizeChoices(render.size).map((size) => ({
            value: String(size),
            label: t('rendering.size.value', { size }),
          }))}
          onChange={(value) => save(withRender(render, 'size', Number(value)))}
        />
      </SettingRow>
      <SettingRow label={t('rendering.supersample.label')} hint={t('rendering.supersample.hint')}>
        <Segmented
          label={t('rendering.supersample.label')}
          value={String(render.supersample)}
          disabled={saving}
          options={SUPERSAMPLES.map((factor) => ({
            value: String(factor),
            label: t('rendering.supersample.value', { factor }),
          }))}
          onChange={(value) => {
            const factor = SUPERSAMPLES.find((item) => String(item) === value)
            if (factor !== undefined) save(withRender(render, 'supersample', factor))
          }}
        />
      </SettingRow>
      <SettingRow label={t('rendering.glint.label')} hint={t('rendering.glint.hint')}>
        <Segmented
          label={t('rendering.glint.label')}
          value={render.glint}
          disabled={saving}
          options={GLINT_MODES.map((mode) => ({ value: mode, label: t(`rendering.glint.${mode}`) }))}
          onChange={(glint) => save(withRender(render, 'glint', glint))}
        />
      </SettingRow>
      <SettingRow label={t('rendering.entityScale.label')} hint={t('rendering.entityScale.hint')}>
        <Segmented
          label={t('rendering.entityScale.label')}
          value={render.entityScale}
          disabled={saving}
          options={ENTITY_SCALE_MODES.map((mode) => ({ value: mode, label: t(`rendering.entityScale.${mode}`) }))}
          onChange={(entityScale) => save(withRender(render, 'entityScale', entityScale))}
        />
      </SettingRow>
      <p className="mas-panel__note">
        <Icon icon={ShieldCheck} size="sm" />
        <span>{t('rendering.existing')}</span>
      </p>
      {hasOwnRenderDefaults(view.settings) ? (
        <div className="mas-panel__actions">
          <Button variant="quiet" icon={RotateCcw} disabled={saving} onClick={() => save(null)}>
            {t('rendering.reset')}
          </Button>
        </div>
      ) : null}
    </SettingsSection>
  )
}

// ---- game sessions

function GameSection({ view }: { readonly view: SettingsView }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const saved = memoryOf(view.settings, view.defaults.gameMemoryMb)
  const [draft, setDraft] = useState<number | null>(null)
  const shown = draft ?? saved

  // The slider is saved once it rests (half a second), not at each step.
  useEffect(() => {
    if (draft === null) return
    const timer = setTimeout(() => {
      void app.settings.updateGame({ memoryMb: draft }).then(() => setDraft(null))
    }, 500)
    return () => clearTimeout(timer)
  }, [app, draft])

  const mib = (value: number): string => t('game.memory.value', { value: formatNumber(value, i18n.language) })

  return (
    <SettingsSection id="game" title={t('game.title')} description={t('game.description')}>
      <SettingRow
        label={t('game.memory.label')}
        labelFor="settings-memory"
        hint={t('game.memory.hint', { min: mib(GAME_MEMORY_MB.min), max: mib(GAME_MEMORY_MB.max) })}
      >
        <div className="mas-settings__memory">
          <input
            id="settings-memory"
            className="mas-settings__range"
            type="range"
            min={GAME_MEMORY_MB.min}
            max={GAME_MEMORY_MB.max}
            step={MEMORY_STEP_MB}
            value={shown}
            aria-valuetext={mib(shown)}
            onChange={(event) => {
              const value = clampMemory(Number(event.target.value))
              setDraft(value === saved ? null : value)
            }}
          />
          <output className="mas-settings__memory-value mas-num" htmlFor="settings-memory">
            {mib(shown)}
          </output>
        </div>
      </SettingRow>
      {view.settings.game?.memoryMb === undefined ? (
        <p className="mas-panel__note">
          <Icon icon={Info} size="sm" />
          <span>{t('game.memory.default', { value: mib(view.defaults.gameMemoryMb) })}</span>
        </p>
      ) : null}
    </SettingsSection>
  )
}

// ---- licence

function useExternalLink(): { readonly open: (link: ExternalLink) => void; readonly error: IpcError | null } {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const [error, setError] = useState<IpcError | null>(null)
  const open = (link: ExternalLink): void => {
    setError(null)
    void app.client.call('shell.openExternal', { link }).then((outcome) => {
      if (!outcome.ok) setError(outcome.error)
      else if (!outcome.value.opened) setError({ code: 'not-opened', message: t('links.notOpened') })
    })
  }
  return { open, error }
}

function LicenseSection({ view }: { readonly view: SettingsView }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('settings')
  const saving = useStore(app.settings, (state) => state.saving)
  const links = useExternalLink()
  const [ticked, setTicked] = useState(false)
  const ownership = view.settings.licenseOwnership

  return (
    <SettingsSection id="license" title={t('license.title')} description={t('license.description')}>
      {ownership === undefined ? (
        <>
          <div className="mas-panel__actions">
            <StatusBadge status="warning">{t('license.missing')}</StatusBadge>
          </div>
          <Checkbox
            label={t('license.attest')}
            description={t('license.attestHint')}
            checked={ticked}
            onChange={setTicked}
          />
          <div className="mas-panel__actions">
            <Button
              variant="primary"
              disabled={!ticked}
              loading={saving}
              onClick={() => void app.settings.attestLicense()}
            >
              {t('license.confirm')}
            </Button>
          </div>
        </>
      ) : (
        <p className="mas-settings__attested">
          <StatusBadge status="ok">{t('license.attested')}</StatusBadge>
          <span>
            {t('license.attestedOn', {
              date: formatDateTime(ownership.acceptedAt, i18n.language),
              via: t(`license.via.${ownership.via}`),
            })}
          </span>
        </p>
      )}
      <div className="mas-panel__actions">
        <Button size="sm" icon={ExternalLinkIcon} onClick={() => links.open('minecraft-eula')}>
          {t('links.eula')}
        </Button>
        <Button size="sm" icon={ExternalLinkIcon} onClick={() => links.open('minecraft-usage-guidelines')}>
          {t('links.guidelines')}
        </Button>
      </div>
      <p className="mas-panel__note">
        <Icon icon={Info} size="sm" />
        <span>{t('links.browser')}</span>
      </p>
      {links.error === null ? null : <InlineError title={t('links.openFailed')} error={links.error} />}
    </SettingsSection>
  )
}

// ---- appearance

function AppearanceSection() {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const theme = useStore(app.settings, selectThemePreference)
  const saving = useStore(app.settings, (state) => state.saving)
  const reduceMotion = useStore(app.settings, (state) =>
    state.view.data === null ? false : reduceMotionOf(state.view.data.settings),
  )
  return (
    <SettingsSection id="appearance" title={t('appearance.title')}>
      <SettingRow label={t('appearance.theme')} hint={t('appearance.hint')}>
        <Segmented<UiTheme>
          label={t('appearance.theme')}
          value={theme}
          disabled={saving}
          options={UI_THEMES.map((value) => ({ value, label: t(`common:themes.${value}`) }))}
          onChange={(next) => void app.settings.updateDesktop({ theme: next })}
        />
      </SettingRow>
      {/* Wave U3 (D-156): settings.desktop.reduceMotion; the system's setting is honoured whatever this says. */}
      <Switch
        label={t('appearance.reduceMotion.label')}
        description={t('appearance.reduceMotion.description')}
        checked={reduceMotion}
        disabled={saving}
        onChange={(on) => void app.settings.updateDesktop({ reduceMotion: on })}
      />
    </SettingsSection>
  )
}

// ---- folders

function FoldersSection({ view }: { readonly view: SettingsView }) {
  const { t } = useTranslation('settings')
  const opener = useFolderOpener()
  return (
    <SettingsSection id="folders" title={t('folders.title')} description={t('folders.description')}>
      <SettingRow label={t('folders.data')} hint={view.paths.dataDir} mono>
        <Button size="sm" icon={FolderOpen} onClick={() => opener.open('data')}>
          {t('folders.open')}
        </Button>
      </SettingRow>
      <SettingRow label={t('folders.logs')} hint={view.paths.logsDir} mono>
        <Button size="sm" icon={FolderOpen} onClick={() => opener.open('logs')}>
          {t('folders.open')}
        </Button>
      </SettingRow>
      <SettingRow label={t('folders.config')} hint={view.paths.settingsFile} mono>
        <Button size="sm" icon={FolderOpen} onClick={() => opener.open('config')}>
          {t('folders.open')}
        </Button>
      </SettingRow>
      {view.overridden.dataDir || view.overridden.configDir ? (
        <p className="mas-panel__note">
          <Icon icon={Info} size="sm" />
          <span>{t('folders.overridden', { data: 'MAS_DATA_DIR', config: 'MAS_CONFIG_DIR' })}</span>
        </p>
      ) : null}
      {opener.error === null ? null : <InlineError title={t('folders.openFailed')} error={opener.error} />}
    </SettingsSection>
  )
}

// ---- about

function AboutSection() {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const info = useStore(app.appInfo)
  const links = useExternalLink()
  const data = info.data
  return (
    <SettingsSection id="about" title={t('about.title')}>
      {data === null ? (
        info.status === 'error' && info.error !== null ? (
          <InlineError title={t('about.unreadable')} error={info.error} />
        ) : (
          <SkeletonGroup label={t('loading')}>
            <Skeleton lines={3} />
          </SkeletonGroup>
        )
      ) : (
        <>
          <PropertyList
            items={[
              { id: 'name', label: t('about.product'), value: data.productName },
              {
                id: 'version',
                label: t('about.version'),
                value: data.dev ? t('about.devVersion', { version: data.version }) : data.version,
                mono: true,
              },
              { id: 'electron', label: t('about.electron'), value: data.versions.electron, mono: true },
              { id: 'chrome', label: t('about.chrome'), value: data.versions.chrome, mono: true },
              { id: 'node', label: t('about.node'), value: data.versions.node, mono: true },
              { id: 'platform', label: t('about.platform'), value: data.platform, mono: true },
            ]}
          />
        </>
      )}
      <p className="mas-panel__note">
        <Icon icon={Info} size="sm" />
        <span>{t('about.legal', { product: PRODUCT.name })}</span>
      </p>
      <div className="mas-panel__actions">
        <Button size="sm" icon={ExternalLinkIcon} onClick={() => links.open('minecraft-eula')}>
          {t('links.eula')}
        </Button>
        <Button size="sm" icon={ExternalLinkIcon} onClick={() => links.open('minecraft-usage-guidelines')}>
          {t('links.guidelines')}
        </Button>
      </div>
      {links.error === null ? null : <InlineError title={t('links.openFailed')} error={links.error} />}
    </SettingsSection>
  )
}
