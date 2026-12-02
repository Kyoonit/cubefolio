import { LoaderCircle } from 'lucide-react'
import { Icon, type IconSize } from './Icon.tsx'

/** A turning circle; it stands still under prefers-reduced-motion. Decorative: say what is loading. */
export function Spinner({ size = 'md' }: { readonly size?: IconSize }) {
  return <Icon icon={LoaderCircle} size={size} className="mas-spin" />
}
