// Small pieces every "shared with" and accept screen uses: people's
// initials, the check-marked points of what accepting means, and how long
// a link has left.
import { Check } from "lucide-react-native"
import { View } from "react-native"
import { Copy, Line } from "../native-kit"
import { useTheme } from "../theme"

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("") || "?"

/** Overlapping initials of people (a joint account's, an inviter). */
export function Faces({
  people,
  size = 24,
  max = 4,
  onCard = false,
}: {
  people: { id: string; name: string }[]
  size?: number
  max?: number
  onCard?: boolean
}) {
  const t = useTheme()
  const shown = people.slice(0, max)
  const more = people.length - shown.length
  return (
    <View
      accessibilityLabel={`Shared with ${people.map((p) => p.name).join(", ")}`}
      style={{ flexDirection: "row", alignItems: "center" }}
    >
      {shown.map((p, i) => (
        <View
          key={p.id}
          style={{
            width: size,
            height: size,
            borderRadius: size / 2,
            marginLeft: i ? -size / 4 : 0,
            borderWidth: 2,
            borderColor: onCard ? "rgba(255,255,255,0.9)" : t.card,
            backgroundColor: onCard ? "rgba(0,0,0,0.28)" : t.soft,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Copy
            size={size * 0.38}
            weight="semibold"
            style={{ color: onCard ? "white" : t.text }}
          >
            {initials(p.name)}
          </Copy>
        </View>
      ))}
      {more > 0 && (
        <Copy
          size={12}
          style={{ marginLeft: 4, color: onCard ? "white" : t.muted }}
        >
          +{more}
        </Copy>
      )}
    </View>
  )
}

/** What accepting means, one checked line each. */
export function Points({ points }: { points: string[] }) {
  const t = useTheme()
  return (
    <View style={{ gap: 8 }}>
      {points.map((p) => (
        <Line key={p} style={{ gap: 8, alignItems: "flex-start" }}>
          <Check size={16} color={t.good} style={{ marginTop: 2 }} />
          <Copy size={14} style={{ flex: 1 }}>
            {p}
          </Copy>
        </Line>
      ))}
    </View>
  )
}

export const until = (iso: string) => {
  const days = Math.max(
    0,
    Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000),
  )
  return days <= 1 ? "Expires within a day" : `Expires in ${days} days`
}
