// The pieces Settings is made of: a section (a panel with its title, reached from the page's own
// navigation), a row (a setting's name and words, then its control), and the opening of a folder
// in the Windows explorer (the engine resolves the folder, the window only names it).
import { type FolderTarget, type IpcError } from '@mas/contracts/ipc'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { breakable } from '../../components/BreakableText.tsx'
import { ErrorState } from '../../components/ErrorState.tsx'
import { useAppState } from '../../state/appStateContext.ts'
import { errorDetail, errorMessage } from '../../shell/errors.ts'

export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  readonly id: string
  readonly title: ReactNode
  readonly description?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <section className="mas-panel mas-settings__section" id={`settings-${id}`} aria-labelledby={`settings-${id}-title`}>
      <div className="mas-settings__section-head">
        <h2 className="mas-panel__title" id={`settings-${id}-title`}>
          {title}
        </h2>
        {description === undefined ? null : <p className="mas-panel__text">{description}</p>}
      </div>
      {children}
    </section>
  )
}

export function SettingRow({
  label,
  hint,
  mono = false,
  labelFor,
  children,
}: {
  readonly label: ReactNode
  readonly hint?: ReactNode
  /** The hint is a path or an id. */
  readonly mono?: boolean
  /** The id of the control the label names, when it is a form control. */
  readonly labelFor?: string
  readonly children?: ReactNode
}) {
  return (
    <div className="mas-row">
      <div className="mas-row__text">
        {labelFor === undefined ? (
          <p className="mas-row__label">{label}</p>
        ) : (
          <label className="mas-row__label" htmlFor={labelFor}>
            {label}
          </label>
        )}
        {hint === undefined ? null : (
          <p className={mono ? 'mas-row__hint mas-mono' : 'mas-row__hint'}>{mono ? breakable(hint) : hint}</p>
        )}
      </div>
      {children === undefined ? null : <div className="mas-row__control">{children}</div>}
    </div>
  )
}

/** An error inside a section: what failed, the reason, the code and the detail. */
export function InlineError({ title, error }: { readonly title: ReactNode; readonly error: IpcError }) {
  const { i18n } = useTranslation()
  const detail = errorDetail(i18n, error)
  return (
    <ErrorState
      size="inline"
      title={title}
      description={errorMessage(i18n, error)}
      code={error.code}
      {...(detail === undefined ? {} : { detail })}
    />
  )
}

export interface FolderOpener {
  readonly open: (target: Exclude<FolderTarget, 'collection'>) => void
  readonly error: IpcError | null
}

/** shell.openFolder; a folder the explorer could not open is said, not ignored. */
export function useFolderOpener(): FolderOpener {
  const app = useAppState()
  const { t } = useTranslation('settings')
  const [error, setError] = useState<IpcError | null>(null)
  const open = (target: Exclude<FolderTarget, 'collection'>): void => {
    setError(null)
    void app.client.call('shell.openFolder', { target }).then((outcome) => {
      if (!outcome.ok) setError(outcome.error)
      else if (!outcome.value.opened) setError({ code: 'not-opened', message: t('folders.notOpened') })
    })
  }
  return { open, error }
}
