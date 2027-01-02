import * as A from "@domain/capture/actions"
import { resumeStuck } from "@domain/capture/engine"
import { captureStore, useOnline } from "@domain/capture/store"
import { closeCapture } from "@domain/lib/capture"
import { Maximize2 } from "lucide-react-native"
import { useEffect, useState } from "react"
import { AppState, View } from "react-native"
import { CompanionChat, FernPageOpener } from "../companion/chat"
import { Copy, IconTap, Line, Tap } from "../native-kit"
import { go } from "../navigation"
import { useAppForeground } from "../on-screen"
import { useTheme } from "../theme"
import { Sheet } from "../ui"
import { CaptureDetail, CaptureQueue, CaptureRow } from "./capture-history"
import { AiAvatar, Exchange, ThreadComposer } from "./capture-thread"

export function CaptureOverlay() {
  const online = useOnline()
  const processing = captureStore.use((s) =>
    s.captures.some((c) => c.status === "processing"),
  )
  useEffect(() => {
    if (!online) return
    const resume = () => {
      resumeStuck()
      A.processQueue()
    }
    if (AppState.currentState !== "background") resume()
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") resume()
    })
    return () => app.remove()
  }, [online])
  const foreground = useAppForeground()
  useEffect(() => {
    if (!online || !processing || !foreground) return
    const timer = setInterval(resumeStuck, 5000)
    return () => clearInterval(timer)
  }, [online, processing, foreground])
  return <FernPageOpener />
}
// ponytail: the old sheet-based session, kept for reference until the
// companion drawer is signed off.
export function CaptureSession({
  ctx,
}: {
  ctx: { hint?: string; mode?: string }
}) {
  const t = useTheme(),
    captures = captureStore.use((s) => s.captures),
    [session, setSession] = useState<string[]>([]),
    [prefill, setPrefill] = useState(
      ctx.hint && /\s/.test(ctx.hint) && ctx.hint.length > 12 ? ctx.hint : "",
    ),
    [revision, setRevision] = useState(0)
  const aliases: Record<string, string> = {
    tasks: "task",
    todo: "task",
    reminder: "task",
    meals: "meal",
    food: "meal",
    weight: "weigh-in",
    weighin: "weigh-in",
    workouts: "workout",
    gym: "workout",
    money: "expense",
    expenses: "expense",
    receipt: "expense",
  }
  const hint = ctx.hint ? (aliases[ctx.hint] ?? ctx.hint) : undefined,
    mine = captures.filter((c) => session.includes(c.id))
  const examples: Record<string, string[]> = {
    meal: ["2 eggs, pandesal and coffee", "adobo with 1 cup rice for lunch"],
    expense: [
      "180 lunch at jollibee gcash",
      "paid 1500",
      "moved 2k from GCash to BPI",
    ],
    task: [
      "remind me to pay rent on the 30th",
      "buy eggs, milk, rice",
      "done with the report",
    ],
    journal: ["long day but I showed up anyway"],
    "weigh-in": ["78.4"],
    workout: [
      "bench 60x5x3",
      "did legs: squat 3x5 100, rdl 3x8 80",
      "ran 5k in 32 min",
    ],
  }
  return (
    <Sheet title="Capture" open onClose={closeCapture}>
      <Line>
        <AiAvatar size={32} />
        <Copy size={12} muted style={{ flex: 1 }}>
          Log or ask anything — type, talk or snap
        </Copy>
        <IconTap
          icon={Maximize2}
          label="Open full thread"
          onPress={() => {
            closeCapture()
            go("/capture")
          }}
        />
      </Line>
      {mine.length ? (
        mine.map((c) => <Exchange key={c.id} cap={c} />)
      ) : (
        <>
          <Copy size={11} muted>
            TRY
          </Copy>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {(
              examples[hint ?? ""] ?? [
                "ran 5k 32 min, spent 250 on grab, remind me to pay rent on the 30th",
                "did my meditation",
                "how much did I spend on food this month?",
                "weighed 78.4",
              ]
            ).map((e) => (
              <Tap
                key={e}
                onPress={() => {
                  setPrefill(e)
                  setRevision((r) => r + 1)
                }}
                style={{
                  minHeight: 44,
                  borderRadius: 16,
                  backgroundColor: t.soft,
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                }}
              >
                <Copy size={14}>{e}</Copy>
              </Tap>
            ))}
          </View>
          <Line style={{ justifyContent: "space-between" }}>
            <Copy size={11} muted>
              RECENT
            </Copy>
            <Tap
              onPress={() => {
                closeCapture()
                go("/capture")
              }}
            >
              <Copy size={14} style={{ color: t.primary }}>
                Full thread
              </Copy>
            </Tap>
          </Line>
          {[...captures]
            .reverse()
            .slice(0, 5)
            .map((c) => (
              <CaptureRow key={c.id} cap={c} onNavigate={closeCapture} />
            ))}
        </>
      )}
      <ThreadComposer
        key={revision}
        initialHint={hint}
        initialText={prefill}
        initialMode={revision === 0 ? ctx.mode : undefined}
        onSent={(id) => setSession((s) => [...s, id])}
        onNavigate={closeCapture}
      />
    </Sheet>
  )
}

export { Reply } from "./capture-reply"
export { CaptureSettings } from "./capture-settings"
export { Journal } from "./journal"

export function CaptureThread({
  id,
  queue = false,
}: {
  id?: string
  queue?: boolean
}) {
  return id ? (
    <CaptureDetail id={id} />
  ) : queue ? (
    <CaptureQueue />
  ) : (
    <CompanionChat />
  )
}
