// "Copy diagnostics" and "Open logs" (wave U6B, D-227): the plain-text report of the environment the
// engine writes (versions, loader, Java, packs, mods and their checks, the end of the game's log, no user
// name and no folder outside the data folder) goes to the clipboard, and the game's logs folder of the
// environment's instance opens in the system's file manager once the game has been launched there.
import { type EnvironmentView } from '@mas/contracts'
import { type IpcError } from '@mas/contracts/ipc'
import { ClipboardCopy, FolderOpen } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../components/Button.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { errorProps } from '../collections/errorProps.ts'
import { Section } from '../collections/PageParts.tsx'
import './environment.css'

type Copy = 'idle' | 'copying' | 'copied' | 'refused'

export function DiagnosticsSection({ view }: { readonly view: EnvironmentView }) {
  const { t, i18n } = useTranslation('environment')
  const app = useAppState()
  const [copy, setCopy] = useState<Copy>('idle')
  const [opening, setOpening] = useState(false)
  const [notOpened, setNotOpened] = useState(false)
  const [error, setError] = useState<{ readonly title: string; readonly error: IpcError } | null>(null)
  const collectionId = view.collectionId

  const copyDiagnostics = async () => {
    setCopy('copying')
    setError(null)
    const outcome = await app.client.call('environment.diagnostics', { collectionId })
    if (!outcome.ok) {
      setCopy('idle')
      setError({ title: t('diagnostics.failed'), error: outcome.error })
      return
    }
    try {
      await navigator.clipboard.writeText(outcome.value.text)
      setCopy('copied')
    } catch {
      setCopy('refused')
    }
  }

  const openLogs = async () => {
    setOpening(true)
    setError(null)
    setNotOpened(false)
    const outcome = await app.client.call('shell.openFolder', { target: 'environment-logs', collectionId })
    setOpening(false)
    if (!outcome.ok) setError({ title: t('diagnostics.logsFailed'), error: outcome.error })
    else setNotOpened(!outcome.value.opened)
  }

  const status =
    copy === 'copied'
      ? t('diagnostics.copied')
      : copy === 'refused'
        ? t('diagnostics.copyFailed')
        : notOpened
          ? t('diagnostics.notOpened')
          : ''

  return (
    <Section heading={t('diagnostics.title')} sub={t('diagnostics.sub')}>
      <div className="mas-page__actions" data-diagnostics="">
        <Button
          icon={ClipboardCopy}
          loading={copy === 'copying'}
          disabled={copy === 'copying'}
          onClick={() => void copyDiagnostics()}
        >
          {t('diagnostics.copy')}
        </Button>
        <Button
          icon={FolderOpen}
          variant="quiet"
          loading={opening}
          disabled={opening || view.instance === null}
          onClick={() => void openLogs()}
        >
          {t('diagnostics.logs')}
        </Button>
      </div>
      {view.instance === null ? <p className="mas-page__muted">{t('diagnostics.noLogs')}</p> : null}
      {/* Always there, so that it is announced. */}
      <p className="mas-page__muted" role="status">
        {status}
      </p>
      {error === null ? null : <ErrorState size="inline" title={error.title} {...errorProps(i18n, error.error)} />}
    </Section>
  )
}
