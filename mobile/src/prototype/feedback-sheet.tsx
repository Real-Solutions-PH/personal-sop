// The "Send feedback" sheet, opened from Settings or by shaking the phone
// anywhere, and the host that listens for the shake, retries queued
// reports and asks whether the day-7 survey is due. See beta-feedback.ts.

import { fitStore } from "@domain/fitness/store"
import { useConnectivity } from "@domain/lib/platform"
import { Accelerometer } from "expo-sensors"
import {
  Bug,
  Check,
  CloudOff,
  Lightbulb,
  type LucideIcon,
  MessageCircle,
} from "lucide-react-native"
import { useEffect, useRef, useState } from "react"
import { AppState, Image, Platform, View } from "react-native"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated"
import { toast } from "sonner-native"
import {
  betaFeedbackStore,
  checkSurvey,
  closeFeedback,
  type FeedbackKind,
  feedbackUi,
  flushFeedback,
  type Jolt,
  KINDS,
  openFeedback,
  type SendResult,
  SHAKE_COOLDOWN_MS,
  shakeStep,
  submitFeedback,
  TEXT_MAX,
} from "./beta-feedback"
import { Copy, Line } from "./native-kit"
import { Switch } from "./switch"
import { Chip } from "./task-editor"
import { useTheme } from "./theme"
import { Button, Field, Sheet } from "./ui"

const ICONS: Record<FeedbackKind, LucideIcon> = {
  bug: Bug,
  idea: Lightbulb,
  other: MessageCircle,
}

const PLACEHOLDER: Record<FeedbackKind, string> = {
  bug: "What happened, and what did you expect?",
  idea: "What would make Unfurl more useful for you?",
  other: "Anything you'd like us to know",
}

/** A capture of the whole screen, before the sheet covers it. Native only;
 * null where it cannot be taken (web, or the capture failed). */
async function captureThisScreen(): Promise<string | null> {
  if (Platform.OS === "web") return null
  try {
    const { captureScreen } =
      require("react-native-view-shot") as typeof import("react-native-view-shot")
    return await captureScreen({ format: "jpg", quality: 0.7 })
  } catch {
    return null
  }
}

/** Open the sheet over ``route``, with a capture of what is on screen. */
export async function openFeedbackHere(route: string | null) {
  if (feedbackUi.get().open) return
  openFeedback(route, await captureThisScreen())
}

function useShake(enabled: boolean, onShake: () => void) {
  const handler = useRef(onShake)
  handler.current = onShake
  useEffect(() => {
    if (!enabled || Platform.OS === "web") return
    let jolts: Jolt[] = []
    let quietUntil = 0
    let sub: { remove(): void } | null = null
    try {
      Accelerometer.setUpdateInterval(100)
      sub = Accelerometer.addListener((sample) => {
        const now = Date.now()
        if (now < quietUntil) return
        const next = shakeStep(jolts, sample, now)
        jolts = next.jolts
        if (next.shake) {
          quietUntil = now + SHAKE_COOLDOWN_MS
          handler.current()
        }
      })
    } catch {
      // No accelerometer: Settings still opens the sheet.
    }
    return () => sub?.remove()
  }, [enabled])
}

/** App-wide: shake to report, queued reports retried when the app comes
 * back or the link returns, and the day-7 survey check once per launch. */
export function FeedbackHost({ path }: { path: string }) {
  const shakeOff = betaFeedbackStore.use((s) => s.shakeOff)
  const online = useConnectivity()
  const where = useRef(path)
  where.current = path
  // A workout in progress shakes the phone all session (reps with it in a
  // pocket or a hand), so the shake rests until the workout ends. Settings
  // still opens the sheet.
  const lifting = fitStore.use((s) =>
    s.workouts.some((w) => w.id === s.activeId && w.status === "in_progress"),
  )
  useShake(!shakeOff && !lifting, () => void openFeedbackHere(where.current))
  useEffect(() => {
    if (online) void flushFeedback()
  }, [online])
  useEffect(() => {
    void checkSurvey()
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void flushFeedback()
    })
    return () => sub.remove()
  }, [])
  return <FeedbackSheet />
}

type Outcome = Exclude<SendResult, "refused"> | null

export function FeedbackSheet() {
  const t = useTheme()
  const { open, route, shot } = feedbackUi.use((s) => s)
  const [kind, setKind] = useState<FeedbackKind>("bug")
  const [text, setText] = useState("")
  const [attach, setAttach] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const [sending, setSending] = useState(false)
  const [outcome, setOutcome] = useState<Outcome>(null)
  // A fresh sheet each time it opens.
  useEffect(() => {
    if (!open) return
    setKind("bug")
    setText("")
    setAttach(false)
    setError(undefined)
    setSending(false)
    setOutcome(null)
  }, [open])
  // The outcome lands with a small pop (a plain fade under Reduce Motion),
  // shows for a moment, then the sheet goes.
  const reduced = useReducedMotion()
  const landed = useSharedValue(0)
  const pop = useAnimatedStyle(() => ({
    opacity: landed.value,
    transform: [{ scale: reduced ? 1 : 0.6 + landed.value * 0.4 }],
  }))
  useEffect(() => {
    if (!outcome) {
      landed.value = 0
      return
    }
    landed.value = reduced ? 1 : withSpring(1, { damping: 14, stiffness: 220 })
    const id = setTimeout(closeFeedback, outcome === "sent" ? 1400 : 2600)
    return () => clearTimeout(id)
  }, [outcome, reduced, landed])
  const send = async () => {
    if (sending || outcome) return
    if (!text.trim()) {
      setError("Write a few words first")
      return
    }
    setSending(true)
    const result = await submitFeedback({
      kind,
      text,
      route,
      screenshotUri: attach ? shot : null,
    })
    setSending(false)
    if (result === "refused") {
      toast.error("Couldn't send that. Try again in a moment.")
      return
    }
    setOutcome(result)
  }
  return (
    <Sheet
      title="Send feedback"
      open={open}
      onClose={closeFeedback}
      footer={
        outcome ? null : (
          <Button onPress={() => void send()} disabled={sending}>
            {sending ? "Sending…" : "Send"}
          </Button>
        )
      }
    >
      {outcome ? (
        <View
          accessibilityLiveRegion="polite"
          style={{ alignItems: "center", gap: 12, paddingVertical: 24 }}
        >
          <Animated.View
            style={[
              pop,
              {
                width: 56,
                height: 56,
                borderRadius: 28,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: outcome === "sent" ? t.good : t.soft,
              },
            ]}
          >
            {outcome === "sent" ? (
              <Check size={28} color={t.bg} />
            ) : (
              <CloudOff size={26} color={t.text} />
            )}
          </Animated.View>
          <Copy weight="semibold" style={{ textAlign: "center" }}>
            {outcome === "sent" ? "Sent. Thank you!" : "Saved on this phone"}
          </Copy>
          <Copy size={14} muted style={{ textAlign: "center" }}>
            {outcome === "sent"
              ? "We read every one of these."
              : "It sends by itself when you're back online."}
          </Copy>
        </View>
      ) : (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {KINDS.map((k) => (
              <Chip
                key={k.value}
                icon={ICONS[k.value]}
                label={k.label}
                selected={kind === k.value}
                onPress={() => setKind(k.value)}
              />
            ))}
          </View>
          <Field
            label="Your feedback"
            hideLabel
            value={text}
            onChangeText={(v) => {
              setText(v)
              if (error) setError(undefined)
            }}
            placeholder={PLACEHOLDER[kind]}
            multiline
            maxLength={TEXT_MAX}
            error={error}
            style={{ minHeight: 120 }}
          />
          {!!shot && (
            <Line style={{ gap: 12 }}>
              {attach && (
                <Image
                  source={{ uri: shot }}
                  accessibilityLabel="Screenshot of the screen you were on"
                  style={{
                    width: 44,
                    height: 80,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: t.line,
                  }}
                />
              )}
              <View style={{ flex: 1 }}>
                <Copy weight="medium">Attach a screenshot of this screen</Copy>
                <Copy size={12} muted>
                  What was on screen when you opened this
                </Copy>
              </View>
              <Switch
                compact
                accent="primary"
                label="Attach a screenshot of this screen"
                value={attach}
                onChange={setAttach}
              />
            </Line>
          )}
          <Copy size={12} muted>
            Your app version and the screen you were on are sent with it.
          </Copy>
        </View>
      )}
    </Sheet>
  )
}
