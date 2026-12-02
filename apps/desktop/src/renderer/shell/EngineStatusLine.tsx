// The engine as it stands, said honestly (wave 07, section 8): starting, restarting, or stopped
// with the button that restarts it. Nothing while it is ready.
import { RotateCcw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '../components/Button.tsx'
import { StatusBadge } from '../components/StatusBadge.tsx'
import { useAppState } from '../state/appStateContext.ts'
import { useStore } from '../state/useStore.ts'
import { errorMessage } from './errors.ts'
import { engineNoticeOf } from './gate.ts'

export function EngineStatusLine() {
  const app = useAppState()
  const { t, i18n } = useTranslation('shell')
  const engine = useStore(app.engine)
  const notice = engineNoticeOf(engine)
  if (notice === 'none') return null
  return (
    <span className="mas-engine-line">
      <StatusBadge status={notice === 'down' ? 'error' : 'running'}>{t(`engine.notice.${notice}`)}</StatusBadge>
      {notice === 'down' ? (
        <Button
          size="sm"
          variant="secondary"
          icon={RotateCcw}
          loading={engine.restartPending}
          onClick={() => void app.engine.restart()}
        >
          {t('engine.restart')}
        </Button>
      ) : null}
      {engine.error === null ? null : (
        <span className="mas-engine-line__error">{errorMessage(i18n, engine.error)}</span>
      )}
    </span>
  )
}
