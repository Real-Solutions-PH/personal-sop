import { useEffect } from "react"
import { useKeyboardState } from "react-native-keyboard-controller"
import { create } from "zustand"

// Count nested sheets and inline editors independently, including sheet exit.
const blockers = create<number>(() => 0)
export function usePauseBanners(active: boolean) {
  useEffect(() => {
    if (!active) return
    blockers.setState((n) => n + 1)
    return () => blockers.setState((n) => n - 1)
  }, [active])
}
export function useOverlayBusy() {
  const blocked = blockers((n) => n > 0)
  const typing = useKeyboardState((k) => k.isVisible)
  return blocked || typing
}
