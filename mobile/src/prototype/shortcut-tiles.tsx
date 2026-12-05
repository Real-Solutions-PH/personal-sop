import type { LucideIcon } from "lucide-react-native"
import { View } from "react-native"
import { Copy, Frame, Line, Tap } from "./native-kit"
import { go } from "./navigation"
import { useTheme } from "./theme"

const SPACERS = ["a", "b", "c", "d", "e"]

export interface Shortcut {
  label: string
  href: string
  icon: LucideIcon
}

/**
 * A module's other pages as a grid of tiles (icon over a one-word label),
 * four to a row. It sits on the first screen of the module's page, so no
 * page of the module is a scroll away (Kai, 2026-12-05: Finance, Nutrition
 * and Fitness each had these at the bottom).
 */
export function ShortcutTiles({
  items,
  testID,
  perRow = 4,
  marginTop = 12,
}: {
  items: Shortcut[]
  testID?: string
  perRow?: number
  marginTop?: number
}) {
  const t = useTheme()
  const rows: Shortcut[][] = []
  for (let i = 0; i < items.length; i += perRow)
    rows.push(items.slice(i, i + perRow))
  return (
    <View testID={testID} style={{ gap: 8, marginTop }}>
      {rows.map((row) => (
        <Line key={row[0].href} style={{ gap: 8, alignItems: "stretch" }}>
          {row.map((l) => (
            <Tap
              key={l.href}
              label={l.label}
              onPress={() => go(l.href)}
              style={{ flex: 1, minWidth: 0 }}
            >
              <Frame
                style={{
                  alignItems: "center",
                  paddingVertical: 12,
                  paddingHorizontal: 2,
                  gap: 6,
                }}
              >
                <l.icon size={20} color={t.muted} />
                <Copy size={12} lines={1}>
                  {l.label}
                </Copy>
              </Frame>
            </Tap>
          ))}
          {/* A short last row keeps the tile width of the full ones. */}
          {SPACERS.slice(0, perRow - row.length).map((k) => (
            <View key={k} style={{ flex: 1 }} />
          ))}
        </Line>
      ))}
    </View>
  )
}
