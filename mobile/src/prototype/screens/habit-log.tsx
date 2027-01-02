import * as A from "@domain/habits/actions"
import type { Habit, HabitLog as LogRow } from "@domain/habits/data"
import * as L from "@domain/habits/logic"
import { habitsStore } from "@domain/habits/store"
import { dayKey, dayOffset } from "@domain/lib/day"
import {
  CalendarCheck,
  Check,
  Eraser,
  History,
  Pencil,
  RotateCcw,
  Timer,
} from "lucide-react-native"
import { useEffect, useState } from "react"
import {
  AccessibilityInfo,
  Text as NativeText,
  View as NativeView,
} from "react-native"
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import { toast } from "sonner-native"
import { feel } from "../motion"
import { MenuGroup } from "../native-kit"
import { go } from "../navigation"
import { fonts, useTheme } from "../theme"
import {
  Actions,
  Button,
  Choices,
  DateField,
  Field,
  PinnedFooter,
  Sheet,
} from "../ui"

export function HabitLog({
  habit,
  day,
  open,
  onClose,
}: {
  habit: Habit
  day: string
  open: boolean
  onClose: () => void
}) {
  const old = habitsStore
    .get()
    .logs.find((l) => l.habitId === habit.id && l.day === day)
  const [status, setStatus] = useState<"done" | "partial" | "skipped">(
    old?.status ?? "done",
  )
  const [value, setValue] = useState(String(old?.value ?? habit.target ?? ""))
  const [note, setNote] = useState(old?.note ?? "")
  const [date, setDate] = useState(day)
  // Edit opens once the sheet has left; iOS drops a push made while it leaves.
  const [editNext, setEditNext] = useState(false)
  // The entry the chosen day holds now, so a reset shows its outcome here.
  const entry = habitsStore.use((s) =>
    s.logs.find((l) => l.habitId === habit.id && l.day === date),
  )
  // Just reset and untouched since: the footer only closes, so a tap meant
  // to confirm the reset cannot write the old entry back.
  const [reset, setReset] = useState(false)
  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      setReset(false)
      set(v)
    }
  return (
    <Sheet
      title={`Log ${habit.name}`}
      open={open}
      onClose={onClose}
      onClosed={() => {
        if (!editNext) return
        setEditNext(false)
        go(`/habits/${habit.id}/edit`)
      }}
    >
      <LogEntry
        habit={habit}
        entry={entry}
        reset={reset}
        onReset={() => {
          A.clearLog(habit.id, date)
          feel.select()
          setReset(true)
          setStatus("done")
          setValue(String(habit.target ?? ""))
          setNote("")
          AccessibilityInfo.announceForAccessibility("Reset. Not logged.")
        }}
      />
      <Choices
        value={status}
        onChange={edit(setStatus)}
        options={["done", "partial", "skipped"].map((value) => ({
          value: value as typeof status,
          label: value,
        }))}
      />
      {habit.type !== "check" && (
        <Field
          label={habit.unit ?? "Minutes"}
          keyboardType="decimal-pad"
          value={value}
          onChangeText={edit(setValue)}
        />
      )}
      <DateField
        label="Day"
        value={date}
        onChangeText={edit(setDate)}
        maximumDate={dayKey()}
      />
      <Actions>
        <Button
          tone="quiet"
          small
          icon={CalendarCheck}
          onPress={() => edit(setDate)(dayKey())}
        >
          Today
        </Button>
        <Button
          tone="quiet"
          small
          icon={History}
          onPress={() => edit(setDate)(dayOffset(-1))}
        >
          Yesterday
        </Button>
      </Actions>
      <Field label="Note" value={note} onChangeText={edit(setNote)} multiline />
      <PinnedFooter>
        {reset ? (
          <Button icon={Check} onPress={onClose}>
            Done
          </Button>
        ) : (
          <Button
            icon={Check}
            onPress={() => {
              if (
                !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
                !Number.isFinite(Number(value)) ||
                Number(value) < 0
              ) {
                toast.error("Enter a valid day and non-negative value")
                return
              }
              A.logHabit({
                habitId: habit.id,
                day: date,
                status,
                value: habit.type === "check" ? undefined : Number(value),
                note,
              })
              onClose()
            }}
          >
            Save log
          </Button>
        )}
      </PinnedFooter>
      <MenuGroup testID="habit-log-more">
        {habit.type === "duration" && (
          <Button
            tone="quiet"
            icon={Timer}
            onPress={() => {
              onClose()
              go(`/habits/${habit.id}/timer`)
            }}
          >
            Open timer
          </Button>
        )}
        <Button
          tone="quiet"
          icon={Pencil}
          onPress={() => {
            setEditNext(true)
            onClose()
          }}
        >
          Edit habit
        </Button>
      </MenuGroup>
    </Sheet>
  )
}
/** The day's entry at the top of the Log sheet, with Reset beside it: a day
 * ticked by mistake goes back to nothing logged (a count to 0) in place, and
 * the sheet says so. Streaks and rates follow from the logs. */
function LogEntry({
  habit,
  entry,
  reset,
  onReset,
}: {
  habit: Habit
  entry?: LogRow
  reset: boolean
  onReset: () => void
}) {
  const t = useTheme()
  const reduced = useReducedMotion()
  const shown = useSharedValue(1)
  useEffect(() => {
    if (!reset || reduced) return
    shown.value = 0
    shown.value = withTiming(1, { duration: 220 })
  }, [reset, reduced, shown])
  const style = useAnimatedStyle(() => ({ opacity: shown.value }))
  return (
    <NativeView
      testID="habit-log-entry"
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 8,
        minHeight: 36,
      }}
    >
      {entry ? (
        <>
          <NativeView
            style={{
              flex: 1,
              minWidth: 120,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Check
              size={16}
              color={entry.status === "skipped" ? t.warn : t.hab}
            />
            <NativeText
              style={{
                flexShrink: 1,
                fontFamily: fonts.medium,
                fontSize: 14,
                color: t.text,
              }}
            >
              {entry.status === "done"
                ? "Done"
                : entry.status === "partial"
                  ? "Partial"
                  : "Skipped"}
              {entry.value !== undefined
                ? ` · ${L.valueLabel(habit, entry.value)}`
                : ""}
            </NativeText>
          </NativeView>
          <Button tone="danger" small icon={RotateCcw} onPress={onReset}>
            Reset
          </Button>
        </>
      ) : (
        <Animated.View
          accessibilityLiveRegion="polite"
          style={[
            { flexDirection: "row", alignItems: "center", gap: 6 },
            style,
          ]}
        >
          <Eraser size={16} color={t.muted} />
          <NativeText
            style={{ fontFamily: fonts.body, fontSize: 14, color: t.muted }}
          >
            Not logged
          </NativeText>
        </Animated.View>
      )}
    </NativeView>
  )
}
