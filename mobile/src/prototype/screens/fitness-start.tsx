import {
  type StartFrom,
  type StartResult,
  startWorkout,
} from "@domain/fitness/actions"
import * as C from "@domain/fitness/calc"
import type { Workout } from "@domain/fitness/data"
import { fitStore } from "@domain/fitness/store"
import { Dumbbell, Plus, Repeat } from "lucide-react-native"
import { useRef, useState } from "react"
import { View } from "react-native"
import { toast } from "sonner-native"
import { Copy, chosen, Line, Tap } from "../native-kit"
import { go } from "../navigation"
import { useTheme } from "../theme"
import { Sheet } from "../ui"
/** Where the logger goes once a workout has started: an empty one opens
 * straight on the exercise picker. */
export const workoutHref = (empty: boolean) =>
  empty ? "/fitness/workout?add=1" : "/fitness/workout"

/** A start as a URL value: "empty", "template:<id>" or "repeat:<id>". */
export const startCode = (o: StartFrom) =>
  o.from === "empty"
    ? "empty"
    : o.from === "template"
      ? `template:${o.templateId}`
      : `repeat:${o.workoutId}`
export function parseStart(code?: string): StartFrom | undefined {
  if (code === "empty") return { from: "empty" }
  const [from, id] = (code ?? "").split(":")
  if (!id) return undefined
  if (from === "template") return { from, templateId: id }
  if (from === "repeat") return { from, workoutId: id }
  return undefined
}
/** Whether the running workout already is what ``o`` would start. */
function sameStart(w: Workout, o: StartFrom) {
  if (o.from === "template") return w.templateId === o.templateId
  if (o.from === "repeat") {
    const src = fitStore.get().workouts.find((x) => x.id === o.workoutId)
    return !!src?.templateId && src.templateId === w.templateId
  }
  return false
}
/** Where a start goes: the logger, or, when another workout was already
 * running, the logger asking whether to switch it to this one. */
export function afterStart(
  r: Extract<StartResult, { ok: true }>,
  o: StartFrom,
): string {
  if (r.resumed && !sameStart(r.workout, o))
    return `/fitness/workout?switch=${encodeURIComponent(startCode(o))}`
  return workoutHref(!r.resumed && !r.workout.exercises.length)
}

export function StartWorkoutSheet({
  onClose,
  onStarted,
  onPick,
}: {
  onClose: () => void
  /** Already on the logger: what to do instead of navigating to it
   * (``empty``: the workout has no exercises yet). */
  onStarted?: (empty: boolean) => void
  /** Switching the running workout: the routine picked, handed back once
   * the sheet is gone instead of starting anything. */
  onPick?: (o: StartFrom) => void
}) {
  const [open, setOpen] = useState(true),
    // Run once the sheet's modal is fully gone: iOS ignores a navigation or
    // another sheet presented while this one is still leaving, which left
    // "Empty workout" looking like it did nothing.
    then = useRef<(() => void) | null>(null),
    leave = (next?: () => void) => {
      then.current = next ?? null
      setOpen(false)
    }
  const s = fitStore.use((s) => s),
    t = useTheme(),
    // Highlight today's scheduled workout; fall back to the round-robin
    // guess on a rest day or when no routine is set.
    next = C.scheduledTemplate(s) ?? C.nextTemplate(s),
    running = s.workouts.find(
      (w) => w.id === s.activeId && w.status === "in_progress",
    ),
    [err, setErr] = useState<{ reason: string; href?: string }>()
  const begin = (opts: StartFrom) => {
    if (onPick) return leave(() => onPick(opts))
    const r = startWorkout(opts)
    if (!r.ok) {
      setErr(r)
      // The banner sits at the top of the sheet, out of view of the rows
      // further down.
      toast.error(r.reason)
      return
    }
    const empty = !r.resumed && !r.workout.exercises.length
    leave(() =>
      onStarted && !r.resumed ? onStarted(empty) : go(afterStart(r, opts)),
    )
  }
  return (
    <Sheet
      title={onPick ? "Switch to" : "Start workout"}
      open={open}
      onClose={() => leave()}
      onClosed={() => {
        onClose()
        then.current?.()
      }}
    >
      <Copy size={14} muted>
        {onPick
          ? "Same workout and start time; the plan changes to what you pick."
          : "Sets prefill from last time, with the suggested weight or rep increase."}
      </Copy>
      {err && (
        <Tap
          onPress={() => {
            const href = err.href
            if (href) leave(() => go(href))
          }}
          style={{
            padding: 12,
            borderRadius: 12,
            backgroundColor: `${t.warn}26`,
          }}
        >
          <Copy size={14} style={{ color: t.warn }}>
            {err.reason}
            {err.href ? " Open it" : ""}
          </Copy>
        </Tap>
      )}
      {s.templates
        // Switching: the routine already running is not a choice.
        .filter((tpl) => !onPick || tpl.id !== running?.templateId)
        .map((tpl) => {
          const last = C.lastOfTemplate(s, tpl.id),
            sug = tpl.items[0]
              ? C.suggestion(s, tpl.items[0].exerciseId)
              : undefined,
            Icon = last ? Repeat : Dumbbell
          return (
            <Tap
              key={tpl.id}
              onPress={() =>
                begin(
                  last
                    ? { from: "repeat", workoutId: last.id }
                    : { from: "template", templateId: tpl.id },
                )
              }
              style={{
                ...chosen(t, next?.id === tpl.id),
                padding: 12,
                borderRadius: 16,
              }}
            >
              <Line>
                <View
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: `${t.fit}26`,
                  }}
                >
                  <Icon size={20} color={t.fit} />
                </View>
                <View style={{ flex: 1 }}>
                  <Line style={{ gap: 8, flexWrap: "wrap" }}>
                    <Copy weight="medium">
                      {last ? "Repeat last " : ""}
                      {tpl.name}
                    </Copy>
                    {next?.id === tpl.id && (
                      <Copy size={12} style={{ color: t.fit }}>
                        Up next
                      </Copy>
                    )}
                  </Line>
                  <Copy size={12} muted>
                    {last ? C.relDay(last.startedAt) : "Template"} ·{" "}
                    {tpl.items.length} exercises
                    {!last
                      ? " · never done"
                      : sug && sug.kind !== "new"
                        ? ` · ${s.exercises
                            .find((e) => e.id === tpl.items[0].exerciseId)
                            ?.name.split(" ")
                            .slice(-2)
                            .join(" ")} ${sug.badge}`
                        : ""}
                  </Copy>
                </View>
              </Line>
            </Tap>
          )
        })}
      <Tap onPress={() => begin({ from: "empty" })} style={{ padding: 12 }}>
        <Line>
          <Plus size={20} color={t.text} />
          <View>
            <Copy weight="medium">Empty workout</Copy>
            <Copy size={12} muted>
              {onPick
                ? "Clear the plan; add exercises as you go"
                : "Add exercises as you go"}
            </Copy>
          </View>
        </Line>
      </Tap>
      <Tap onPress={() => leave(() => go("/fitness/templates"))}>
        <Copy size={14} muted style={{ textAlign: "center" }}>
          Manage templates
        </Copy>
      </Tap>
    </Sheet>
  )
}
