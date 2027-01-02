import {
  EVERY_DAY,
  type ScheduleSlot,
  WEEKDAY_SHORT,
} from "@domain/habits/data"
import { View } from "react-native"
import { useTheme } from "../theme"
import { Actions, Button, Card, DateField, Title } from "../ui"

/** The most slots a schedule holds: the server's limit (habits schema). */
const MAX_SLOTS = 7
/** Every slot on ``days``, each keeping its own time; slots that end up
 * the same (days and time) collapse to one. */
function onDays(slots: ScheduleSlot[], days: number[]): ScheduleSlot[] {
  const seen = new Set<string>()
  return slots
    .map((s) => ({ ...s, days: [...days] }))
    .filter((s) => {
      const key = s.time ?? ""
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}
export function Schedule({
  value,
  onChange,
}: {
  value: ScheduleSlot[]
  onChange: (slots: ScheduleSlot[]) => void
}) {
  const t = useTheme()
  return (
    <Card>
      <Title>Schedule</Title>
      {value.map((slot, index) => (
        <View
          key={index}
          style={
            index > 0
              ? {
                  borderTopWidth: 1,
                  borderColor: t.line,
                  paddingTop: 16,
                  marginTop: 8,
                }
              : undefined
          }
        >
          <Actions>
            {WEEKDAY_SHORT.map((name, day) => (
              <Button
                key={name}
                tone={slot.days.includes(day) ? "primary" : "quiet"}
                small
                onPress={() =>
                  onChange(
                    value.map((s, i) =>
                      i === index
                        ? {
                            ...s,
                            days: s.days.includes(day)
                              ? s.days.filter((d) => d !== day)
                              : [...s.days, day],
                          }
                        : s,
                    ),
                  )
                }
              >
                {name}
              </Button>
            ))}
          </Actions>
          <DateField
            mode="time"
            label="Time"
            clearable
            placeholder="Any time"
            value={slot.time ?? ""}
            onChangeText={(time) =>
              onChange(
                value.map((s, i) =>
                  i === index ? { ...s, time: time || undefined } : s,
                ),
              )
            }
          />
          {value.length > 1 && (
            <Button
              tone="quiet"
              onPress={() => onChange(value.filter((_, i) => i !== index))}
            >
              Remove time slot
            </Button>
          )}
        </View>
      ))}
      <Actions>
        {/* Shortcuts set the days of every slot and keep the times picked. */}
        <Button tone="quiet" onPress={() => onChange(onDays(value, EVERY_DAY))}>
          Every day
        </Button>
        <Button
          tone="quiet"
          onPress={() => onChange(onDays(value, [1, 2, 3, 4, 5]))}
        >
          Weekdays
        </Button>
        {value.length < MAX_SLOTS && (
          <Button
            tone="quiet"
            onPress={() =>
              onChange([...value, { days: [...(value.at(-1)?.days ?? [])] }])
            }
          >
            Add another time
          </Button>
        )}
      </Actions>
    </Card>
  )
}
export function validSchedule(slots: ScheduleSlot[]) {
  return (
    slots.some((s) => s.days.length > 0) &&
    slots.every((s) => !s.time || /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time))
  )
}
