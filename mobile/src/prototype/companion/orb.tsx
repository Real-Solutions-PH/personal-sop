import { FernSprite, type FernState } from "./fern-sprite"

/**
 * The companion's face where Fern acts (chat, the drawer, replies, Welcome):
 * the C1 wreath sprite. Past replies are still. Fern thinks while `active`; pass
 * `state` for any other mood.
 */
export function Orb({
  size = 32,
  active = false,
  state,
}: {
  size?: number
  active?: boolean
  state?: FernState
}) {
  return (
    <FernSprite
      still={!active && !state}
      size={size}
      state={state ?? (active ? "thinking" : "idle")}
    />
  )
}
