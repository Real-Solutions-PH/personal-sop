import { readFileSync } from "node:fs"
import { join } from "node:path"
import { seed as captureSeed } from "@domain/capture/data"
import { captureStore } from "@domain/capture/store"
import { derivedId } from "@domain/lib/ids"
import { configureNotifications } from "@domain/lib/platform"
import type { StorageAdapter } from "@domain/lib/store"
import { ask } from "@/prototype/companion/brain"
import {
  addTracker,
  answering,
  COMPANION_NAME,
  type CompanionState,
  companionStore,
  currentThread,
  editMemory,
  forget,
  markVoiceTurn,
  remember,
  removeTracker,
  renameCompanion,
  replying,
  retryAsk,
  stopReply,
  thinking,
} from "@/prototype/companion/store"
import {
  handOverWaiting,
  installLiveCapture,
  type LiveCaptureDeps,
} from "../capture"
import { SyncEngine } from "../engine"
import { ApiError, type Http, NetworkError } from "../http"
import {
  companionMappers,
  memoryFromServer,
  memoryToServer,
  messageFromServer,
  trackerFromServer,
  trackerToServer,
} from "../mappers/companion"
import { categoryIds } from "../mappers/finance"
import { createOutbox } from "../outbox"
import { writeWireFixture } from "./wire-format"

const USER = "8a1f6a52-2c36-4b8f-9d34-3b1f5f0f2a11"

jest.mock("expo/fetch", () => ({ fetch: jest.fn() }))
jest.mock("../events", () => ({
  ...jest.requireActual("../events"),
  runEventStream: () => ({ stop: async () => {} }),
}))

type Row = Record<string, unknown>
type Frame = [string, Row]
interface Recorded {
  request: Row
  status: number
  frames: Frame[]
}
const REC = JSON.parse(
  readFileSync(join(__dirname, "fixtures", "capture-recorded.json"), "utf8"),
) as Record<string, Recorded>

function swap<T>(value: T, ids: Record<string, string>): T {
  let text = JSON.stringify(value)
  for (const [from, to] of Object.entries(ids)) text = text.split(from).join(to)
  return JSON.parse(text) as T
}

/** The whole answer: the result of the closing AG-UI ``RUN_FINISHED``. */
function finalOf(rec: Recorded): { messages: Row[]; capture?: Row } {
  const last = rec.frames.at(-1)?.[1] as Row
  return last.result as { messages: Row[]; capture?: Row }
}

/** Recorded companion frames re-addressed to the question the device asked: the
 * server derives the reply's id from the question's, so both move. */
function replayAsk(rec: Recorded, body: Row): Frame[] {
  const done = finalOf(rec)
  const sol = done.messages.find((m) => m.role === "sol")
  const meId = String(body.id)
  return swap(rec.frames, {
    [String(rec.request.id)]: meId,
    ...(sol
      ? { [String(sol.id)]: derivedId("companion-reply", meId, "sol") }
      : {}),
  })
}

/** A turn that ended with nothing to store (the stream's last frame). */
const ended: Frame = [
  "message",
  { type: "RUN_FINISHED", threadId: "t", runId: "r", result: { messages: [] } },
]

function sseResponse(frames: Frame[], onRead?: () => void): Response {
  const enc = new TextEncoder()
  const chunks = frames.map(
    ([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`,
  )
  let i = 0
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: async () => {
          onRead?.()
          return i < chunks.length
            ? { value: enc.encode(chunks[i++]), done: false }
            : { value: undefined, done: true }
        },
      }),
    },
    text: async () => chunks.join(""),
  } as unknown as Response
}

let reconnect: () => void = () => {}
function install(
  post: (path: string, body: Row) => Promise<Response>,
  online = () => true,
) {
  const kick = jest.fn()
  const spy = jest.fn(post)
  const deps: LiveCaptureDeps = {
    http: {
      request: async () => {
        throw new Error("no REST call expected")
      },
      raw: async () => {
        throw new Error("unused")
      },
    },
    post: spy as LiveCaptureDeps["post"],
    fetch: async () => {
      throw new Error("no fetch expected")
    },
    online,
    kick,
    cats: categoryIds(USER),
    watch: (onChange) => {
      reconnect = onChange
      return () => {}
    },
  }
  installLiveCapture(deps)
  return { post: spy, kick }
}

/** The live sends (``/companion/ask/stream``), leaving out the hand-over of
 * waiting questions to the server's queue (``/companion/messages``). */
const streamed = (post: jest.Mock) =>
  post.mock.calls.filter(([p]) => p === "/companion/ask/stream")

const flush = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r))
}
const toasts: string[] = []
configureNotifications((m) => {
  toasts.push(m)
})

function memoryStorage(): StorageAdapter {
  const m = new Map<string, string>()
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
  }
}

const quiet: Http = {
  request: async <T>(method: string, path: string): Promise<T> => {
    if (method === "POST" && path === "/sync/push") return { results: [] } as T
    return { changes: [], cursor: 0, truncated: false } as T
  },
  raw: async () => {
    throw new Error("unused")
  },
}

function engine() {
  const storage = memoryStorage()
  return new SyncEngine({
    http: quiet,
    storage,
    outbox: createOutbox(storage),
    mappers: companionMappers(USER),
    online: () => false,
  })
}

const blank = (): CompanionState => ({
  name: COMPANION_NAME,
  messages: [],
  trackers: [],
  memories: [],
})

beforeEach(() => {
  companionStore.set(blank())
  captureStore.set({ ...captureSeed(), captures: [], journal: [] })
  thinking.setState({ on: false })
  replying.setState({ id: null })
  toasts.length = 0
})

// ---------------------------------------------------------------------------
// Mappers
// ---------------------------------------------------------------------------

test("round trip: trackers, memories and messages", () => {
  const t = {
    id: "3c2b1a09-8f7e-4d6c-9b5a-493827160514",
    metric: "spend" as const,
    label: "Daily spending",
    goal: 1500,
    direction: "below" as const,
    createdAt: Date.parse("2026-10-14T04:00:00.000Z"),
  }
  expect(
    trackerFromServer({
      ...trackerToServer(t),
      id: t.id,
      created_at: "2026-10-14T04:00:00.000Z",
    }),
  ).toEqual(t)
  expect(trackerFromServer({ id: t.id, metric: "mood", label: "x" })).toBeNull()
  const sol = finalOf(REC.ask_reply).messages[1]
  expect(messageFromServer(sol)).toEqual({
    id: sol.id,
    role: "sol",
    at: Date.parse("2026-10-19T04:00:00.000Z"),
    text: "Here's what stands out from your records:",
    blocks: [
      { t: "insights" },
      {
        t: "chips",
        prompts: ["Coach me on this", "Show my life score this month"],
      },
    ],
  })
})

test("memories carry kind, tags, importance, always-on and source", () => {
  const row = {
    id: "4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a",
    text: "Prefers short answers",
    kind: "response_style",
    tags: ["answers"],
    importance: 4,
    always_on: true,
    source: "inferred",
    created_at: "2026-10-14T04:00:00.000Z",
    version: 1,
  }
  const m = memoryFromServer(row)
  expect(m).toEqual({
    id: row.id,
    text: "Prefers short answers",
    at: Date.parse(row.created_at),
    kind: "response_style",
    tags: ["answers"],
    importance: 4,
    alwaysOn: true,
    source: "inferred",
  })
  expect(memoryToServer(m)).toEqual({
    text: "Prefers short answers",
    kind: "response_style",
    tags: ["answers"],
    importance: 4,
    always_on: true,
  })
  // A row from before the memory layer reads as a fact the person said.
  expect(memoryFromServer({ id: row.id, text: "x", created_at: 0 })).toEqual(
    expect.objectContaining({
      kind: "fact",
      tags: [],
      alwaysOn: false,
      source: "said",
    }),
  )
  // A kind this app does not know is kept, not folded into "fact".
  expect(memoryFromServer({ ...row, kind: "dream" }).kind).toBe("dream")
})

test("diff: rename, tracker create/edit/delete and memory create/delete", () => {
  const e = engine()
  e.capture() // the companion singleton's first write
  renameCompanion("Luna")
  expect(e.capture().map((o) => [o.name, o.data])).toEqual([
    ["companion", { name: "Luna" }],
  ])
  const tid = addTracker({
    metric: "workouts",
    label: "Workouts",
    goal: 4,
    direction: "above",
  })
  remember("Training for a 10K")
  const created = e.capture()
  expect(created.map((o) => [o.kind, o.name, o.data])).toEqual([
    [
      "upsert",
      "tracker",
      { metric: "workouts", label: "Workouts", goal: 4, direction: "above" },
    ],
    [
      "upsert",
      "memory",
      {
        text: "Training for a 10K",
        kind: "fact",
        tags: [],
        importance: 3,
        always_on: false,
      },
    ],
  ])
  addTracker({ metric: "workouts", label: "Workouts", goal: 5 })
  expect(e.capture().map((o) => [o.name, o.data])).toEqual([
    ["tracker", { goal: 5 }],
  ])
  const mid = companionStore.get().memories[0].id
  // A toggle or a retag sends only what changed.
  editMemory(mid, { alwaysOn: true, tags: ["running"] })
  expect(e.capture().map((o) => [o.name, o.id, o.data])).toEqual([
    ["memory", mid, { tags: ["running"], always_on: true }],
  ])
  removeTracker(tid)
  forget(mid)
  expect(e.capture().map((o) => [o.kind, o.name, o.id])).toEqual([
    ["delete", "tracker", tid],
    ["delete", "memory", mid],
  ])
  // messages are the server's: a local one is never pushed
  companionStore.set((s) => ({
    ...s,
    messages: [
      { id: derivedId("x", USER, "1"), role: "me", at: 1, text: "hi" },
    ],
  }))
  expect(e.capture()).toEqual([])
})

test("a pulled tracker replaces the device's tracker for the same metric", () => {
  const e = engine()
  const local = addTracker({ metric: "spend", label: "Daily spending" })
  const server = "7d6c5b4a-3928-4170-8f6e-5d4c3b2a1908"
  e.apply([
    {
      entity: "tracker",
      id: server,
      version: 3,
      deleted: false,
      row: {
        id: server,
        metric: "spend",
        label: "Daily spending",
        goal: 800,
        direction: "below",
        created_at: "2026-10-10T04:00:00.000Z",
      },
    },
  ])
  const ts = companionStore.get().trackers
  expect(ts.map((t) => [t.id, t.goal])).toEqual([[server, 800]])
  expect(ts.some((t) => t.id === local)).toBe(false)
})

// ---------------------------------------------------------------------------
// The companion's streaming ask
// ---------------------------------------------------------------------------

test("dictation is sent only on the spoken question", async () => {
  const { post } = install(async (_p, body) =>
    sseResponse(replayAsk(REC.ask_reply, body)),
  )
  markVoiceTurn()
  ask("I spent 20 on coffee")
  await flush()
  ask("How am I doing?")
  await flush()
  expect(streamed(post).map(([, body]) => body.dictated)).toEqual([
    true,
    undefined,
  ])
})

test("companion (rules): the question and the reply arrive as server messages", async () => {
  const { post, kick } = install(async (_p, body) =>
    sseResponse(replayAsk(REC.ask_reply, body)),
  )
  ask("how am I doing?")
  expect(thinking.getState().on).toBe(true)
  await flush()
  const [path, body] = post.mock.calls[0]
  expect(path).toBe("/companion/ask/stream")
  // Asked in the chat on screen (one was made for the first question).
  expect(body).toEqual({
    text: "how am I doing?",
    id: expect.any(String),
    thread_id: currentThread(companionStore.get()),
  })
  const msgs = companionStore.get().messages
  expect(msgs.map((m) => [m.role, m.text])).toEqual([
    ["me", "how am I doing?"],
    ["sol", "Here's what stands out from your records:"],
  ])
  expect(msgs[0].id).toBe(body.id)
  expect(msgs[1].id).toBe(derivedId("companion-reply", String(body.id), "sol"))
  expect(msgs[1].blocks?.map((b) => b.t)).toEqual(["insights", "chips"])
  expect(thinking.getState().on).toBe(false)
  expect(kick).toHaveBeenCalled()
})

test("companion (AI): steps while it works, a direct write, then the streamed text", async () => {
  const solTexts: string[] = []
  const running: string[] = []
  let solId = ""
  install(async (_p, body) => {
    solId = derivedId("companion-reply", String(body.id), "sol")
    return sseResponse(replayAsk(REC.ask_ai, body), () => {
      const sol = companionStore.get().messages.find((m) => m.id === solId)
      if (sol?.text) solTexts.push(sol.text)
      const steps = sol?.blocks?.find((b) => b.t === "steps")
      if (steps?.t === "steps")
        for (const it of steps.items) if (it.running) running.push(it.tool)
    })
  })
  ask("ran 5k today, how's my training?")
  await flush()
  const msgs = companionStore.get().messages
  expect(msgs.map((m) => m.role)).toEqual(["me", "sol"])
  const sol = msgs[1]
  expect(sol.text).toBe(
    "Nice run. Here's your month and I'll watch your sessions.",
  )
  expect(sol.blocks?.map((b) => b.t)).toEqual(["steps", "chart", "tracker"])
  const steps = sol.blocks?.[0]
  expect(steps?.t === "steps" && steps.items.map((i) => i.tool)).toEqual([
    "show_chart",
    "track",
    "log_workout",
  ])
  expect(steps?.t === "steps" && steps.items.every((i) => i.ok)).toBe(true)
  // each tool showed as running before its result arrived
  expect(running).toEqual(
    expect.arrayContaining(["show_chart", "track", "log_workout"]),
  )
  // The first text paints immediately, then the remaining burst is batched.
  expect(solTexts.length).toBeGreaterThan(1)
  expect(solTexts[0].length).toBeLessThan(solTexts.at(-1)?.length ?? 0)
  // the workout was written by Fern's own tool, on the turn's chat capture
  const [cap] = captureStore.get().captures
  expect(cap.source).toBe("chat")
  expect(cap.reply?.items.filter((i) => i.t === "record")).toEqual([
    expect.objectContaining({ kind: "workout" }),
  ])
  const workout = steps?.t === "steps" ? steps.items[2] : undefined
  expect(workout?.card_id).toBe(
    cap.reply?.items.find((i) => i.t === "record")?.id,
  )
})

test("companion (rules) hands a log to capture: no messages, one capture", async () => {
  install(async (_p, body) => sseResponse(replayAsk(REC.ask_capture, body)))
  ask("spent 120 on lunch")
  await flush()
  expect(companionStore.get().messages).toEqual([])
  const [cap] = captureStore.get().captures
  expect(cap).toMatchObject({ text: "spent 120 on lunch", status: "done" })
  expect(cap.reply?.items.find((i) => i.t === "record")).toMatchObject({
    kind: "expense",
    payload: { amount: 120 },
  })
})

test("companion offline: a log is queued as a capture, a question waits in the thread", async () => {
  const { post } = install(
    async () => {
      throw new Error("no stream offline")
    },
    () => false,
  )
  ask("spent 200 on lunch")
  ask("how am I doing?")
  await flush()
  expect(post).not.toHaveBeenCalled()
  expect(captureStore.get().captures.map((c) => [c.text, c.status])).toEqual([
    ["spent 200 on lunch", "queued"],
  ])
  expect(toasts).toContain(
    `${COMPANION_NAME} will answer when you're back online.`,
  )
  expect(
    companionStore.get().messages.map((m) => [m.role, m.text, m.status]),
  ).toEqual([["me", "how am I doing?", "queued"]])
})

test("a queued question is sent on reconnect, with its id, and answered", async () => {
  let online = false
  const { post } = install(
    async (_p, body) => sseResponse(replayAsk(REC.ask_reply, body)),
    () => online,
  )
  ask("how am I doing?")
  await flush()
  const queued = companionStore.get().messages[0]
  expect(queued.status).toBe("queued")
  online = true
  reconnect()
  await flush()
  expect(streamed(post)).toHaveLength(1)
  expect(streamed(post)[0][1]).toMatchObject({
    text: "how am I doing?",
    id: queued.id,
  })
  const msgs = companionStore.get().messages
  expect(msgs.map((m) => [m.role, m.status])).toEqual([
    ["me", undefined],
    ["sol", undefined],
  ])
  // a second reconnect has nothing left to send
  reconnect()
  await flush()
  expect(streamed(post)).toHaveLength(1)
})

test("an online question shows before the server answers", async () => {
  let answer: (r: Response) => void = () => {}
  install(
    () =>
      new Promise<Response>((done) => {
        answer = done
      }),
  )
  ask("how am I doing?")
  await flush()
  expect(
    companionStore.get().messages.map((m) => [m.role, m.text, m.status]),
  ).toEqual([["me", "how am I doing?", "sending"]])
  answer(sseResponse([ended]))
  await flush()
})

test("a refused ask is kept as failed and Retry sends it again", async () => {
  let refuse = true
  const { post } = install(async (_p, body) =>
    refuse
      ? ({ ok: false, status: 503 } as Response)
      : sseResponse(replayAsk(REC.ask_reply, body)),
  )
  ask("how am I doing?")
  await flush()
  const [failed] = companionStore.get().messages
  expect(failed).toMatchObject({ text: "how am I doing?", status: "failed" })
  refuse = false
  retryAsk(failed.id)
  await flush()
  expect(post).toHaveBeenCalledTimes(2)
  expect(post.mock.calls[1][1]).toMatchObject({ id: failed.id })
  expect(companionStore.get().messages.map((m) => m.status)).toEqual([
    undefined,
    undefined,
  ])
})

test("Retry while Fern is answering waits its turn and never hides the reply in progress", async () => {
  // Kai's 2026-11-05 22:40: an old failed photo message was sent again 13 s
  // into a slow reply to new photos. It took over the "replying" state,
  // failed, and cleared it, so the reply still being written looked gone
  // and he sent his message a second time.
  const answers: ((r: Response) => void)[] = []
  let refuse = true
  const { post } = install(async () => {
    if (refuse) return { ok: false, status: 503 } as Response
    return new Promise<Response>((done) => answers.push(done))
  })
  ask("old message")
  await flush()
  const [old] = companionStore.get().messages
  expect(old).toMatchObject({ text: "old message", status: "failed" })
  refuse = false
  ask("for breakfast")
  await flush()
  const now = companionStore
    .get()
    .messages.find((m) => m.text === "for breakfast")
  expect(replying.getState().id).toBe(now?.id)
  expect(thinking.getState().on).toBe(true)

  retryAsk(old.id)
  await flush()
  // The retried message waits; the reply in progress still shows.
  expect(
    companionStore.get().messages.find((m) => m.id === old.id)?.status,
  ).toBe("queued")
  expect(streamed(post)).toHaveLength(2)
  expect(replying.getState().id).toBe(now?.id)
  expect(thinking.getState().on).toBe(true)
  // A reconnect meanwhile does not send it either.
  reconnect()
  await flush()
  expect(streamed(post)).toHaveLength(2)

  // The reply ends; the waiting message goes next.
  answers[0](sseResponse([ended]))
  await flush()
  expect(streamed(post)).toHaveLength(3)
  expect(streamed(post)[2][1]).toMatchObject({
    id: old.id,
    text: "old message",
  })
  answers[1](sseResponse([ended]))
  await flush()
})

test("a network failure mid-ask keeps the question to retry", async () => {
  install(async () => {
    throw new NetworkError("Network request failed")
  })
  ask("how am I doing?")
  await flush()
  expect(companionStore.get().messages).toEqual([
    expect.objectContaining({ text: "how am I doing?", status: "failed" }),
  ])
})

test("a renamed companion speaks in its own name", async () => {
  companionStore.set((s) => ({ ...s, name: "Juniper" }))
  install(
    async () => {
      throw new Error("no stream offline")
    },
    () => false,
  )
  ask("how am I doing?")
  await flush()
  expect(toasts).toContain("Juniper will answer when you're back online.")
})

// ---------------------------------------------------------------------------
// Wire fixture (validated by backend/tests/modules/companion/test_mobile_wire.py)
// ---------------------------------------------------------------------------

test("wire: the companion ops and the ask body", () => {
  const e = engine()
  const ops = e.capture()
  companionStore.set({
    name: "Luna",
    messages: [],
    trackers: [
      {
        id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
        metric: "spend",
        label: "Daily spending",
        goal: 1500,
        direction: "below",
        createdAt: 0,
      },
      {
        id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
        metric: "workouts",
        label: "Workouts",
        createdAt: 0,
      },
    ],
    memories: [
      {
        id: "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f",
        text: "Training for a 10K",
        at: 0,
      },
    ],
  })
  ops.push(...e.capture())
  const wire = {
    ops: ops.map(({ kind, name, id, data }) => ({ kind, name, id, data })),
    rest: [
      {
        model: "AskIn",
        data: {
          text: "how am I doing?",
          id: "4d5e6f7a-8b9c-4d0e-8f2a-3b4c5d6e7f80",
        },
      },
    ],
  }
  expect(wire.ops.map((o) => `${o.kind}:${o.name}`)).toEqual([
    "upsert:companion",
    "upsert:companion",
    "upsert:tracker",
    "upsert:tracker",
    "upsert:memory",
  ])
  writeWireFixture(join(__dirname, "fixtures", "companion-wire.json"), wire)
})

test("photos sent with a message upload first, show at once, and go as media_ids", async () => {
  const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
  const uploads: string[] = []
  const post = jest.fn(async () => ({ ok: false }) as unknown as Response)
  installLiveCapture({
    http: {
      request: async <T>(method: string, path: string, body?: unknown) => {
        if (method === "POST" && path === "/media/uploads") {
          uploads.push(String((body as Row).id))
          return {
            id: (body as Row).id,
            upload_url: "https://store.example/put",
            expires_in: 600,
            headers: {},
          } as T
        }
        const done = /^\/media\/(.+)\/complete$/.exec(path)
        if (method === "POST" && done)
          return { id: done[1], kind: "image", state: "ready", url: null } as T
        throw new Error(`unexpected ${method} ${path}`)
      },
      raw: async () => {
        throw new Error("unused")
      },
    },
    post: post as LiveCaptureDeps["post"],
    fetch: async () => new Response("{}", { status: 200 }),
    online: () => true,
    kick: jest.fn(),
    cats: categoryIds(USER),
  })
  ask("log this receipt", undefined, [photo, photo])
  const shown = companionStore.get().messages.at(-1)
  expect(shown?.role).toBe("me")
  expect(shown?.blocks).toEqual([{ t: "photos", urls: [photo, photo] }])
  await flush()
  expect(uploads).toHaveLength(2)
  const [path, body] = post.mock.calls[0] as unknown as [string, Row]
  expect(path).toBe("/companion/ask/stream")
  expect(body).toMatchObject({ text: "log this receipt", media_ids: uploads })
})

test("photos an earlier try finished are used as they are when Retry sends again", async () => {
  // Four photos on a phone network: one /complete outlived the request
  // timeout, so the ask never went, while the server finished all four.
  // The server refuses a second ticket for a finished id; every Retry
  // failed on that refusal until the finished uploads were used.
  const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
  const finished = new Set<string>()
  let slow: string | null = null
  const reads: string[] = []
  const post = jest.fn(async () => ({ ok: false }) as unknown as Response)
  installLiveCapture({
    http: {
      request: async <T>(method: string, path: string, body?: unknown) => {
        if (method === "POST" && path === "/media/uploads") {
          const id = String((body as Row).id)
          if (finished.has(id))
            throw new ApiError(
              422,
              "media_already_uploaded",
              "That upload is already complete",
            )
          return {
            id,
            upload_url: "https://store.example/put",
            expires_in: 600,
            headers: {},
          } as T
        }
        const done = /^\/media\/(.+)\/complete$/.exec(path)
        if (method === "POST" && done) {
          finished.add(done[1])
          slow ??= done[1]
          if (slow === done[1]) throw new NetworkError("timeout")
          return { id: done[1], kind: "image", state: "ready", url: null } as T
        }
        const read = /^\/media\/([^/]+)$/.exec(path)
        if (method === "GET" && read) {
          reads.push(read[1])
          return {
            id: read[1],
            kind: "image",
            mime: "image/jpeg",
            state: "ready",
            url: null,
          } as T
        }
        throw new Error(`unexpected ${method} ${path}`)
      },
      raw: async () => {
        throw new Error("unused")
      },
    },
    post: post as LiveCaptureDeps["post"],
    fetch: async () => new Response("{}", { status: 200 }),
    online: () => true,
    kick: jest.fn(),
    cats: categoryIds(USER),
  })
  ask("log this meal", undefined, [photo, photo, photo, photo])
  await flush()
  expect(post).not.toHaveBeenCalled()
  const failed = companionStore.get().messages.at(-1)
  expect(failed).toMatchObject({ role: "me", status: "failed" })
  expect(toasts).toContain(
    "Couldn't upload the photos. Tap Retry to send them again.",
  )
  expect(finished.size).toBe(4)

  retryAsk(String(failed?.id))
  await flush()
  // No new upload: all four were finished, so each is read and used.
  expect(reads.sort()).toEqual([...finished].sort())
  expect(post).toHaveBeenCalledTimes(1)
  const [path, body] = post.mock.calls[0] as unknown as [string, Row]
  expect(path).toBe("/companion/ask/stream")
  expect((body.media_ids as string[]).sort()).toEqual([...finished].sort())
})

test("narration before a tool call streams, then gives way to the answer", async () => {
  const seen: string[] = []
  const writing: boolean[] = []
  let solId = ""
  install(async (_p, body) => {
    const meId = String(body.id)
    solId = derivedId("companion-reply", meId, "sol")
    const at = new Date().toISOString()
    const f = (d: Row): Frame => [String(d.type), d]
    return sseResponse(
      [
        f({
          type: "CUSTOM",
          name: "message",
          value: {
            id: meId,
            role: "me",
            text: body.text,
            blocks: [],
            created_at: at,
          },
        }),
        f({ type: "TEXT_MESSAGE_START", messageId: "a", role: "assistant" }),
        f({
          type: "TEXT_MESSAGE_CONTENT",
          messageId: "a",
          delta: "Let me check.",
        }),
        f({ type: "TEXT_MESSAGE_END", messageId: "a" }),
        f({ type: "CUSTOM", name: "text.discard", value: { message_id: "a" } }),
        f({ type: "TEXT_MESSAGE_START", messageId: "b", role: "assistant" }),
        f({ type: "TEXT_MESSAGE_CONTENT", messageId: "b", delta: "You have " }),
        f({
          type: "TEXT_MESSAGE_CONTENT",
          messageId: "b",
          delta: "39 g left.",
        }),
        f({ type: "TEXT_MESSAGE_END", messageId: "b" }),
        f({
          type: "RUN_FINISHED",
          threadId: "t",
          runId: meId,
          result: { messages: [] },
        }),
      ],
      () => {
        const t = companionStore
          .get()
          .messages.find((m) => m.id === solId)?.text
        if (t) seen.push(t)
        if (t) writing.push(answering.getState().id === solId)
      },
    )
  })
  ask("how much protein is left?")
  await flush()
  // While it was written the reply was marked as still being written; once
  // the stream ended, nothing is.
  expect(writing.length).toBeGreaterThan(0)
  expect(writing.every(Boolean)).toBe(true)
  expect(answering.getState().id).toBeNull()
  // It streamed as written, then only the answer stayed.
  expect(seen).toContain("Let me check.")
  expect(seen).toContain("You have")
  const sol = companionStore.get().messages.find((m) => m.id === solId)
  expect(sol?.text).toBe("You have 39 g left.")
})

test("a question sent while Fern is answering waits, then goes when the reply ends", async () => {
  const answers: ((r: Response) => void)[] = []
  const { post } = install((path, body) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>((done) => {
          answers.push((r) => done(r))
          void body
        })
      : Promise.resolve({ ok: true, status: 204 } as Response),
  )
  ask("first")
  await flush()
  ask("second")
  await flush()
  // One reply at a time: the second is queued, not sent beside the first.
  const asks = () =>
    post.mock.calls.filter(([path]) => path === "/companion/ask/stream")
  expect(asks().map(([, b]) => b.text)).toEqual(["first"])
  expect(companionStore.get().messages.map((m) => [m.text, m.status])).toEqual([
    ["first", "sending"],
    ["second", "queued"],
  ])
  answers[0](sseResponse([ended]))
  await flush()
  expect(asks().map(([, b]) => b.text)).toEqual(["first", "second"])
  answers[1](sseResponse([ended]))
  await flush()
})

test("a question sent while Fern is answering is handed to the server at once", async () => {
  // Kai, 2026-11-12: queued messages waited on the phone and were answered
  // only once the app was open again. Each now goes to the server queue
  // the moment it is sent; the app can close.
  const answers: ((r: Response) => void)[] = []
  const { post } = install((path) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>((done) => answers.push(done))
      : Promise.resolve({ ok: true, status: 202 } as Response),
  )
  ask("first")
  await flush()
  ask("second")
  ask("third")
  await flush()
  const sent = post.mock.calls.filter(([p]) => p === "/companion/messages")
  const [, second, third] = companionStore.get().messages
  const streams0 = (q: jest.Mock) => streamed(q)[0][1].id
  expect(sent.map(([, b]) => [b.id, b.text])).toEqual([
    [second.id, "second"],
    [third.id, "third"],
  ])
  expect(sent[0][1].thread_id).toBe(second.threadId)
  // Kept by the server: shown queued, not "waiting for a connection".
  expect([second.status, second.held, third.status, third.held]).toEqual([
    "queued",
    true,
    "queued",
    true,
  ])
  const first = streams0(post)
  answers[0](sseResponse([ended]))
  await flush()
  // The live stream follows the next one, by the same id.
  expect(streamed(post).map(([, b]) => b.id)).toEqual([first, second.id])
  answers[1](sseResponse([ended]))
  await flush()
  answers[2]?.(sseResponse([ended]))
  await flush()
})

test("a question the server did not take stays queued and goes on reconnect", async () => {
  let up = false
  const answers: ((r: Response) => void)[] = []
  const { post } = install((path) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>((done) => answers.push(done))
      : up
        ? Promise.resolve({ ok: true, status: 202 } as Response)
        : Promise.reject(new NetworkError("offline")),
  )
  ask("first")
  await flush()
  ask("second")
  await flush()
  const second = companionStore.get().messages[1]
  expect([second.status, second.held]).toEqual(["queued", undefined])
  up = true
  reconnect()
  await flush()
  const sent = post.mock.calls.filter(([p]) => p === "/companion/messages")
  expect(sent.at(-1)?.[1]).toMatchObject({ id: second.id, text: "second" })
  expect(companionStore.get().messages[1].held).toBe(true)
  answers[0](sseResponse([ended]))
  await flush()
  answers[1]?.(sseResponse([ended]))
  await flush()
})

test("the background wake-up hands over what waited, with the app not in front", async () => {
  let up = false
  const answers: ((r: Response) => void)[] = []
  const { post } = install((path) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>((done) => answers.push(done))
      : up
        ? Promise.resolve({ ok: true, status: 202 } as Response)
        : Promise.reject(new NetworkError("offline")),
  )
  ask("first")
  await flush()
  ask("typed on the train")
  await flush()
  const waiting = companionStore.get().messages[1]
  expect([waiting.status, waiting.held]).toEqual(["queued", undefined])
  // No reconnect event and no return to the front: only the system's
  // background wake-up (background-hand-over.ts).
  up = true
  expect(await handOverWaiting()).toBe(true)
  const sent = post.mock.calls.filter(([p]) => p === "/companion/messages")
  expect(sent.at(-1)?.[1]).toMatchObject({
    id: waiting.id,
    text: "typed on the train",
  })
  expect(companionStore.get().messages[1].held).toBe(true)
  answers[0](sseResponse([ended]))
  await flush()
  answers[1]?.(sseResponse([ended]))
  await flush()
})

test("a hand-over that failed on a good connection is tried again by itself", async () => {
  // It used to wait for the connection to drop and return: a message that
  // timed out once stayed on the phone until the app was opened again.
  jest.useFakeTimers({ doNotFake: ["setImmediate"] })
  try {
    let fails = 2
    const answers: ((r: Response) => void)[] = []
    const { post } = install((path) =>
      path === "/companion/ask/stream"
        ? new Promise<Response>((done) => answers.push(done))
        : fails-- > 0
          ? fails === 1
            ? Promise.reject(new NetworkError("timeout"))
            : Promise.resolve({ ok: false, status: 503 } as Response)
          : Promise.resolve({ ok: true, status: 202 } as Response),
    )
    const handed = () =>
      post.mock.calls.filter(([p]) => p === "/companion/messages").length
    ask("first")
    await flush()
    ask("second")
    await flush()
    expect(handed()).toBe(1)
    expect(companionStore.get().messages[1].held).toBeUndefined()
    jest.advanceTimersByTime(3000)
    await flush()
    expect(handed()).toBe(2)
    expect(companionStore.get().messages[1].held).toBeUndefined()
    jest.advanceTimersByTime(10000)
    await flush()
    expect(handed()).toBe(3)
    expect(companionStore.get().messages[1].held).toBe(true)
    // Taken: nothing more is sent.
    jest.advanceTimersByTime(120000)
    await flush()
    expect(handed()).toBe(3)
    answers[0](sseResponse([ended]))
    await flush()
    answers[1]?.(sseResponse([ended]))
    await flush()
  } finally {
    jest.useRealTimers()
  }
})

test("a question still sending when the app stopped is sent again, never failed", async () => {
  // The server keeps a message by its id, so sending it again is safe: it
  // either runs once or reads the reply it already has.
  const id = "5b0c3f2e-1a2b-4c3d-8e9f-001122334455"
  companionStore.set({
    ...blank(),
    messages: [
      {
        id,
        role: "me",
        at: 1,
        text: "log lunch",
        status: "sending",
        threadId: "t1",
      },
    ],
  })
  const { post } = install(async (_p, body) =>
    sseResponse(replayAsk(REC.ask_reply, body)),
  )
  await flush()
  expect(streamed(post)[0][0]).toBe("/companion/ask/stream")
  expect(streamed(post)[0][1]).toMatchObject({ id, text: "log lunch" })
  expect(companionStore.get().messages.some((m) => m.status === "failed")).toBe(
    false,
  )
})

test("a reply cut short after Fern recorded something offers Retry", async () => {
  const { post } = install(async (_p, body) =>
    sseResponse([
      [
        "message",
        {
          type: "CUSTOM",
          name: "message",
          value: {
            id: body.id,
            role: "me",
            text: "add buy milk",
            blocks: [],
            created_at: "2026-11-12T01:00:00Z",
          },
        },
      ],
      [
        "message",
        {
          type: "RUN_ERROR",
          code: "interrupted",
          message: "Couldn't finish that reply. Tap Retry to run it again.",
        },
      ],
    ]),
  )
  ask("add buy milk")
  await flush()
  const [m] = companionStore.get().messages
  expect([m.status, m.error]).toEqual(["failed", "interrupted"])
  retryAsk(m.id)
  await flush()
  // Only the person's Retry asks the server to run it again.
  expect(post.mock.calls.at(-1)?.[1]).toMatchObject({ id: m.id, retry: true })
  expect(post.mock.calls[0][1].retry).toBeUndefined()
})

test("Send now stops the reply being written", async () => {
  const { post } = install((path) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>(() => {})
      : Promise.resolve({ ok: true, status: 204 } as Response),
  )
  ask("first")
  await flush()
  const id = replying.getState().id
  expect(id).toBe(companionStore.get().messages[0].id)
  stopReply()
  await flush()
  expect(post).toHaveBeenCalledWith(`/companion/messages/${id}/stop`, {})
})

test("Send now starts the queued message at once, like Claude", async () => {
  const { post } = install((path) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>(() => {})
      : Promise.resolve({ ok: true, status: 202 } as Response),
  )
  ask("first")
  await flush()
  const first = replying.getState().id
  ask("second")
  await flush()
  const second = companionStore.get().messages.find((m) => m.text === "second")
  expect(second?.status).toBe("queued")
  stopReply()
  await flush()
  // The floor is the second message's now, without waiting for the server.
  expect(replying.getState().id).toBe(second?.id)
  expect(replying.getState().id).not.toBe(first)
  const streams = post.mock.calls.filter(
    (c) => c[0] === "/companion/ask/stream",
  )
  expect(streams.at(-1)?.[1]).toMatchObject({ id: second?.id })
})

test("a reply stopped with Send now never shows as failed", async () => {
  let n = 0
  install(async (path) => {
    if (path !== "/companion/ask/stream")
      return { ok: true, status: 202 } as Response
    n++
    if (n === 1)
      return sseResponse([
        ["message", { type: "RUN_ERROR", code: "interrupted", message: "x" }],
      ])
    return new Promise<Response>(() => {})
  })
  ask("first")
  stopReply()
  await flush()
  const m = companionStore.get().messages.find((x) => x.text === "first")
  expect(m?.status).not.toBe("failed")
})

test("an ask refused 401 (the session not renewed yet) waits, then goes once it is", async () => {
  let renewed = false
  const { post } = install(async (_p, body) =>
    renewed
      ? sseResponse(replayAsk(REC.ask_reply, body))
      : ({ ok: false, status: 401 } as Response),
  )
  ask("log option a")
  await flush()
  const [waiting] = companionStore.get().messages
  // Not "Not sent · Retry": nothing for the person to do.
  expect(waiting).toMatchObject({ text: "log option a", status: "queued" })
  expect(toasts).toEqual([])
  expect(thinking.getState().on).toBe(false)
  expect(replying.getState().id).toBeNull()
  const tries = streamed(post).length
  renewed = true
  reconnect() // the session renewed
  await flush()
  expect(streamed(post)).toHaveLength(tries + 1)
  expect(streamed(post).at(-1)?.[1]).toMatchObject({ id: waiting.id })
  expect(companionStore.get().messages.map((m) => [m.role, m.status])).toEqual([
    ["me", undefined],
    ["sol", undefined],
  ])
})

test("after a streamed reply the next question goes, and Fern is not left thinking", async () => {
  const { post } = install(async (_p, body) =>
    sseResponse(replayAsk(REC.ask_reply, body)),
  )
  ask("how am I doing?")
  await flush()
  expect(thinking.getState().on).toBe(false)
  expect(answering.getState().id).toBeNull()
  ask("log option a")
  await flush()
  expect(post.mock.calls.map((c) => c[1].text)).toEqual([
    "how am I doing?",
    "log option a",
  ])
  // Both answered (the recorded reply echoes its own question's words).
  expect(companionStore.get().messages.map((m) => [m.role, m.status])).toEqual([
    ["me", undefined],
    ["sol", undefined],
    ["me", undefined],
    ["sol", undefined],
  ])
  expect(thinking.getState().on).toBe(false)
  expect(replying.getState().id).toBeNull()
})

// Kai, 2026-11-07: "the log manually through photo is not saving the chat
// convo". A photo sent while the phone counted itself offline became a
// photo capture that no chat held and the server never stored as a turn,
// and a log handed to capture was not tied to the chat it was sent from:
// reopened, the chat no longer showed either.

/** Media uploads that always succeed; the ids sent, in order. */
function uploadingHttp(uploads: string[]): Http {
  return {
    request: async <T>(method: string, path: string, body?: unknown) => {
      if (method === "POST" && path === "/media/uploads") {
        uploads.push(String((body as Row).id))
        return {
          id: (body as Row).id,
          upload_url: "https://store.example/put",
          expires_in: 600,
          headers: {},
        } as T
      }
      const done = /^\/media\/(.+)\/complete$/.exec(path)
      if (method === "POST" && done)
        return { id: done[1], kind: "image", state: "ready", url: null } as T
      throw new Error(`unexpected ${method} ${path}`)
    },
    raw: async () => {
      throw new Error("unused")
    },
  }
}

test("a photo sent offline waits in the chat as a question, then goes to Fern with it", async () => {
  const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg=="
  const uploads: string[] = []
  let online = false
  const post = jest.fn(async (_p: string, body: Row) =>
    sseResponse(replayAsk(REC.ask_reply, body)),
  )
  installLiveCapture({
    http: uploadingHttp(uploads),
    post: post as LiveCaptureDeps["post"],
    fetch: async () => new Response("{}", { status: 200 }),
    online: () => online,
    kick: jest.fn(),
    cats: categoryIds(USER),
    watch: (onChange) => {
      reconnect = onChange
      return () => {}
    },
  })
  ask("log this receipt", undefined, [photo])
  await flush()
  // Not a capture outside the chat: a question in it, with its photo.
  expect(captureStore.get().captures).toEqual([])
  const [queued] = companionStore.get().messages
  expect(queued).toMatchObject({ role: "me", text: "log this receipt" })
  expect(queued.status).toBe("queued")
  expect(queued.blocks).toEqual([{ t: "photos", urls: [photo] }])
  expect(queued.threadId).toBe(currentThread(companionStore.get()))
  online = true
  reconnect()
  await flush()
  const [path, body] = streamed(post)[0] as unknown as [string, Row]
  expect(path).toBe("/companion/ask/stream")
  expect(body).toMatchObject({
    text: "log this receipt",
    id: queued.id,
    media_ids: [...new Set(uploads)],
    thread_id: queued.threadId,
  })
})

test("a log sent offline stays in the chat it was sent from", async () => {
  install(
    async () => {
      throw new Error("no stream offline")
    },
    () => false,
  )
  ask("spent 200 on lunch")
  await flush()
  const [cap] = captureStore.get().captures
  const s = companionStore.get()
  expect(s.captureChats?.[cap.id]).toBe(currentThread(s))
})

test("a log Fern hands to capture stays in the chat it was sent from", async () => {
  install(async (_p, body) => sseResponse(replayAsk(REC.ask_capture, body)))
  ask("spent 120 on lunch")
  await flush()
  const [cap] = captureStore.get().captures
  const s = companionStore.get()
  expect(s.captureChats?.[cap.id]).toBe(currentThread(s))
})

test("Send now promotes the tapped message and a second tap cannot interrupt it", async () => {
  const { post } = install((path) =>
    path === "/companion/ask/stream"
      ? new Promise<Response>(() => {})
      : Promise.resolve({ ok: true, status: 202 } as Response),
  )
  ask("first")
  await flush()
  const first = replying.getState().id
  ask("second")
  ask("third")
  await flush()
  const selected = companionStore.get().messages.find((m) => m.text === "third")
  expect(selected?.held).toBe(true)
  stopReply(selected?.id)
  stopReply(selected?.id)
  await flush()
  expect(streamed(post)).toHaveLength(2)
  expect(streamed(post).at(-1)?.[1]).toMatchObject({
    id: selected?.id,
    interrupt_id: first,
  })
  expect(replying.getState().id).toBe(selected?.id)
  expect(
    companionStore.get().messages.find((m) => m.text === "second")?.status,
  ).toBe("queued")
})
