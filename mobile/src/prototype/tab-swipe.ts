import { create } from "zustand"
import { extrasStore } from "./extras"
import { switchTab, TAB_ROUTES } from "./navigation"

export { TAB_ROUTES } from "./navigation"

const withoutSocial = TAB_ROUTES.filter((route) => route !== "/social")
export const visibleRoutes = (social: boolean) =>
  social ? TAB_ROUTES : withoutSocial

/** Direction of the last tab change: 1 = next, -1 = previous, 0 = tapped. */
export const tabDirection = create<{ dir: 0 | 1 | -1 }>(() => ({ dir: 0 }))

/** Move one tab left/right from `path`; false when there is nowhere to go. */
export function stepTab(path: string, dir: 1 | -1) {
  const routes = visibleRoutes(extrasStore.get().social)
  const i = routes.indexOf(path)
  const next = i < 0 ? undefined : routes[i + dir]
  if (!next) return false
  tabDirection.setState({ dir })
  switchTab(next)
  return true
}
