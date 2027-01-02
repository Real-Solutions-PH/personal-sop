import { Copy, chosen, Tap } from "../native-kit"
import { radius, useTheme } from "../theme"

export function FinChip({
  label,
  active = false,
  onPress,
  leading,
}: {
  label: string
  active?: boolean
  onPress: () => void
  leading?: React.ReactNode
}) {
  const t = useTheme()
  return (
    <Tap
      onPress={onPress}
      style={{
        borderRadius: radius.pill,
        paddingLeft: leading ? 6 : 14,
        paddingRight: 14,
        height: 36,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        // Selected is a 2 pt ink outline, never an area-colour fill.
        ...chosen(t, active),
      }}
    >
      {leading}
      <Copy size={14} weight="medium">
        {label}
      </Copy>
    </Tap>
  )
}
