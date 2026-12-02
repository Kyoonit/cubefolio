// The context bar of the window: the library folder and its state, and the engine whenever it is
// not ready (starting, restarting, or stopped with the button that restarts it).
import { useTranslation } from 'react-i18next'
import { StatusBadge } from '../components/StatusBadge.tsx'
import { ContextBar, ContextItem } from '../layout/ContextBar.tsx'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { libraryBadgeOf } from './contextFacts.ts'
import { EngineStatusLine } from './EngineStatusLine.tsx'
import { engineNoticeOf } from './gate.ts'

export function ShellContextBar() {
  const app = useAppState()
  const { t } = useTranslation('shell')
  const library = useStore(app.library)
  const settingsPath = useStore(app.settings, (state) => state.view.data?.paths.libraryDir ?? null)
  const notice = useStore(app.engine, engineNoticeOf)
  const path = library.status.data?.path ?? settingsPath
  const badge = libraryBadgeOf(library)
  return (
    <ContextBar>
      <ContextItem label={t('context.library')} mono>
        {path ?? t('context.unknownPath')}
      </ContextItem>
      <ContextItem label={t('context.state.label')}>
        <StatusBadge status={badge.status}>
          {badge.count === undefined ? t(badge.key) : t(badge.key, { count: badge.count })}
        </StatusBadge>
      </ContextItem>
      {notice === 'none' ? null : (
        <ContextItem label={t('context.engine')}>
          <EngineStatusLine />
        </ContextItem>
      )}
    </ContextBar>
  )
}
