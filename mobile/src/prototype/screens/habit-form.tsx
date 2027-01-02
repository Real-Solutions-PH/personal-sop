import * as A from "@domain/habits/actions"
import {
  EVERY_DAY,
  type HabitType,
  ICONS,
  type ScheduleSlot,
} from "@domain/habits/data"
import { scheduleLabel, tidySchedule } from "@domain/habits/logic"
import { habitsStore } from "@domain/habits/store"
import { screenStore } from "@domain/screen/store"
import { useLocalSearchParams } from "expo-router"
import {
  Archive,
  CalendarClock,
  Check,
  ChevronRight,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  Smartphone,
} from "lucide-react-native"
import { useMemo, useState } from "react"
import { TextInput, View } from "react-native"
import { toast } from "sonner-native"
import { SavedMark, useAutosave } from "../autosave"
import { Stepper } from "../fitness-controls"
import { IconField } from "../icon-picker"
import {
  border,
  Copy,
  Frame,
  Line,
  SectionHeading,
  Segmented,
  Tap,
} from "../native-kit"
import { back, go } from "../navigation"
import { askForReminders } from "../reminders"
import { syncScreenTime } from "../screen-sync"
import { Switch } from "../switch"
import { fonts, useTheme } from "../theme"
import { Button, Choices, confirm, Empty, Screen, Sheet } from "../ui"
import { Schedule, validSchedule } from "./habit-schedule"
import { KeepReminding } from "./keep-reminding"

export function HabitForm({
  id,
  routine = false,
}: {
  id?: string
  routine?: boolean
}) {
  // Narrow reads: ticks, timers and sync merges change the habits store
  // while the form is open, and none of them should re-render it.
  const t = useTheme(),
    p = useLocalSearchParams<Record<string, string>>(),
    h = habitsStore.use((s) =>
      routine ? undefined : s.habits.find((h) => h.id === id),
    ),
    r = habitsStore.use((s) =>
      routine ? s.routines.find((r) => r.id === id) : undefined,
    ),
    defaultReminder = habitsStore.use((s) => s.settings.defaultReminder),
    old = r ?? h
  const [name, setName] = useState(old?.name ?? p.name ?? ""),
    [icon, setIcon] = useState(old?.icon ?? p.icon ?? (routine ? "🌅" : "✅")),
    [type, setType] = useState<HabitType>(
      h?.type ??
        (["check", "duration", "count"].includes(p.type)
          ? (p.type as HabitType)
          : "check"),
    ),
    [target, setTarget] = useState(String(h?.target ?? p.target ?? 1)),
    [unit, setUnit] = useState(h?.unit ?? p.unit ?? ""),
    [step, setStep] = useState(String(h?.step ?? 1)),
    [schedule, setSchedule] = useState<ScheduleSlot[]>(
      old?.schedule ?? [
        {
          days: EVERY_DAY,
          // A time it was opened with (a Plan block's quick add).
          ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(p.time ?? "")
            ? { time: p.time }
            : routine
              ? { time: "06:00" }
              : {}),
        },
      ],
    ),
    [reminder, setReminder] = useState(old?.reminder ?? defaultReminder),
    [linked, setLinked] = useState(h?.linkWorkout ?? false),
    [nag, setNag] = useState<number | null>(h?.nagEveryMin ?? null),
    allGroups = screenStore.use((s) => s.groups),
    groups = useMemo(
      () =>
        allGroups
          .filter((g) => !g.archivedAt)
          .sort((a, b) => a.sortOrder - b.sortOrder),
      [allGroups],
    ),
    // Completes from screen time: a group and "none" or a minute limit.
    [auto, setAuto] = useState(!routine && !!h?.rule),
    [groupId, setGroupId] = useState(h?.rule?.groupId ?? groups[0]?.id ?? ""),
    [limited, setLimited] = useState<"none" | "limit">(
      h?.rule?.maxMin ? "limit" : "none",
    ),
    [maxMin, setMaxMin] = useState(h?.rule?.maxMin || 30),
    [scheduleOpen, setScheduleOpen] = useState(false),
    // The Reminder switch was turned on with no time: the schedule opens
    // asking for one.
    [askTime, setAskTime] = useState(false),
    // Editing shows what blocks a save at once: there is no Save to press.
    [tried, setTried] = useState(!!old),
    [failed, setFailed] = useState(p.state === "save-error")
  // A reminder fires at a slot's time, so the switch is on only once a
  // time is set; turned on before that, it is remembered and asks for one.
  const timed = schedule.some((s) => s.days.length > 0 && !!s.time),
    reminderOn = reminder && timed
  const inputStyle = {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: t.line,
    paddingHorizontal: 12,
    color: t.text,
    fontFamily: fonts.body,
    fontSize: 16,
  }
  const toggle = (
    label: string,
    detail: string,
    value: boolean,
    onChange: (v: boolean) => void,
  ) => (
    <Line>
      <View style={{ flex: 1 }}>
        <Copy size={14} weight="medium">
          {label}
        </Copy>
        <Copy size={12} muted>
          {detail}
        </Copy>
      </View>
      <Switch label={label} value={value} onChange={onChange} accent="hab" />
    </Line>
  )
  const invalid = !name.trim()
    ? "Name it to save"
    : !validSchedule(schedule)
      ? "Pick a day to save"
      : !routine && !auto && type !== "check" && !(Number(target) > 0)
        ? "Set a target to save"
        : auto && !groups.some((g) => g.id === groupId)
          ? "Pick an app group to save"
          : undefined
  /** Writes the form; ``leave`` also moves on (a create, or the walkthrough). */
  const save = (leave = true) => {
    setTried(true)
    if (invalid) return
    if (failed) {
      setFailed(false)
      toast.error(
        old
          ? "Couldn't save — your changes are kept. Edit again to retry."
          : "Couldn't save — your changes are kept. Tap Create to retry.",
      )
      return
    }
    const common = {
      name: name.trim(),
      icon,
      schedule: tidySchedule(schedule),
      // The intent is kept: a reminder turned on before a time was set
      // starts once one is. Nothing is scheduled for an untimed slot.
      reminder,
    }
    if (routine) {
      if (r) {
        A.updateRoutine(r.id, common)
        if (leave) back()
      } else {
        const created = A.createRoutine(common)
        go(`/habits/routines/${created.id}?add=1`)
      }
      return
    }
    const limit =
      limited === "none"
        ? 0
        : Math.min(1440, Math.max(0, Math.round(maxMin) || 0))
    const data = auto
      ? {
          ...common,
          type: "check" as const,
          target: undefined,
          unit: undefined,
          step: undefined,
          linkWorkout: false,
          rule: { kind: "screen_limit" as const, groupId, maxMin: limit },
        }
      : {
          ...common,
          type,
          target: type === "check" ? undefined : Number(target),
          unit: type === "count" ? unit || undefined : undefined,
          step: type === "count" ? Number(step) || 1 : undefined,
          linkWorkout: linked,
          nagEveryMin: reminderOn ? nag : null,
          // Turning the option off makes the habit manual again from today.
          ...(h?.rule ? { rule: undefined } : {}),
        }
    // A new or changed limit is a new rung to watch for.
    if (auto || h?.rule) void syncScreenTime()
    if (h) {
      A.updateHabit(h.id, data)
      if (leave) back()
      return
    }
    const created = A.createHabit(data),
      parent = habitsStore.get().routines.find((r) => r.id === p.addToRoutine)
    if (parent) {
      A.setRoutineSteps(parent.id, [
        ...parent.steps,
        {
          habitId: created.id,
          minutes: type === "duration" ? Number(target) : 5,
        },
      ])
      go(`/habits/routines/${parent.id}`)
    } else go(`/habits/${created.id}`)
  }
  // An existing habit or routine saves as you edit it (not after Archive:
  // leaving flushes a waiting edit, and an archived one stays archived).
  const saved = useAutosave(
    {
      name,
      icon,
      type,
      target,
      unit,
      step,
      schedule,
      reminder,
      linked,
      nag,
      auto,
      groupId,
      limited,
      maxMin,
    },
    () => {
      const live = habitsStore.get()
      if (
        old &&
        (r
          ? live.routines.some((x) => x.id === r.id)
          : live.habits.some((x) => x.id === h?.id && x.status !== "archived"))
      )
        save(false)
    },
    { invalid },
  )
  if (id && !old)
    return (
      <Screen prototypeLayout title={routine ? "Routine" : "Habit"}>
        <Empty title={`${routine ? "Routine" : "Habit"} not found`} />
      </Screen>
    )
  return (
    <Screen
      prototypeLayout
      title={`${id ? "Edit" : "New"} ${routine ? "routine" : "habit"}`}
      actions={old ? <SavedMark state={saved} /> : undefined}
      footer={
        old ? undefined : (
          <View style={{ paddingHorizontal: 16, paddingVertical: 8 }}>
            <Button icon={Plus} onPress={() => save()}>
              {routine ? "Create & add steps" : "Create habit"}
            </Button>
          </View>
        )
      }
    >
      <View style={{ gap: 20, paddingTop: 8 }}>
        {failed && (
          <Copy size={12} style={{ color: t.bad }}>
            Walkthrough: the next save will fail to show the error state.
          </Copy>
        )}
        <View style={{ gap: 6 }}>
          <Copy size={12} muted>
            Name
          </Copy>
          <Line style={{ gap: 8 }}>
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: 12,
                backgroundColor: `${t.hab}1f`,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Copy size={24}>{icon}</Copy>
            </View>
            <TextInput
              accessibilityLabel="Name"
              value={name}
              onChangeText={setName}
              placeholder={routine ? "e.g. Morning routine" : "e.g. Stretch"}
              placeholderTextColor={t.muted}
              style={{
                ...inputStyle,
                flex: 1,
                borderColor: tried && !name.trim() ? t.bad : t.line,
              }}
            />
          </Line>
          {tried && !name.trim() && (
            <Copy size={12} style={{ color: t.bad }}>
              Give it a name.
            </Copy>
          )}
        </View>
        <IconField
          value={icon}
          onChange={setIcon}
          name={name}
          accent="hab"
          fallback={ICONS}
        />
        {!routine && (
          <Frame style={{ padding: 16, gap: 12 }}>
            {toggle(
              "Completes from screen time",
              "Done by itself when the day ends within a limit. It can't be ticked by hand.",
              auto,
              setAuto,
            )}
            {auto &&
              (groups.length ? (
                <>
                  <Choices
                    label="Apps"
                    wrap
                    value={groupId}
                    onChange={setGroupId}
                    options={groups.map((g) => ({
                      value: g.id,
                      label: g.name,
                    }))}
                  />
                  <Segmented
                    value={limited}
                    onChange={setLimited}
                    options={[
                      { value: "none", label: "None at all" },
                      { value: "limit", label: "A minute limit" },
                    ]}
                  />
                  {limited === "limit" && (
                    <Stepper
                      label="Daily limit"
                      unit="min"
                      value={maxMin}
                      onChange={setMaxMin}
                      step={5}
                      min={5}
                      max={1440}
                      decimals={0}
                    />
                  )}
                  {tried && !groups.some((g) => g.id === groupId) && (
                    <Copy size={12} style={{ color: t.bad }}>
                      Pick the apps it counts.
                    </Copy>
                  )}
                  <Copy size={12} muted>
                    Minutes come from Screen Time in steps, so they are at least
                    figures. A day Screen Time didn't see counts as missed.
                  </Copy>
                </>
              ) : (
                <>
                  <Copy size={12} muted>
                    Make a group of apps in Screen time settings first.
                  </Copy>
                  <Button
                    tone="quiet"
                    icon={Smartphone}
                    onPress={() => go("/screen")}
                  >
                    Screen time settings
                  </Button>
                </>
              ))}
          </Frame>
        )}
        {!routine && !auto && (
          <View style={{ gap: 6 }}>
            <Copy size={12} muted>
              Type
            </Copy>
            <Segmented
              value={type}
              onChange={(v) => {
                setType(v)
                if (!h)
                  setTarget(v === "duration" ? "30" : v === "count" ? "8" : "1")
              }}
              options={[
                { value: "check", label: "✓ Check" },
                { value: "duration", label: "◷ Timed" },
                { value: "count", label: "# Count" },
              ]}
            />
          </View>
        )}
        {!routine && !auto && type !== "check" && (
          <Line style={{ gap: 8, alignItems: "flex-start" }}>
            {[
              {
                label: type === "duration" ? "Target (min)" : "Target",
                value: target,
                set: setTarget,
              },
              ...(type === "count"
                ? [
                    { label: "Unit", value: unit, set: setUnit },
                    { label: "“+” adds", value: step, set: setStep },
                  ]
                : []),
            ].map((f) => (
              <View key={f.label} style={{ flex: 1, gap: 6 }}>
                <Copy size={12} muted>
                  {f.label}
                </Copy>
                <TextInput
                  accessibilityLabel={f.label}
                  value={f.value}
                  onChangeText={f.set}
                  keyboardType={f.label === "Unit" ? "default" : "numeric"}
                  style={inputStyle}
                />
              </View>
            ))}
          </Line>
        )}
        <View style={{ gap: 6 }}>
          <Copy size={12} muted>
            Schedule
          </Copy>
          <Tap
            label="Schedule"
            onPress={() => setScheduleOpen(true)}
            style={{ ...inputStyle, justifyContent: "center" }}
          >
            <Line>
              <CalendarClock size={16} color={t.hab} />
              <Copy size={14} style={{ flex: 1 }} lines={1}>
                {scheduleLabel(schedule) || "Pick days"}
              </Copy>
              <ChevronRight size={16} color={t.muted} />
            </Line>
          </Tap>
          {tried && schedule.every((s) => !s.days.length) && (
            <Copy size={12} style={{ color: t.bad }}>
              Pick at least one day.
            </Copy>
          )}
        </View>
        <Frame style={{ padding: 16, gap: 16 }}>
          {toggle(
            "Reminder",
            !timed
              ? "Set a time to get a reminder"
              : routine
                ? "Opens the player ready to start"
                : "Push at each scheduled time",
            reminderOn,
            (on: boolean) => {
              setReminder(on)
              if (!on) return
              void askForReminders()
              if (!timed) {
                setAskTime(true)
                setScheduleOpen(true)
              }
            },
          )}
          {reminderOn && (
            <Copy size={12} muted>
              Arrives as a notification on this phone at each scheduled time,
              even offline.
            </Copy>
          )}
          {reminderOn && !routine && !auto && (
            <KeepReminding accent="hab" value={nag} onChange={setNag} />
          )}
          {!routine &&
            !auto &&
            toggle(
              "Link to workouts",
              "Auto-check when any workout is logged in Fitness",
              linked,
              setLinked,
            )}
        </Frame>
        {h && (
          // Pausing keeps the habit; archiving removes it from Today and
          // the lists, so it stands apart below a rule, never beside Pause.
          <View testID="habit-manage">
            <SectionHeading icon={SlidersHorizontal}>Manage</SectionHeading>
            <Button
              tone="quiet"
              icon={h.status === "paused" ? Play : Pause}
              onPress={() =>
                h.status === "paused" ? A.resumeHabit(h.id) : A.pauseHabit(h.id)
              }
            >
              {h.status === "paused" ? "Resume habit" : "Pause habit"}
            </Button>
            <View
              style={{
                marginTop: 20,
                paddingTop: 20,
                borderTopWidth: 1,
                borderColor: border(t.line, 0.6),
              }}
            >
              <Button
                tone="danger"
                icon={Archive}
                onPress={() =>
                  confirm(
                    `Archive ${h.name}?`,
                    "It leaves Today and your lists. History and stats are kept, and you can restore it.",
                    () => {
                      A.archiveHabit(h.id)
                      go("/habits/manage")
                    },
                  )
                }
              >
                Archive habit
              </Button>
            </View>
          </View>
        )}
      </View>
      <Sheet
        title="Schedule"
        open={scheduleOpen}
        onClose={() => {
          setScheduleOpen(false)
          setAskTime(false)
        }}
      >
        {askTime && !timed && (
          <Copy size={14} weight="medium" style={{ color: t.hab }}>
            Pick a time for the reminder.
          </Copy>
        )}
        <Schedule value={schedule} onChange={setSchedule} />
        <Button
          icon={Check}
          onPress={() => {
            setScheduleOpen(false)
            setAskTime(false)
          }}
        >
          Done
        </Button>
      </Sheet>
    </Screen>
  )
}
export function RoutineForm({ id }: { id?: string }) {
  return <HabitForm id={id} routine />
}
