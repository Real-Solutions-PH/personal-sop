import type { ModuleKey } from "@domain/contract"
import { AREA, MODULE_KEYS, orderModules } from "@domain/dash/data"
import { fmtGoal, useGoals, useLifeScore } from "@domain/dash/hooks"
import {
  dashStore,
  resetWeights,
  saveProfileEdits,
  setEnabled,
  setEveningStart,
  setProfilePhoto,
  setPush,
  setTargetThreshold,
  setWeight,
} from "@domain/dash/store"
import { privacyStore, togglePrivacy } from "@domain/lib/privacy"
import { uid } from "@domain/lib/store"
import {
  BookOpen,
  CalendarDays,
  Camera,
  ChevronRight,
  CloudSun,
  Dumbbell,
  LayoutList,
  ListChecks,
  type LucideIcon,
  MessageSquareText,
  Minus,
  Plus,
  Repeat2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Timer,
  Trash2,
  Users,
  Utensils,
  Vibrate,
  Wallet,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import { Platform, ScrollView, Text, TextInput, View } from "react-native"
import { liveMode } from "@/live/config"
import { SavedMark, useAutosave } from "../autosave"
import { betaFeedbackStore, setShakeOff } from "../beta-feedback"
import { companionStore } from "../companion/store"
import { EXTRAS, type Extra, extrasStore, setShown } from "../extras"
import { openFeedbackHere } from "../feedback-sheet"
import { pickAvatar } from "../media"
import {
  border,
  Copy,
  Frame,
  IconTap,
  Line,
  LinkRow,
  SectionHeading,
  Segmented,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import {
  clampNudgeTime,
  fallbackUsual,
  NUDGE_MODES,
  type NudgeMode,
  nudgeStore,
  refreshNudge,
} from "../nudge-settings"
import { ProfileAvatar } from "../profile-avatar"
import { enableReminders } from "../reminders"
import { enableScreenTime } from "../screen-sync"
import { screenTimeAvailable } from "../screen-time"
import { checkUsername, usernameError } from "../session"
import { Switch } from "../switch"
import { appearanceStore, fonts, useTheme } from "../theme"
import { TimeInput } from "../time-input"
import { Button, confirm, Screen, Sheet } from "../ui"

const modules = {
  habits: {
    icon: Repeat2,
    color: "hab",
    links: [
      ["Habits", "/habits/manage"],
      ["Routines", "/habits/routines"],
      ["Habit settings", "/habits/settings"],
    ],
  },
  tasks: {
    icon: ListChecks,
    color: "tsk",
    links: [
      ["Lists", "/tasks/lists"],
      ["Task settings", "/tasks/settings"],
    ],
  },
  fitness: {
    icon: Dumbbell,
    color: "fit",
    links: [
      ["Exercises", "/fitness/exercises"],
      ["Fitness settings", "/fitness/settings"],
    ],
  },
  nutrition: {
    icon: Utensils,
    color: "nut",
    links: [
      ["Macro targets", "/nutrition/targets"],
      ["Food library", "/nutrition/foods"],
    ],
  },
  focus: {
    icon: Timer,
    color: "foc",
    links: [
      ["Focus timer", "/focus"],
      ["Focus settings", "/focus/settings"],
    ],
  },
  screen: {
    icon: Smartphone,
    color: "scr",
    links: [["Screen time settings", "/screen"]],
  },
  finance: {
    icon: Wallet,
    color: "fin",
    links: [
      ["Accounts", "/finance/accounts"],
      ["Categories", "/finance/categories"],
      ["Budgets", "/finance/budgets"],
      ["Finance settings", "/finance/settings"],
    ],
  },
} as const
type HandleCheck = "idle" | "checking" | "available" | "taken" | "unknown"
/** Whether a new handle is free (debounced); the current one is not asked. */
function useHandleCheck(handle: string, current: string): HandleCheck {
  const [state, setState] = useState<HandleCheck>("idle")
  useEffect(() => {
    if (handle === current || usernameError(handle)) {
      setState("idle")
      return
    }
    let live = true
    setState("checking")
    const id = setTimeout(async () => {
      const result = await checkUsername(handle)
      if (live) setState(result)
    }, 400)
    return () => {
      live = false
      clearTimeout(id)
    }
  }, [handle, current])
  return state
}
/** The photo sheet's change: shown at once, then saved on the server in
 * live mode (which reports a failure). */
function changePhoto(next: string | undefined, previous: string | undefined) {
  setProfilePhoto(next)
  if (liveMode) {
    const live =
      require("@/live/profile-photo") as typeof import("@/live/profile-photo")
    void live.syncProfilePhoto(next, { previous })
  }
}
const bare = (handle: string) => handle.replace(/^@/, "")
export function Profile() {
  const t = useTheme(),
    p = dashStore.use((s) => s.profile),
    goals = useGoals().filter((g) => g.goal.status === "active")
  const [name, setName] = useState(p.name),
    [handle, setHandle] = useState(bare(p.handle)),
    [ids, setIds] = useState(p.identities),
    [photo, setPhoto] = useState(false)
  const current = bare(p.handle)
  const availability = useHandleCheck(handle, current)
  const handleError =
    handle === current ? undefined : (usernameError(handle) ?? undefined)
  const nameError = name.trim().length < 2 ? "Enter your name" : undefined
  const draft = {
    name: name.trim(),
    handle: handle ? `@${handle}` : p.handle,
    identities: ids.filter((i) => i.text.trim()).slice(0, 3),
  }
  // Saves as you type (one store write per pause: each one persists the
  // whole dash store); a bad name or handle is held back and said why.
  const saved = useAutosave(
    draft,
    (next) => {
      const changed =
        next.name !== p.name ||
        next.handle !== p.handle ||
        JSON.stringify(next.identities) !== JSON.stringify(p.identities)
      if (changed) saveProfileEdits(next)
    },
    {
      invalid:
        nameError ??
        handleError ??
        (availability === "taken"
          ? "Handle taken"
          : availability === "checking"
            ? "Checking handle…"
            : undefined),
    },
  )
  const input = {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.line,
    backgroundColor: t.card,
    paddingHorizontal: 12,
    fontFamily: fonts.body,
    fontSize: 14,
    color: t.text,
  }
  return (
    <Screen title="Edit profile" actions={<SavedMark state={saved} />}>
      <View style={{ alignItems: "center", paddingVertical: 8 }}>
        <Tap label="Change profile photo" onPress={() => setPhoto(true)}>
          <ProfileAvatar size={88} />
          <View
            style={{
              position: "absolute",
              right: 0,
              bottom: 0,
              backgroundColor: t.primary,
              borderRadius: 16,
              padding: 6,
            }}
          >
            <Camera size={16} color={t.onPrimary} />
          </View>
        </Tap>
      </View>
      <View style={{ gap: 4 }}>
        <Copy size={12} muted>
          Name
        </Copy>
        <TextInput
          accessibilityLabel="Name"
          value={name}
          onChangeText={setName}
          style={input}
        />
        {nameError && (
          <Copy size={12} style={{ color: t.bad }}>
            {nameError}
          </Copy>
        )}
      </View>
      <View style={{ gap: 4 }}>
        <Copy size={12} muted>
          Handle (off on share cards unless you turn it on)
        </Copy>
        <View
          style={{
            ...input,
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 0,
          }}
        >
          <Text
            style={{
              paddingLeft: 12,
              fontFamily: fonts.body,
              fontSize: 14,
              color: t.muted,
            }}
          >
            @
          </Text>
          <TextInput
            accessibilityLabel="Handle"
            value={handle}
            onChangeText={(v) => setHandle(v.toLowerCase().replace(/\s+/g, ""))}
            style={{
              flex: 1,
              height: "100%",
              paddingRight: 12,
              fontFamily: fonts.body,
              fontSize: 14,
              color: t.text,
            }}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
        {handleError ? (
          <Copy size={12} style={{ color: t.bad }}>
            {handleError}
          </Copy>
        ) : availability === "taken" ? (
          <Copy size={12} style={{ color: t.bad }}>
            @{handle} is already taken
          </Copy>
        ) : availability === "checking" ? (
          <Copy size={12} muted>
            Checking @{handle}…
          </Copy>
        ) : availability === "available" ? (
          <Copy size={12} style={{ color: t.good }}>
            @{handle} is available
          </Copy>
        ) : null}
      </View>
      <View>
        <SectionHeading>Identity statements · {ids.length}/3</SectionHeading>
        <View style={{ gap: 12 }}>
          {ids.map((i, n) => (
            <Frame key={i.id} style={{ padding: 12, gap: 8 }}>
              <Line style={{ gap: 8 }}>
                <TextInput
                  accessibilityLabel={`Identity statement ${n + 1}`}
                  placeholder="I'm someone who…"
                  placeholderTextColor={t.muted}
                  value={i.text}
                  onChangeText={(text) =>
                    setIds((l) =>
                      l.map((x) => (x.id === i.id ? { ...x, text } : x)),
                    )
                  }
                  style={{ ...input, height: 40, flex: 1 }}
                />
                <IconTap
                  icon={Trash2}
                  label={`Remove statement ${n + 1}`}
                  color={t.bad}
                  size={40}
                  onPress={() => setIds((l) => l.filter((x) => x.id !== i.id))}
                />
              </Line>
              <Copy size={12} muted>
                Linked goal (optional)
              </Copy>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6 }}
              >
                {[
                  { id: "", label: "None" },
                  ...goals.map((g) => ({
                    id: g.goal.id,
                    label: `${g.goal.label} ${fmtGoal(g.goal)}`,
                  })),
                ].map((g) => (
                  <Tap
                    key={g.id}
                    onPress={() =>
                      setIds((l) =>
                        l.map((x) =>
                          x.id === i.id
                            ? { ...x, goalId: g.id || undefined }
                            : x,
                        ),
                      )
                    }
                    style={{
                      minHeight: 44,
                      justifyContent: "center",
                      borderRadius: 22,
                      paddingHorizontal: 12,
                      backgroundColor:
                        (i.goalId ?? "") === g.id ? t.primary : t.soft,
                    }}
                  >
                    <Copy
                      size={12}
                      style={{
                        color: (i.goalId ?? "") === g.id ? t.onPrimary : t.text,
                      }}
                    >
                      {g.label}
                    </Copy>
                  </Tap>
                ))}
              </ScrollView>
            </Frame>
          ))}
          {ids.length < 3 && (
            <Button
              tone="quiet"
              onPress={() => setIds((l) => [...l, { id: uid(), text: "" }])}
            >
              Add statement
            </Button>
          )}
        </View>
      </View>
      <Frame
        style={{ marginTop: 12, paddingHorizontal: 8, paddingVertical: 4 }}
      >
        <LinkRow
          title="Account & security"
          detail="Email, password, export, delete account"
          icon={ShieldCheck}
          href="/me/account"
        />
      </Frame>
      <Sheet open={photo} title="Profile photo" onClose={() => setPhoto(false)}>
        <Button
          onPress={() =>
            void pickAvatar().then((uri) => {
              if (uri) changePhoto(uri, p.photo)
              setPhoto(false)
            })
          }
        >
          Choose photo
        </Button>
        {!!p.photo && (
          <Button
            tone="danger"
            onPress={() => {
              changePhoto(undefined, p.photo)
              setPhoto(false)
            }}
          >
            Remove photo
          </Button>
        )}
      </Sheet>
    </Screen>
  )
}
export function WeightsEditor() {
  const t = useTheme(),
    s = dashStore.use((s) => s),
    ls = useLifeScore(30),
    total = MODULE_KEYS.filter((k) => s.enabled[k]).reduce(
      (a, k) => a + s.weights[k],
      0,
    )
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          padding: 12,
          borderRadius: 16,
          backgroundColor: border(t.soft, 0.5),
        }}
      >
        <Copy size={14}>
          <Copy size={14} weight="semibold">
            Life Score
          </Copy>{" "}
          = weighted mean of each area's rate over the range. Weights are
          relative — only their ratio matters. Now:{" "}
          <Copy size={14} weight="semibold">
            {ls.score ?? "—"}
          </Copy>
        </Copy>
      </View>
      <View style={{ marginTop: 12, gap: 4 }}>
        {MODULE_KEYS.map((k) => {
          const m = modules[k],
            I = m.icon
          return (
            <Line
              key={k}
              style={{
                gap: 12,
                paddingVertical: 8,
                opacity: s.enabled[k] ? 1 : 0.4,
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 12,
                  backgroundColor: border(t[m.color], 0.15),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <I size={18} color={t[m.color]} />
              </View>
              <View style={{ flex: 1 }}>
                <Copy size={14} weight="medium">
                  {AREA[k].label}
                </Copy>
                <Copy size={12} muted>
                  rate{" "}
                  {ls.rates[k] === null
                    ? "—"
                    : `${Math.round((ls.rates[k] ?? 0) * 100)}%`}{" "}
                  ·{" "}
                  {s.enabled[k]
                    ? `${total ? Math.round((s.weights[k] / total) * 100) : 0}% of score`
                    : "turned off"}
                </Copy>
              </View>
              <IconTap
                size={44}
                icon={Minus}
                label={`Lower ${AREA[k].label} weight`}
                background={t.soft}
                onPress={() => {
                  if (s.enabled[k] && s.weights[k] > 0)
                    setWeight(k, s.weights[k] - 1)
                }}
              />
              <Copy
                weight="semibold"
                style={{ width: 20, textAlign: "center", color: t[m.color] }}
              >
                {s.weights[k]}
              </Copy>
              <IconTap
                size={44}
                icon={Plus}
                label={`Raise ${AREA[k].label} weight`}
                background={t.soft}
                onPress={() => {
                  if (s.enabled[k] && s.weights[k] < 5)
                    setWeight(k, s.weights[k] + 1)
                }}
              />
            </Line>
          )
        })}
      </View>
      <Copy size={12} muted style={{ marginTop: 4 }}>
        Area rates come from each section: habits = completion, tasks = on-time
        rate, fitness = sessions + calories on target, finance = savings rate +
        budgets on pace.
      </Copy>
      <Button tone="quiet" onPress={resetWeights}>
        Reset to default weights
      </Button>
    </View>
  )
}
/** The groups of the Settings page. Me lists some of them one by one, and
 * each of those rows opens a page holding only its own group. */
export type SettingsGroup =
  | "sections"
  | "feedback"
  | "weights"
  | "notifications"
  | "appearance"
  | "day"
  | "privacy"
  | "account"

const SETTINGS_TITLES: Record<SettingsGroup, string> = {
  sections: "Sections & settings",
  feedback: "Feedback",
  weights: "Life Score weights",
  notifications: "Notifications",
  appearance: "Appearance",
  day: "Day & time",
  privacy: "Sharing & privacy",
  account: "Data & account",
}

export function Settings({ only }: { only?: SettingsGroup }) {
  const show = (g: SettingsGroup) => !only || only === g
  const t = useTheme(),
    s = dashStore.use((s) => s),
    hidden = privacyStore.use((s) => s.hidden),
    theme = appearanceStore.use((s) => s.mode),
    shown = extrasStore.use((s) => s),
    fern = companionStore.use((s) => s.name),
    usualFromServer = nudgeStore.use((s) => s.usual),
    shakeOff = betaFeedbackStore.use((s) => s.shakeOff)
  useEffect(() => {
    void refreshNudge()
  }, [])
  const nudge: NudgeMode = s.push.nudge ?? "daily"
  const pinned = s.push.nudgeTime ?? ""
  const usual = usualFromServer ?? fallbackUsual(s.push.evening)
  const allOn =
    MODULE_KEYS.every((k) => s.enabled[k]) && EXTRAS.every((x) => shown[x.key])
  // Screen time turns on only once iOS allows it.
  const turnOn = (k: ModuleKey) =>
    k === "screen" ? void enableScreenTime() : setEnabled(k, true)
  const setAll = (on: boolean) => {
    for (const k of MODULE_KEYS)
      if (!on) setEnabled(k, false)
      else if (!s.enabled[k]) turnOn(k)
    for (const x of EXTRAS) setShown(x.key, on)
  }
  const extraIcon: Record<Extra, LucideIcon> = {
    journal: BookOpen,
    social: Users,
    weather: CloudSun,
    calendar: CalendarDays,
  }
  const row = (
    title: string,
    subtitle: string,
    right: React.ReactNode,
    onPress?: () => void,
  ) => (
    <View>
      <Line style={{ paddingVertical: 12, gap: 12 }}>
        <Tap onPress={onPress ?? (() => {})} style={{ flex: 1 }}>
          <Copy weight="medium">{title}</Copy>
          {!!subtitle && (
            <Copy size={12} muted>
              {subtitle}
            </Copy>
          )}
        </Tap>
        {right}
      </Line>
    </View>
  )
  const chev = <ChevronRight size={16} color={t.muted} />
  return (
    <Screen title={only ? SETTINGS_TITLES[only] : "Settings"}>
      <View>
        {show("sections") && (
          <>
            {!only && <SectionHeading>Sections & settings</SectionHeading>}
            <Frame style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
              <Line
                style={{
                  gap: 12,
                  paddingVertical: 12,
                  borderBottomWidth: 1,
                  borderBottomColor: border(t.line, 0.5),
                }}
              >
                <View style={{ flex: 1 }}>
                  <Copy weight="semibold">All features</Copy>
                  <Copy size={12} muted>
                    Hide what you don't use for a cleaner app
                  </Copy>
                </View>
                <Switch
                  compact
                  accent="primary"
                  label="All features"
                  value={allOn}
                  onChange={() =>
                    allOn
                      ? confirm(
                          "Turn off all features?",
                          "Everything but Capture hides. Your data is kept — turn features back on anytime.",
                          () => setAll(false),
                        )
                      : setAll(true)
                  }
                />
              </Line>
              {orderModules(s.order).map((k) => {
                const m = modules[k],
                  I = m.icon
                const toggle = () =>
                  s.enabled[k]
                    ? confirm(
                        `Turn off ${AREA[k].label}?`,
                        "Its cards, stats, share fields and misses hide. Your data is kept — turn it back on anytime.",
                        () => setEnabled(k, false),
                      )
                    : turnOn(k)
                return (
                  <View
                    key={k}
                    style={{
                      paddingVertical: 8,
                      borderBottomWidth: 1,
                      borderBottomColor: border(t.line, 0.5),
                    }}
                  >
                    <Line style={{ gap: 12, paddingVertical: 4 }}>
                      <View
                        style={{
                          width: 28,
                          height: 28,
                          borderRadius: 14,
                          backgroundColor: border(t[m.color], 0.15),
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <I size={16} color={t[m.color]} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Copy weight="medium">{AREA[k].label}</Copy>
                        {k === "screen" && !screenTimeAvailable() && (
                          <Copy size={12} muted>
                            Not in this version of Unfurl yet
                          </Copy>
                        )}
                      </View>
                      <Switch
                        compact
                        accent="primary"
                        label={AREA[k].label}
                        value={s.enabled[k]}
                        onChange={toggle}
                      />
                    </Line>
                    {s.enabled[k] && (
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          gap: 6,
                          paddingLeft: 40,
                          marginTop: 4,
                        }}
                      >
                        {m.links.map(([label, href]) => (
                          <Tap
                            key={href}
                            onPress={() => go(href)}
                            style={{
                              borderRadius: 20,
                              paddingHorizontal: 10,
                              paddingVertical: 4,
                              backgroundColor: t.soft,
                            }}
                          >
                            <Copy size={12}>{label}</Copy>
                          </Tap>
                        ))}
                      </View>
                    )}
                  </View>
                )
              })}
              {EXTRAS.map((x) => {
                const I = extraIcon[x.key]
                return (
                  <Line
                    key={x.key}
                    style={{
                      gap: 12,
                      paddingVertical: 12,
                      borderBottomWidth: 1,
                      borderBottomColor: border(t.line, 0.5),
                    }}
                  >
                    <View
                      style={{
                        width: 28,
                        height: 28,
                        borderRadius: 14,
                        backgroundColor: border(t.life, 0.15),
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <I size={16} color={t.life} />
                    </View>
                    <Copy weight="medium" style={{ flex: 1 }}>
                      {x.label}
                    </Copy>
                    <Switch
                      compact
                      accent="primary"
                      label={x.label}
                      value={shown[x.key]}
                      onChange={(on) => setShown(x.key, on)}
                    />
                  </Line>
                )
              })}
              <Line style={{ paddingVertical: 12 }}>
                <Sparkles size={20} color={t.muted} />
                <Copy size={14} muted style={{ flex: 1 }}>
                  Capture
                </Copy>
                <Copy size={12} muted>
                  always on
                </Copy>
              </Line>
            </Frame>
            <Frame
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                marginTop: 12,
              }}
            >
              <LinkRow
                title="Edit Home"
                detail="Choose which sections show on Home, and in what order"
                icon={LayoutList}
                accent="primary"
                href="/today/edit"
              />
            </Frame>
            {Platform.OS === "ios" && (
              <>
                <SectionHeading>Shortcuts</SectionHeading>
                <Frame style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
                  <LinkRow
                    title="Shortcuts & Back Tap"
                    detail="Tap the back of your phone to talk to Fern"
                    icon={Smartphone}
                    accent="primary"
                    href="/me/settings/shortcuts"
                  />
                </Frame>
              </>
            )}
          </>
        )}
        {show("feedback") && (
          <>
            {!only && <SectionHeading>Feedback</SectionHeading>}
            <Frame style={{ paddingHorizontal: 8, paddingVertical: 4 }}>
              <LinkRow
                title="Send feedback"
                detail="A bug, an idea, anything. We read every one."
                icon={MessageSquareText}
                accent="primary"
                onPress={() => void openFeedbackHere("/me/settings")}
              />
              {Platform.OS !== "web" && (
                <Line
                  style={{ gap: 12, paddingHorizontal: 8, paddingVertical: 12 }}
                >
                  <View
                    style={{
                      height: 36,
                      width: 36,
                      borderRadius: 12,
                      backgroundColor: t.soft,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Vibrate size={16} color={t.muted} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Copy weight="medium">Shake to send feedback</Copy>
                    <Copy size={12} muted>
                      Shake your phone on any screen to open this
                    </Copy>
                  </View>
                  <Switch
                    compact
                    accent="primary"
                    label="Shake to send feedback"
                    value={!shakeOff}
                    onChange={(on) => setShakeOff(!on)}
                  />
                </Line>
              )}
            </Frame>
          </>
        )}
        {show("weights") && (
          <>
            {!only && <SectionHeading>Life Score weights</SectionHeading>}
            <Frame style={{ padding: 16 }}>
              <WeightsEditor />
            </Frame>
          </>
        )}
        {show("notifications") && (
          <>
            {!only && <SectionHeading>Notifications</SectionHeading>}
            <Frame style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
              {row(
                "Permission",
                s.push.permission === "granted"
                  ? "Allowed"
                  : s.push.permission === "denied"
                    ? "Blocked — re-enable in your browser’s site settings"
                    : "Not asked yet",
                s.push.permission !== "granted" ? (
                  <Button small onPress={() => void enableReminders()}>
                    Allow
                  </Button>
                ) : null,
              )}
              {row(
                "Morning digest",
                "",
                <Copy size={14}>{s.push.morning}</Copy>,
              )}
              {row(
                "Evening wrap-up",
                "",
                <Copy size={14}>{s.push.evening}</Copy>,
              )}
              {row("Weekly review", "", <Copy size={14}>{s.push.review}</Copy>)}
              {row(
                "Daily check-in",
                "Fern asks how today went, so you don't have to remember to log",
                <Switch
                  label="Daily check-in"
                  value={!!s.push.checkin}
                  onChange={(on) =>
                    setPush({ checkin: on ? s.push.evening || "21:00" : "" })
                  }
                />,
              )}
              {!!s.push.checkin &&
                row(
                  "Check-in time",
                  "",
                  <TimeInput
                    label="Check-in time"
                    value={s.push.checkin}
                    onChange={(v) => setPush({ checkin: v })}
                  />,
                )}
              <View testID="nudge-mode" style={{ paddingVertical: 12, gap: 8 }}>
                <View>
                  <Copy weight="medium">Nudges from {fern}</Copy>
                  <Copy size={12} muted>
                    One a day at most, about your own habits and tasks.
                    Reminders you set still come.
                  </Copy>
                </View>
                <Segmented
                  value={nudge}
                  onChange={(v) => setPush({ nudge: v })}
                  options={NUDGE_MODES}
                />
              </View>
              {nudge !== "off" && (
                <View testID="nudge-time">
                  {row(
                    pinned
                      ? "Nudge time"
                      : usual
                        ? `Usually around ${usual}`
                        : "Nudge time",
                    pinned
                      ? "You picked this time"
                      : usual
                        ? "When you usually log. Change it to pick your own"
                        : "Learning when you usually log",
                    <Line style={{ gap: 8 }}>
                      {!!pinned && (
                        <Button
                          small
                          onPress={() => setPush({ nudgeTime: "" })}
                        >
                          Auto
                        </Button>
                      )}
                      <TimeInput
                        label="Nudge time"
                        value={pinned || usual || "19:00"}
                        onChange={(v) =>
                          setPush({ nudgeTime: clampNudgeTime(v) })
                        }
                      />
                    </Line>,
                  )}
                </View>
              )}
            </Frame>
          </>
        )}
        {show("appearance") && (
          <>
            {!only && <SectionHeading>Appearance</SectionHeading>}
            <Frame style={{ padding: 8, gap: 8 }}>
              <Segmented
                value={theme}
                onChange={(v) => {
                  appearanceStore.set({
                    mode: v as "system" | "light" | "dark",
                  })
                }}
                options={["system", "light", "dark"].map((value) => ({
                  value,
                  label: value[0].toUpperCase() + value.slice(1),
                }))}
              />
              <Copy size={12} muted>
                System follows your phone's light or dark setting.
              </Copy>
            </Frame>
          </>
        )}
        {show("day") && (
          <>
            {!only && <SectionHeading>Day & time</SectionHeading>}
            <Frame style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
              {row("Timezone", "", <Copy size={14}>Asia/Manila</Copy>)}
              {row(
                "Day starts at",
                "01:30 still counts as yesterday",
                <Copy size={14}>04:00</Copy>,
              )}
              {row(
                "Evening starts at",
                "Today switches to the wrap-up view",
                <TimeInput
                  label="Evening starts at"
                  value={s.eveningStart}
                  onChange={setEveningStart}
                />,
              )}
              {row("Week starts", "", <Copy size={14}>Monday</Copy>)}
              <View
                style={{ paddingHorizontal: 4, paddingVertical: 8, gap: 8 }}
              >
                <Copy weight="medium">What counts as on target</Copy>
                <Copy size={14} muted>
                  Share of due habits + tasks done to hit the day's target
                </Copy>
                <Line style={{ gap: 6 }}>
                  {[0.6, 0.7, 0.8, 0.9, 1].map((v) => (
                    <Tap
                      key={v}
                      onPress={() => setTargetThreshold(v)}
                      style={{
                        flex: 1,
                        height: 44,
                        justifyContent: "center",
                        alignItems: "center",
                        borderRadius: 22,
                        backgroundColor:
                          s.targetThreshold === v ? t.primary : t.soft,
                      }}
                    >
                      <Copy
                        size={12}
                        style={{
                          color: s.targetThreshold === v ? t.onPrimary : t.text,
                        }}
                      >
                        {Math.round(v * 100)}%
                      </Copy>
                    </Tap>
                  ))}
                </Line>
              </View>
            </Frame>
          </>
        )}
        {show("privacy") && (
          <>
            {!only && <SectionHeading>Sharing & privacy</SectionHeading>}
            <Frame style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
              {row(
                "Privacy mode",
                "Blur money amounts everywhere (or long-press the Today header)",
                <Switch
                  compact
                  accent="primary"
                  label="Privacy mode"
                  value={hidden}
                  onChange={togglePrivacy}
                />,
                togglePrivacy,
              )}
              {row("Reset share-card defaults", "", chev, () =>
                dashStore.set((s) => ({ ...s, share: {} })),
              )}
              <Copy size={12} muted style={{ paddingVertical: 12 }}>
                Money amounts are never allowed on share cards. The privacy
                check before sharing can't be turned off.
              </Copy>
            </Frame>
          </>
        )}
        {show("account") && (
          <>
            {!only && <SectionHeading>Data & account</SectionHeading>}
            <Frame style={{ paddingHorizontal: 12, paddingVertical: 4 }}>
              {row(
                "Account & security",
                "Email, password, export, sign out, delete account",
                chev,
                () => go("/me/account"),
              )}
            </Frame>
          </>
        )}
      </View>
    </Screen>
  )
}
