import { captureStore } from "@domain/capture/store"
import { dashStore } from "@domain/dash/store"
import { captureUi, closeCapture } from "@domain/lib/capture"
import { dayKey, dayOffset } from "@domain/lib/day"
import { useLocalSearchParams, usePathname } from "expo-router"
import {
  BarChart3,
  Brain,
  CalendarCheck2,
  Copy,
  Image as ImageIcon,
  Lightbulb,
  MessageSquarePlus,
  MessagesSquare,
  Pause,
  PenLine,
  Settings2,
  Target,
  Volume2,
} from "lucide-react-native"
import { memo, useEffect, useMemo, useState } from "react"
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from "react-native"
import Animated, {
  cancelAnimation,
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
import { toast } from "sonner-native"
import { liveMode } from "@/live/config"
import { stopSpeech, speaking as useSpeaking } from "@/live/speech"
import { jumpToLatest } from "../follow"
import { stopDictation } from "../live-dictation"
import { copyText } from "../media"
import { IconTap, Line } from "../native-kit"
import { go } from "../navigation"
import { chatPage } from "../notifications"
import { useOnScreen } from "../on-screen"
import { Exchange, ThreadComposer } from "../screens/capture-thread"
import { fonts, radius, space, useTheme } from "../theme"
import { useTourTarget } from "../tour/targets"
import { Screen } from "../ui"
import { wake } from "../wake-word"
import { AllowanceNote } from "./allowance-note"
import { AskStatus } from "./ask-status"
import { BlockView, TrackerCard } from "./blocks"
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
  currentThread,
  type Msg,
  newChat,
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
  const visible = useOnScreen()
  useEffect(() => {
    if (!visible) return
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
    return () => cancelAnimation(p)
  }, [p, visible])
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
const TimelineItem = memo(
  function TimelineItem({
    node,
    name,
  }: {
    node: ReturnType<typeof useTimeline>[number]["node"]
    name: string
  }) {
    const cap = captureStore.use((s) =>
      node.kind === "cap"
        ? s.captures.find((c) => c.id === node.id)
        : undefined,
    )
    if (node.kind === "cap") return cap ? <Exchange cap={cap} /> : null
    return node.m.role === "me" ? (
      <MyMessage m={node.m} />
    ) : (
      <SolMessage m={node.m} name={name} />
    )
  },
  (a, b) =>
    a.name === b.name &&
    (a.node.kind === "msg"
      ? b.node.kind === "msg" && a.node.m === b.node.m
      : b.node.kind === "cap" && a.node.id === b.node.id),
)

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
function Welcome({ name }: { name: string }) {
  const t = useTheme()
  const me = dashStore.use((s) => s.profile.name.split(" ")[0])
  const { reduced } = useArrive()
  // Measure the remaining space, including the effects of the keyboard,
  // attachments, allowance notice and any active trackers.
  const [height, setHeight] = useState(0)
  const compact = height < 410
  const showLabels = height >= 220
  const recentCount = height >= 460 ? 2 : height >= 350 ? 1 : 0
  return (
    <View
      testID="fern-welcome"
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
      style={{
        flex: 1,
        minHeight: 0,
        justifyContent: "center",
        alignItems: "center",
        gap: compact ? 12 : 20,
      }}
    >
      {height >= 300 && <Orb size={compact ? 48 : 64} state="arriving" />}
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{
          color: t.text,
          fontFamily: fonts.display,
          fontSize: compact ? 22 : 26,
          textAlign: "center",
          maxWidth: "100%",
        }}
      >
        {greeting()}, {me}. I'm {name}.
      </Text>
      {height >= 160 && (
        <View style={{ gap: space.sm, alignSelf: "stretch" }}>
          {[CAPABILITIES.slice(0, 3), CAPABILITIES.slice(3)].map((row, r) => (
            <View
              key={row[0].label}
              style={{ flexDirection: "row", gap: space.sm }}
            >
              {row.map((c, j) => (
                <Animated.View
                  key={c.label}
                  entering={(reduced
                    ? fadeIn()
                    : FadeInDown.duration(260)
                  ).delay(45 * (r * 3 + j))}
                  style={{ flex: 1 }}
                >
                  <Pressable
                    cssInterop={false}
                    accessibilityRole="button"
                    accessibilityLabel={c.label}
                    accessibilityHint={c.body}
                    onPress={() => send(c.prompt)}
                    style={({ pressed }) => ({
                      alignItems: "center",
                      justifyContent: "center",
                      height: showLabels ? 68 : 44,
                      gap: space.xs,
                      borderRadius: radius.card,
                      borderWidth: 1,
                      borderColor: t.line,
                      backgroundColor: pressed ? t.soft : t.card,
                    })}
                  >
                    <c.icon size={19} strokeWidth={2} color={t.primary} />
                    {showLabels && (
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        style={{
                          color: t.text,
                          fontFamily: fonts.semibold,
                          fontSize: 14,
                        }}
                      >
                        {c.label}
                      </Text>
                    )}
                  </Pressable>
                </Animated.View>
              ))}
            </View>
          ))}
        </View>
      )}
      {recentCount > 0 && <RecentChats limit={recentCount} />}
    </View>
  )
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
  const trackers = companionStore
    .use((s) => s.trackers)
    .filter((tr) => tr.metric !== "spend")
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
  const composer = useTourTarget("fern-composer", onPage)
  const threadId = companionStore.use(currentThread) ?? "new"
  const [initialThread] = useState(threadId)
  // Avoid mounting every historical chart and attachment when opening a chat.
  const [history, setHistory] = useState({ threadId, extra: 0 })
  const extra = history.threadId === threadId ? history.extra : 0
  const pageSize = 30
  const hidden = Math.max(0, settled.length - pageSize - extra)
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
  const [chats, setChats] = useState(false)
  let lastDay = ""
  return (
    <Screen
      key={threadId}
      root
      scrollToEnd
      scrollEnabled={timeline.length > 0}
      titleContent={
        (on || armed) && (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Orb size={30} active={on} />
            <Text
              numberOfLines={1}
              style={{
                flexShrink: 1,
                color: t.muted,
                fontFamily: fonts.body,
                fontSize: 12,
              }}
            >
              {on
                ? long
                  ? "still thinking…"
                  : "thinking…"
                : `Say “Hey ${name}” to talk`}
            </Text>
          </View>
        )
      }
      actions={
        <View style={{ flexDirection: "row" }}>
          <IconTap
            size={44}
            icon={MessageSquarePlus}
            label="New chat"
            color={t.text}
            onPress={() => {
              silenceChat()
              newChat()
            }}
          />
          <IconTap
            size={44}
            icon={MessagesSquare}
            label="Chats"
            color={t.text}
            onPress={() => setChats(true)}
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
        <View
          ref={composer}
          collapsable={false}
          style={{ backgroundColor: t.bg }}
        >
          <AllowanceNote name={name} />
          <ThreadComposer
            key={threadId}
            draftKey={threadId}
            hints={false}
            fernChat
            onText={(v, hint, photos) => send(v, hint, photos)}
            initialText={threadId === initialThread ? params.q : undefined}
            initialHint={threadId === initialThread ? params.hint : undefined}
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
      {hidden > 0 && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setHistory({ threadId, extra: extra + pageSize })}
          style={{
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text style={{ color: t.primary, fontFamily: fonts.semibold }}>
            Show earlier messages
          </Text>
        </Pressable>
      )}
      {timeline.length === 0 ? (
        <Welcome name={name} />
      ) : (
        settled.slice(hidden).map((x) => {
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
      <ChatsSheet open={chats} onClose={() => setChats(false)} />
    </Screen>
  )
}

/** Fern opens as its full chat page, never as a drawer (Kai, 2026-12-08:
 * "the chat page should be full screen once clicked"). Every
 * ``openCapture`` ("Hey Fern", a meal-photo or journal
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
