// The only way the window draws an icon: one family (lucide), a 1.5 px stroke whatever the size
// (docs/UI_DESIGN.md, section 4). Icons are decorative: the text next to them says what they mean.
import type { LucideIcon } from 'lucide-react'
import { classNames } from './classNames.ts'

export type IconSize = 'sm' | 'md' | 'lg'

export interface IconProps {
  readonly icon: LucideIcon
  readonly size?: IconSize
  readonly className?: string | undefined
}

export function Icon({ icon: Glyph, size = 'md', className }: IconProps) {
  return (
    <Glyph
      className={classNames('mas-icon', `mas-icon--${size}`, className)}
      strokeWidth={1.5}
      nonScalingStroke
      aria-hidden="true"
      focusable="false"
    />
  )
}
