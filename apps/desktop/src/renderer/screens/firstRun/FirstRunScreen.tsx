// The first-run wizard (wave 07, section 6.6): the attestation of licence ownership (D-06, with the
// links to Mojang's EULA and usage guidelines), and the library folder. It cannot be skipped; it
// ends with `desktop.firstRunCompletedAt`. The product is said to be unofficial on every step.
// Nothing is created before the last button, and only in the folder shown.
import { type ExternalLink, type IpcError } from '@mas/contracts/ipc'
import { ArrowLeft, ArrowRight, ExternalLink as ExternalLinkIcon, FolderOpen, Info, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { PRODUCT } from '../../../shared/product.ts'
import { BreakableText } from '../../components/BreakableText.tsx'
import { Button } from '../../components/Button.tsx'
import { Checkbox } from '../../components/Checkbox.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { Icon } from '../../components/Icon.tsx'
import { StatusBadge } from '../../components/StatusBadge.tsx'
import { WizardSteps } from '../../components/WizardSteps.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { selectLibraryDirOverridden, selectLicenseAttested } from '../../state/settingsStore.ts'
import { useStore } from '../../state/useStore.ts'
import { errorDetail, errorMessage } from '../../shell/errors.ts'
import { useFolderChange } from '../../shell/FolderChange.tsx'
import { isSameFolder } from '../../shell/folderPaths.ts'
import { formatDateTime } from '../../shell/format.ts'
import { canLeaveLicense, FIRST_RUN_STEPS, libraryFinishOf, libraryStateKey } from './firstRunLogic.ts'
import './firstRun.css'

export function FirstRunScreen() {
  const app = useAppState()
  const { t } = useTranslation('firstRun')
  const attested = useStore(app.settings, selectLicenseAttested)
  const status = useStore(app.library, (state) => state.status.data)
  const [step, setStep] = useState(0)
  const [ticked, setTicked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<IpcError | null>(null)
  const finish = libraryFinishOf(status)
  const current = FIRST_RUN_STEPS[step] ?? 'license'

  const go = (index: number): void => {
    setError(null)
    setStep(index)
    // The next step starts at the top, not where the button of the previous one was.
    window.scrollTo(0, 0)
  }

  const leaveLicense = (): void => {
    if (attested) {
      go(1)
      return
    }
    setBusy(true)
    void app.settings.attestLicense().then((outcome) => {
      setBusy(false)
      if (outcome.ok) go(1)
      else setError(outcome.error)
    })
  }

  const end = (): void => {
    setBusy(true)
    setError(null)
    void (async () => {
      if (finish === 'init') {
        const created = await app.library.init()
        if (!created.ok) {
          setBusy(false)
          setError(created.error)
          return
        }
      }
      const completed = await app.settings.completeFirstRun()
      setBusy(false)
      if (!completed.ok) setError(completed.error)
    })()
  }

  return (
    <div className="mas-gate__page mas-first-run">
      <header className="mas-first-run__head">
        <p className="mas-first-run__product">{PRODUCT.name}</p>
        <h1 className="mas-first-run__title">{t('title')}</h1>
        <p className="mas-first-run__intro">{t('intro')}</p>
      </header>

      <WizardSteps
        label={t('steps.label')}
        steps={FIRST_RUN_STEPS.map((id) => ({ id, label: t(`steps.${id}`) }))}
        current={step}
        {...(busy ? {} : { onSelect: go })}
      />

      {current === 'license' ? <LicenseStep ticked={ticked} onTick={setTicked} /> : null}
      {current === 'library' ? <LibraryStep /> : null}

      {error === null ? null : <StepError error={error} />}

      <div className="mas-first-run__actions">
        {step > 0 ? (
          <Button icon={ArrowLeft} disabled={busy} onClick={() => go(step - 1)}>
            {t('common:actions.back')}
          </Button>
        ) : (
          <span />
        )}
        {current === 'license' ? (
          <Button
            variant="primary"
            trailingIcon={ArrowRight}
            disabled={!canLeaveLicense(attested, ticked)}
            loading={busy}
            onClick={leaveLicense}
          >
            {t('common:actions.next')}
          </Button>
        ) : null}
        {current === 'library' ? (
          <Button variant="primary" disabled={finish === 'wait' || finish === 'choose'} loading={busy} onClick={end}>
            {t(finish === 'init' ? 'finish.create' : 'finish.open')}
          </Button>
        ) : null}
      </div>

      <p className="mas-first-run__legal">
        <Icon icon={Info} size="sm" />
        <span>{t('legal', { product: PRODUCT.name })}</span>
      </p>
    </div>
  )
}

function StepError({ error }: { readonly error: IpcError }) {
  const { t, i18n } = useTranslation('firstRun')
  const detail = errorDetail(i18n, error)
  return (
    <ErrorState
      size="inline"
      title={t('error.title')}
      description={errorMessage(i18n, error)}
      code={error.code}
      {...(detail === undefined ? {} : { detail })}
    />
  )
}

function LicenseStep({ ticked, onTick }: { readonly ticked: boolean; readonly onTick: (ticked: boolean) => void }) {
  const app = useAppState()
  const { t, i18n } = useTranslation('firstRun')
  const ownership = useStore(app.settings, (state) => state.view.data?.settings.licenseOwnership ?? null)
  const [linkError, setLinkError] = useState<IpcError | null>(null)

  const open = (link: ExternalLink): void => {
    setLinkError(null)
    void app.client.call('shell.openExternal', { link }).then((outcome) => {
      if (!outcome.ok) setLinkError(outcome.error)
      else if (!outcome.value.opened) setLinkError({ code: 'not-opened', message: t('license.notOpened') })
    })
  }

  return (
    <section className="mas-panel" aria-labelledby="first-run-license">
      <h2 className="mas-panel__title" id="first-run-license">
        {t('license.title')}
      </h2>
      <p className="mas-panel__text">{t('license.description')}</p>
      <p className="mas-panel__text">{t('license.official')}</p>
      <div className="mas-panel__actions">
        <Button size="sm" icon={ExternalLinkIcon} onClick={() => open('minecraft-eula')}>
          {t('license.eula')}
        </Button>
        <Button size="sm" icon={ExternalLinkIcon} onClick={() => open('minecraft-usage-guidelines')}>
          {t('license.guidelines')}
        </Button>
      </div>
      <p className="mas-panel__note">
        <Icon icon={Info} size="sm" />
        <span>{t('license.browser')}</span>
      </p>
      {linkError === null ? null : (
        <p className="mas-panel__note mas-first-run__link-error" role="alert">
          {errorMessage(i18n, linkError)}
        </p>
      )}
      {ownership === null ? (
        <Checkbox
          label={t('license.attest')}
          description={t('license.attestHint')}
          checked={ticked}
          onChange={onTick}
        />
      ) : (
        <p className="mas-first-run__attested">
          <StatusBadge status="ok">{t('license.attestedBadge')}</StatusBadge>
          <span>
            {t('license.attestedOn', {
              date: formatDateTime(ownership.acceptedAt, i18n.language),
              via: t(`license.via.${ownership.via}`),
            })}
          </span>
        </p>
      )}
      <p className="mas-panel__note">
        <Icon icon={ShieldCheck} size="sm" />
        <span>{t('license.noAccount')}</span>
      </p>
    </section>
  )
}

function LibraryStep() {
  const app = useAppState()
  const { t } = useTranslation('firstRun')
  const view = useStore(app.settings, (state) => state.view.data)
  const overridden = useStore(app.settings, selectLibraryDirOverridden)
  const library = useStore(app.library)
  const folder = useFolderChange()
  const status = library.status.data
  const path = status?.path ?? view?.paths.libraryDir ?? ''
  const isDefault = view !== null && isSameFolder(path, view.defaults.libraryDir)
  const stateKey = libraryStateKey(status)

  return (
    <section className="mas-panel" aria-labelledby="first-run-library">
      <h2 className="mas-panel__title" id="first-run-library">
        {t('library.title')}
      </h2>
      <p className="mas-panel__text">{t('library.description')}</p>
      <p className="mas-panel__path">
        <BreakableText text={path} />
      </p>
      <p className="mas-panel__text">
        {isDefault ? `${t('library.isDefault')} ` : ''}
        {status?.state === 'ready' ? t(stateKey, { count: status.collections ?? 0 }) : t(stateKey)}
      </p>
      {/* The engine's own words only say why a folder is unreadable, in English, below the sentence
          above, as its detail (UI-02); the other states are said above. */}
      {status?.state === 'unreadable' && status.problem !== null ? (
        <p className="mas-panel__text mas-mono">
          {t('collections:list.fact.engineDetail', { detail: status.problem })}
        </p>
      ) : null}
      {overridden ? (
        <p className="mas-panel__note">
          <Icon icon={Info} size="sm" />
          <span>{t('library.overridden', { variable: 'MAS_LIBRARY_DIR' })}</span>
        </p>
      ) : (
        <div className="mas-panel__actions">
          <Button icon={FolderOpen} loading={folder.busy} onClick={folder.choose}>
            {t('library.choose')}
          </Button>
        </div>
      )}
      {folder.error === null ? null : <StepError error={folder.error} />}
      <p className="mas-panel__note">
        <Icon icon={ShieldCheck} size="sm" />
        <span>{t('library.nothingElse')}</span>
      </p>
      {folder.dialog}
    </section>
  )
}
