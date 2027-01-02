import {
  Archive,
  ArrowRight,
  Check,
  Copy,
  Download,
  type LucideIcon,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Share2,
  Trash2,
  Undo2,
  X,
} from "lucide-react-native"

// Explicit icons win. Give shared actions the same symbol across screens.
const actions: [RegExp, LucideIcon][] = [
  [/^save\b/i, Save],
  [/^(edit|fix|rename|change)\b/i, Pencil],
  [/^(duplicate|copy)\b/i, Copy],
  [/^(delete|remove)\b/i, Trash2],
  [/^(mark refund|not a refund)/i, Undo2],
  [/^archive\b/i, Archive],
  [/^(new|add|create|set up)\b/i, Plus],
  [/^(cancel|close|dismiss|skip)\b/i, X],
  [/^(confirm|apply|done|ok|accept|looks right)\b/i, Check],
  [/^(reset|retry|try again|undo|restore)\b/i, RotateCcw],
  [/^(export|download)\b/i, Download],
  [/^(search|find)\b/i, Search],
  [/^share\b/i, Share2],
]

export function actionIcon(label: unknown): LucideIcon {
  return (
    (typeof label === "string" &&
      actions.find(([pattern]) => pattern.test(label))?.[1]) ||
    ArrowRight
  )
}
