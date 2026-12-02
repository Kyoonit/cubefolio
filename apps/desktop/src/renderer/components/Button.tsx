// Buttons: primary (one per view, the main action), secondary, quiet (toolbars, rows) and danger
// (removes or replaces something; always behind a ConfirmDialog). While `loading`, the button keeps
// its label and width, shows a spinner, says it is working and ignores clicks.
import type { LucideIcon } from 'lucide-react'
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'
import { Spinner } from './Spinner.tsx'
import { VisuallyHidden } from './VisuallyHidden.tsx'

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger'
export type ButtonSize = 'md' | 'sm'

interface CommonProps {
  readonly variant?: ButtonVariant
  readonly size?: ButtonSize
  readonly icon?: LucideIcon
  readonly disabled?: boolean
  readonly loading?: boolean
  readonly type?: 'button' | 'submit'
  readonly onClick?: () => void
  readonly className?: string
}

export interface ButtonProps extends CommonProps {
  readonly children: ReactNode
  /** An icon after the label (chevron of a menu, arrow of a link to another screen). */
  readonly trailingIcon?: LucideIcon
}

export function Button({
  variant = 'secondary',
  size = 'md',
  icon,
  trailingIcon,
  disabled = false,
  loading = false,
  type = 'button',
  onClick,
  className,
  children,
}: ButtonProps) {
  const { t } = useTranslation('components')
  const iconSize = size === 'sm' ? 'sm' : 'md'
  return (
    <button
      type={type}
      className={classNames('mas-button', `mas-button--${variant}`, `mas-button--${size}`, className)}
      disabled={disabled}
      aria-disabled={loading || undefined}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      onClick={loading ? undefined : onClick}
    >
      {loading ? <Spinner size={iconSize} /> : icon === undefined ? null : <Icon icon={icon} size={iconSize} />}
      <span className="mas-button__label">{children}</span>
      {trailingIcon === undefined ? null : <Icon icon={trailingIcon} size={iconSize} />}
      {loading ? <VisuallyHidden>{t('button.working')}</VisuallyHidden> : null}
    </button>
  )
}

export interface IconButtonProps extends CommonProps {
  readonly icon: LucideIcon
  /** What the button does; read by assistive technologies and shown as a tooltip. */
  readonly label: string
  readonly pressed?: boolean
}

/** A button drawn as its icon alone. Its label is still there for assistive technologies. */
export function IconButton({
  variant = 'quiet',
  size = 'md',
  icon,
  label,
  pressed,
  disabled = false,
  loading = false,
  type = 'button',
  onClick,
  className,
}: IconButtonProps) {
  const iconSize = size === 'sm' ? 'sm' : 'md'
  return (
    <button
      type={type}
      className={classNames(
        'mas-button',
        'mas-button--icon',
        `mas-button--${variant}`,
        `mas-button--${size}`,
        className,
      )}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-busy={loading || undefined}
      data-loading={loading || undefined}
      onClick={loading ? undefined : onClick}
    >
      {loading ? <Spinner size={iconSize} /> : <Icon icon={icon} size={iconSize} />}
    </button>
  )
}
