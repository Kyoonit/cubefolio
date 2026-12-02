// The eight sections of the window (docs/UI_DESIGN.md, section 3), in the order of the rail. Their
// names stay in English in both languages (common.json, `sections.<id>`): they are proper names of
// the tool. A section shows in the rail only once its screen is delivered (rule 4: no button that
// does nothing): the shell passes the delivered ones to <Rail available>.
import type { LucideIcon } from 'lucide-react'
import { Clapperboard, Images, Layers, LayoutDashboard, Library, RefreshCw, ScrollText, Settings } from 'lucide-react'

export const SECTION_IDS = [
  'dashboard',
  'collections',
  'explorer',
  'versions',
  'rendering',
  'updates',
  'reports',
  'settings',
] as const
export type SectionId = (typeof SECTION_IDS)[number]

export const SECTION_ICONS: Readonly<Record<SectionId, LucideIcon>> = {
  dashboard: LayoutDashboard,
  collections: Library,
  explorer: Images,
  versions: Layers,
  rendering: Clapperboard,
  updates: RefreshCw,
  reports: ScrollText,
  settings: Settings,
}

/** Sections kept at the foot of the rail. */
export const FOOT_SECTIONS: readonly SectionId[] = ['settings']
