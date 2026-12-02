import * as A from "@domain/fitness/actions"
import * as C from "@domain/fitness/calc"
import type { Workout } from "@domain/fitness/data"
import * as RN from "@domain/fitness/runs"
import { fitStore } from "@domain/fitness/store"
import { dayKey } from "@domain/lib/day"
import { useSharedMemo } from "@domain/lib/memo"
import {
  Check,
  ChevronRight,
  Dumbbell,
  Ellipsis,
  Flame,
  Footprints,
  Info,
  Pencil,
  Repeat,
  Search,
  Share2,
  SkipForward,
  Trophy,
} from "lucide-react-native"
import { type ReactNode, useState } from "react"
import { ScrollView, TextInput, View } from "react-native"
import Animated from "react-native-reanimated"
import { toast } from "sonner-native"
import { SavedMark } from "../autosave"
import { Celebration, useCelebrate } from "../celebration"
import { useEnter } from "../motion"
import {
  border,
  Copy,
  Frame,
  IconTap,
  Line,
  SectionHeading,
  Tap,
} from "../native-kit"
import { go, replace } from "../navigation"
import { refreshWorkoutSteps } from "../run-tracker"
import { fonts, useTheme } from "../theme"
import {
  Button,
  confirm,
  Empty,
  MoreRows,
  Screen,
  Sheet,
  usePaged,
} from "../ui"
import { EditableSets, useEditMark, WhenLine } from "./fitness-workout-edit"
export function Workouts() {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    [q, setQ] = useState(""),
    [template, setTemplate] = useState<string | null>(null),
    // Every PR across the history: once per change to the workouts, kept
    // across visits to this screen.
    prMap = useSharedMemo(
      "fitness.prsByWorkout",
      () => C.prsByWorkout(C.allPrs(s)),
      [s],
    ),
    all = C.finished(s)
      .reverse()
      .filter((w) => !template || w.templateId === template)
      .filter(
        (w) =>
          !q.trim() ||
          w.name.toLowerCase().includes(q.trim().toLowerCase()) ||
          w.exercises.some((e) =>
            s.exercises
              .find((x) => x.id === e.exerciseId)
              ?.name.toLowerCase()
              .includes(q.trim().toLowerCase()),
          ),
      ),
    { rows, more, hasMore } = usePaged(all, `${template}|${q}`)
  return (
    <Screen title="Workouts" onEndReached={more}>
      <Line
        style={{
          height: 36,
          borderWidth: 1,
          borderColor: t.line,
          borderRadius: 8,
          paddingHorizontal: 12,
          gap: 8,
        }}
      >
        <Search size={16} color={t.muted} />
        <TextInput
          accessibilityLabel="Search by name or exercise"
          value={q}
          onChangeText={setQ}
          placeholder="Search by name or exercise"
          placeholderTextColor={t.muted}
          style={{
            flex: 1,
            fontFamily: fonts.body,
            fontSize: 14,
            color: t.text,
          }}
        />
      </Line>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -16 }}
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
      >
        {[{ id: null, name: "All" }, ...s.templates].map((tpl) => (
          <Tap
            key={tpl.id ?? "all"}
            onPress={() => setTemplate(tpl.id)}
            style={{
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 99,
              borderWidth: 1,
              borderColor: template === tpl.id ? t.fit : t.line,
              backgroundColor: template === tpl.id ? t.fit : t.card,
            }}
          >
            <Copy
              size={14}
              weight="medium"
              style={{ color: template === tpl.id ? t.bg : t.text }}
            >
              {tpl.name}
            </Copy>
          </Tap>
        ))}
      </ScrollView>
      {!all.length ? (
        <Empty
          title={
            q || template
              ? "No matching workouts"
              : "No workouts yet — start one"
          }
          detail={
            q || template
              ? "Try another name or clear the filter."
              : "Your sessions, volume and PRs will land here."
          }
        />
      ) : (
        <View>
          {rows.map((w, i) => {
            const totals = C.workoutTotals(s, w),
              prs = prMap.get(w.id)?.length ?? 0,
              wk = C.weekStart(dayKey(new Date(w.startedAt))),
              newWeek =
                i === 0 ||
                C.weekStart(dayKey(new Date(rows[i - 1].startedAt))) !== wk
            return (
              <View key={w.id}>
                {newWeek && (
                  <SectionHeading>
                    Week of{" "}
                    {new Date(`${wk}T12:00:00`).toLocaleDateString("en-PH", {
                      month: "short",
                      day: "numeric",
                    })}
                  </SectionHeading>
                )}
                <Tap
                  onPress={() => go(`/fitness/workouts/${w.id}`)}
                  style={{ paddingHorizontal: 4, paddingVertical: 12 }}
                >
                  <Line>
                    <View
                      style={{
                        width: 40,
                        height: 40,
                        borderRadius: 12,
                        backgroundColor: `${t.fit}26`,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Dumbbell size={20} color={t.fit} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Copy weight="medium">{w.name}</Copy>
                      <Copy size={14} muted>
                        {C.relDay(w.startedAt)} · {C.fmtMin(totals.durationSec)}{" "}
                        · {C.fmtVolume(totals.volume)}
                      </Copy>
                    </View>
                    {!!prs && (
                      <Line
                        style={{
                          paddingHorizontal: 8,
                          paddingVertical: 2,
                          borderRadius: 99,
                          gap: 4,
                          backgroundColor: `${t.warn}1a`,
                        }}
                      >
                        <Trophy size={12} color={t.warn} />
                        <Copy size={12} style={{ color: t.warn }}>
                          {prs}
                        </Copy>
                      </Line>
                    )}
                    <ChevronRight size={16} color={t.muted} />
                  </Line>
                </Tap>
              </View>
            )
          })}
          {hasMore && <MoreRows />}
        </View>
      )}
    </Screen>
  )
}
function Sets({ workout }: { workout: Workout }) {
  const s = fitStore.use((s) => s),
    t = useTheme()
  return (
    <View style={{ gap: 12 }}>
      {workout.exercises.map((we) => {
        const ex = s.exercises.find((e) => e.id === we.exerciseId),
          stats = C.exStats(we, ex, C.latestBodyweight(s) ?? 0)
        let n = 0
        return (
          <Tap
            key={we.id}
            onPress={() => go(`/fitness/exercises/${we.exerciseId}`)}
          >
            <Frame style={{ padding: 16 }}>
              <Line style={{ justifyContent: "space-between", gap: 8 }}>
                <Copy weight="semibold" style={{ flex: 1 }}>
                  {ex?.name}
                </Copy>
                <Copy size={12} muted>
                  {stats.bestE1rm
                    ? `Est. 1-rep max ${C.kgShort(Math.round(stats.bestE1rm * 10) / 10)}`
                    : ""}
                </Copy>
              </Line>
              {we.note && (
                <Copy size={12} muted style={{ marginTop: 4 }}>
                  “{we.note}”
                </Copy>
              )}
              <Line style={{ marginTop: 8, gap: 6, flexWrap: "wrap" }}>
                {we.sets.map((x) => (
                  <Copy
                    key={x.id}
                    size={12}
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 8,
                      backgroundColor: C.isWorking(x) ? t.soft : `${t.warn}1a`,
                      color: C.isWorking(x) ? t.text : t.warn,
                    }}
                  >
                    {C.isWorking(x) ? `${++n}.` : "W"} {C.kgShort(x.weight)}×
                    {x.reps}
                  </Copy>
                ))}
              </Line>
            </Frame>
          </Tap>
        )
      })}
    </View>
  )
}
function Records({ prs, play = false }: { prs: C.Pr[]; play?: boolean }) {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    enter = useEnter()
  return (
    <View style={{ gap: 8 }}>
      {prs.map((p, i) => (
        <Animated.View
          key={`${p.exerciseId}-${p.kind}`}
          entering={play ? enter(120 * i) : undefined}
        >
          <Tap
            onPress={() => go(`/fitness/exercises/${p.exerciseId}`)}
            style={{
              padding: 12,
              borderRadius: 12,
              backgroundColor: `${t.warn}1a`,
            }}
          >
            <Line>
              <Trophy size={20} color={t.warn} />
              <View style={{ flex: 1 }}>
                <Copy weight="medium" lines={1}>
                  {s.exercises.find((e) => e.id === p.exerciseId)?.name}
                </Copy>
                <Copy size={12} muted>
                  {C.prLabel[p.kind]} PR
                </Copy>
              </View>
              <View style={{ alignItems: "flex-end" }}>
                <Copy weight="semibold">
                  {p.kind === "volume"
                    ? C.fmtVolume(p.value)
                    : C.kg(Math.round(p.value * 10) / 10)}
                </Copy>
                <Copy size={12} style={{ color: t.good }}>
                  +
                  {p.kind === "volume"
                    ? C.fmtVolume(p.value - p.prev)
                    : C.kg(Math.round((p.value - p.prev) * 10) / 10)}
                </Copy>
              </View>
            </Line>
          </Tap>
        </Animated.View>
      ))}
    </View>
  )
}
/** Active calories (estimated here) and the steps Apple Health counted
 * during the workout, with how the estimate was made one tap away. */
function Burn({ w }: { w: Workout }) {
  const t = useTheme(),
    s = fitStore.use((s) => s),
    [open, setOpen] = useState(false)
  const kcal = w.kcal ?? RN.workoutKcal(s, w),
    weight = RN.weightAt(s, w.startedAt)
  const figure = (icon: typeof Flame, value: string, label: string) => {
    const Icon = icon
    return (
      <View style={{ flex: 1 }}>
        <Line style={{ gap: 6 }}>
          <Icon size={18} color={t.fit} />
          <Copy size={24} weight="displayMedium">
            {value}
          </Copy>
        </Line>
        <Copy size={12} muted>
          {label}
        </Copy>
      </View>
    )
  }
  return (
    <Frame style={{ padding: 16, gap: 8 }}>
      <Line style={{ gap: 0, alignItems: "stretch" }}>
        {figure(
          Flame,
          `${kcal.toLocaleString("en-US")} kcal`,
          "Active calories, estimated",
        )}
        <View
          style={{
            flex: 1,
            paddingLeft: 12,
            marginLeft: 12,
            borderLeftWidth: 1,
            borderColor: border(t.line, 0.6),
          }}
        >
          {figure(
            Footprints,
            w.steps != null ? w.steps.toLocaleString("en-US") : "–",
            w.steps != null ? "Steps during it" : "Steps · from Apple Health",
          )}
        </View>
      </Line>
      <Tap
        onPress={() => setOpen((v) => !v)}
        style={{ alignSelf: "flex-start" }}
      >
        <Line style={{ gap: 6, minHeight: 32 }}>
          <Info size={14} color={t["chart-1"]} />
          <Copy size={12} style={{ color: t["chart-1"] }}>
            How calories are estimated
          </Copy>
        </Line>
      </Tap>
      {open && (
        <Copy size={12} muted>
          Lifting time at 3.5 METs, or 5 when you averaged 3+ working sets every
          10 minutes; timed walking or running sets from their speed (ACSM
          equations). Resting calories are left out, as in Apple Health's Active
          Energy. At {weight.kg} kg
          {weight.assumed
            ? " (no weigh-in yet, so 70 kg is assumed)."
            : " from your latest weigh-in."}
        </Copy>
      )}
    </Frame>
  )
}

export function WorkoutDetail({
  id,
  summary = false,
}: {
  id: string
  summary?: boolean
}) {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    w = s.workouts.find((w) => w.id === id),
    [menu, setMenu] = useState(false),
    [name, setName] = useState(w?.name ?? ""),
    [notes, setNotes] = useState(w?.notes ?? ""),
    // The exercises' sets shown as steppers, edited where they are shown.
    [editing, setEditing] = useState(false),
    mark = useEditMark(),
    // The summary alone plays and records it; the history page never does.
    celebrate = useCelebrate(id, summary)
  if (!w)
    return (
      <Screen title={summary ? "Summary" : "Workout"}>
        <Empty title="Workout not found" detail="It may have been deleted." />
      </Screen>
    )
  const totals = C.workoutTotals(s, w),
    prs = C.allPrs(s).filter((p) => p.workoutId === id),
    prev = C.finished(s)
      .filter(
        (x) => x.id !== id && x.name === w.name && x.startedAt < w.startedAt,
      )
      .at(-1),
    prevVol = prev ? C.workoutTotals(s, prev).volume : undefined,
    delta = prevVol
      ? Math.round(((totals.volume - prevVol) / prevVol) * 100)
      : undefined,
    week = C.sessionsByWeek(s, 1)[0]?.count ?? 0,
    stalled = w.exercises
      .filter((e) => C.isStalled(C.exerciseHistory(s, e.exerciseId)))
      .map((e) => s.exercises.find((x) => x.id === e.exerciseId)?.name)
  // A partial finish ("Finish and save"): the working sets it left out.
  const skipped = w.skipped ?? [],
    skippedSets = skipped.reduce((n, x) => n + x.sets, 0),
    planned = totals.planned + skippedSets
  // Nothing to celebrate when every set was removed before finishing.
  const play = summary && celebrate.play && totals.done > 0,
    shareUrl = `/fitness/share/${id}?template=${prs.length ? "pr" : "summary"}`
  const save = () =>
    A.updateWorkoutMeta(id, { name: name.trim() || w.name, notes })
  const repeat = () => {
    const result = A.startWorkout({ from: "repeat", workoutId: id })
    if (result.ok) go("/fitness/workout")
    else toast.error(result.reason)
  }
  const remove = () =>
    confirm(
      "Delete this workout?",
      prs.length
        ? `It holds ${prs.length} PR${prs.length > 1 ? "s" : ""} — they’ll be recomputed.`
        : "It's removed from your history.",
      () => {
        A.deleteWorkout(id)
        replace("/fitness/workouts")
      },
    )
  const heading = (title: string, action?: ReactNode) => (
    <View style={{ marginTop: -12, marginBottom: -12 }}>
      <SectionHeading action={action}>{title}</SectionHeading>
    </View>
  )
  const finishedOne = w.status === "finished"
  const stats = (
    <Line style={{ gap: 12 }}>
      {[
        { label: "Duration", value: C.fmtMin(totals.durationSec) },
        {
          label: summary ? "Sets" : "Volume",
          value: summary
            ? `${totals.done}/${totals.planned}`
            : C.fmtVolume(totals.volume),
        },
        {
          label: summary ? "Volume" : "Sets",
          value: summary ? C.fmtVolume(totals.volume) : String(totals.done),
        },
      ].map((x) => (
        <View key={x.label} style={{ flex: 1 }}>
          <Copy size={30} weight="displayMedium">
            {x.value}
          </Copy>
          <Copy size={12} muted>
            {x.label}
            {summary && x.label === "Volume" && delta !== undefined && (
              <Copy size={12} style={{ color: delta >= 0 ? t.good : t.bad }}>
                {" "}
                {delta >= 0 ? "▲" : "▼"}
                {Math.abs(delta)}% vs last
              </Copy>
            )}
          </Copy>
        </View>
      ))}
    </Line>
  )
  return (
    <Screen
      title={
        summary ? (skippedSets ? "Workout saved" : "Workout complete") : w.name
      }
      actions={
        <Line style={{ gap: 0 }}>
          <SavedMark state={mark.state} />
          {!summary && (
            <IconTap
              size={40}
              icon={Ellipsis}
              label="Workout options"
              onPress={() => setMenu(true)}
            />
          )}
        </Line>
      }
    >
      {summary ? (
        <>
          <Celebration
            kind="workout"
            title={skippedSets ? `${w.name} saved` : `${w.name} complete`}
            subtitle={`${C.relDay(w.startedAt)} · session ${week}/${s.settings.weeklyTarget} this week`}
            stats={[
              {
                label: "Duration",
                value: totals.durationSec,
                format: (n) => C.fmtMin(n),
              },
              {
                label: "Sets",
                value: totals.done,
                format: (n) => `${Math.round(n)}/${planned}`,
              },
              {
                label: "Volume",
                value: totals.volume,
                format: (n) => C.fmtVolume(n),
              },
            ]}
            play={play}
            first={play && celebrate.first}
          />
          {delta !== undefined && (
            <Copy
              size={12}
              style={{
                textAlign: "center",
                marginTop: -12,
                color: delta >= 0 ? t.good : t.bad,
              }}
            >
              Volume {delta >= 0 ? "▲" : "▼"}
              {Math.abs(delta)}% vs last
            </Copy>
          )}
          {skippedSets > 0 && (
            <Frame
              testID="skipped-sets"
              style={{
                padding: 12,
                gap: 4,
                borderColor: border(t.warn, 0.4),
                backgroundColor: border(t.warn, 0.1),
              }}
            >
              <Line>
                <SkipForward size={16} color={t.warn} />
                <Copy size={14} weight="semibold" style={{ color: t.warn }}>
                  {skippedSets} {skippedSets === 1 ? "set" : "sets"} skipped
                </Copy>
              </Line>
              {skipped.map((x) => (
                <Copy key={x.exerciseId} size={12} muted>
                  {s.exercises.find((e) => e.id === x.exerciseId)?.name ??
                    "Exercise"}{" "}
                  · {x.sets} of the plan not done
                </Copy>
              ))}
              <Copy size={12} muted>
                Not counted in volume, records or next time's suggestions.
              </Copy>
            </Frame>
          )}
          {totals.done > 0 && <Burn w={w} />}
          <Line style={{ gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button icon={Share2} onPress={() => go(shareUrl)}>
                Share
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button
                tone="quiet"
                onPress={() => {
                  save()
                  replace("/fitness")
                }}
              >
                Done
              </Button>
            </View>
          </Line>
          {heading("Name")}
          <TextInput
            accessibilityLabel="Workout name"
            value={name}
            onChangeText={setName}
            onBlur={() =>
              A.updateWorkoutMeta(id, { name: name.trim() || w.name })
            }
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.line,
              backgroundColor: t.card,
              fontFamily: fonts.medium,
              fontSize: 16,
              color: t.text,
            }}
          />
          {finishedOne && (
            <WhenLine
              w={w}
              mark={mark}
              withName={false}
              onMoved={refreshWorkoutSteps}
            />
          )}
        </>
      ) : (
        <>
          {finishedOne ? (
            <WhenLine
              w={w}
              mark={mark}
              withName
              suffix={w.source === "chat" ? " · logged from chat" : ""}
              onMoved={refreshWorkoutSteps}
            />
          ) : (
            <Copy size={14} muted>
              {new Date(w.startedAt).toLocaleString("en-PH", {
                weekday: "long",
                month: "short",
                day: "numeric",
                hour: "numeric",
                minute: "2-digit",
              })}
            </Copy>
          )}
          <Frame style={{ padding: 16 }}>{stats}</Frame>
          {w.status === "finished" && totals.done > 0 && <Burn w={w} />}
        </>
      )}
      {(prs.length > 0 || summary) && (
        <>
          {heading(
            summary && prs.length
              ? `${prs.length} new PR${prs.length > 1 ? "s" : ""}`
              : "Personal records",
          )}
          {prs.length ? (
            <Records prs={prs} play={play} />
          ) : (
            <Frame style={{ padding: 16 }}>
              <Copy size={14} muted>
                No PRs this time — consistency is what makes the next one.
              </Copy>
            </Frame>
          )}
        </>
      )}
      {summary && stalled.length > 0 && (
        <>
          {heading("Stalled lifts")}
          <Frame style={{ padding: 16 }}>
            <Copy size={14}>
              <Copy size={14} weight="medium">
                {stalled.join(", ")}
              </Copy>{" "}
              — no strength gain in 3 weeks. Try 10% lighter for a week or a new
              rep range.
            </Copy>
          </Frame>
        </>
      )}
      {summary && (
        <>
          {heading("Notes")}
          <TextInput
            accessibilityLabel="Workout notes"
            value={notes}
            onChangeText={setNotes}
            onBlur={() => A.updateWorkoutMeta(id, { notes })}
            placeholder="How did it feel? (optional)"
            placeholderTextColor={t.muted}
            multiline
            style={{
              minHeight: 80,
              padding: 12,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: t.line,
              backgroundColor: t.card,
              fontFamily: fonts.body,
              fontSize: 14,
              color: t.text,
              textAlignVertical: "top",
            }}
          />
        </>
      )}
      {heading(
        "Exercises",
        finishedOne ? (
          <IconTap
            size={40}
            icon={editing ? Check : Pencil}
            color={editing ? t.fit : undefined}
            label={
              editing ? "Done editing exercises" : "Edit exercises and sets"
            }
            onPress={() => setEditing(!editing)}
          />
        ) : undefined,
      )}
      {editing && finishedOne ? (
        <EditableSets w={w} mark={mark} />
      ) : (
        <Sets workout={w} />
      )}
      {!summary && w.notes && (
        <>
          {heading("Notes")}
          <Frame style={{ padding: 16 }}>
            <Copy size={14}>{w.notes}</Copy>
          </Frame>
        </>
      )}
      {!summary && (
        <Line style={{ marginTop: 8, gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Button
              tone="quiet"
              icon={Share2}
              onPress={() => go(`/fitness/share/${id}`)}
            >
              Share
            </Button>
          </View>
          <View style={{ flex: 1 }}>
            <Button icon={Repeat} onPress={repeat}>
              Repeat
            </Button>
          </View>
        </Line>
      )}
      {summary && (
        <Tap
          onPress={() => {
            A.deleteWorkout(id)
            replace("/fitness")
          }}
          style={{ padding: 12, alignItems: "center" }}
        >
          <Copy size={14} style={{ color: t.bad }}>
            Discard workout
          </Copy>
        </Tap>
      )}
      <Sheet title="Workout options" open={menu} onClose={() => setMenu(false)}>
        <Button
          tone="quiet"
          onPress={() => {
            setMenu(false)
            repeat()
          }}
        >
          Repeat
        </Button>
        <Button
          tone="quiet"
          onPress={() => {
            const tpl = A.saveAsTemplate(id, w.name)
            setMenu(false)
            if (tpl) go(`/fitness/templates/${tpl.id}`)
          }}
        >
          Save as template
        </Button>
        <Button
          tone="quiet"
          onPress={() => {
            setMenu(false)
            go(`/fitness/share/${id}`)
          }}
        >
          Share
        </Button>
        <Button
          tone="danger"
          onPress={() => {
            setMenu(false)
            remove()
          }}
        >
          Delete
        </Button>
      </Sheet>
    </Screen>
  )
}
