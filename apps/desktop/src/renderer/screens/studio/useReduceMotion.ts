// Whether less motion is wanted now (wave U3): the setting "Reduce animations" of Settings, or the
// system's `prefers-reduced-motion: reduce`, followed live.
import { useSyncExternalStore } from 'react'
import { useAppState } from '../../state/appStateContext.ts'
import { useStore } from '../../state/useStore.ts'
import { onSystemMotionChange, reduceMotionWanted, systemReducesMotion } from '../../styles/motion.ts'

export function useReduceMotion(): boolean {
  const app = useAppState()
  const setting = useStore(app.settings, (state) => state.view.data?.settings.desktop?.reduceMotion)
  const system = useSyncExternalStore(onSystemMotionChange, systemReducesMotion, () => false)
  return reduceMotionWanted(setting, system)
}
