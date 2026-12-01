// The day-7 survey card at the top of Today: the Sean Ellis question ("How
// would you feel if you could no longer use Unfurl?") and "What would you
// use instead?". The server decides when it is due (a week after sign-up,
// never after an answer or two dismissals); see beta-feedback.ts.

import { Check, Heart, X } from "lucide-react-native"
import { useCallback, useEffect, useState } from "react"
import { Pressable, Text, View } from "react-native"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated"
import { toast } from "sonner-native"
import {
  ALTERNATIVE_MAX,
  answerSurvey,
  dismissSurvey,
  feedbackUi,
  PMF_OPTIONS,
  type PmfAnswer,
} from "./beta-feedback"
import { Copy, Frame, IconTap, Line } from "./native-kit"
import { fonts, useTheme } from "./theme"
import { Button, Field } from "./ui"

export function PmfSurveyCard() {
  const due = feedbackUi.use((s) => s.surveyDue)
  const [thanked, setThanked] = useState(false)
  const done = useCallback(() => setThanked(false), [])
  if (thanked) return <Thanks onDone={done} />
  if (!due) return null
  return <Ask onAnswered={() => setThanked(true)} />
}

function Ask({ onAnswered }: { onAnswered: () => void }) {
  const t = useTheme()
  const [answer, setAnswer] = useState<PmfAnswer | null>(null)
  const [instead, setInstead] = useState("")
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | undefined>()
  const send = async () => {
    if (sending) return
    if (!answer) {
      setError("Pick one of the three first")
      return
    }
    setSending(true)
    try {
      await answerSurvey(answer, instead)
      onAnswered()
    } catch {
      toast.error(
        "Couldn't send your answer. Check your connection and try again.",
      )
    } finally {
      setSending(false)
    }
  }
  return (
    <Frame testID="pmf-survey" style={{ padding: 16, gap: 12 }}>
      <Line style={{ gap: 8, alignItems: "flex-start" }}>
        <Heart size={16} color={t.primary} style={{ marginTop: 3 }} />
        <View style={{ flex: 1, gap: 2 }}>
          <Copy weight="semibold">
            How would you feel if you could no longer use Unfurl?
          </Copy>
          <Copy size={12} muted>
            One question after your first week. It shapes what we build next.
          </Copy>
        </View>
        <IconTap size={44} icon={X} label="Not now" onPress={dismissSurvey} />
      </Line>
      <View style={{ gap: 8 }} accessibilityRole="radiogroup">
        {PMF_OPTIONS.map((o) => {
          const on = answer === o.value
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              accessibilityLabel={o.label}
              onPress={() => {
                setAnswer(o.value)
                setError(undefined)
              }}
              style={{
                minHeight: 44,
                paddingHorizontal: 14,
                paddingVertical: 10,
                borderRadius: 14,
                borderWidth: on ? 2 : 1,
                borderColor: on ? t.text : t.line,
                backgroundColor: t.card,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
              }}
            >
              {on && <Check size={16} color={t.text} />}
              <Text
                style={{
                  flex: 1,
                  color: t.text,
                  fontFamily: fonts.medium,
                  fontSize: 15,
                  lineHeight: 21,
                }}
              >
                {o.label}
              </Text>
            </Pressable>
          )
        })}
        {!!error && (
          <Text accessibilityRole="alert" style={{ color: t.bad }}>
            {error}
          </Text>
        )}
      </View>
      <Field
        label="What would you use instead? (optional)"
        value={instead}
        onChangeText={setInstead}
        placeholder="An app, a notebook, nothing…"
        multiline
        maxLength={ALTERNATIVE_MAX}
      />
      <Button onPress={() => void send()} disabled={sending}>
        {sending ? "Sending…" : "Send answer"}
      </Button>
    </Frame>
  )
}

/** The answer landed: a short thank-you that pops in, then leaves. */
function Thanks({ onDone }: { onDone: () => void }) {
  const t = useTheme()
  const reduced = useReducedMotion()
  const shown = useSharedValue(0)
  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ scale: reduced ? 1 : 0.9 + shown.value * 0.1 }],
  }))
  useEffect(() => {
    shown.value = reduced ? 1 : withSpring(1, { damping: 14, stiffness: 220 })
    const id = setTimeout(onDone, 2400)
    return () => clearTimeout(id)
  }, [onDone, reduced, shown])
  return (
    <Animated.View style={style} accessibilityLiveRegion="polite">
      <Frame style={{ padding: 16 }}>
        <Line style={{ gap: 12 }}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: t.good,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Check size={20} color={t.bg} />
          </View>
          <View style={{ flex: 1 }}>
            <Copy weight="semibold">Thank you!</Copy>
            <Copy size={12} muted>
              Your answer is in. We won't ask again.
            </Copy>
          </View>
        </Line>
      </Frame>
    </Animated.View>
  )
}
