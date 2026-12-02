// Loading placeholders in the shape of what is coming. The shapes are hidden from assistive
// technologies; the group around them says "Loading" once.
import { type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { classNames } from './classNames.ts'

export interface SkeletonProps {
  /** `text`: lines of text; `block`: a surface; `thumb`: a square image. */
  readonly variant?: 'text' | 'block' | 'thumb'
  /** Number of lines of a `text` skeleton; the last one is shorter. */
  readonly lines?: number
}

export function Skeleton({ variant = 'text', lines = 1 }: SkeletonProps) {
  if (variant !== 'text') return <span className={classNames('mas-skeleton', `mas-skeleton--${variant}`)} />
  return (
    <span className="mas-skeleton-lines">
      {Array.from({ length: Math.max(1, lines) }, (_, index) => (
        <span key={index} className="mas-skeleton mas-skeleton--text" />
      ))}
    </span>
  )
}

export interface SkeletonGroupProps {
  readonly children: ReactNode
  /** What is loading, read once by assistive technologies; defaults to "Loading". */
  readonly label?: string
}

export function SkeletonGroup({ children, label }: SkeletonGroupProps) {
  const { t } = useTranslation('components')
  return (
    <div className="mas-skeleton-group" role="status" aria-busy="true" aria-label={label ?? t('skeleton.loading')}>
      <div aria-hidden="true" className="mas-skeleton-group__shapes">
        {children}
      </div>
    </div>
  )
}
