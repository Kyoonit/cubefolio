// The window without its bridge (the preload script did not run): said plainly, with nothing
// else. The real window never falls back on the simulated engine: it never shows fictive data.
import { RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PRODUCT } from '../../shared/product.ts'
import { Button } from '../components/Button.tsx'
import { ErrorState } from '../components/ErrorState.tsx'
import { TitleBar } from '../layout/TitleBar.tsx'
import './shell.css'

export function BridgeMissingScreen() {
  const { t } = useTranslation('shell')
  return (
    <div className="mas-gate">
      <div className="mas-frame__titlebar">
        <TitleBar title={PRODUCT.name} />
      </div>
      <main className="mas-gate__main">
        <div className="mas-gate__page">
          <ErrorState
            title={t('bridgeMissing.title')}
            description={t('bridgeMissing.description')}
            untouched={t('bridgeMissing.untouched')}
            code="bridge-missing"
            action={
              <Button variant="primary" icon={RefreshCw} onClick={() => window.location.reload()}>
                {t('bridgeMissing.reload')}
              </Button>
            }
          />
        </div>
      </main>
    </div>
  )
}
