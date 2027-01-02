import * as A from "@domain/tasks/actions"
import type { TaskList } from "@domain/tasks/data"
import * as L from "@domain/tasks/logic"
import { tasksStore } from "@domain/tasks/store"
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  List,
  Pencil,
  Plus,
  Search,
} from "lucide-react-native"
import { useRef, useState } from "react"
import type { TextInputInstance } from "react-native"
import { TextInput, View } from "react-native"
import { syncReady } from "@/live/ready"
import {
  border,
  Copy,
  IconTap,
  Line,
  LinkRow,
  SectionHeading,
  Segmented,
  Tap,
} from "../native-kit"
import { go } from "../navigation"
import { QuickChips, quickInputProps, useQuickAdd } from "../quick-add-field"
import { fonts, useTheme } from "../theme"
import { Button, Empty, Screen } from "../ui"
import { LockedPreview } from "./locked-preview"
import { LIST_GLYPHS, ListEditor, ListGlyph } from "./task-list-editor"
import { TaskRow } from "./tasks"

export { LIST_GLYPHS, ListEditor, ListGlyph }

/** No lists yet: the three a new account starts with, dimmed, and one tap
 * that makes them. Hidden until the first pull has landed so lists the
 * server seeded are never made twice. */
export function StarterLists() {
  const ready = syncReady((s) => s.ready),
    t = useTheme()
  if (!ready) return null
  return (
    <LockedPreview
      locked
      icon={List}
      color={t.tsk}
      title="Sort tasks into lists"
      detail="Everything goes to the Inbox until there are lists to file into."
      action={{
        label: "Add Work, Life and Groceries",
        onPress: () => A.addStarterLists(),
      }}
    >
      {A.STARTER_LISTS.map((l) => (
        <LinkRow
          key={l.name}
          title={l.name}
          detail={l.kind === "shopping" ? "Shopping list" : undefined}
          icon={LIST_GLYPHS[l.icon]}
          accent={l.color === "warn" ? "life" : l.color}
        />
      ))}
    </LockedPreview>
  )
}
export function TaskLists() {
  const s = tasksStore.use((s) => s),
    t = useTheme(),
    [editing, setEditing] = useState<TaskList | "new" | null>(null),
    all = [...s.lists].sort((a, b) => a.sortOrder - b.sortOrder),
    active = all.filter((l) => !l.archivedAt),
    archived = all.filter((l) => l.archivedAt),
    count = (id: string) =>
      s.tasks.filter((t) => t.listId === id && t.status === "open").length
  return (
    <Screen
      title="Lists"
      actions={
        <IconTap
          size={40}
          icon={Plus}
          label="New list"
          onPress={() => setEditing("new")}
        />
      }
    >
      {!active.length ? (
        <StarterLists />
      ) : (
        <>
          <Copy size={12} muted style={{ paddingHorizontal: 4 }}>
            Order here is the order everywhere.
          </Copy>
          <View style={{ marginTop: -4 }}>
            {active.map((l, i) => (
              <Line key={l.id} style={{ gap: 4 }}>
                <Tap
                  onPress={() => setEditing(l)}
                  style={{ flex: 1, paddingHorizontal: 4, paddingVertical: 12 }}
                >
                  <Line>
                    <ListGlyph list={l} />
                    <View style={{ flex: 1 }}>
                      <Copy weight="medium">{l.name}</Copy>
                      <Copy size={14} muted>
                        {count(l.id)} open
                        {l.kind === "shopping" ? " · shopping" : ""}
                      </Copy>
                    </View>
                  </Line>
                </Tap>
                <IconTap
                  icon={ArrowUp}
                  label={`Move ${l.name} up`}
                  size={36}
                  color={i ? t.muted : border(t.muted, 0.3)}
                  onPress={() => {
                    if (i) A.moveList(l.id, -1)
                  }}
                />
                <IconTap
                  icon={ArrowDown}
                  label={`Move ${l.name} down`}
                  size={36}
                  color={
                    i === active.length - 1 ? border(t.muted, 0.3) : t.muted
                  }
                  onPress={() => {
                    if (i < active.length - 1) A.moveList(l.id, 1)
                  }}
                />
                <IconTap
                  icon={Pencil}
                  label={`Edit ${l.name}`}
                  size={36}
                  onPress={() => setEditing(l)}
                />
              </Line>
            ))}
          </View>
          <Button tone="quiet" icon={Plus} onPress={() => setEditing("new")}>
            New list
          </Button>
        </>
      )}
      {!!archived.length && (
        <View style={{ marginTop: -12 }}>
          <SectionHeading>Archived</SectionHeading>
          {archived.map((l) => (
            <Line
              key={l.id}
              style={{ paddingHorizontal: 4, paddingVertical: 12 }}
            >
              <ListGlyph list={l} />
              <View style={{ flex: 1 }}>
                <Copy weight="medium" muted>
                  {l.name}
                </Copy>
                <Copy size={14} muted>
                  {count(l.id)} open — hidden from Tasks
                </Copy>
              </View>
              <Button
                small
                tone="quiet"
                onPress={() => A.setListArchived(l.id, false)}
              >
                Unarchive
              </Button>
            </Line>
          ))}
        </View>
      )}
      {editing && (
        <ListEditor
          key={editing === "new" ? "new" : editing.id}
          list={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Screen>
  )
}
export function TaskListPage({ id }: { id: string }) {
  const s = tasksStore.use((s) => s),
    t = useTheme(),
    list = s.lists.find((l) => l.id === id),
    smart = id === "inbox" || id === "starred",
    shopping = list?.kind === "shopping",
    [sort, setSort] = useState("due"),
    [showDone, setShowDone] = useState(false),
    [edit, setEdit] = useState(false),
    quick = useQuickAdd(s.lists),
    text = quick.text,
    input = useRef<TextInputInstance>(null),
    mine = s.tasks.filter((task) =>
      id === "inbox"
        ? task.listId === null
        : id === "starred"
          ? task.starred
          : task.listId === id,
    ),
    open = mine
      .filter((t) => t.status === "open")
      .sort(
        shopping || sort === "manual"
          ? (a, b) => a.order - b.order
          : sort === "created"
            ? (a, b) => b.createdAt.localeCompare(a.createdAt)
            : sort === "priority"
              ? L.byPriority
              : L.byDue,
      ),
    allDone = mine
      .filter((t) => t.status === "done")
      .sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")),
    done = allDone.filter((t) => !shopping || t.clearedAt),
    cart = shopping ? allDone.filter((t) => !t.clearedAt) : [],
    title =
      id === "inbox"
        ? "Inbox"
        : id === "starred"
          ? "Starred"
          : (list?.name ?? "List")
  const add = (line = text) => {
    if (!line.trim()) return
    const p = quick.parseOf(line)
    A.createTask(
      shopping
        ? { title: line.trim(), listId: id }
        : {
            // A line that is only syntax ("tomorrow !high") keeps its words.
            title: p.title || line.trim(),
            listId: p.listId ?? (smart ? null : id),
            dueDate: p.dueDate,
            dueTime: p.dueTime,
            recurrence: p.recurrence,
            remind: !!p.dueTime,
            priority: p.priority ?? undefined,
            starred: id === "starred",
          },
    )
    quick.reset()
    input.current?.focus()
  }
  if (!smart && !list)
    return (
      <Screen title="List">
        <Empty title="List not found" detail="It may have been deleted." />
      </Screen>
    )
  return (
    <Screen
      title={title}
      titleContent={
        <Line style={{ gap: 8 }}>
          <ListGlyph
            list={list ?? (id === "starred" ? "starred" : "inbox")}
            small
          />
          <Copy size={20} weight="displayMedium">
            {title}
          </Copy>
          <Copy size={14} muted>
            {open.length}
          </Copy>
        </Line>
      }
      actions={
        <Line style={{ gap: 0 }}>
          <IconTap
            size={40}
            icon={Search}
            label="Search"
            onPress={() => go("/tasks/search")}
          />
          {list && (
            <IconTap
              size={40}
              icon={Pencil}
              label="Edit list"
              onPress={() => setEdit(true)}
            />
          )}
        </Line>
      }
    >
      <Line
        style={{
          marginTop: 4,
          paddingHorizontal: 12,
          gap: 8,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: border(t.line, 0.6),
          backgroundColor: t.card,
        }}
      >
        <Plus size={16} color={t.tsk} />
        <TextInput
          ref={input}
          accessibilityLabel={shopping ? "Add item" : "Add task"}
          {...(shopping
            ? { value: text }
            : quickInputProps(t, text, quick.parsed, s.lists))}
          // Return in the wrapping field adds rather than breaking the line
          // (the web ignores submitBehavior).
          onChangeText={(next) =>
            /\n/.test(next)
              ? add(next.replace(/\s*\n+\s*/g, " ").trim())
              : quick.setText(next)
          }
          onSubmitEditing={() => add()}
          returnKeyType="done"
          // Wraps a long title instead of scrolling it out of sight; Return
          // still adds.
          multiline
          submitBehavior="submit"
          placeholder={shopping ? "Add item" : `Add to ${title}`}
          placeholderTextColor={t.muted}
          style={{
            minHeight: 48,
            paddingVertical: 12,
            flex: 1,
            fontFamily: fonts.body,
            fontSize: 16,
            color: t.text,
          }}
        />
        {!!text && (
          <Tap onPress={() => add()}>
            <Copy size={14} weight="semibold" style={{ color: t.primary }}>
              Add
            </Copy>
          </Tap>
        )}
      </Line>
      {!shopping && (
        <QuickChips parsed={quick.parsed} onKeep={quick.keep} lists={s.lists} />
      )}
      {!shopping && open.length > 0 && (
        <Segmented
          value={sort}
          onChange={setSort}
          options={[
            { value: "due", label: "By due" },
            { value: "priority", label: "Priority" },
            { value: "created", label: "Newest" },
            { value: "manual", label: "Manual" },
          ]}
        />
      )}
      {!open.length && !cart.length ? (
        <Empty
          title="Nothing here"
          detail={
            shopping
              ? "Add what you need — tick items off in the store."
              : "Tap the field above to add the first one."
          }
          action={
            <Button tone="quiet" onPress={() => input.current?.focus()}>
              {shopping ? "Add an item" : "Add a task"}
            </Button>
          }
        />
      ) : (
        <View style={{ marginTop: -4 }}>
          {open.map((task) => (
            <Line key={task.id} style={{ gap: 4 }}>
              <View style={{ flex: 1 }}>
                <TaskRow
                  task={task}
                  compact
                  showDay
                  showActions
                  showList={false}
                />
              </View>
              {sort === "manual" && !shopping && (
                <View>
                  <IconTap
                    size={28}
                    icon={ArrowUp}
                    label={`Move ${task.title} up`}
                    onPress={() =>
                      A.moveTask(
                        task.id,
                        -1,
                        open.map((t) => t.id),
                      )
                    }
                  />
                  <IconTap
                    size={28}
                    icon={ArrowDown}
                    label={`Move ${task.title} down`}
                    onPress={() =>
                      A.moveTask(
                        task.id,
                        1,
                        open.map((t) => t.id),
                      )
                    }
                  />
                </View>
              )}
            </Line>
          ))}
          {!open.length && shopping && (
            <Copy
              size={14}
              muted
              style={{ textAlign: "center", paddingVertical: 16 }}
            >
              Everything's in the cart 🛒
            </Copy>
          )}
        </View>
      )}
      {!!cart.length && (
        <View style={{ marginTop: -12 }}>
          <SectionHeading
            action={
              <Tap
                onPress={() => {
                  A.clearChecked(id)
                }}
              >
                <Copy size={12} weight="medium" style={{ color: t.primary }}>
                  Clear checked
                </Copy>
              </Tap>
            }
          >
            In cart · {cart.length}
          </SectionHeading>
          {cart.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              compact
              showDay
              showActions
              showList={false}
            />
          ))}
        </View>
      )}
      {!!done.length && (
        <>
          <Tap
            onPress={() => setShowDone(!showDone)}
            style={{ marginTop: 12, paddingHorizontal: 4 }}
          >
            <Line style={{ gap: 4 }}>
              <ChevronRight
                size={16}
                color={t.muted}
                style={{ transform: [{ rotate: showDone ? "90deg" : "0deg" }] }}
              />
              <Copy size={12} muted weight="medium">
                Completed · {done.length}
              </Copy>
            </Line>
          </Tap>
          {showDone &&
            done.slice(0, 30).map((task) => (
              <Line key={task.id}>
                <View style={{ flex: 1 }}>
                  <TaskRow
                    task={task}
                    compact
                    showDay
                    showActions
                    showList={false}
                  />
                </View>
                <Copy size={12} muted style={{ width: 56, textAlign: "right" }}>
                  {L.doneDay(task)?.slice(5)}
                </Copy>
              </Line>
            ))}
        </>
      )}
      {edit && list && (
        <ListEditor list={list} onClose={() => setEdit(false)} />
      )}
    </Screen>
  )
}
