// The Habits page's look back over a period. Kai, 2026-12-06: it must be
// forgiving and understanding, and always give a change in mindset and
// recommended action steps. So it leads with what was done, reads the misses
// as information about the plan rather than a grade, and ends on at most
// three small steps built from the person's own habits.

export interface ReflectionInput {
  days: number
  done: number
  missed: number
  /** The weekday with the most misses, as "Mon"… or undefined when none. */
  hardestDay?: string
  /** The habit kept most often this period. */
  steadiest?: { name: string; rate: number }
  /** Habits kept under half the time, any order. */
  low: { id: string; name: string; rate: number }[]
  /** Runs that ended this period, oldest first. */
  ended: { id: string; name: string; length: number }[]
}
export interface ReflectionStep {
  text: string
  /** The habit the step is about; none for a step about the whole list. */
  habitId?: string
}
export interface Reflection {
  lead: string
  mindset: string
  steps: ReflectionStep[]
}

const FULL_DAY: Record<string, string> = {
  Mon: "Monday",
  Tue: "Tuesday",
  Wed: "Wednesday",
  Thu: "Thursday",
  Fri: "Friday",
  Sat: "Saturday",
  Sun: "Sunday",
}
const pct = (v: number) => `${Math.round(v * 100)}%`
/** How many low habits means the list itself is the problem. */
export const TOO_MANY_LOW = 5

export function habitReflection(x: ReflectionInput): Reflection {
  const lowest = [...x.low].sort((a, b) => a.rate - b.rate)[0],
    longest = [...x.ended].sort((a, b) => b.length - a.length)[0],
    latest = x.ended.at(-1),
    crowded = x.low.length >= TOO_MANY_LOW
  const lead =
    x.done > 0
      ? `You showed up ${x.done.toLocaleString("en-US")} ${x.done === 1 ? "time" : "times"} in ${x.days} days.${
          x.steadiest && x.steadiest.rate >= 0.6
            ? ` ${x.steadiest.name} is your steadiest at ${pct(x.steadiest.rate)}.`
            : ""
        }`
      : "A quiet stretch. Those happen, and they end."
  const mindset = crowded
    ? "Missing this many usually means the list is too long, not that you lack discipline. A few habits kept most days do more than many kept rarely."
    : longest
      ? `A run ending doesn't erase it. The ${longest.length} days of ${longest.name} still happened, and restarting is easier than starting was.`
      : x.missed > 0
        ? "Missed days are information, not a grade. They show where the plan asks for more than the day has."
        : "Nothing slipped. Keep the pace you can hold."
  const steps: ReflectionStep[] = []
  if (crowded)
    steps.push({
      text: "Pick the 3 that matter most and pause the rest for two weeks.",
    })
  if (lowest && lowest.rate < 0.15)
    steps.push({
      text: `Make ${lowest.name} smaller. A 2-minute version still counts.`,
      habitId: lowest.id,
    })
  if (x.hardestDay && x.missed > 0)
    steps.push({
      text: `${FULL_DAY[x.hardestDay] ?? x.hardestDay}s are your hardest day. Choose one habit to protect then, and let the others go.`,
    })
  if (latest && latest.id !== lowest?.id)
    steps.push({
      text: `Start ${latest.name} again today. Day 1 is the one that counts.`,
      habitId: latest.id,
    })
  return { lead, mindset, steps: steps.slice(0, 3) }
}
