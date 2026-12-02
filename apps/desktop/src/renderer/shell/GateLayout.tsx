// The window before its screens (startup, first run, missing library, engine unavailable): the title
// bar, the engine's state when it is not ready, the page, and the notices. No rail: none of the
// sections can be reached yet, and a rail would offer buttons that lead nowhere.
import { type ReactNode } from 'react'
import { PRODUCT } from '../../shared/product.ts'
import { classNames } from '../components/classNames.ts'
import { TitleBar } from '../layout/TitleBar.tsx'
import { EngineStatusLine } from './EngineStatusLine.tsx'
import { ShellNotifications } from './ShellNotifications.tsx'

export interface GateLayoutProps {
  readonly children: ReactNode
  /** The startup screen centres itself on the whole window. */
  readonly flush?: boolean
}

export function GateLayout({ children, flush = false }: GateLayoutProps) {
  return (
    <div className="mas-gate">
      <div className="mas-frame__titlebar">
        <TitleBar title={PRODUCT.name} />
      </div>
      <main className={classNames('mas-gate__main', flush && 'mas-gate__main--flush')}>
        {flush ? null : (
          <div className="mas-gate__engine">
            <EngineStatusLine />
          </div>
        )}
        {children}
      </main>
      <ShellNotifications />
    </div>
  )
}
