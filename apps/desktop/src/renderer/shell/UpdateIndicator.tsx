// The discreet indicator of the title bar (wave U2): a small control, at the end of the bar, while a
// version is available, a downloaded one waits to be installed, or the last installation did not
// finish. It leads to Settings › Updates. The bar drags the window; a button in it does not
// (layout.css). In a narrow bar it keeps its icon, its dot and one short word; its full sentence
// stays its accessible name and its tooltip.
import { AlertTriangle, Download, RotateCw, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../components/Icon.tsx'
import { scrollToSection, useNavigation, type Route } from '../navigation/navigation.ts'
import { updateIndicatorOf, type UpdateIndicator } from '../screens/settings/updates/updatesLogic.ts'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { sameRoute } from './routes.ts'

const ICONS: Readonly<Record<UpdateIndicator, LucideIcon>> = {
  available: Download,
  ready: RotateCw,
  failed: AlertTriangle,
}

const UPDATES_ROUTE: Route = { screen: 'settings', section: 'updates' }

export interface UpdateIndicatorButtonProps {
  readonly kind: UpdateIndicator
  readonly onClick: () => void
}

export function UpdateIndicatorButton({ kind, onClick }: UpdateIndicatorButtonProps) {
  const { t } = useTranslation('shell')
  const label = t(`updateIndicator.${kind}`)
  return (
    <button
      type="button"
      className="mas-update-indicator"
      data-kind={kind}
      data-testid="update-indicator"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <span className="mas-update-indicator__dot" aria-hidden="true" />
      <Icon icon={ICONS[kind]} size="sm" />
      <span className="mas-update-indicator__label" aria-hidden="true">
        {label}
      </span>
      <span className="mas-update-indicator__short" aria-hidden="true">
        {t('updateIndicator.short')}
      </span>
    </button>
  )
}

/** The indicator as the window shows it: from the update state, to Settings › Updates. */
export function ShellUpdateIndicator() {
  const app = useAppState()
  const navigation = useNavigation()
  const kind = useStore(app.appUpdate, (state) => updateIndicatorOf(state.state.data))
  if (kind === null) return null
  const open = (): void => {
    // Already there: the route does not change, so the page is brought to the section directly.
    if (sameRoute(navigation.route, UPDATES_ROUTE)) scrollToSection('updates')
    else navigation.navigate(UPDATES_ROUTE)
  }
  return <UpdateIndicatorButton kind={kind} onClick={open} />
}
