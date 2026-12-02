import * as A from "@domain/fitness/actions"
import * as C from "@domain/fitness/calc"
import { lastOfTemplate, relDay } from "@domain/fitness/calc"
import {
  type Exercise,
  muscleLabel,
  type TemplateItem,
} from "@domain/fitness/data"
import { fitStore } from "@domain/fitness/store"
import { useFocusEffect } from "expo-router"
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Check,
  ChevronRight,
  CopyPlus,
  LayoutList,
  Minus,
  Play,
  Plus,
  Trash2,
  Users,
  X,
} from "lucide-react-native"
import { useCallback, useState } from "react"
import { BackHandler, TextInput, View } from "react-native"
import { toast } from "sonner-native"
import { SavedMark, useAutosave } from "../autosave"
import {
  border,
  Copy,
  Frame,
  IconTap,
  Line,
  SectionHeading,
  Tap,
} from "../native-kit"
import { go, replace, useBackTo } from "../navigation"
import { fonts, useTheme } from "../theme"
import { Button, Empty, Screen, Sheet } from "../ui"
import { CreateExerciseRow, ExerciseEditor } from "./fitness"
import { BuiltInMark } from "./fitness-exercises"
import { ShareWorkout } from "./fitness-share-sheet"
import { afterStart } from "./fitness-start"

/** A timed exercise's goal in a template: 5-minute steps for cardio
 * (walk 20 minutes), 15 seconds otherwise (hold a plank 1:00). Stepping
 * below the smallest step clears the goal. */
function GoalStepper({
  item,
  exercise,
  onChange,
}: {
  item: TemplateItem
  exercise: Exercise | undefined
  onChange: (targetSec: number | undefined) => void
}) {
  const t = useTheme()
  const step = exercise?.muscle === "cardio" ? 300 : 15
  const goal = item.targetSec
  return (
    <Line style={{ gap: 4 }}>
      <IconTap
        size={32}
        icon={Minus}
        background={t.soft}
        label="Shorter goal"
        onPress={() => onChange(goal && goal > step ? goal - step : undefined)}
      />
      <Copy size={14} style={{ width: 64, textAlign: "center" }}>
        {goal ? C.fmtSpan(goal) : "No goal"}
      </Copy>
      <IconTap
        size={32}
        icon={Plus}
        background={t.soft}
        label="Longer goal"
        onPress={() => onChange(Math.min(86400, (goal ?? 0) + step))}
      />
    </Line>
  )
}

/** The credit a shared copy carries: who it came from. */
function SharedFrom({ name }: { name: string }) {
  const t = useTheme()
  return (
    <Line style={{ gap: 6 }}>
      <Users size={13} color={t.muted} />
      <Copy size={13} muted style={{ flexShrink: 1 }}>
        from {name}
      </Copy>
    </Line>
  )
}

export function Templates({ id }: { id?: string }) {
  const s = fitStore.use((s) => s),
    t = useTheme(),
    existing = s.templates.find((x) => x.id === id),
    [name, setName] = useState(existing?.name ?? ""),
    [items, setItems] = useState<TemplateItem[]>(existing?.items ?? []),
    exOf = (item: TemplateItem) =>
      s.exercises.find((e) => e.id === item.exerciseId),
    [picker, setPicker] = useState(false),
    // The row whose exercise the picker swaps, or null when it adds.
    [swapAt, setSwapAt] = useState<number | null>(null),
    [selected, setSelected] = useState<string[]>([]),
    [creating, setCreating] = useState<string | null>(null),
    // "Create" in the picker: opened once the picker is gone (iOS will not
    // present the editor while the picker is still leaving).
    [handoff, setHandoff] = useState<string | null>(null),
    [query, setQuery] = useState(""),
    backTo = useBackTo(),
    // The Templates list belongs to the Weekly routine ("Workouts ·
    // Manage"): its back always lands there, not wherever the stack was.
    toRoutine = useCallback(() => backTo("/fitness/routine"), [backTo])
  // Android's hardware back follows the header's: the list returns to the
  // Weekly routine. A template (``id``) keeps the stack's back.
  useFocusEffect(
    useCallback(() => {
      if (id) return
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        toRoutine()
        return true
      })
      return () => sub.remove()
    }, [id, toRoutine]),
  )
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= items.length) return
    const next = [...items]
    ;[next[i], next[j]] = [next[j], next[i]]
    setItems(next)
  }
  /** Puts ``exerciseId`` in row ``i``'s place: same position, same sets.
   * A goal time only carries over between two timed exercises. */
  const swap = (i: number, exerciseId: string) => {
    const ex = s.exercises.find((e) => e.id === exerciseId)
    setItems((now) =>
      now.map((x, j) => {
        if (j !== i) return x
        const { targetSec, ...rest } = x
        return C.isTimed(ex) && targetSec
          ? { ...rest, exerciseId, targetSec }
          : { ...rest, exerciseId }
      }),
    )
  }
  const save = () => {
    const result = A.upsertTemplate({
      id: existing?.id,
      name: name.trim() || "Untitled",
      items,
    })
    return result
  }
  // Editing a routine that exists saves as you go; a new one waits for
  // the header's Save (it is not a routine until it is saved once).
  const saved = useAutosave(
    { name, items },
    () => {
      // Not after Delete: leaving flushes a waiting edit. Never a built-in.
      if (
        existing &&
        !existing.builtIn &&
        fitStore.get().templates.some((x) => x.id === existing.id)
      )
        save()
    },
    {
      invalid: items.length ? undefined : "Add an exercise to save",
    },
  )
  if (!id)
    return (
      <Screen
        title="Templates"
        onBack={toRoutine}
        actions={
          <IconTap
            size={40}
            icon={Plus}
            label="New template"
            onPress={() => go("/fitness/templates/new")}
          />
        }
      >
        <View style={{ marginTop: 4 }}>
          {s.templates.map((template) => {
            const last = lastOfTemplate(s, template.id)
            return (
              <Tap
                key={template.id}
                onPress={() => go(`/fitness/templates/${template.id}`)}
                style={{ paddingHorizontal: 4, paddingVertical: 12 }}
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
                    <LayoutList size={20} color={t.fit} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Copy weight="medium">{template.name}</Copy>
                    {template.sharedFrom && (
                      <SharedFrom name={template.sharedFrom} />
                    )}
                    <Copy size={14} muted>
                      {C.templateSummary(template.items, s.exercises)} ·{" "}
                      {last ? `last ${relDay(last.startedAt)}` : "never used"}
                    </Copy>
                  </View>
                  {template.builtIn && <BuiltInMark />}
                  <ChevronRight size={16} color={t.muted} />
                </Line>
              </Tap>
            )
          })}
        </View>
        {!s.templates.length && (
          <Empty
            title="No templates yet"
            detail="Workouts you log land here, or build one now."
            action={
              <Button onPress={() => go("/fitness/templates/new")}>
                New template
              </Button>
            }
          />
        )}
      </Screen>
    )
  if (id !== "new" && !existing)
    return (
      <Screen title="Template">
        <Empty title="Template not found" />
      </Screen>
    )
  // A built-in routine is read-only: start it, or copy it to customise.
  if (existing?.builtIn)
    return (
      <Screen
        title={existing.name}
        actions={
          <ShareWorkout
            name={existing.name}
            what={() => ({ kind: "template", templateId: existing.id })}
          />
        }
      >
        <View style={{ marginTop: -8 }}>
          <BuiltInMark />
        </View>
        <View style={{ marginTop: -12 }}>
          <SectionHeading>Exercises</SectionHeading>
          <Frame>
            {existing.items.map((item, i) => (
              <Line
                key={`${item.exerciseId}-${i}`}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 12,
                  gap: 8,
                  borderTopWidth: i ? 1 : 0,
                  borderColor: border(t.line, 0.6),
                }}
              >
                <Copy weight="medium" style={{ flex: 1, flexShrink: 1 }}>
                  {exOf(item)?.name}
                </Copy>
                <Copy size={14} muted>
                  {C.isTimed(exOf(item))
                    ? item.targetSec
                      ? C.fmtSpan(item.targetSec)
                      : "No goal"
                    : `${item.sets} sets`}
                </Copy>
              </Line>
            ))}
          </Frame>
        </View>
        <View style={{ marginTop: 12, gap: 8 }}>
          <Button
            icon={Play}
            disabled={!existing.items.length}
            onPress={() => {
              const o = { from: "template", templateId: existing.id } as const,
                r = A.startWorkout(o)
              if (r.ok) go(afterStart(r, o))
              else toast.error(r.reason)
            }}
          >
            Start this template
          </Button>
          <Button
            tone="quiet"
            icon={CopyPlus}
            onPress={() => {
              const copy = A.copyTemplate(existing.id)
              if (copy) replace(`/fitness/templates/${copy.id}`)
            }}
          >
            Copy to my templates
          </Button>
        </View>
      </Screen>
    )
  return (
    <Screen
      title={existing ? "Edit template" : "New template"}
      actions={
        existing ? (
          <Line style={{ gap: 4 }}>
            <SavedMark state={saved} />
            <ShareWorkout
              name={existing.name}
              what={() => ({ kind: "template", templateId: existing.id })}
            />
          </Line>
        ) : (
          <Button
            small
            disabled={!items.length}
            onPress={() => {
              save()
              backTo("/fitness/templates")
            }}
          >
            Save
          </Button>
        )
      }
    >
      <TextInput
        accessibilityLabel="Template name"
        value={name}
        onChangeText={setName}
        placeholder="Template name (e.g. Push B)"
        placeholderTextColor={t.muted}
        style={{
          height: 48,
          paddingHorizontal: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: t.line,
          fontFamily: fonts.body,
          fontSize: 18,
          color: t.text,
        }}
      />
      {existing?.sharedFrom && (
        <View style={{ marginTop: -8 }}>
          <SharedFrom name={existing.sharedFrom} />
        </View>
      )}
      <View style={{ marginTop: -12 }}>
        <SectionHeading>Exercises</SectionHeading>
        {!items.length ? (
          <Frame style={{ padding: 16 }}>
            <Copy size={14} muted style={{ textAlign: "center" }}>
              An empty template can’t be saved — add at least one exercise.
            </Copy>
          </Frame>
        ) : (
          <Frame>
            {items.map((item, i) => (
              <Line
                key={`${item.exerciseId}-${i}`}
                style={{
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                  gap: 8,
                  borderTopWidth: i ? 1 : 0,
                  borderColor: border(t.line, 0.6),
                }}
              >
                <View>
                  <IconTap
                    size={20}
                    icon={ArrowUp}
                    label={`Move ${s.exercises.find((e) => e.id === item.exerciseId)?.name} up`}
                    color={i ? t.muted : border(t.muted, 0.3)}
                    onPress={() => move(i, -1)}
                  />
                  <IconTap
                    size={20}
                    icon={ArrowDown}
                    label={`Move ${s.exercises.find((e) => e.id === item.exerciseId)?.name} down`}
                    color={
                      i === items.length - 1 ? border(t.muted, 0.3) : t.muted
                    }
                    onPress={() => move(i, 1)}
                  />
                </View>
                <Tap
                  label={`Swap ${exOf(item)?.name ?? "exercise"}`}
                  hint="Pick another exercise for this spot; its sets stay"
                  onPress={() => {
                    setSwapAt(i)
                    setQuery("")
                    setPicker(true)
                  }}
                  style={{ flex: 1, minHeight: 44, justifyContent: "center" }}
                >
                  <Line style={{ gap: 6 }}>
                    <ArrowLeftRight size={14} color={t.fit} />
                    {/* Two lines before it cuts off: a long name reads whole. */}
                    <Copy
                      weight="medium"
                      lines={2}
                      style={{ flex: 1, flexShrink: 1 }}
                    >
                      {exOf(item)?.name}
                    </Copy>
                  </Line>
                </Tap>
                {C.isTimed(exOf(item)) ? (
                  <GoalStepper
                    item={item}
                    exercise={exOf(item)}
                    onChange={(targetSec) =>
                      setItems(
                        items.map((x, j) => {
                          if (j !== i) return x
                          const { targetSec: _, ...rest } = x
                          return targetSec ? { ...rest, targetSec } : rest
                        }),
                      )
                    }
                  />
                ) : (
                  <Line style={{ gap: 4 }}>
                    <IconTap
                      size={32}
                      icon={Minus}
                      background={t.soft}
                      label="Fewer sets"
                      onPress={() =>
                        setItems(
                          items.map((x, j) =>
                            j === i
                              ? { ...x, sets: Math.max(1, x.sets - 1) }
                              : x,
                          ),
                        )
                      }
                    />
                    <Copy size={14} style={{ width: 48, textAlign: "center" }}>
                      {item.sets} sets
                    </Copy>
                    <IconTap
                      size={32}
                      icon={Plus}
                      background={t.soft}
                      label="More sets"
                      onPress={() =>
                        setItems(
                          items.map((x, j) =>
                            j === i
                              ? { ...x, sets: Math.min(10, x.sets + 1) }
                              : x,
                          ),
                        )
                      }
                    />
                  </Line>
                )}
                <IconTap
                  size={20}
                  icon={X}
                  label="Remove exercise"
                  onPress={() => setItems(items.filter((_, j) => j !== i))}
                />
              </Line>
            ))}
          </Frame>
        )}
      </View>
      <Button
        tone="quiet"
        icon={Plus}
        onPress={() => {
          setSelected([])
          setSwapAt(null)
          setPicker(true)
        }}
      >
        Add exercise
      </Button>
      {existing && (
        <View style={{ marginTop: 12, gap: 8 }}>
          <Button
            icon={Play}
            disabled={!items.length}
            onPress={() => {
              const result = save(),
                o = { from: "template", templateId: result.id } as const,
                r = A.startWorkout(o)
              if (r.ok) go(afterStart(r, o))
              else toast.error(r.reason)
            }}
          >
            Start this template
          </Button>
          <Tap
            onPress={() => {
              A.deleteTemplate(existing.id)
              backTo("/fitness/templates")
            }}
            style={{
              height: 44,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Line style={{ gap: 8 }}>
              <Trash2 size={16} color={t.bad} />
              <Copy size={14} weight="medium" style={{ color: t.bad }}>
                Delete template
              </Copy>
            </Line>
          </Tap>
        </View>
      )}
      <Sheet
        title={
          swapAt === null
            ? "Add exercises"
            : `Swap ${(items[swapAt] && exOf(items[swapAt])?.name) ?? "exercise"}`
        }
        open={picker}
        onClose={() => setPicker(false)}
        // Pinned on the keyboard: searching never hides the way out.
        footer={
          swapAt === null && (
            <Button
              disabled={!selected.length}
              onPress={() => {
                setItems([
                  ...items,
                  ...selected.map((exerciseId) => ({ exerciseId, sets: 3 })),
                ])
                setPicker(false)
              }}
            >
              {selected.length
                ? `Add ${selected.length} exercise${selected.length === 1 ? "" : "s"}`
                : "Add exercises"}
            </Button>
          )
        }
        onClosed={() => {
          if (handoff === null) return
          setCreating(handoff)
          setHandoff(null)
        }}
      >
        <TextInput
          accessibilityLabel="Search exercises"
          value={query}
          onChangeText={setQuery}
          placeholder="Search exercises"
          placeholderTextColor={t.muted}
          style={{
            height: 40,
            borderWidth: 1,
            borderColor: t.line,
            borderRadius: 8,
            paddingHorizontal: 12,
            fontFamily: fonts.body,
            color: t.text,
          }}
        />
        {s.exercises
          .filter(
            (e) =>
              !e.archived &&
              e.name.toLowerCase().includes(query.trim().toLowerCase()),
          )
          .map((e) => (
            <Tap
              key={e.id}
              label={swapAt === null ? undefined : `Swap to ${e.name}`}
              onPress={() => {
                // Swapping is one pick: it lands in the row's place at once.
                if (swapAt !== null) {
                  swap(swapAt, e.id)
                  setPicker(false)
                  return
                }
                setSelected(
                  selected.includes(e.id)
                    ? selected.filter((x) => x !== e.id)
                    : [...selected, e.id],
                )
              }}
              style={{ paddingVertical: 8 }}
            >
              <Line>
                {swapAt === null && (
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: selected.includes(e.id) ? t.fit : t.line,
                      backgroundColor: selected.includes(e.id)
                        ? t.fit
                        : "transparent",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {selected.includes(e.id) && (
                      <Check size={16} color={t.bg} />
                    )}
                  </View>
                )}
                <View>
                  <Copy weight="medium">{e.name}</Copy>
                  <Copy size={12} muted>
                    {muscleLabel(e.muscle)} · {e.equipment}
                  </Copy>
                </View>
              </Line>
            </Tap>
          ))}
        <CreateExerciseRow
          query={query}
          onPress={(name) => {
            setHandoff(name)
            setPicker(false)
          }}
        />
      </Sheet>
      {creating !== null && (
        <ExerciseEditor
          key="new-exercise"
          open
          initialName={creating}
          onClose={() => setCreating(null)}
          onSaved={(e) => {
            // Swapping: the new exercise takes the row's place.
            if (swapAt !== null) {
              swap(swapAt, e.id)
              return
            }
            // The new exercise joins the template with anything already ticked.
            setItems([
              ...items,
              ...[...selected, e.id].map((exerciseId) => ({
                exerciseId,
                sets: 3,
              })),
            ])
            setSelected([])
          }}
        />
      )}
    </Screen>
  )
}
