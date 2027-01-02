import * as Haptics from "expo-haptics"
import { SendHorizontal } from "lucide-react-native"
import { Pressable, Text, View } from "react-native"
import { fonts, useTheme } from "../theme"
import { type Msg, replying, retryAsk, stopReply } from "./store"

/** Under a question not answered yet: queued (the server holds it and
 * answers it in order, even with the app closed; Send now stops the reply
 * ahead of it), waiting for a connection (handed over on reconnect), or
 * failed and can be sent again. */
export function AskStatus({ m }: { m: Msg }) {
  const t = useTheme()
  const busy = replying((s) => s.id !== null)
  // Sent while Fern was still answering: it goes when the reply ends, or
  // at once if the person asks (the reply stops where it is).
  if (m.status === "queued" && busy)
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Text
          style={{ color: t.muted, fontFamily: fonts.semibold, fontSize: 11 }}
        >
          Queued
        </Text>
        {/* A real button (it was 11 pt text inside the bubble, and a tap on
            it could miss: Kai's Send now on 2026-12-08 never reached the
            server). Tapped, the reply ahead stops and this one goes now. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send now"
          accessibilityHint="Stop the current reply and answer this message next"
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(
              () => {},
            )
            stopReply(m.id)
          }}
          hitSlop={4}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 4,
            minHeight: 44,
            paddingHorizontal: 10,
            borderRadius: 14,
            backgroundColor: pressed ? t.soft : t.card,
            borderWidth: 1,
            borderColor: t.primary,
          })}
        >
          <SendHorizontal size={13} color={t.primary} />
          <Text
            style={{
              color: t.primary,
              fontFamily: fonts.semibold,
              fontSize: 12,
            }}
          >
            Send now
          </Text>
        </Pressable>
      </View>
    )
  if (m.status === "queued")
    return (
      <Text
        style={{ color: t.muted, fontFamily: fonts.semibold, fontSize: 11 }}
      >
        {m.held ? "Queued" : "Waiting for a connection"}
      </Text>
    )
  if (m.status !== "failed") return null
  // Stopped after recording something: running it again is the person's
  // call (it could record twice), so it says it did not finish.
  const cut = m.error === "interrupted" || m.error === "reply_failed"
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={cut ? "Couldn't finish. Retry" : "Not sent. Retry"}
      onPress={() => retryAsk(m.id)}
      hitSlop={8}
    >
      <Text
        style={{ color: t.muted, fontFamily: fonts.semibold, fontSize: 11 }}
      >
        {cut ? "Couldn't finish" : "Not sent"} ·{" "}
        <Text style={{ color: t.primary, fontFamily: fonts.semibold }}>
          Retry
        </Text>
      </Text>
    </Pressable>
  )
}
