import * as A from "@domain/tasks/actions"
import type { ListColor, ListIcon, TaskList } from "@domain/tasks/data"
import { tasksStore } from "@domain/tasks/store"
import {
  BookOpen,
  Briefcase,
  Gift,
  Heart,
  House,
  Inbox,
  Laptop,
  List,
  Plane,
  ShoppingCart,
  Star,
} from "lucide-react-native"
import { useState } from "react"
import { TextInput, View } from "react-native"
import { border, Copy, Line, Tap } from "../native-kit"
import { fonts, useTheme } from "../theme"
import { Button, PinnedFooter, Sheet, Toggle } from "../ui"

export const LIST_GLYPHS = {
  briefcase: Briefcase,
  laptop: Laptop,
  home: House,
  cart: ShoppingCart,
  heart: Heart,
  book: BookOpen,
  plane: Plane,
  gift: Gift,
  list: List,
}
export function ListGlyph({
  list,
  small = false,
}: {
  list: TaskList | "inbox" | "starred" | null
  small?: boolean
}) {
  const t = useTheme(),
    color =
      typeof list === "object" && list
        ? t[list.color]
        : list === "starred"
          ? t.warn
          : t.tsk,
    Icon =
      typeof list === "object" && list
        ? LIST_GLYPHS[list.icon]
        : list === "starred"
          ? Star
          : Inbox
  return (
    <View
      style={{
        width: small ? 28 : 40,
        height: small ? 28 : 40,
        borderRadius: small ? 8 : 12,
        backgroundColor: `${color}26`,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon size={small ? 16 : 20} color={color} />
    </View>
  )
}
export function ListEditor({
  list,
  onClose,
  onCreated,
}: {
  list?: TaskList
  onClose: () => void
  /** A new list was made (not an edit): e.g. move a task into it. */
  onCreated?: (list: TaskList) => void
}) {
  const t = useTheme(),
    s = tasksStore.use((s) => s),
    [name, setName] = useState(list?.name ?? ""),
    [color, setColor] = useState<ListColor>(list?.color ?? "tsk"),
    [icon, setIcon] = useState<ListIcon>(list?.icon ?? "list"),
    [shopping, setShopping] = useState(list?.kind === "shopping"),
    [confirm, setConfirm] = useState(false),
    count = s.tasks.filter(
      (t) => t.listId === list?.id && t.status === "open",
    ).length
  return (
    <Sheet title={list ? "Edit list" : "New list"} open onClose={onClose}>
      <TextInput
        accessibilityLabel="List name"
        value={name}
        onChangeText={setName}
        placeholder="List name — e.g. Side hustle"
        placeholderTextColor={t.muted}
        style={{
          height: 48,
          borderWidth: 1,
          borderColor: t.line,
          borderRadius: 12,
          paddingHorizontal: 12,
          fontFamily: fonts.body,
          fontSize: 16,
          color: t.text,
        }}
      />
      <Line style={{ gap: 8, marginTop: 4, flexWrap: "wrap" }}>
        {(["tsk", "fin", "hab", "fit", "life", "warn"] as const).map((c) => (
          <Tap
            key={c}
            label={`Colour ${c}`}
            onPress={() => setColor(c)}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              backgroundColor: t[c],
              borderWidth: color === c ? 2 : 0,
              borderColor: t.text,
            }}
          >
            {null}
          </Tap>
        ))}
      </Line>
      <Line style={{ gap: 6, marginTop: 4 }}>
        {(Object.keys(LIST_GLYPHS) as ListIcon[]).map((i) => {
          const Icon = LIST_GLYPHS[i]
          return (
            <Tap
              key={i}
              label={`Icon ${i}`}
              onPress={() => setIcon(i)}
              style={{
                flex: 1,
                aspectRatio: 1,
                borderRadius: 8,
                backgroundColor: icon === i ? t.text : t.soft,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Icon size={16} color={icon === i ? t.bg : t.muted} />
            </Tap>
          )
        })}
      </Line>
      <View
        style={{
          marginTop: 4,
          padding: 12,
          borderRadius: 12,
          backgroundColor: border(t.soft, 0.5),
        }}
      >
        <Toggle label="Shopping mode" value={shopping} onChange={setShopping} />
        <Copy size={12} muted>
          Checkboxes, no dates, “In cart” + Clear checked.
        </Copy>
      </View>
      {confirm && list ? (
        <View
          style={{
            padding: 12,
            gap: 8,
            borderRadius: 16,
            backgroundColor: `${t.bad}1a`,
          }}
        >
          <Copy size={14} weight="medium">
            Delete “{list.name}”? It has {count} open task
            {count === 1 ? "" : "s"}.
          </Copy>
          <Line style={{ gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button
                tone="quiet"
                onPress={() => {
                  A.deleteList(list.id, "inbox")
                  onClose()
                }}
              >
                Move to Inbox
              </Button>
            </View>
            <View style={{ flex: 1 }}>
              <Button
                tone="danger"
                onPress={() => {
                  A.deleteList(list.id, "delete")
                  onClose()
                }}
              >
                Delete tasks
              </Button>
            </View>
          </Line>
        </View>
      ) : (
        <PinnedFooter>
          <Line style={{ marginTop: 8, marginBottom: 12, gap: 8 }}>
            {list && (
              <>
                <Button
                  tone="quiet"
                  onPress={() => {
                    A.setListArchived(list.id, !list.archivedAt)
                    onClose()
                  }}
                >
                  {list.archivedAt ? "Unarchive" : "Archive"}
                </Button>
                <Button
                  tone="danger"
                  onPress={() => {
                    if (count) setConfirm(true)
                    else {
                      A.deleteList(list.id, "inbox")
                      onClose()
                    }
                  }}
                >
                  Delete
                </Button>
              </>
            )}
            <View style={{ flex: 1 }}>
              <Button
                disabled={!name.trim()}
                onPress={() => {
                  const input = {
                    name: name.trim(),
                    kind: shopping
                      ? ("shopping" as const)
                      : ("standard" as const),
                    color,
                    icon,
                  }
                  if (list) A.updateList(list.id, input)
                  else {
                    // Create first: an optional call skips its arguments, so
                    // with no listener the list would never be made.
                    const made = A.createList(input)
                    onCreated?.(made)
                  }
                  onClose()
                }}
              >
                {list ? "Save" : "Create list"}
              </Button>
            </View>
          </Line>
        </PinnedFooter>
      )}
    </Sheet>
  )
}
