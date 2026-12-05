// Beta feedback: a report is queued first and the sheet is told what really
// happened to it (sent, still queued offline, refused); a retry lands with
// the same id; the screenshot goes up before the words.
import { configureStorage } from "@domain/lib/store"
import {
  answerSurvey,
  betaFeedbackStore,
  checkSurvey,
  dismissSurvey,
  feedbackUi,
  flushFeedback,
  setFeedbackTransport,
  shakeStep,
  submitFeedback,
  type Transport,
} from "../beta-feedback"

type Call = { path: string; body: Record<string, unknown> }
let posts: Call[] = []
let uploads: { uri: string; id: string }[] = []
let mode: "ok" | "offline" | "refuse" | "server" = "ok"
let uploadMode: "ok" | "offline" | "refuse" = "ok"
let survey = { show: true }

const offline = () =>
  Object.assign(new Error("offline"), { name: "NetworkError" })

const transport: Transport = {
  async post(path, body) {
    if (mode === "offline") throw offline()
    if (mode === "refuse") throw Object.assign(new Error("no"), { status: 422 })
    if (mode === "server")
      throw Object.assign(new Error("down"), { status: 503 })
    posts.push({ path, body: body as Record<string, unknown> })
    return {}
  },
  async get<T>() {
    if (mode === "offline") throw offline()
    return survey as T
  },
  async upload(uri, id) {
    if (uploadMode === "offline") throw offline()
    if (uploadMode === "refuse")
      throw Object.assign(new Error("bad image"), { status: 422 })
    uploads.push({ uri, id })
    return id
  },
}

beforeEach(() => {
  configureStorage({
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
  posts = []
  uploads = []
  mode = "ok"
  uploadMode = "ok"
  survey = { show: true }
  betaFeedbackStore.set({ queue: [], shakeOff: false })
  feedbackUi.set({ open: false, route: null, shot: null, surveyDue: false })
  setFeedbackTransport(transport)
})
afterEach(() => setFeedbackTransport(null))

const report = (over: Partial<Parameters<typeof submitFeedback>[0]> = {}) =>
  submitFeedback({
    kind: "bug",
    text: "  The list jumps  ",
    route: "/today",
    ...over,
  })

test("a sent report carries the screen, the build and a phone-made id", async () => {
  expect(await report()).toBe("sent")
  expect(posts).toHaveLength(1)
  const { path, body } = posts[0]
  expect(path).toBe("/feedback/")
  expect(body).toMatchObject({
    kind: "bug",
    text: "The list jumps",
    route: "/today",
    screenshot_id: null,
  })
  expect(body.id).toMatch(/^[0-9a-f-]{36}$/)
  expect(typeof body.app_version).toBe("string")
  expect(["ios", "android", "web"]).toContain(body.platform)
  expect(betaFeedbackStore.get().queue).toHaveLength(0)
})

test("offline, the report is kept and said to be queued, never sent", async () => {
  mode = "offline"
  expect(await report()).toBe("queued")
  expect(posts).toHaveLength(0)
  const [kept] = betaFeedbackStore.get().queue
  expect(kept.text).toBe("The list jumps")

  // Back online: the same report goes, with the same id.
  mode = "ok"
  await flushFeedback()
  expect(posts.map((p) => p.body.id)).toEqual([kept.id])
  expect(betaFeedbackStore.get().queue).toHaveLength(0)
})

test("a server error keeps the report queued; a refusal drops it", async () => {
  mode = "server"
  expect(await report()).toBe("queued")
  expect(betaFeedbackStore.get().queue).toHaveLength(1)
  mode = "refuse"
  await flushFeedback()
  expect(betaFeedbackStore.get().queue).toHaveLength(0)
  expect(await report()).toBe("refused")
  expect(betaFeedbackStore.get().queue).toHaveLength(0)
})

test("a queued report goes before a new one, and the new one is told its own outcome", async () => {
  mode = "offline"
  await report({ text: "first" })
  mode = "ok"
  expect(await report({ text: "second" })).toBe("sent")
  expect(posts.map((p) => p.body.text)).toEqual(["first", "second"])
})

test("the screenshot uploads first and is sent by its media id", async () => {
  expect(await report({ screenshotUri: "file:///shot.jpg" })).toBe("sent")
  expect(uploads).toHaveLength(1)
  expect(uploads[0].uri).toBe("file:///shot.jpg")
  expect(posts[0].body.screenshot_id).toBe(uploads[0].id)
  expect(posts[0].body).not.toHaveProperty("screenshotUri")
})

test("an upload that can't happen yet keeps the whole report queued", async () => {
  uploadMode = "offline"
  expect(await report({ screenshotUri: "file:///shot.jpg" })).toBe("queued")
  expect(posts).toHaveLength(0)
  uploadMode = "ok"
  await flushFeedback()
  expect(posts[0].body.screenshot_id).toBe(uploads[0].id)
})

test("a refused screenshot still lets the words through", async () => {
  uploadMode = "refuse"
  expect(await report({ screenshotUri: "file:///shot.jpg" })).toBe("sent")
  expect(posts[0].body.screenshot_id).toBeNull()
})

test("the survey card shows only when the server says it is due", async () => {
  survey = { show: false }
  await checkSurvey()
  expect(feedbackUi.get().surveyDue).toBe(false)
  survey = { show: true }
  await checkSurvey()
  expect(feedbackUi.get().surveyDue).toBe(true)
})

test("an answer is sent before the card goes; a failed one keeps the card", async () => {
  feedbackUi.set((s) => ({ ...s, surveyDue: true }))
  mode = "offline"
  await expect(answerSurvey("very", "")).rejects.toThrow()
  expect(feedbackUi.get().surveyDue).toBe(true)
  mode = "ok"
  await answerSurvey("very", "  a notebook ")
  expect(posts).toEqual([
    {
      path: "/feedback/survey/answer",
      body: { answer: "very", alternative: "a notebook" },
    },
  ])
  expect(feedbackUi.get().surveyDue).toBe(false)
})

test("putting the card away hides it and tells the server", async () => {
  feedbackUi.set((s) => ({ ...s, surveyDue: true }))
  dismissSurvey()
  expect(feedbackUi.get().surveyDue).toBe(false)
  await Promise.resolve()
  expect(posts.map((p) => p.path)).toEqual(["/feedback/survey/dismiss"])
})

describe("shake", () => {
  const still = { x: 0, y: 0, z: 1 }
  const jolt = { x: 2.2, y: 1.5, z: 1 }
  const back = { x: -2.2, y: -1.5, z: 1 }

  test("three strong jolts back and forth within a second are a shake", () => {
    let r = shakeStep([], jolt, 0)
    expect(r.shake).toBe(false)
    r = shakeStep(r.jolts, back, 200)
    expect(r.shake).toBe(false)
    r = shakeStep(r.jolts, jolt, 400)
    expect(r.shake).toBe(true)
    expect(r.jolts).toEqual([])
  })

  test("strong jolts that all push one way (a rep, a jump) are not", () => {
    let r = shakeStep([], jolt, 0)
    for (const at of [100, 200, 300, 400, 500]) {
      r = shakeStep(r.jolts, jolt, at)
      expect(r.shake).toBe(false)
    }
    // One change of direction (down, then up) is still not a shake.
    expect(shakeStep(r.jolts, back, 600).shake).toBe(false)
  })

  test("resting, walking pace or slow jolts are not", () => {
    expect(shakeStep([], still, 0)).toEqual({ jolts: [], shake: false })
    expect(shakeStep([], { x: 0.5, y: 0.4, z: 1.3 }, 0).shake).toBe(false)
    let j = shakeStep([], jolt, 0).jolts
    j = shakeStep(j, back, 700).jolts
    expect(shakeStep(j, jolt, 1500).shake).toBe(false)
  })
})
