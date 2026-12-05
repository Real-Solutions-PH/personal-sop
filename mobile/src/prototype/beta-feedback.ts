// Beta feedback from anywhere in the app: the "Send feedback" sheet (from
// Settings, or by shaking the phone) and the day-7 product-market-fit
// survey (backend feedback module).
//
// A report is queued on the phone first and sent from the queue, so one
// written offline goes out when the link is back. Its id is minted here, so
// a retry after a lost response lands once on the server. The sheet tells
// the person what really happened: "Sent", "Saved, sends when you're back
// online", or an error; it never says sent when it wasn't.

import { newId } from "@domain/lib/ids"
import { createStore } from "@domain/lib/store"
import Constants from "expo-constants"
import { Platform } from "react-native"
import { liveMode } from "@/live/config"

export type FeedbackKind = "bug" | "idea" | "other"
export type PmfAnswer = "very" | "somewhat" | "not"

export const KINDS: { value: FeedbackKind; label: string }[] = [
  { value: "bug", label: "Bug" },
  { value: "idea", label: "Idea" },
  { value: "other", label: "Other" },
]

export const PMF_OPTIONS: { value: PmfAnswer; label: string }[] = [
  { value: "very", label: "Very disappointed" },
  { value: "somewhat", label: "Somewhat disappointed" },
  { value: "not", label: "Not disappointed" },
]

export const TEXT_MAX = 4000
export const ALTERNATIVE_MAX = 1000

/** What the server stores for one report. */
export type FeedbackBody = {
  id: string
  kind: FeedbackKind
  text: string
  screenshot_id?: string | null
  app_version: string
  build_number: string | null
  platform: "ios" | "android" | "web"
  os_version: string | null
  route: string | null
}

export type Queued = Omit<FeedbackBody, "screenshot_id"> & {
  /** A local image file of the screen, uploaded before the report. */
  screenshotUri?: string
  /** The media id the screenshot uploads under (minted with the report). */
  screenshotId?: string
  /** The screenshot is uploaded and verified. */
  screenshotReady?: boolean
}

export const betaFeedbackStore = createStore<{
  queue: Queued[]
  /** Shake to report is on unless turned off in Settings. */
  shakeOff: boolean
}>("beta-feedback", () => ({ queue: [], shakeOff: false }))

/** The sheet and the survey card: screen state, never persisted. */
export const feedbackUi = createStore<{
  open: boolean
  /** The route the sheet was opened over. */
  route: string | null
  /** A capture of the screen under the sheet, taken as it opened. */
  shot: string | null
  /** The day-7 survey card is due on this app open. */
  surveyDue: boolean
}>(
  "beta-feedback-ui",
  () => ({ open: false, route: null, shot: null, surveyDue: false }),
  { persist: false },
)

export function openFeedback(route: string | null, shot: string | null) {
  feedbackUi.set((s) => ({ ...s, open: true, route, shot }))
}

export function closeFeedback() {
  feedbackUi.set((s) => ({ ...s, open: false, shot: null }))
}

export function setShakeOff(off: boolean) {
  betaFeedbackStore.set((s) => ({ ...s, shakeOff: off }))
}

// --------------------------------------------------------------- the build

type AppInfo = {
  nativeApplicationVersion?: string | null
  nativeBuildVersion?: string | null
}

/** expo-application, when this binary carries it (not in Expo Go or on
 * web, and not in a build made before it was added). */
function application(): AppInfo | null {
  try {
    return require("expo-application") as AppInfo
  } catch {
    return null
  }
}

/** The app version, build and device sent with every report. The build
 * comes from the native binary: the number in app.json is not the one EAS
 * assigns. */
export function buildInfo(): Pick<
  FeedbackBody,
  "app_version" | "build_number" | "platform" | "os_version"
> {
  const app = application()
  const version =
    app?.nativeApplicationVersion || Constants.expoConfig?.version || "unknown"
  const os =
    Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : "web"
  return {
    app_version: String(version).slice(0, 32),
    build_number: app?.nativeBuildVersion
      ? String(app.nativeBuildVersion).slice(0, 32)
      : null,
    platform: os,
    os_version:
      Platform.Version === undefined || Platform.Version === null
        ? null
        : String(Platform.Version).slice(0, 32),
  }
}

// ---------------------------------------------------------------- sending

/** How a report or survey answer reaches the server. Tests set their own. */
export type Transport = {
  post(path: string, body: unknown): Promise<unknown>
  get<T>(path: string): Promise<T>
  /** Upload a local image; resolves to the verified media id. */
  upload(uri: string, id: string): Promise<string>
}

let transport: Transport | null = null
export function setFeedbackTransport(t: Transport | null) {
  transport = t
}

function live(): Transport | null {
  if (transport) return transport
  if (!liveMode) return null
  try {
    const { http } = require("@/live/auth") as typeof import("@/live/auth")
    const { uploadMedia, MediaRejected } =
      require("@/live/media") as typeof import("@/live/media")
    return {
      post: (path, body) => http.request("POST", path, body),
      get: <T>(path: string) => http.request<T>("GET", path),
      upload: async (uri, id) => {
        try {
          const media = await uploadMedia(
            { kind: "image", uri, mime: "image/jpeg", id },
            { http, fetch: globalThis.fetch.bind(globalThis) },
          )
          return media.id
        } catch (error) {
          // The bytes were refused, or the capture is gone from the
          // phone's temporary files (the app was closed while offline): a
          // refusal like any 4xx, so the words still go without it.
          if (
            error instanceof MediaRejected ||
            (error instanceof Error &&
              error.message.startsWith("Could not read the file"))
          )
            throw Object.assign(new Error(error.message), { status: 422 })
          throw error
        }
      },
    }
  } catch {
    return null
  }
}

/** A failure that will not go away by retrying (the server refused the
 * report): it leaves the queue. Anything else (no network, a timeout, the
 * server down) keeps it queued for the next try. */
export function isRefusal(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status
  return typeof status === "number" && status >= 400 && status < 500
}

export type SendResult = "sent" | "queued" | "refused"

let flushing: Promise<void> | null = null

/** Sends what is queued, oldest first; stops at the first report that
 * cannot go yet. Reports whose id is in ``watch`` report their outcome. */
export function flushFeedback(
  watch?: Map<string, (r: SendResult) => void>,
): Promise<void> {
  if (flushing) {
    // A send is running: report what it leaves once it is done.
    return flushing.then(() => flushFeedback(watch))
  }
  const send = live()
  if (!send) return Promise.resolve()
  flushing = (async () => {
    for (;;) {
      const item = betaFeedbackStore.get().queue[0]
      if (!item) break
      const done = (r: SendResult) => {
        betaFeedbackStore.set((s) => ({
          ...s,
          queue: s.queue.filter((q) => q.id !== item.id),
        }))
        watch?.get(item.id)?.(r)
      }
      let screenshotId: string | null = null
      if (item.screenshotUri && item.screenshotId) {
        if (item.screenshotReady) screenshotId = item.screenshotId
        else
          try {
            screenshotId = await send.upload(
              item.screenshotUri,
              item.screenshotId,
            )
            update(item.id, { screenshotReady: true })
          } catch (error) {
            if (!isRefusal(error)) {
              watch?.get(item.id)?.("queued")
              break
            }
            // The image itself was refused: the words still go.
            update(item.id, { screenshotUri: undefined })
          }
      }
      const { screenshotUri, screenshotReady, screenshotId: _, ...body } = item
      try {
        await send.post("/feedback/", { ...body, screenshot_id: screenshotId })
      } catch (error) {
        if (isRefusal(error)) {
          done("refused")
          continue
        }
        watch?.get(item.id)?.("queued")
        break
      }
      done("sent")
    }
  })().finally(() => {
    flushing = null
  })
  return flushing
}

function update(id: string, patch: Partial<Queued>) {
  betaFeedbackStore.set((s) => ({
    ...s,
    queue: s.queue.map((q) => (q.id === id ? { ...q, ...patch } : q)),
  }))
}

/** Queue one report and try to send it now. Resolves with what really
 * happened to it: sent, still queued (offline), or refused. */
export async function submitFeedback(input: {
  kind: FeedbackKind
  text: string
  route: string | null
  screenshotUri?: string | null
}): Promise<SendResult> {
  const id = newId()
  const item: Queued = {
    id,
    kind: input.kind,
    text: input.text.trim().slice(0, TEXT_MAX),
    route: input.route ? input.route.slice(0, 200) : null,
    ...buildInfo(),
    ...(input.screenshotUri
      ? { screenshotUri: input.screenshotUri, screenshotId: newId() }
      : {}),
  }
  betaFeedbackStore.set((s) => ({ ...s, queue: [...s.queue, item] }))
  if (!live()) return "queued"
  let result: SendResult = "queued"
  await flushFeedback(new Map([[id, (r: SendResult) => (result = r)]]))
  return result
}

// ------------------------------------------------------------------ shake

// A shake: three strong jolts (over 1.4 g away from the resting 1 g)
// within a second, the phone changing direction between them at least
// twice. Walking or putting the phone down stays under the force; a rep
// with the phone in a pocket, a jump or a drop is strong but pushes one
// way, so it never reverses twice.
const JOLT_G = 1.4
const JOLTS = 3
const REVERSALS = 2
const WINDOW_MS = 1000
export const SHAKE_COOLDOWN_MS = 2500

export interface Jolt {
  at: number
  x: number
  y: number
  z: number
}

/** Pure: given the jolts so far and a new sample, the next jolts and
 * whether they make a shake. */
export function shakeStep(
  jolts: Jolt[],
  sample: { x: number; y: number; z: number },
  now: number,
): { jolts: Jolt[]; shake: boolean } {
  const g = Math.sqrt(sample.x ** 2 + sample.y ** 2 + sample.z ** 2)
  if (Math.abs(g - 1) < JOLT_G) return { jolts, shake: false }
  const recent = [
    ...jolts.filter((j) => now - j.at < WINDOW_MS),
    { at: now, x: sample.x, y: sample.y, z: sample.z },
  ]
  let reversals = 0
  for (let i = 1; i < recent.length; i++) {
    const a = recent[i - 1],
      b = recent[i]
    if (a.x * b.x + a.y * b.y + a.z * b.z < 0) reversals++
  }
  return recent.length >= JOLTS && reversals >= REVERSALS
    ? { jolts: [], shake: true }
    : { jolts: recent, shake: false }
}

// ----------------------------------------------------------------- survey

/** Ask the server whether the day-7 card is due on this app open. A failed
 * check shows nothing: the next open asks again. */
export async function checkSurvey(): Promise<void> {
  const send = live()
  if (!send) {
    return
  }
  try {
    const { show } = await send.get<{ show: boolean }>("/feedback/survey")
    feedbackUi.set((s) => ({ ...s, surveyDue: show }))
  } catch {
    // Unknown is not due.
  }
}

/** Send the answer. The card goes only once the server has it; a failure
 * throws so the card can say so and keep the answer for another try. */
export async function answerSurvey(
  answer: PmfAnswer,
  alternative: string,
): Promise<void> {
  const send = live()
  if (!send) throw new Error("offline")
  const text = alternative.trim().slice(0, ALTERNATIVE_MAX)
  await send.post("/feedback/survey/answer", {
    answer,
    alternative: text || null,
  })
  feedbackUi.set((s) => ({ ...s, surveyDue: false }))
}

/** Put the card away for today. It goes at once; the server counts the
 * dismissal (two retire it for good) when the request lands. */
export function dismissSurvey(): void {
  feedbackUi.set((s) => ({ ...s, surveyDue: false }))
  const send = live()
  send?.post("/feedback/survey/dismiss", {}).catch(() => {})
}
