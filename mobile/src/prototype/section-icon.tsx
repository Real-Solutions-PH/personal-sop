import {
  Activity,
  Archive,
  Bell,
  BookOpen,
  CalendarDays,
  ChartNoAxesCombined,
  CheckSquare,
  Clock,
  Database,
  Dumbbell,
  Flame,
  Gauge,
  HeartPulse,
  History,
  Info,
  LayoutList,
  ListChecks,
  type LucideIcon,
  MessageCircle,
  Mic,
  Palette,
  Ruler,
  Settings2,
  ShieldCheck,
  Sparkles,
  Tags,
  Target,
  Users,
  Utensils,
  Wallet,
} from "lucide-react-native"
import type { ReactNode } from "react"
import { useTheme } from "./theme"

// Keep the same heading recognizable wherever it appears. Screens can
// supply a more specific icon for a dynamic section, such as a habit.
const icons = new Map<string, LucideIcon>()
function register(icon: LucideIcon, ...titles: string[]) {
  for (const title of titles) icons.set(title, icon)
}
register(
  History,
  "History",
  "Your history",
  "Recent logs",
  "Past months",
  "Last runs",
  "Recent and yours",
  "Archived entries",
)
register(
  CalendarDays,
  "Calendar",
  "Today",
  "Schedule",
  "Day",
  "Day & time",
  "Next dates",
  "Last 12 weeks",
  "Next 7 days",
  "No-spend calendar",
)
register(Clock, "Screen time", "Sessions", "Range")
register(
  Target,
  "Goals",
  "Goal",
  "Shared goals",
  "Goal on the card",
  "Daily targets",
  "Next focus",
)
register(
  ChartNoAxesCombined,
  "Progress",
  "Recent progress",
  "Patterns",
  "Forecast",
  "Overall",
  "How it's going",
  "What to improve",
  "Wins",
)
register(
  Sparkles,
  "AI",
  "AI for meals",
  "Fern’s review",
  "Memory",
  "Model",
  "Saved and logged by Fern",
  "Yours and Fern’s",
)
register(
  Dumbbell,
  "Exercises",
  "In routines",
  "Routine",
  "Routines",
  "Training",
  "Where you trained",
)
register(Activity, "Steps", "Splits", "Pace", "Runs that ended")
register(HeartPulse, "Apple Health", "Body", "Mood")
register(Flame, "Streaks", "Calories and macros")
register(
  Utensils,
  "Built-in estimates",
  "Meals",
  "Logged by you",
  "Database foods you ate",
  "Food databases",
)
register(Ruler, "Amount", "Life Score weights")
register(Gauge, "Stay under", "Limits")
register(Bell, "Notifications", "Bill reminders", "Reminders")
register(
  Wallet,
  "Money",
  "Loans",
  "Joint accounts",
  "Shared budgets",
  "Where it went",
  "Who spent what",
  "Who put in what",
  "Left over each month",
)
register(ListChecks, "Habit", "Habits", "Smart views", "Lists", "By list")
register(CheckSquare, "Tasks", "Still open", "Included")
register(
  BookOpen,
  "Reflection",
  "Honest reflection",
  "Entries",
  "Your note",
  "Write log",
)
register(Tags, "By category", "Tags", "Categories")
register(Archive, "Archived")
register(Mic, "Hands-free", "Language & voice")
register(Database, "Data", "Your data", "Imports", "Server")
register(
  Settings2,
  "Settings",
  "Sections & settings",
  "Defaults",
  "Manage",
  "App",
  "Auto-save or confirm",
)
register(Palette, "Appearance")
register(
  ShieldCheck,
  "Privacy",
  "Sharing & privacy",
  "Sign-in",
  "Data & account",
  "Danger zone",
)
register(Users, "Shared with", "Friends", "Groups")
register(MessageCircle, "Feedback")
register(Info, "About", "Help", "How it works")

export function SectionIcon({
  title,
  icon,
}: {
  title: ReactNode
  icon?: LucideIcon
}) {
  const t = useTheme()
  const label = typeof title === "string" ? title.split(" · ")[0] : ""
  const Icon = icon ?? icons.get(label) ?? LayoutList
  return <Icon size={14} color={t.muted} accessible={false} />
}
