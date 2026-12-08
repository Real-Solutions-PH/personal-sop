import { captureStore } from "@domain/capture/store"
import * as D from "@domain/dash/hooks"
import { dashStore } from "@domain/dash/store"
import { captureUi, closeCapture } from "@domain/lib/capture"
import { dayKey, dayOffset } from "@domain/lib/day"
import { useLocalSearchParams, usePathname } from "expo-router"
import {
  BarChart3,
  Brain,
  CalendarCheck2,
  Clock,
  Copy,
  Image as ImageIcon,
  Lightbulb,
  MessagesSquare,
  Pause,
  PenLine,
  Settings2,
  Target,
  Volume2,
} from "lucide-react-native"
import { useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Image,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native"
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { toast } from "sonner-native"
import { liveMode } from "@/live/config"
import { stopSpeech, speaking as useSpeaking } from "@/live/speech"
import { jumpToLatest } from "../follow"
import { stopDictation } from "../live-dictation"
import { copyText } from "../media"
import { IconTap, Line } from "../native-kit"
import { go } from "../navigation"
import { chatPage } from "../notifications"
import { Exchange, ThreadComposer } from "../screens/capture-thread"
import { fonts, radius, space, useTheme } from "../theme"
import { Screen } from "../ui"
import { wake } from "../wake-word"
import { AllowanceNote } from "./allowance-note"
import { AskStatus } from "./ask-status"
import { BlockView, Chips, TrackerCard } from "./blocks"
import { ask } from "./brain"
import { ChatsSheet, RecentChats } from "./chats"
import { launchFern } from "./launch"
import { Orb } from "./orb"
import { DownReasons, ThumbButtons } from "./reply-feedback"
import {
  answering,
  chatCaptures,
  chatForDrawer,
  chatMessages,
  companionStore,
  type Msg,
  openChat,
  thinking,
  workingHere,
} from "./store"

const greeting = () => {
  const h = new Date().getHours()
  return h < 12 ? "Morning" : h < 18 ? "Afternoon" : "Evening"
}

/** Fern is at work: thinking before a reply, or still writing one. */
function useWorking() {
  const here = companionStore.use(workingHere)
  const on = thinking((s) => s.on) && here
  const writing = answering((s) => s.id !== null)
  return on || writing
}
// Reanimated skips every animation while iOS Reduce Motion is on, which
// left the chat with no motion at all. Under it, rows still fade in (no
// rise) and the dots still pulse: fades are not motion the setting asks
// to remove.
const never = ReduceMotion.Never
const fadeIn = (ms = 200) => FadeIn.duration(ms).reduceMotion(never)
/** How a new row arrives: rising a little, or only fading in under
 * Reduce Motion. */
function useArrive() {
  const reduced = useReducedMotion()
  return {
    reduced,
    rise: (ms = 220) => (reduced ? fadeIn(ms) : FadeInDown.duration(ms)),
  }
}
/** Three soft dots after the line saying what Fern is doing, pulsing in
 * turn (opacity only, so also under Reduce Motion). */
function ThinkDots() {
  const t = useTheme()
  const p = useSharedValue(0)
  useEffect(() => {
    p.value = withRepeat(
      withTiming(1, {
        duration: 1200,
        easing: Easing.linear,
        reduceMotion: never,
      }),
      -1,
      false,
      undefined,
      never,
    )
  }, [p])
  return (
    <View style={{ flexDirection: "row", gap: 3, marginLeft: 4 }}>
      {[0, 1, 2].map((i) => (
        <Dot key={i} p={p} i={i} color={t.muted} />
      ))}
    </View>
  )
}
function Dot({
  p,
  i,
  color,
}: {
  p: { value: number }
  i: number
  color: string
}) {
  const style = useAnimatedStyle(() => ({
    opacity:
      0.3 + 0.7 * (0.5 + 0.5 * Math.sin(2 * Math.PI * (p.value - i / 3))),
  }))
  return (
    <Animated.View
      style={[
        { width: 4, height: 4, borderRadius: 2, backgroundColor: color },
        style,
      ]}
    />
  )
}
function ThinkLine({ children }: { children: string }) {
  const t = useTheme()
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ flexDirection: "row", alignItems: "center" }}
    >
      {/* A new stage fades in where the last one was. */}
      <Animated.Text
        key={children}
        entering={fadeIn()}
        style={{ color: t.muted, fontFamily: fonts.body, fontSize: 15 }}
      >
        {children}
      </Animated.Text>
      <ThinkDots />
    </View>
  )
}
/** What Fern is doing before a reply has words, named, so the wait is never
 * a bare "Thinking": the message is read (the first model call), then, once
 * a step ran or the thinking ended, the answer is put together. Live
 * thinking and a running step show their own progress, so then nothing. */
const READING = "Reading your message"
const COMPOSING = "Putting it together"
function stageOf(blocks: Msg["blocks"]): string | null {
  const all = blocks ?? []
  const live = all.some((b) => b.t === "thinking" && !b.done)
  const running = all.some(
    (b) => b.t === "steps" && b.items.some((s) => s.running),
  )
  if (live || running) return null
  const progressed = all.some((b) => b.t === "thinking" || b.t === "steps")
  return progressed ? COMPOSING : READING
}
export function SolMessage({ m, name }: { m: Msg; name: string }) {
  const t = useTheme()
  // While a reply streams, the model's line breaks between tool calls arrive
  // before any words; blank lines must not open a gap above the steps.
  const text = m.text?.trim() ?? ""
  // Until the reply ends its orb keeps working, as the design's thinking
  // state: quick breath, brighter glow, the frond swaying.
  const writing = answering((s) => s.id === m.id)
  // The model's thinking comes before what it answered, as it happened.
  const thought = m.blocks?.filter((b) => b.t === "thinking") ?? []
  const rest = m.blocks?.filter((b) => b.t !== "thinking") ?? []
  const stage = stageOf(m.blocks)
  const { reduced } = useArrive()
  return (
    <Animated.View
      entering={reduced ? fadeIn() : FadeInDown.springify().damping(18)}
      style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}
    >
      <View style={{ marginTop: 2 }}>
        <Orb size={26} active={writing} />
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <Text
          style={{ color: t.muted, fontFamily: fonts.semibold, fontSize: 11 }}
        >
          {name}
        </Text>
        {thought.map((b, i) => (
          <BlockView key={`thought-${i}`} block={b} />
        ))}
        {!!text && (
          <Text
            style={{
              color: t.text,
              fontFamily: fonts.body,
              fontSize: 15,
              lineHeight: 21,
            }}
          >
            {text}
          </Text>
        )}
        {rest.map((b, i) => (
          <BlockView key={i} block={b} live={writing} />
        ))}
        {writing && !text && stage && <ThinkLine>{stage}</ThinkLine>}
        {!!text && !writing && <ReplyActions id={m.id} text={text} />}
        {!!text && !writing && <DownReasons id={m.id} />}
      </View>
    </Animated.View>
  )
}
/** Under a reply: read it aloud (play / pause), copy it, and rate it. */
function ReplyActions({ id, text }: { id: string; text: string }) {
  const t = useTheme()
  const now = useSpeaking((s) => (s.id === id ? s.state : "idle"))
  const toggle = () => {
    const sp = require("@/live/speech") as typeof import("@/live/speech")
    const { http } = require("@/live/auth") as typeof import("@/live/auth")
    sp.toggleSpeech(id, { http }).catch((e: unknown) =>
      toast.error(
        e instanceof sp.SpeechError && e.code === "unavailable"
          ? "Read aloud isn't set up on the server yet."
          : "Couldn't read that aloud. Try again.",
      ),
    )
  }
  return (
    <Line style={{ gap: 4, marginLeft: -8 }}>
      {liveMode &&
        (now === "loading" ? (
          <View
            accessibilityLabel="Preparing audio"
            style={{
              width: 36,
              height: 36,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ActivityIndicator size="small" color={t.muted} />
          </View>
        ) : (
          <IconTap
            size={36}
            icon={now === "playing" ? Pause : Volume2}
            label={now === "playing" ? "Pause reading" : "Read aloud"}
            color={now === "idle" ? t.muted : t.primary}
            onPress={toggle}
          />
        ))}
      <IconTap
        size={36}
        icon={Copy}
        label="Copy reply"
        color={t.muted}
        onPress={() => void copyText(text)}
      />
      <ThumbButtons id={id} />
    </Line>
  )
}
function MyMessage({ m }: { m: Msg }) {
  const t = useTheme()
  const photos = m.blocks?.find((b) => b.t === "photos")
  const shots =
    photos && photos.t === "photos"
      ? (photos.urls ?? photos.media ?? []).map((u, i) => ({
          url: photos.urls?.[i] ?? null,
          media: photos.media?.[i],
          key: `${i}-${u ?? ""}`,
        }))
      : []
  const { rise } = useArrive()
  return (
    <Animated.View entering={rise()} style={{ alignItems: "flex-end", gap: 6 }}>
      {shots.length > 0 && (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            justifyContent: "flex-end",
            gap: 6,
            maxWidth: "85%",
          }}
        >
          {shots.map((p) => (
            <SentPhoto key={p.key} url={p.url} media={p.media} />
          ))}
        </View>
      )}
      {!!m.text && (
        <View
          style={{
            maxWidth: "85%",
            backgroundColor: t.primary,
            borderRadius: 18,
            borderBottomRightRadius: 6,
            paddingHorizontal: 14,
            paddingVertical: 9,
          }}
        >
          <Text
            style={{
              color: t.onPrimary,
              fontFamily: fonts.body,
              fontSize: 15,
              lineHeight: 20,
            }}
          >
            {m.text}
          </Text>
        </View>
      )}
      <AskStatus m={m} />
    </Animated.View>
  )
}
/** A photo sent with a message. Messages read back through sync carry
 * only the photo's id, so its link is fetched when it is shown. */
function SentPhoto({ url, media }: { url: string | null; media?: string }) {
  const t = useTheme()
  const [src, setSrc] = useState(url)
  useEffect(() => {
    if (src || !media || !liveMode) return
    const { http } = require("@/live/auth") as typeof import("@/live/auth")
    http
      .request<{ url?: string | null }>("GET", `/media/${media}`)
      .then((r) => r.url && setSrc(r.url))
      .catch(() => {})
  }, [src, media])
  return (
    <View
      style={{
        width: 96,
        height: 96,
        borderRadius: 14,
        overflow: "hidden",
        backgroundColor: t.soft,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {src ? (
        <Image
          source={{ uri: src }}
          accessibilityLabel="Sent photo"
          style={{ width: "100%", height: "100%" }}
        />
      ) : (
        <ImageIcon size={22} color={t.muted} />
      )}
    </View>
  )
}
/** Sending a message shows it, wherever the reader had scrolled. */
function send(...args: Parameters<typeof ask>) {
  jumpToLatest()
  return ask(...args)
}
/** A row of the full chat page: with the page's 12 pt gap, 18 pt between
 * messages, as before they became the page's own rows. */
const ROW = { paddingTop: 6 }
function Thinking({ name }: { name: string }) {
  const t = useTheme()
  const on = thinking((s) => s.on)
  // A reply being written for another chat shows there, not here.
  const here = companionStore.use(workingHere)
  if (!on || !here) return null
  // Laid out as the reply it turns into: the working orb, the name, and a
  // line saying what Fern is doing.
  return (
    <Animated.View
      entering={fadeIn(250)}
      style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}
    >
      <View style={{ marginTop: 2 }}>
        <Orb size={26} active />
      </View>
      <View style={{ flex: 1, gap: 8 }}>
        <Text
          style={{ color: t.muted, fontFamily: fonts.semibold, fontSize: 11 }}
        >
          {name}
        </Text>
        <ThinkLine>{READING}</ThinkLine>
      </View>
    </Animated.View>
  )
}

/** Companion messages and captures interleaved by time. */
function useTimeline() {
  // The chat on screen, with the entries logged from it; entries logged
  // outside chat show in the most recent chat only, from when it began.
  const store = companionStore.use((s) => s)
  const messages = useMemo(() => chatMessages(store), [store])
  const allCaptures = captureStore.use((s) => s.captures)
  const captures = useMemo(
    () => chatCaptures(store, allCaptures),
    [store, allCaptures],
  )
  return useMemo(() => {
    const items: {
      at: number
      key: string
      node: { kind: "msg"; m: Msg } | { kind: "cap"; id: string }
    }[] = [
      ...messages.map((m) => ({
        at: m.at,
        key: m.id,
        node: { kind: "msg" as const, m },
      })),
      ...captures
        // Fern's own writes show as steps in its reply (ADR-0015).
        .filter((c) => c.source !== "chat")
        .map((c) => ({
          at: new Date(c.at).getTime(),
          key: c.id,
          node: { kind: "cap" as const, id: c.id },
        })),
    ]
    return items.sort((a, b) => a.at - b.at)
  }, [messages, captures])
}
type TimelineEntry = ReturnType<typeof useTimeline>[number]
/** Questions waiting to be sent (behind the reply being written, or for a
 * connection) come after everything else, in the order they were typed:
 * after the reply and Fern's "Thinking" line, never above them. */
function splitWaiting(timeline: TimelineEntry[]) {
  const waiting = (x: TimelineEntry) =>
    x.node.kind === "msg" && x.node.m.status === "queued"
  return [timeline.filter((x) => !waiting(x)), timeline.filter(waiting)]
}
function TimelineItem({
  node,
  name,
}: {
  node: ReturnType<typeof useTimeline>[number]["node"]
  name: string
}) {
  const cap = captureStore.use((s) =>
    node.kind === "cap" ? s.captures.find((c) => c.id === node.id) : undefined,
  )
  if (node.kind === "cap") return cap ? <Exchange cap={cap} /> : null
  return node.m.role === "me" ? (
    <MyMessage m={node.m} />
  ) : (
    <SolMessage m={node.m} name={name} />
  )
}

const CAPABILITIES = [
  {
    icon: PenLine,
    label: "Capture",
    body: "Log meals, money, workouts — in plain words",
    prompt: "ran 5k in 30 min and spent 250 on lunch",
  },
  {
    icon: Lightbulb,
    label: "Insights",
    body: "Patterns from your past records",
    prompt: "How am I doing?",
  },
  {
    icon: BarChart3,
    label: "Charts",
    body: "Visualize anything you track",
    prompt: "Show my spending this month",
  },
  {
    icon: Brain,
    label: "Coach",
    body: "Honest feedback and a next step",
    prompt: "Coach me",
  },
  {
    icon: Target,
    label: "Track",
    body: "Keep an eye on what matters",
    prompt: "Track spending under 1500 a day",
  },
  {
    icon: CalendarCheck2,
    label: "Plan",
    body: "Turn today into a short list",
    prompt: "Plan my day",
  },
]
function Welcome({
  name,
  compact = false,
}: {
  name: string
  compact?: boolean
}) {
  const t = useTheme()
  const me = dashStore.use((s) => s.profile.name.split(" ")[0])
  const ring = D.useTodayRing()
  const left = Math.max(0, ring.due - ring.done)
  const { reduced } = useArrive()
  return (
    <View
      style={{
        gap: 14,
        alignItems: compact ? "stretch" : "center",
        paddingTop: compact ? 0 : 16,
      }}
    >
      {!compact && <Orb size={72} state="arriving" />}
      <Text
        style={{
          color: t.text,
          fontFamily: fonts.display,
          fontSize: compact ? 22 : 28,
          textAlign: compact ? "left" : "center",
        }}
      >
        {greeting()}, {me}. I'm {name}.
      </Text>
      <Text
        style={{
          color: t.muted,
          fontFamily: fonts.body,
          fontSize: 14,
          lineHeight: 20,
          textAlign: compact ? "left" : "center",
          maxWidth: 340,
        }}
      >
        {left
          ? `${left} thing${left === 1 ? "" : "s"} left today. Tell me what happened or ask me anything; I keep track of your habits, money and training.`
          : "Today's plan is done. Steady work. Want a recap, or a look at tomorrow?"}
      </Text>
      {/* Cards go in rows of two; each row stretches both cards to the
          taller one, so a row never has a short card beside a long one.
          The brand's FernHome: flat cards on a hairline, icons in Fern's
          primary green. */}
      <View style={{ gap: space.sm, alignSelf: "stretch" }}>
        {pairs(CAPABILITIES).map((row, r) => (
          <View
            key={row[0].label}
            style={{
              flexDirection: "row",
              gap: space.sm,
              alignItems: "stretch",
            }}
          >
            {row.map((c, j) => (
              <Animated.View
                key={c.label}
                entering={(reduced ? fadeIn() : FadeInDown.duration(260)).delay(
                  60 * (r * 2 + j),
                )}
                style={{ flex: 1 }}
              >
                <Pressable
                  cssInterop={false}
                  accessibilityRole="button"
                  accessibilityLabel={`${c.label}. ${c.body}`}
                  onPress={() => ask(c.prompt)}
                  style={({ pressed }) => ({
                    flex: 1,
                    padding: space.md,
                    gap: space.xs,
                    borderRadius: radius.card,
                    borderWidth: 1,
                    borderColor: t.line,
                    backgroundColor: pressed ? t.soft : t.card,
                    minHeight: 92,
                    transform: [{ scale: pressed ? 0.98 : 1 }],
                  })}
                >
                  <c.icon size={18} strokeWidth={2} color={t.primary} />
                  <Text
                    style={{
                      color: t.text,
                      fontFamily: fonts.semibold,
                      fontSize: 14,
                      lineHeight: 20,
                    }}
                  >
                    {c.label}
                  </Text>
                  <Text
                    style={{
                      color: t.muted,
                      fontFamily: fonts.body,
                      fontSize: 12,
                      lineHeight: 16,
                    }}
                  >
                    {c.body}
                  </Text>
                </Pressable>
              </Animated.View>
            ))}
            {row.length === 1 && <View style={{ flex: 1 }} />}
          </View>
        ))}
      </View>
      <RecentChats />
    </View>
  )
}

function pairs<T>(xs: readonly T[]): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += 2) out.push(xs.slice(i, i + 2))
  return out
}

function DaySeparator({ day }: { day: string }) {
  const t = useTheme()
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <View style={{ height: 1, flex: 1, backgroundColor: t.line }} />
      <Text style={{ color: t.muted, fontFamily: fonts.body, fontSize: 11 }}>
        {day === dayKey()
          ? "Today"
          : day === dayOffset(-1)
            ? "Yesterday"
            : new Date(`${day}T12:00:00`).toLocaleDateString("en-PH", {
                month: "short",
                day: "numeric",
              })}
      </Text>
      <View style={{ height: 1, flex: 1, backgroundColor: t.line }} />
    </View>
  )
}

/** The full companion chat page. */
/** Stop Fern's voice and the live mic (the chat is closing). */
function silenceChat() {
  stopSpeech()
  stopDictation()
}

export function CompanionChat() {
  const t = useTheme()
  const long = thinking((x) => !!x.long)
  // Leaving the full chat page silences it, like closing the drawer.
  useEffect(() => () => silenceChat(), [])
  const name = companionStore.use((s) => s.name)
  const trackers = companionStore.use((s) => s.trackers)
  const timeline = useTimeline()
  const [settled, waiting] = useMemo(() => splitWaiting(timeline), [timeline])
  const params = useLocalSearchParams<{
    q?: string
    hint?: string
    thread?: string
    launch?: string
    at?: string
  }>()
  const on = useWorking()
  const onPage = usePathname() === "/capture"
  // Opened on one chat (the tap on Fern's "replied" push): show it. A chat
  // this phone has not pulled yet shows once the sync brings it.
  useEffect(() => {
    if (params.thread) openChat(params.thread)
  }, [params.thread])
  // Opened from a widget's Fern button: start dictating, the camera or the
  // keyboard (companion/launch.ts).
  useEffect(() => {
    launchFern(params.launch, params.at)
  }, [params.launch, params.at])
  // While this page is on screen, Fern's reply to its chat shows no banner.
  useEffect(() => {
    chatPage.setState({ on: onPage })
    return () => chatPage.setState({ on: false })
  }, [onPage])
  const drawerOpen = captureUi.use((s) => s.open)
  const armed = wake((s) => s.armed)
  const inset = useSafeAreaInsets()
  const keyboardUp = useKeyboardUp()
  const [chats, setChats] = useState(false)
  let lastDay = ""
  return (
    <Screen
      title={name}
      scrollToEnd
      titleContent={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Orb size={34} active={on} />
          <View>
            <Text
              style={{
                color: t.text,
                fontFamily: fonts.displayMedium,
                fontSize: 20,
                lineHeight: 24,
              }}
            >
              {name}
            </Text>
            <Text
              style={{ color: t.muted, fontFamily: fonts.body, fontSize: 12 }}
            >
              {on
                ? long
                  ? "still thinking…"
                  : "thinking…"
                : armed
                  ? `Say “Hey ${name}” to talk`
                  : "Your life companion"}
            </Text>
          </View>
        </View>
      }
      actions={
        <View style={{ flexDirection: "row" }}>
          <IconTap
            size={44}
            icon={MessagesSquare}
            label="Chats"
            color={t.text}
            onPress={() => setChats(true)}
          />
          <IconTap
            size={44}
            icon={Clock}
            label="Capture history"
            color={t.text}
            onPress={() => go("/capture/history")}
          />
          <IconTap
            size={44}
            icon={Settings2}
            label="Companion settings"
            color={t.text}
            onPress={() => go("/capture/settings")}
          />
        </View>
      }
      footer={
        // The page hides the tab bar, so the composer clears the home
        // indicator itself; over the keyboard it needs no extra room.
        <View
          style={{
            backgroundColor: t.bg,
            paddingBottom: keyboardUp ? 0 : Math.max(0, inset.bottom - 12),
          }}
        >
          <AllowanceNote name={name} />
          <ThreadComposer
            onText={(v, hint, photos) => send(v, hint, photos)}
            initialText={params.q ?? ""}
            initialHint={params.hint}
            placeholder={`Message ${name}…`}
            wakeTarget={onPage && !drawerOpen}
          />
        </View>
      }
    >
      {trackers.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8 }}
          style={{ marginHorizontal: -16, paddingHorizontal: 16, flexGrow: 0 }}
        >
          {trackers.map((tr) => (
            <View key={tr.id} style={{ width: 250 }}>
              <TrackerCard id={tr.id} compact />
            </View>
          ))}
        </ScrollView>
      )}
      {/* One row per child of the page's scroll content, so a row growing
          above what the reader sees keeps their place
          (maintainVisibleContentPosition anchors children). */}
      {timeline.length === 0 ? (
        <View style={ROW}>
          <Welcome name={name} />
        </View>
      ) : (
        settled.map((x) => {
          const day = dayKey(new Date(x.at))
          const sep = day !== lastDay
          lastDay = day
          return (
            <View key={x.key} style={[ROW, { gap: 18 }]}>
              {sep && <DaySeparator day={day} />}
              <TimelineItem node={x.node} name={name} />
            </View>
          )
        })
      )}
      <Thinking name={name} />
      {waiting.map((x) => (
        <View key={x.key} style={ROW}>
          <TimelineItem node={x.node} name={name} />
        </View>
      ))}
      {timeline.length > 0 && !on && (
        <View style={ROW}>
          <Chips prompts={["How am I doing?", "Coach me", "Plan my day"]} />
        </View>
      )}
      <ChatsSheet open={chats} onClose={() => setChats(false)} />
    </Screen>
  )
}

/** Whether the on-screen keyboard is up (iOS says so as it starts moving,
 * Android once it has shown). */
function useKeyboardUp() {
  const [up, setUp] = useState(false)
  useEffect(() => {
    const ios = Platform.OS === "ios"
    const show = Keyboard.addListener(
      ios ? "keyboardWillShow" : "keyboardDidShow",
      () => setUp(true),
    )
    const hide = Keyboard.addListener(
      ios ? "keyboardWillHide" : "keyboardDidHide",
      () => setUp(false),
    )
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return up
}

/** Fern opens as its full chat page, never as a drawer (Kai, 2026-12-08:
 * "the chat page should be full screen once clicked"). Every
 * ``openCapture`` (the Fern tab, "Hey Fern", a meal-photo or journal
 * button) lands here: a fresh chat (or the one still being answered), with
 * the dictation, camera or keyboard it asked for. */
export function FernPageOpener() {
  const open = captureUi.use((s) => s.open)
  const ctx = captureUi.use((s) => s.ctx)
  useEffect(() => {
    if (!open) return
    closeCapture()
    chatForDrawer()
    const launch =
      ctx.mode === "voice"
        ? "dictate"
        : ctx.mode === "photo"
          ? "camera"
          : ctx.mode === "text"
            ? "chat"
            : undefined
    const q = new URLSearchParams()
    if (launch) {
      q.set("launch", launch)
      q.set("at", String(Date.now()))
    }
    if (ctx.hint) q.set("hint", ctx.hint)
    const qs = q.toString()
    go(qs ? `/capture?${qs}` : "/capture")
  }, [open, ctx])
  return null
}
