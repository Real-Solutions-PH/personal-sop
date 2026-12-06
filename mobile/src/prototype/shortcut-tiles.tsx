import type { LucideIcon } from "lucide-react-native"
import { View } from "react-native"
import { alpha } from "./motion"
import { Copy, Line, Tap } from "./native-kit"
import { go } from "./navigation"
import { type Accent, useTheme } from "./theme"

const SPACERS = ["a", "b", "c", "d", "e"]

export interface Shortcut {
  label: string
  icon: LucideIcon
  /** The page it opens. Leave out for an action and give `onPress`. */
  href?: string
  /** An action run in place (a sheet, say) instead of opening a page. */
  onPress?: () => void
}

/**
 * A module's other pages and its quick actions as one grid: a tinted icon
 * over a one-word label, in the module's colour, with no box around each
 * (Kai, 2026-12-06: the boxed tiles read as generic; Finance's coloured
 * Add / Import / What if row is the one design for shortcuts). It sits on
 * the first screen of the module's page, so nothing is a scroll away.
 */
export function ShortcutTiles({
  items,
  testID,
  accent,
  perRow = 4,
  marginTop = 12,
}: {
  items: Shortcut[]
  testID?: string
  /** The module's colour; the screen's own accent when left out. */
  accent?: Accent
  perRow?: number
  marginTop?: number
}) {
  const t = useTheme()
  const color = accent ? t[accent] : t.accent
  const rows: Shortcut[][] = []
  for (let i = 0; i < items.length; i += perRow)
    rows.push(items.slice(i, i + perRow))
  return (
    <View testID={testID} style={{ gap: 12, marginTop }}>
      {rows.map((row) => (
        <Line key={row[0].label} style={{ gap: 0, alignItems: "flex-start" }}>
          {row.map((l) => (
            <Tap
              key={l.label}
              label={l.label}
              onPress={() => (l.onPress ? l.onPress() : l.href && go(l.href))}
              style={{
                flex: 1,
                minWidth: 0,
                alignItems: "center",
                gap: 6,
                paddingVertical: 4,
              }}
            >
              <View
                style={{
                  height: 44,
                  width: 44,
                  borderRadius: 16,
                  backgroundColor: alpha(color, 0.14),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <l.icon size={20} color={color} />
              </View>
              {/* Five to a row leaves "Transactions" a few points short at
                  12, so a full row steps down a size; `fit` shrinks the
                  rest of the way on a phone with larger text. */}
              <Copy size={perRow > 4 ? 11 : 12} fit>
                {l.label}
              </Copy>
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
