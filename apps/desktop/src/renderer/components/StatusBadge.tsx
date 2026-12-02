// A state shown as colour, icon and label together, never by colour alone (docs/UI_DESIGN.md,
// section 4). New, changed and removed always keep the same colour and the same icon.
import {
  Ban,
  Check,
  CircleAlert,
  CircleDashed,
  CirclePause,
  Info,
  LoaderCircle,
  Lock,
  Minus,
  PenLine,
  Plus,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react'
import { type ReactNode } from 'react'
import { classNames } from './classNames.ts'
import { Icon } from './Icon.tsx'

export const STATUS_KINDS = [
  'new',
  'changed',
  'removed',
  'ok',
  'warning',
  'error',
  'running',
  'paused',
  'idle',
  'frozen',
  'cancelled',
  'info',
] as const
export type StatusKind = (typeof STATUS_KINDS)[number]

const STATUS_ICON: Readonly<Record<StatusKind, LucideIcon>> = {
  new: Plus,
  changed: PenLine,
  removed: Minus,
  ok: Check,
  warning: TriangleAlert,
  error: CircleAlert,
  running: LoaderCircle,
  paused: CirclePause,
  idle: CircleDashed,
  frozen: Lock,
  cancelled: Ban,
  info: Info,
}

export interface StatusBadgeProps {
  readonly status: StatusKind
  /** Always given: the colour is never the only sign. */
  readonly children: ReactNode
}

export function StatusBadge({ status, children }: StatusBadgeProps) {
  return (
    <span className={classNames('mas-badge', `mas-badge--${status}`)}>
      <Icon icon={STATUS_ICON[status]} size="sm" className={status === 'running' ? 'mas-spin' : undefined} />
      <span className="mas-badge__label">{children}</span>
    </span>
  )
}
