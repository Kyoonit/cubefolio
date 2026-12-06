// The assembled window (wave 07): what is shown before the screens (gate.ts), then the Frame with
// its title bar (with the update indicator of wave U2), rail, context bar, inspector slot, activity
// band and notices around the screen of the route. The close question is always mounted. Inside the
// frame, the global keyboard shortcuts are listened to once (useGlobalShortcuts) and their help opens
// from "?" or the foot of the rail.
import { Keyboard, RefreshCw, RotateCcw } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PRODUCT } from '../../shared/product.ts'
import { Button } from '../components/Button.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { StartupScreen } from '../components/StartupScreen.tsx'
import { Frame } from '../layout/Frame.tsx'
import { Rail } from '../layout/Rail.tsx'
import { TitleBar } from '../layout/TitleBar.tsx'
import { sectionOf, useNavigation } from '../navigation/navigation.ts'
import { FirstRunScreen } from '../screens/firstRun/FirstRunScreen.tsx'
import { LibraryMissingScreen } from '../screens/libraryMissing/LibraryMissingScreen.tsx'
import { useAppState } from '../state/appStateContext.ts'
import { type DarkModeQuery } from '../state/systemTheme.ts'
import { useStore } from '../state/useStore.ts'
import { CloseGuard } from './CloseGuard.tsx'
import { errorDetail } from './errors.ts'
import { gateOf, type Gate } from './gate.ts'
import { GateLayout } from './GateLayout.tsx'
import { InspectorSlotContext, type InspectorSlot } from './inspectorSlot.ts'
import { RoutedScreen } from './RoutedScreen.tsx'
import { AVAILABLE_SECTIONS, routeOfSection } from './routes.ts'
import { ShellActivity } from './ShellActivity.tsx'
import { ShellContextBar } from './ShellContextBar.tsx'
import { ShellNotifications } from './ShellNotifications.tsx'
import { ShortcutsDialog } from './ShortcutsDialog.tsx'
import { ShellUpdateIndicator } from './UpdateIndicator.tsx'
import { useGlobalShortcuts } from './useGlobalShortcuts.ts'
import { useShellEffects, useStarted } from './useShellEffects.ts'
import './shell.css'

export interface ShellProps {
  /** `matchMedia('(prefers-color-scheme: dark)')`; null where there is none. */
  readonly darkQuery: DarkModeQuery | null
}

export function Shell({ darkQuery }: ShellProps) {
  const app = useAppState()
  const { route } = useNavigation()
  useShellEffects(app, darkQuery, route)
  const started = useStarted(app)
  const settings = useStore(app.settings)
  const library = useStore(app.library)
  const engine = useStore(app.engine)
  const gate = gateOf({ started, settings, library, engine })
  return (
    <>
      <GatedContent gate={gate} />
      <CloseGuard />
    </>
  )
}

function GatedContent({ gate }: { readonly gate: Gate }) {
  switch (gate.kind) {
    case 'starting':
      return (
        <GateLayout flush>
          <StartupScreen productName={PRODUCT.name} />
        </GateLayout>
      )
    case 'unavailable':
      return (
        <GateLayout>
          <EngineUnavailable gate={gate} />
        </GateLayout>
      )
    case 'first-run':
      return (
        <GateLayout>
          <FirstRunScreen />
        </GateLayout>
      )
    case 'library-missing':
      return (
        <GateLayout>
          <LibraryMissingScreen />
        </GateLayout>
      )
    case 'app':
      return <AppFrame />
  }
}

function EngineUnavailable({ gate }: { readonly gate: Extract<Gate, { kind: 'unavailable' }> }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('shell')
  const restartPending = useStore(app.engine, (state) => state.restartPending)
  const [retrying, setRetrying] = useState(false)
  const detail = gate.error === null ? undefined : errorDetail(i18n, gate.error)
  const retry = (): void => {
    setRetrying(true)
    void app.refreshAll().finally(() => setRetrying(false))
  }
  return (
    <div className="mas-gate__page">
      <ErrorState
        title={t(gate.engineDown ? 'unavailable.engineDown.title' : 'unavailable.refused.title')}
        description={t(gate.engineDown ? 'unavailable.engineDown.description' : 'unavailable.refused.description')}
        untouched={t('unavailable.untouched')}
        {...(gate.error === null ? {} : { code: gate.error.code })}
        {...(detail === undefined ? {} : { detail })}
        action={
          gate.engineDown ? (
            <Button
              variant="primary"
              icon={RotateCcw}
              loading={restartPending}
              onClick={() => void app.engine.restart()}
            >
              {t('engine.restart')}
            </Button>
          ) : (
            <Button variant="primary" icon={RefreshCw} loading={retrying} onClick={retry}>
              {t('unavailable.retry')}
            </Button>
          )
        }
      />
    </div>
  )
}

function AppFrame() {
  const { t } = useTranslation(['shell', 'common'])
  const navigation = useNavigation()
  const section = sectionOf(navigation.route)
  const shortcuts = useGlobalShortcuts(navigation)
  const [target, setTarget] = useState<HTMLElement | null>(null)
  const [claims, setClaims] = useState(0)
  const register = useCallback(() => {
    setClaims((count) => count + 1)
    return () => setClaims((count) => count - 1)
  }, [])
  const slot = useMemo<InspectorSlot>(() => ({ target, register }), [target, register])

  return (
    <InspectorSlotContext.Provider value={slot}>
      <Frame
        titleBar={
          <TitleBar
            title={t('shell:titleBar.withSection', { product: PRODUCT.name, section: t(`common:sections.${section}`) })}
          >
            <ShellUpdateIndicator />
          </TitleBar>
        }
        rail={
          <Rail
            available={AVAILABLE_SECTIONS}
            current={section}
            onNavigate={(next) => navigation.navigate(routeOfSection(next))}
            footActions={[
              {
                id: 'shortcuts',
                label: t('shell:shortcuts.open'),
                icon: Keyboard,
                onClick: shortcuts.openHelp,
                opens: 'dialog',
              },
            ]}
          />
        }
        contextBar={<ShellContextBar />}
        inspector={claims > 0 ? <div className="mas-shell-inspector" ref={setTarget} /> : undefined}
        activity={<ShellActivity />}
        notifications={<ShellNotifications />}
      >
        <RoutedScreen />
      </Frame>
      <ShortcutsDialog open={shortcuts.helpOpen} onClose={shortcuts.closeHelp} />
    </InspectorSlotContext.Provider>
  )
}
