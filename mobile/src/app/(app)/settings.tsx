import { Redirect } from "expo-router"
import { prototypeMode } from "@/prototype/mode"
import { DEFAULT_PAGE } from "@/prototype/navigation"

// Route discovery evaluates every route, including inactive protected screens.
// Keep connected-only native dependencies behind the mode check.
export default function Page() {
  if (prototypeMode) return <Redirect href={DEFAULT_PAGE} />
  const Screen = require("@/connected/settings").default
  return <Screen />
}
