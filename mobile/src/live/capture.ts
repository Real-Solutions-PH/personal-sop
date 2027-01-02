// Capture and the companion (Fern) in live mode: the server reads every capture and answers
// every ask; the phone streams the reply into the same stores the screens
// already render (captureStore's ``reply`` and companionStore's messages).
//
// - Online send: POST /capture/stream (expo/fetch), SSE frames ``capture``,
//   ``text.delta``, ``card``, ``ask``, ``info``, ``done``, ``error`` patch
//   the capture as they arrive. A photo, statement or recording is uploaded
//   first (live/media.ts) and the capture carries its ``media_id``.
// - Offline send: the capture is stored ``queued``. The capture mapper puts
//   it in the sync outbox (its raw input only), and the push on reconnect
//   makes the server read it; the pull brings its cards back. A queued photo
//   or file waits for its upload (``processQueue``) before it is pushed.
// - Card decisions (confirm, discard, undo, redo, edit, answer, skip,
//   confirm all, retry, re-run, quick add) call the card endpoints and
//   apply the server's card; the rows they write in other modules arrive
//   with the next pull, which every decision triggers.
// - The companion: POST /companion/ask/stream. ``message`` is the stored question,
//   ``text.delta`` and ``block`` build the reply, and a log is a capture
//   whose own frames arrive in the middle of the stream (between its
//   ``capture`` frame and a ``done`` carrying ``client_uuid``). The final
//   ``done`` is the whole answer.
//
// The shared capture actions reach this file through ``setCaptureBackend``
// and the companion's ``ask`` through ``setAskBackend``, both installed when live mode
// starts (``captureMappers``). The web build never installs either.

import type {
  Capture,
  Payload as CardPayload,
  RecordCard,
} from "@domain/capture/data"
import {
  answerCard,
  type CaptureBackend,
  confirmAll as confirmAllCards,
  confirmCard,
  discardCard,
  editCard,
  findCard,
  logQuickAdd,
  redoCard,
  runLocally,
  type SendInput,
  setCaptureBackend,
  skipAsk,
  undoCard,
} from "@domain/capture/engine"
import { captureStore, isOnline } from "@domain/capture/store"
import { toast } from "@domain/capture/toast"
import { derivedId, isUuid, newId } from "@domain/lib/ids"
import { onConnectivityChange } from "@domain/lib/platform"
import { fetch as expoFetch } from "expo/fetch"
import { AppState } from "react-native"
import { noteRefusal } from "@/prototype/companion/allowance"
import {
  type AskBackend,
  answering,
  type Block,
  COMPANION_NAME,
  type CompanionState,
  companionStore,
  logCaptureIn,
  type Msg,
  replying,
  type StepItem,
  setAskBackend,
  setRetryAsk,
  setStopReply,
  stepLabel,
  takeVoiceTurn,
  thinking,
  threadForSend,
  touchThread,
} from "@/prototype/companion/store"
import { noteServerContact } from "@/prototype/connectivity"
import { http, tokens } from "./auth"
import { API_PREFIX, API_URL } from "./config"
import type { Change } from "./engine"
import { createSseParser, type ServerEvent } from "./events"
import {
  ApiError,
  type Fetch,
  type Http,
  NetworkError,
  onSessionRenewed,
  REQUEST_TIMEOUT_MS,
  timed,
  withFreshToken,
} from "./http"
import { keepFile, releaseFile } from "./keep-file"
import {
  answerToServer,
  askFromServer,
  type Cats,
  captureFromDetail,
  captureFromServer,
  captureSyncMappers,
  captureToServer,
  cardFromServer,
  errorText,
  type LiveCapture,
  payloadToServer,
  replyFromServer,
  streamingCaptures,
  withItems,
} from "./mappers/capture"
import { messageFromServer, withMessages } from "./mappers/companion"
import { categoryIds } from "./mappers/finance"
import { type UploadInput, uploadMedia } from "./media"
import { refreshQueries } from "./query-refresh"
import { engine, onServerEvent, queueAction, syncNow } from "./runtime"
import { toggleSpeech } from "./speech"

/** The companion as the user named it (toasts speak in its name). */
const companionName = () => companionStore.get().name || COMPANION_NAME

type Row = Record<string, unknown>

export interface LiveCaptureDeps {
  /** JSON REST with the bearer token (card endpoints, media tickets). */
  http: Http
  /** POST a JSON body and return the raw (SSE) response, authenticated. */
  post(path: string, body: unknown): Promise<Response>
  /** GET an SSE stream (a reply being written), authenticated. Without it a
   * dropped reply is only read back once stored. */
  get?(path: string, after?: string): Promise<Response>
  /** Unauthenticated fetch: the presigned PUT and local file reads. */
  fetch: Fetch
  /** Copy a cache file (recording, picked file) somewhere durable. */
  keep?(uri: string): Promise<string>
  /** Delete a copy made by ``keep`` once the server has the media. */
  release?(uri: string): void
  online(): boolean
  /** Queue a card decision as an outbox action op; false when no sync
   * engine runs (the decision then calls its REST endpoint). */
  act?(name: string, data: Row): boolean
  /** Push and pull now (the decision wrote rows in other modules). */
  kick(): void
  /** Show synced rows the server returned with an answer (what a Fern turn
   * recorded) at once, as a pull would; the pull still follows. */
  applyRows?(changes: Change[]): void
  cats: Cats
  /** Calls back whenever connectivity changes; returns the unsubscribe.
   * Queued questions are sent when the device comes back online. */
  watch?(onChange: () => void): () => void
  /** The server's live events (``companion.reply`` ends a resume at once);
   * returns the unsubscribe. */
  listen?(onEvent: (e: ServerEvent) => void): () => void
}

const OFFLINE = "You're offline — try again when you're connected"
const S = captureStore
const nowIso = () => new Date().toISOString()

// ---------------------------------------------------------------------------
// Store patches
// ---------------------------------------------------------------------------

const find = (id: string) => S.get().captures.find((c) => c.id === id)

function patchCapture(id: string, fn: (c: Capture) => Capture) {
  S.set((s) => ({
    ...s,
    captures: s.captures.map((c) => (c.id === id ? fn(c) : c)),
  }))
}

function putCapture(next: Capture) {
  S.set((s) => {
    const has = s.captures.some((c) => c.id === next.id)
    return {
      ...s,
      captures: has
        ? s.captures.map((c) => (c.id === next.id ? next : c))
        : [...s.captures, next],
    }
  })
}

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------

/** A reply stream that sends nothing for this long has stalled. The server
 * pings every 15 s while Fern thinks, so this allows two lost pings. */
export const STREAM_GAP_MS = 45_000
/** A model call with nothing to show for this long reads "still thinking…". */
export const THINKING_LONG_MS = 10_000
/** A reply whose stream dropped is read back after these waits, then every
 * RESUME_EVERY_MS while the server says it is still being written. */
const RESUME_STEPS_MS = [2_000, 4_000, 8_000]
const RESUME_EVERY_MS = 10_000
const STUCK_FIRST_MS = 15_000
const STUCK_MAX_MS = 5 * 60_000
/** Reads that fail (or answer nothing) for this long give the reply up. */
export const RESUME_CAP_MS = 300_000

async function readSse(
  res: Response,
  onEvent: (e: ServerEvent) => void,
  gapMs = STREAM_GAP_MS,
) {
  const feed = createSseParser(onEvent)
  const body = res.body as ReadableStream<Uint8Array> | null
  if (!body?.getReader) {
    feed(await timed(gapMs, () => res.text()))
    feed("\n\n")
    return
  }
  const reader = body.getReader()
  const decoder = new TextDecoder()
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>
    try {
      chunk = await timed(gapMs, () => reader.read())
    } catch (error) {
      void reader.cancel?.().catch(() => {})
      throw error
    }
    if (chunk.done) break
    noteServerContact()
    feed(decoder.decode(chunk.value, { stream: true }))
  }
  feed(`${decoder.decode()}\n\n`)
}

/** The whole error envelope of a refused request, if it is one. */
async function errorBody(
  res: Response,
): Promise<{ code: string; message: string; details: unknown } | undefined> {
  try {
    const env = JSON.parse(await res.text()) as {
      code?: unknown
      message?: unknown
      details?: unknown
    }
    if (typeof env.code !== "string") return undefined
    return {
      code: env.code,
      message: typeof env.message === "string" ? env.message : "",
      details: env.details,
    }
  } catch {
    return undefined
  }
}

/** Error envelope of a refused request (``{code, message}``), if any. */
async function errorCode(res: Response): Promise<string | undefined> {
  try {
    const env = JSON.parse(await res.text()) as { code?: string }
    return env.code
  } catch {
    return undefined
  }
}

export function createLiveCapture(deps: LiveCaptureDeps) {
  const { cats } = deps
  // resumeStuck's backoff between syncs while a capture stays stuck.
  let stuckGapMs = 0
  let stuckNextAt = 0

  const detail = (d: Row) => {
    const id = String(d.id)
    putCapture(captureFromDetail(d, cats, find(id)))
  }
  /** A question read as a log: its capture shows in the chat it was asked
   * in, there and only there, whenever the chat is opened again. */
  const chatCapture = (d: Row, threadId: string | null | undefined) => {
    detail(d)
    if (threadId) logCaptureIn(String(d.id), threadId)
  }

  const putCard = (row: Row) => {
    const capId = String(row.capture_id)
    const cur = find(capId)
    if (!cur) return
    const old = cur.reply?.items.find((i) => i.id === String(row.id))
    const card = cardFromServer(row, cats, old as RecordCard | undefined)
    patchCapture(capId, (c) => ({
      ...c,
      reply: {
        text: c.reply?.text ?? "",
        items: withItems(c.reply?.items ?? [], [card]),
      },
    }))
  }

  const putReply = (row: Row) => {
    const capId = String(row.capture_id)
    patchCapture(capId, (c) => ({
      ...c,
      reply: {
        text: c.reply?.text ?? "",
        items: withItems(c.reply?.items ?? [], [replyFromServer(row)]),
      },
    }))
  }

  /** One frame of the capture pipeline (also nested inside the companion's stream). */
  function captureFrame(type: string, data: Row, capId: string | undefined) {
    switch (type) {
      case "capture": {
        if (Array.isArray(data.cards)) return detail(data)
        const id = String(data.id)
        streamingCaptures.add(id)
        putCapture(captureFromServer(data, find(id)))
        return
      }
      case "text.delta":
        if (!capId) return
        patchCapture(capId, (c) => ({
          ...c,
          reply: {
            text: `${c.reply?.text ?? ""}${String(data.text ?? "")}`,
            items: c.reply?.items ?? [],
          },
        }))
        return
      case "card":
        return data.t === "record" ? putCard(data) : putReply(data)
      case "info":
        return putReply(data)
      case "ask": {
        const hit = findCard(String(data.card_id))
        if (!hit) return
        const ask = askFromServer(data.ask, cats)
        patchCapture(hit.cap.id, (c) => ({
          ...c,
          reply: {
            text: c.reply?.text ?? "",
            items: (c.reply?.items ?? []).map((i) =>
              i.t === "record" && i.id === hit.card.id
                ? { ...i, state: "needs_input" as const, ask }
                : i,
            ),
          },
        }))
        return
      }
      case "done":
        if ("client_uuid" in data) detail(data)
        return
      case "error":
        if (capId)
          patchCapture(capId, (c) => ({
            ...c,
            error: errorText(data.code) ?? c.error,
          }))
        return
    }
  }

  // -------------------------------------------------------------------------
  // Media
  // -------------------------------------------------------------------------

  /** What a capture must upload before the server can read it. */
  function mediaInput(cap: LiveCapture): UploadInput | null {
    const extra = cap as LiveCapture & {
      fileUri?: string
      fileMime?: string
      audioUri?: string
    }
    const id = derivedId("capture-media", cap.id, "0")
    if (cap.source === "photo" && cap.photo)
      return { kind: "image", uri: cap.photo, id }
    if (cap.source === "file" && extra.fileUri)
      return { kind: "file", uri: extra.fileUri, mime: extra.fileMime, id }
    if (cap.source === "voice" && extra.audioUri)
      return {
        kind: "audio",
        uri: extra.audioUri,
        id,
        durationSec: cap.durationSec,
      }
    return null
  }

  const failLocal = (id: string, title: string, body: string) =>
    patchCapture(id, (c) => ({
      ...c,
      status: "failed",
      error: title,
      reply: {
        text: "I kept your message.",
        items: [
          {
            t: "info",
            id: derivedId("capture-local-error", c.id, "0"),
            tone: "error",
            title,
            body,
            actions: [
              { label: "Quick add", do: "quickadd" },
              { label: "Save as journal", do: "journal", prompt: c.text },
            ],
          },
        ],
      },
    }))

  /** Upload a multi-photo capture's other photos once (ids derive from the
   * capture, so a retry re-uses them). True when they are all up. */
  async function ensureExtraPhotos(id: string): Promise<boolean> {
    const cap = find(id) as LiveCapture | undefined
    if (!cap?.photos?.length || cap.extraMediaIds) return true
    const ids: string[] = []
    for (const [i, uri] of cap.photos.entries()) {
      const m = await uploadMedia(
        {
          kind: "image",
          uri,
          id: derivedId("capture-media", cap.id, String(i + 1)),
        },
        deps,
      )
      ids.push(m.id)
    }
    patchCapture(id, (c) => ({ ...c, extraMediaIds: ids }) as LiveCapture)
    return true
  }

  /** Upload the capture's media once; true when it can be sent. */
  async function ensureMedia(id: string): Promise<boolean> {
    const cap = find(id) as LiveCapture | undefined
    if (!cap) return false
    const input = cap.mediaId ? null : mediaInput(cap)
    if (!cap.mediaId && !input) {
      if (cap.source === "photo" || cap.source === "file") {
        failLocal(
          id,
          "Couldn't attach that file",
          "Pick the photo or file again and resend it.",
        )
        return false
      }
      return true
    }
    try {
      if (input) {
        const m = await uploadMedia(input, deps)
        patchCapture(id, (c) => ({ ...c, mediaId: m.id }) as LiveCapture)
        if (input.kind !== "image" && input.uri) deps.release?.(input.uri)
      }
      return await ensureExtraPhotos(id)
    } catch (error) {
      if (error instanceof NetworkError) {
        // Offline: keep it queued. Online but the upload itself didn't go
        // through (storage unreachable from this network): say so, rather
        // than claim it will send "when online" while the phone is online.
        if (!deps.online()) throw error
        if (cap.source === "voice") return true
        failLocal(
          id,
          "Couldn't upload the photo",
          "The app is online but the upload didn't reach the server. Retry in a moment.",
        )
        return false
      }
      // A recording is optional: the transcript alone can be read.
      if (cap.source === "voice") return true
      failLocal(
        id,
        "Couldn't attach that file",
        "The server didn't accept it. Try another photo or file.",
      )
      return false
    }
  }

  // -------------------------------------------------------------------------
  // Send
  // -------------------------------------------------------------------------

  /** Fetch a capture this device lacks, once at a time per id. A capture
   * that is gone (404) is not asked for again; any other failure clears the
   * mark, so the next ask tries again. */
  const ensuring = new Set<string>()
  const gone = new Set<string>()
  function ensure(id: string) {
    if (find(id) || ensuring.has(id) || gone.has(id) || !deps.online()) return
    ensuring.add(id)
    void deps.http
      .request<Row>("GET", `/capture/${id}`)
      .then(detail, (error: unknown) => {
        if (error instanceof ApiError && error.status === 404) gone.add(id)
      })
      .finally(() => ensuring.delete(id))
  }

  async function refresh(id: string, code?: string) {
    try {
      detail(await deps.http.request<Row>("GET", `/capture/${id}`))
    } catch {
      failLocal(
        id,
        errorText(code) ?? "Couldn't process that",
        "Your input is kept. Retry, or log it by hand.",
      )
    }
  }

  async function streamCapture(id: string) {
    const cap = find(id)
    if (!cap) return
    let res: Response
    try {
      res = await deps.post("/capture/stream", {
        id,
        ...captureToServer(cap),
      })
    } catch (error) {
      throw error instanceof NetworkError
        ? error
        : new NetworkError(String(error))
    }
    if (!res.ok) {
      // A refusal (AI off, spend cap, no transcript) is decided before the
      // stream opens and keeps the capture "failed" with its error card.
      await refresh(id, await errorCode(res))
      return
    }
    try {
      await readSse(res, (e) => captureFrame(e.type, e.data as Row, id))
    } catch (error) {
      throw new NetworkError(String(error))
    }
    if (find(id)?.status === "processing") await refresh(id)
  }

  async function runSend(id: string) {
    try {
      if (await ensureMedia(id)) await streamCapture(id)
      else streamingCaptures.delete(id)
    } catch (error) {
      if (!(error instanceof NetworkError)) throw error
      // Dropped before the server answered: keep it queued; the outbox (or
      // processQueue's upload) sends it when the connection is back.
      streamingCaptures.delete(id)
      patchCapture(id, (c) => ({ ...c, status: "queued" }))
      toast.warning(
        "Connection lost — it's queued and will send when you're back",
      )
    } finally {
      deps.kick()
    }
  }

  async function keepMedia(id: string) {
    type WithFiles = LiveCapture & { audioUri?: string; fileUri?: string }
    const cap = find(id) as WithFiles | undefined
    if (!cap || !deps.keep) return
    const audioUri = cap.audioUri && (await deps.keep(cap.audioUri))
    const fileUri = cap.fileUri && (await deps.keep(cap.fileUri))
    patchCapture(id, (c) => {
      const next = { ...c } as WithFiles
      if (audioUri) next.audioUri = audioUri
      if (fileUri) next.fileUri = fileUri
      return next
    })
  }

  function send(input: SendInput): string {
    const id = newId()
    const online = deps.online()
    const text = input.text.trim()
    const cap: LiveCapture & {
      fileUri?: string
      fileMime?: string
      audioUri?: string
    } = {
      id,
      at: nowIso(),
      source: input.source ?? "text",
      text,
      status: online ? "processing" : "queued",
      clientUuid: newId(),
    }
    if (input.hint) cap.hint = input.hint
    if (input.rangeFrom) cap.rangeFrom = input.rangeFrom
    if (input.photo) cap.photo = input.photo
    if (input.photos?.length) cap.photos = input.photos
    if (input.durationSec !== undefined) cap.durationSec = input.durationSec
    if (input.fileName) cap.fileName = input.fileName
    if (input.fileUri) cap.fileUri = input.fileUri
    if (input.fileMime) cap.fileMime = input.fileMime
    if (input.audio) cap.audioUri = input.audio
    if (cap.source === "voice") cap.transcript = text
    if (cap.source === "file" && input.hint && isUuid(input.hint))
      cap.accountId = input.hint
    if (online) {
      cap.startedAt = cap.at
      streamingCaptures.add(id)
    }
    S.set((s) => ({ ...s, captures: [...s.captures, cap] }))
    // A recording or picked file sits in the OS cache, which may be purged
    // while the capture waits for a connection: keep a durable copy.
    if (deps.keep && (cap.audioUri || cap.fileUri)) void keepMedia(id)
    if (online) void runSend(id)
    else toast.warning("Queued — will process when you're back online")
    return id
  }

  // -------------------------------------------------------------------------
  // Card decisions
  // -------------------------------------------------------------------------

  async function call<T>(
    method: string,
    path: string,
    body: unknown,
    apply: (res: T) => void,
    failure = "Couldn't update that. Try again.",
  ): Promise<T | undefined> {
    if (!deps.online()) {
      toast.error(OFFLINE)
      return undefined
    }
    try {
      const res = await deps.http.request<T>(method, path, body)
      apply(res)
      deps.kick()
      return res
    } catch (error) {
      toast.error(error instanceof NetworkError ? OFFLINE : failure)
      return undefined
    }
  }

  const cardPath = (cardId: string, op?: string) =>
    `/capture/cards/${cardId}${op ? `/${op}` : ""}`

  const SKIPPED = "Skipped — waiting in History until you answer."

  /** Change one card on this device only (the pull brings the server's). */
  function patchCardHere(cardId: string, fn: (c: RecordCard) => RecordCard) {
    const hit = findCard(cardId)
    if (!hit) return
    patchCapture(hit.cap.id, (c) => ({
      ...c,
      reply: {
        text: c.reply?.text ?? "",
        items: (c.reply?.items ?? []).map((i) =>
          i.t === "record" && i.id === cardId ? fn(i) : i,
        ),
      },
    }))
  }

  /** A card written on this device only (an offline quick add): the server
   * never saw it, so its decisions run locally too. */
  const onlyHere = (cardId: string) => {
    const hit = findCard(cardId)
    return !!hit && !isUuid(hit.cap.id)
  }

  /** A card decision, local-first: the card shows its new state at once and
   * the decision goes out through the sync outbox (in order, waiting there
   * offline); the rows it writes elsewhere arrive with the pull after it.
   * Without a sync engine the REST endpoint is called instead. */
  function decide(name: string, data: Row, here: () => void, rest: () => void) {
    if (deps.act?.(name, data)) here()
    else rest()
  }

  const backend: CaptureBackend = {
    send,
    ensure,
    confirm(cardId) {
      if (onlyHere(cardId)) return runLocally(() => confirmCard(cardId))
      if (findCard(cardId)?.card.state !== "proposed") return
      decide(
        "capture.confirm",
        { card_id: cardId },
        () => patchCardHere(cardId, (c) => ({ ...c, state: "saved" })),
        () =>
          void call<Row>(
            "POST",
            cardPath(cardId, "confirm"),
            undefined,
            putCard,
          ),
      )
    },
    confirmAll(captureId) {
      if (!isUuid(captureId))
        return runLocally(() => confirmAllCards(captureId))
      decide(
        "capture.confirm_all",
        { capture_id: captureId },
        () =>
          patchCapture(captureId, (c) => ({
            ...c,
            reply: {
              text: c.reply?.text ?? "",
              items: (c.reply?.items ?? []).map((i) =>
                i.t === "record" && i.state === "proposed"
                  ? { ...i, state: "saved" as const }
                  : i,
              ),
            },
          })),
        () =>
          void call<Row[]>(
            "POST",
            `/capture/${captureId}/confirm-all`,
            undefined,
            (rows) => {
              for (const r of rows) putCard(r)
            },
          ),
      )
    },
    discard(cardId) {
      if (onlyHere(cardId)) return runLocally(() => discardCard(cardId))
      decide(
        "capture.discard",
        { card_id: cardId },
        () =>
          patchCardHere(cardId, (c) => ({
            ...c,
            state: "discarded",
            ask: undefined,
          })),
        () =>
          void call<Row>(
            "POST",
            cardPath(cardId, "discard"),
            undefined,
            putCard,
          ),
      )
    },
    undo(cardId) {
      if (onlyHere(cardId)) return runLocally(() => undoCard(cardId))
      const state = findCard(cardId)?.card.state
      if (state !== "saved" && state !== "edited") return
      decide(
        "capture.undo",
        { card_id: cardId },
        () => patchCardHere(cardId, (c) => ({ ...c, state: "undone" })),
        () =>
          void call<Row>("POST", cardPath(cardId, "undo"), undefined, putCard),
      )
    },
    redo(cardId) {
      if (onlyHere(cardId)) return runLocally(() => redoCard(cardId))
      if (findCard(cardId)?.card.state !== "undone") return
      decide(
        "capture.redo",
        { card_id: cardId },
        () => patchCardHere(cardId, (c) => ({ ...c, state: "saved" })),
        () =>
          void call<Row>("POST", cardPath(cardId, "redo"), undefined, putCard),
      )
    },
    edit(cardId, payload: CardPayload) {
      if (onlyHere(cardId)) return runLocally(() => editCard(cardId, payload))
      const body = { payload: payloadToServer(payload, cats) }
      decide(
        "capture.edit",
        { card_id: cardId, ...body },
        () =>
          patchCardHere(cardId, (c) =>
            c.state === "saved" || c.state === "edited"
              ? { ...c, kind: payload.kind, payload, state: "edited" }
              : { ...c, kind: payload.kind, payload, warn: undefined },
          ),
        () => void call<Row>("PATCH", cardPath(cardId), body, putCard),
      )
    },
    answer(cardId, value) {
      if (onlyHere(cardId)) return runLocally(() => answerCard(cardId, value))
      const hit = findCard(cardId)
      if (!hit?.card.ask) return
      const body = {
        value: answerToServer(hit.card, value, cats).slice(0, 200),
      }
      decide(
        "capture.answer",
        { card_id: cardId, ...body },
        // The server fills the field and re-tiers the card; the pull shows it.
        () =>
          patchCardHere(cardId, (c) => ({
            ...c,
            state: "proposed",
            ask: undefined,
          })),
        () => void call<Row>("POST", cardPath(cardId, "answer"), body, detail),
      )
    },
    skip(cardId) {
      if (onlyHere(cardId)) return runLocally(() => skipAsk(cardId))
      decide(
        "capture.skip",
        { card_id: cardId },
        () => patchCardHere(cardId, (c) => ({ ...c, warn: SKIPPED })),
        () =>
          void call<Row>("POST", cardPath(cardId, "skip"), undefined, putCard),
      )
    },
    retry(id) {
      if (find(id)?.status === "queued") {
        if (!deps.online()) toast.warning("Still offline — it stays queued")
        else backend.processQueue()
        return
      }
      decide(
        "capture.retry",
        { capture_id: id },
        () => {
          patchCapture(id, (c) => ({
            ...c,
            status: "processing",
            startedAt: nowIso(),
          }))
          if (!deps.online())
            toast.warning("Offline — it'll be read again when you're back")
        },
        () => {
          if (!deps.online()) {
            toast.warning("Still offline — it stays queued")
            return
          }
          void call<Row>("POST", `/capture/${id}/retry`, undefined, detail)
        },
      )
    },
    rerun(id, text) {
      if (text !== undefined) patchCapture(id, (c) => ({ ...c, text }))
      void call<Row>(
        "POST",
        `/capture/${id}/rerun`,
        text === undefined ? {} : { text },
        detail,
      )
    },
    processQueue() {
      const queued = S.get().captures.filter((c) => c.status === "queued")
      if (!queued.length || !deps.online()) return 0
      for (const c of queued) {
        if (!mediaInput(c as LiveCapture) || (c as LiveCapture).mediaId)
          continue
        void ensureMedia(c.id)
          .catch(() => undefined)
          .finally(() => deps.kick())
      }
      deps.kick()
      return queued.length
    },
    resumeStuck() {
      // The server re-reads stuck captures itself; a pull shows the result.
      const stale = S.get().captures.some(
        (c) =>
          c.status === "processing" &&
          !streamingCaptures.has(c.id) &&
          Date.now() - new Date(c.startedAt ?? c.at).getTime() > 60_000,
      )
      // Asked every 5 s while the drawer is mounted. A capture the server
      // never finishes kept a sync going every 5 s for as long as it stayed
      // stuck: ask again 15 s, 30 s, 1 min … up to 5 min apart instead.
      if (!stale) {
        stuckGapMs = 0
        stuckNextAt = 0
        return
      }
      if (!deps.online() || Date.now() < stuckNextAt) return
      stuckGapMs = Math.min(
        STUCK_MAX_MS,
        stuckGapMs ? stuckGapMs * 2 : STUCK_FIRST_MS,
      )
      stuckNextAt = Date.now() + stuckGapMs
      deps.kick()
    },
    quickAdd(text, payload, target) {
      // Offline (or the server can't be reached): the record goes straight
      // into its module's store, which syncs it like any hand-made entry.
      const here = () => runLocally(() => logQuickAdd(text, payload, target))
      if (!deps.online()) return here()
      const card: RecordCard = {
        t: "record",
        id: newId(),
        kind: payload.kind,
        target,
        tier: "confirm",
        state: "proposed",
        payload,
        refs: [],
        log: [{ at: nowIso(), action: "proposed", actor: "user" }],
      }
      void deps.http
        .request<Row>("POST", "/capture/quick-add", {
          client_uuid: newId(),
          text: text.slice(0, 280),
          payload: payloadToServer(payload, cats),
        })
        .then(
          (d) => {
            detail(d)
            deps.kick()
          },
          (error: unknown) => {
            if (error instanceof NetworkError) here()
            else toast.error("Couldn't save that. Try again.")
          },
        )
      return card
    },
  }

  // -------------------------------------------------------------------------
  // The companion
  // -------------------------------------------------------------------------

  const putMessages = (ms: ReturnType<typeof messageFromServer>[]) =>
    companionStore.set((s) => ({
      ...s,
      messages: withMessages(s.messages, ms),
    }))

  const markAsk = (id: string, status: Msg["status"], error?: string) =>
    companionStore.set((s) => ({
      ...s,
      messages: s.messages.map((m) => {
        if (m.id !== id || m.role !== "me") return m
        // Queued again or failed: the server's copy is not waiting any more
        // (a Retry is handed over afresh).
        const { error: _was, held: _held, ...rest } = m
        return { ...rest, status, ...(error ? { error } : {}) }
      }),
    }))
  /** Questions whose reply the person stopped with "Send now". */
  const stoppedByMe = new Set<string>()
  /** A stopped question stays in the chat as asked: no Retry, no error. */
  const dropAskStatus = (id: string) =>
    companionStore.set((s) => ({
      ...s,
      messages: s.messages.map((m) => {
        if (m.id !== id || m.role !== "me") return m
        const { status: _s, error: _e, held: _h, ...rest } = m
        return rest
      }),
    }))
  const markHeld = (id: string) =>
    companionStore.set((s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.id === id && m.role === "me" && m.status === "queued"
          ? { ...m, held: true }
          : m,
      ),
    }))
  const dropAsk = (id: string) =>
    companionStore.set((s) => ({
      ...s,
      messages: s.messages.filter((m) => !(m.id === id && m.status)),
    }))
  /** A reply whose stream dropped while the device was online: read back
   * from the server until it is stored (or the turn is known to have
   * failed), at most one read loop per question. */
  /** Questions the person tapped Retry on, until the server has them: only
   * those ask the server to run a failed message again (``retry``). A
   * resend of anything else never re-runs a turn that stopped after
   * recording something. */
  const retrying = new Set<string>()
  const resuming = new Map<string, Promise<void>>()
  function resume(meId: string): Promise<void> {
    const running = resuming.get(meId)
    if (running) return running
    const done = new Promise<void>((settle) => {
      let step = 0
      let lastRead = Date.now()
      let timer: ReturnType<typeof setTimeout> | undefined
      let reading = false
      let over = false
      const finish = (then: () => void) => {
        if (over) return
        over = true
        clearTimeout(timer)
        off()
        resuming.delete(meId)
        then()
        settle()
      }
      const gaveUp = (text: string) => () => {
        if (
          companionStore.get().messages.some((m) => m.id === meId && m.status)
        )
          markAsk(meId, "failed")
        toast.error(text)
      }
      const failed = gaveUp(
        `${companionName()} couldn't finish that reply. Tap Retry to ask again.`,
      )
      const later = () => {
        if (over) return
        clearTimeout(timer)
        timer = setTimeout(
          read,
          step < RESUME_STEPS_MS.length
            ? RESUME_STEPS_MS[step++]
            : RESUME_EVERY_MS,
        )
      }
      async function read() {
        if (over || reading) return
        reading = true
        try {
          const r = await deps.http.request<Row>(
            "GET",
            `/companion/messages/${meId}/reply`,
          )
          if (r.status === "done") {
            lastRead = Date.now()
            return finish(() => {
              const msgs = ((r.messages ?? []) as Row[]).map(messageFromServer)
              const asked = companionStore
                .get()
                .messages.find((m) => m.id === meId)?.threadId
              putMessages(msgs)
              if (r.capture && typeof r.capture === "object")
                chatCapture(r.capture as Row, asked)
              if (Array.isArray(r.changes))
                deps.applyRows?.(r.changes as Change[])
              // Read as a log: the capture shows in the thread instead.
              if (!msgs.some((m) => m.id === meId)) dropAsk(meId)
            })
          }
          if (r.status === "failed")
            return finish(() => {
              if (companionStore.get().messages.some((m) => m.id === meId))
                markAsk(
                  meId,
                  "failed",
                  typeof r.error === "string" ? r.error : undefined,
                )
              toast.error(
                `${companionName()} couldn't finish that reply. Tap Retry to ask again.`,
              )
            })
          // Waiting its turn on the server, or being written: both alive.
          if (r.status === "running" || r.status === "queued")
            lastRead = Date.now()
        } catch (error) {
          if (
            error instanceof ApiError &&
            (error.status === 404 || error.status === 401)
          )
            return finish(failed)
        } finally {
          reading = false
        }
        if (Date.now() - lastRead >= RESUME_CAP_MS)
          return finish(
            gaveUp(
              `${companionName()} is taking too long. Tap Retry to ask again.`,
            ),
          )
        later()
      }
      const off =
        deps.listen?.((e) => {
          const d = (e.data ?? {}) as Row
          if (e.type === "companion.reply" && String(d.message_id) === meId)
            void read()
        }) ?? (() => {})
      later()
    })
    resuming.set(meId, done)
    return done
  }

  const photosOf = (m: Msg) => {
    const b = m.blocks?.find((x) => x.t === "photos")
    return b?.t === "photos"
      ? (b.urls ?? []).filter((u): u is string => !!u)
      : []
  }
  /** The question shows at once, before any request: the server's stored
   * copy (same id) replaces it when the stream echoes it. */
  const putAsk = (
    id: string,
    text: string,
    hint: string | undefined,
    photos: string[],
    status: Msg["status"],
    threadId: string,
    dictated: boolean,
  ) => {
    putMessages([
      {
        id,
        role: "me",
        at:
          companionStore.get().messages.find((m) => m.id === id)?.at ??
          Date.now(),
        ...(text ? { text } : {}),
        ...(photos.length ? { blocks: [{ t: "photos", urls: photos }] } : {}),
        ...(hint ? { hint } : {}),
        ...(dictated ? { dictated } : {}),
        status,
        threadId,
      },
    ])
    touchThread(threadId, { role: "me", text })
  }

  /** A queued question's photos sit in the OS cache, which may be purged
   * while it waits for a connection: point it at durable copies. */
  async function keepAskPhotos(id: string, photos: string[]) {
    const keep = deps.keep
    if (!keep) return
    const kept = await Promise.all(
      photos.map((u) => (u.startsWith("file:") ? keep(u) : u)),
    )
    if (kept.every((u, i) => u === photos[i])) return
    companionStore.set((s) => ({
      ...s,
      messages: s.messages.map((m) =>
        m.id === id && m.status === "queued"
          ? {
              ...m,
              blocks: (m.blocks ?? []).map((b) =>
                b.t === "photos" ? { ...b, urls: kept } : b,
              ),
            }
          : m,
      ),
    }))
  }

  const setInFlight = (v: CompanionState["inFlight"]) =>
    companionStore.set((s) => ({ ...s, inFlight: v }))

  /** One reply as its AG-UI events arrive, live or replayed: the reply
   * message it builds in the store, and whether the question was stored
   * and the turn has ended. ``reset`` forgets what it built, before a
   * replay from the first event. */
  function replyView(meId: string, threadId: string) {
    const v = {
      // Set once the server has stored the question: from then on a failure
      // must not offer a Retry (it would ask twice).
      cursor: undefined as string | undefined,
      echoed: false,
      // RUN_FINISHED or RUN_ERROR seen.
      ended: false,
      failed: false,
      // The RUN_ERROR's code (``interrupted``, ``reply_failed``, ``fern_*``).
      code: undefined as string | undefined,
    }
    const solId = derivedId("companion-reply", meId, "sol")
    const readAloud = companionStore
      .get()
      .messages.find((m) => m.id === meId)?.dictated
    // Shown right after its question, whatever was typed since: questions
    // queued behind this reply come after it.
    const askAt = () =>
      companionStore.get().messages.find((m) => m.id === meId)?.at ?? Date.now()
    // The reply's text, one piece per model step. A step that turned out to
    // be the model planning a tool call is dropped ("text.discard"), so only
    // the answer stays, still streaming as it is written.
    let segments: { id: string; text: string }[] = []
    const joinSegments = () =>
      segments
        .map((x) => x.text.trim())
        .filter(Boolean)
        .join("\n\n")
    let blocks: Block[] = []
    let steps: StepItem[] = []
    // The model's thinking, every model call's in turn; ``thinkingNow``
    // while a call is still thinking.
    let thought = ""
    let thinkingNow = false
    let open: string | undefined
    // "still thinking…" once a model call has shown nothing for a while.
    let longTimer: ReturnType<typeof setTimeout> | undefined
    const ownsReply = () =>
      replying.getState().id === meId && !stoppedByMe.has(meId)
    const calm = () => {
      clearTimeout(longTimer)
      longTimer = undefined
      if (ownsReply() && thinking.getState().long)
        thinking.setState({ long: false })
    }
    const thinkingStarted = () => {
      calm()
      longTimer = setTimeout(() => {
        if (ownsReply()) thinking.setState({ long: true })
      }, THINKING_LONG_MS)
    }
    // A resumed stream may deliver hundreds of tokens in one burst.
    // Publish partial text at most once per 50 ms. Structural events and
    // the server's final message always take precedence over pending text.
    let pending: ReturnType<typeof setTimeout> | undefined
    const cancelPartial = () => {
      clearTimeout(pending)
      pending = undefined
    }
    const sol = () => {
      cancelPartial()
      const solText = joinSegments()
      if (ownsReply() && thinking.getState().on)
        thinking.setState({ on: false })
      if (ownsReply() && answering.getState().id !== solId)
        answering.setState({ id: solId })
      const all: Block[] = [
        ...(thought.trim()
          ? [{ t: "thinking" as const, text: thought, done: !thinkingNow }]
          : []),
        ...(steps.length
          ? [{ t: "steps" as const, items: steps.map((x) => ({ ...x })) }]
          : []),
        ...blocks,
      ]
      putMessages([
        {
          id: solId,
          role: "sol",
          at: askAt() + 1,
          ...(solText ? { text: solText } : {}),
          ...(all.length ? { blocks: all } : {}),
          threadId,
        },
      ])
    }
    const partial = () => {
      pending ??= setTimeout(sol, 50)
    }
    const stopThinking = () => {
      if (!thinkingNow) return
      thinkingNow = false
      sol()
    }
    // CUSTOM events: the stored question, cards and blocks from Fern's
    // tools, and the router's own capture when no model answers.
    const custom = (name: string, d: Row) => {
      switch (name) {
        case "message":
          if (String(d.id) === meId) v.echoed = true
          return putMessages([messageFromServer(d)])
        case "thinking":
          return thinkingStarted()
        case "block":
          blocks = [...blocks, d as unknown as Block]
          return sol()
        case "text.discard": {
          const i = segments.findIndex((x) => x.id === String(d.message_id))
          if (i < 0) return
          segments.splice(i, 1)
          return sol()
        }
        case "retry":
          // The server runs the turn again after a failed try: what that try
          // showed gives way to the new one.
          reset()
          if (ownsReply()) thinking.setState({ on: true })
          return sol()
        case "changes":
          // What a tool just wrote, committed: on every screen now, not when
          // the reply ends (Kai, 2026-11-12: a logged meal reached Nutrition
          // only after Fern finished writing). The finished reply carries
          // them all again.
          if (Array.isArray(d.changes)) deps.applyRows?.(d.changes as Change[])
          return
        case "capture":
          if (ownsReply()) thinking.setState({ on: false })
          if (!Array.isArray(d.cards)) open = String(d.id)
          return captureFrame("capture", d, open)
        case "capture.text":
          return open ? captureFrame("text.delta", d, open) : undefined
        case "done":
          if (!open) return
          captureFrame("done", d, open)
          open = undefined
          return
        default:
          // card / ask / info: the router capture's cards stream into it;
          // Fern's own cards arrive with the finished reply's capture.
          return open ? captureFrame(name, d, open) : undefined
      }
    }
    const onEvent = (e: ServerEvent) => {
      if (e.id) v.cursor = e.id
      const d = (e.data ?? {}) as Row
      switch (d.type) {
        case "CUSTOM":
          return custom(String(d.name), (d.value ?? {}) as Row)
        case "REASONING_MESSAGE_START":
          calm()
          if (thought.trim()) thought += "\n\n"
          thinkingNow = true
          return sol()
        case "REASONING_MESSAGE_CONTENT":
          calm()
          thinkingNow = true
          thought += String(d.delta ?? "")
          return partial()
        case "REASONING_MESSAGE_END":
        case "REASONING_END":
          return stopThinking()
        case "TEXT_MESSAGE_START":
          segments.push({ id: String(d.messageId ?? ""), text: "" })
          return
        case "TEXT_MESSAGE_CONTENT": {
          calm()
          thinkingNow = false
          const seg =
            segments.find((x) => x.id === String(d.messageId ?? "")) ??
            segments.at(-1)
          const first = !seg?.text
          if (seg) seg.text += String(d.delta ?? "")
          else segments.push({ id: "", text: String(d.delta ?? "") })
          return first ? sol() : partial()
        }
        case "TEXT_MESSAGE_END":
          if (pending) sol()
          return
        case "TOOL_CALL_START": {
          calm()
          thinkingNow = false
          const tool = String(d.toolCallName ?? "")
          steps.push({
            id: String(d.toolCallId),
            tool,
            label: stepLabel(tool),
            running: true,
          })
          return sol()
        }
        case "TOOL_CALL_RESULT": {
          const step = steps.find((x) => x.id === String(d.toolCallId))
          if (!step) return
          let r: Row = {}
          try {
            r = JSON.parse(String(d.content ?? "{}")) as Row
          } catch {
            // a non-JSON result keeps the running label
          }
          step.running = false
          step.ok = r.ok !== false
          if (typeof r.summary === "string") step.summary = r.summary
          if (typeof r.card_id === "string") {
            step.card_id = r.card_id
            step.state = String(r.state ?? "")
          }
          if (typeof r.capture_id === "string") step.capture_id = r.capture_id
          if (Array.isArray(r.cards))
            step.cards = (r.cards as Row[]).map((c) => ({
              card_id: String(c.card_id),
              state: String(c.state ?? ""),
              label: String(c.label ?? ""),
            }))
          return sol()
        }
        case "RUN_FINISHED": {
          cancelPartial()
          v.ended = true
          const out = (d.result ?? {}) as Row
          const msgs = ((out.messages ?? []) as Row[]).map(messageFromServer)
          if (msgs.some((m) => m.id === meId)) v.echoed = true
          putMessages(msgs)
          // Read as a log (the router's capture): the capture shows in
          // the thread, not the question.
          if (!v.echoed) {
            v.echoed = true
            dropAsk(meId)
          }
          if (out.capture && typeof out.capture === "object")
            chatCapture(out.capture as Row, threadId)
          // What Fern recorded shows on every screen now, not after a pull
          // the server may hold back while a transaction is still open.
          if (Array.isArray(out.changes))
            deps.applyRows?.(out.changes as Change[])
          // A dictated message hears its answer, like voice chat.
          const reply = msgs.find((m) => m.role === "sol" && m.text)
          if (readAloud && reply)
            void toggleSpeech(reply.id, { http: deps.http }).catch(() => {})
          return
        }
        case "RUN_ERROR":
          if (pending) sol()
          v.ended = true
          v.failed = true
          v.code = typeof d.code === "string" ? d.code : undefined
          // The allowance ran out while the message was on its way.
          if (typeof d.code === "string") noteRefusal(d.code, undefined)
          stopThinking()
          return
        default:
          return
      }
    }
    const reset = () => {
      cancelPartial()
      segments = []
      blocks = []
      steps = []
      thought = ""
      thinkingNow = false
      open = undefined
    }
    return Object.assign(v, {
      onEvent,
      reset,
      calm: () => {
        calm()
        if (pending) sol()
      },
    })
  }

  /** Follow a reply the server is still writing (or wrote within the hour)
   * after the last processed frame. Only a fresh view needs a full replay.
   * Retries while it cannot reach
   * the server. ``gone`` when the server no longer keeps that reply's
   * events (it is then read with ``resume``). */
  async function follow(
    meId: string,
    view: ReturnType<typeof replyView>,
  ): Promise<"ended" | "gone" | "lost"> {
    if (!deps.get) return "gone"
    const started = Date.now()
    for (let step = 0; ; step++) {
      if (deps.online()) {
        if (replying.getState().id === meId) thinking.setState({ on: true })
        try {
          const res = await deps.get(
            `/companion/messages/${meId}/events`,
            view.cursor,
          )
          if (res.status === 404) return "gone"
          if (res.ok) {
            if (!view.cursor) view.reset()
            await readSse(res, view.onEvent)
            // The stream ends when the turn does.
            if (view.ended) return "ended"
            return "gone"
          }
        } catch {
          // dropped again (or never opened): try once more below
        } finally {
          view.calm()
        }
      }
      if (Date.now() - started >= RESUME_CAP_MS) return "lost"
      await new Promise((r) =>
        setTimeout(
          r,
          step < RESUME_STEPS_MS.length
            ? RESUME_STEPS_MS[step]
            : RESUME_EVERY_MS,
        ),
      )
    }
  }

  /** After the live stream dropped (or on coming back to the app): follow
   * the reply again, else read it back, else offer a Retry. */
  async function recover(
    meId: string,
    view: ReturnType<typeof replyView>,
  ): Promise<void> {
    const how = await follow(meId, view)
    if (how === "ended") {
      if (view.failed && stoppedByMe.has(meId)) dropAskStatus(meId)
      else if (view.failed) {
        // The server keeps a failed message: Retry runs it again (once,
        // whatever the device sends), so it is offered even once stored.
        markAsk(meId, "failed", view.code)
        toast.error(`${companionName()} couldn't finish that reply.`)
      }
      return
    }
    if (how === "lost") {
      if (!view.echoed) markAsk(meId, "failed")
      toast.error(
        `${companionName()} is taking too long. Tap Retry to ask again.`,
      )
      return
    }
    if (!view.echoed) markAsk(meId, "resuming")
    if (replying.getState().id === meId) thinking.setState({ on: true })
    await resume(meId)
  }

  /** Busy with one reply: the composer queues what is typed meanwhile, and
   * the queue goes when it ends. */
  async function busyWith(
    meId: string,
    threadId: string,
    run: () => Promise<void>,
    rejoined = false,
  ) {
    setInFlight({ id: meId, threadId })
    replying.setState({ id: meId, rejoined })
    try {
      await run()
    } finally {
      // Only the reply this run owns is cleared: another run ending must
      // never make a reply still being written look finished.
      if (replying.getState().id === meId) {
        thinking.setState({ on: false })
        answering.setState({ id: null })
        replying.setState({ id: null })
      }
      if (companionStore.get().inFlight?.id === meId) setInFlight(null)
      deps.kick()
      // Questions sent while this reply was written go next, oldest first.
      if (deps.online()) void flushAsks()
    }
  }

  /** A question's photos uploaded (ids derived from the question's, so a
   * second upload of the same photo is the same media). */
  const uploadPhotos = (meId: string, photos: string[]) =>
    Promise.all(
      photos.map(
        async (uri, i) =>
          (
            await uploadMedia(
              {
                kind: "image",
                uri,
                id: derivedId("ask-media", meId, String(i)),
              },
              deps,
            )
          ).id,
      ),
    )

  async function runAsk(
    text: string,
    hint: string | undefined,
    photos: string[] = [],
    meId = newId(),
    spoken = false,
    interruptId?: string,
  ) {
    const before = companionStore.get().messages.find((m) => m.id === meId)
    // A queued or retried question keeps the chat it was asked in.
    const threadId = before?.threadId ?? threadForSend()
    // A question that waited behind a reply goes after it.
    if (before && before.status === "queued")
      companionStore.set((s) => ({
        ...s,
        messages: s.messages.map((m) =>
          m.id === meId ? { ...m, at: Math.max(m.at, Date.now()) } : m,
        ),
      }))
    const dictated = before?.dictated ?? spoken
    putAsk(meId, text, hint, photos, "sending", threadId, dictated)
    const view = replyView(meId, threadId)
    let parked = false
    // Set once the stream is open: a drop after that is followed again.
    let opened = false
    const fail = () => {
      if (view.echoed) return
      markAsk(meId, deps.online() ? "failed" : "queued")
    }
    await busyWith(meId, threadId, async () => {
      thinking.setState({ on: true })
      let mediaIds: string[] = []
      try {
        mediaIds = await uploadPhotos(meId, photos)
      } catch {
        fail()
        toast.error("Couldn't upload the photos. Tap Retry to send them again.")
        return
      }
      try {
        const res = await deps.post("/companion/ask/stream", {
          text: text.slice(0, 4000),
          id: meId,
          ...(interruptId ? { interrupt_id: interruptId } : {}),
          ...(dictated ? { dictated } : {}),
          ...(hint ? { hint: hint.slice(0, 20) } : {}),
          ...(mediaIds.length ? { media_ids: mediaIds } : {}),
          thread_id: threadId,
          ...(retrying.has(meId) ? { retry: true } : {}),
        })
        if (res.ok) retrying.delete(meId)
        if (res.status === 401) {
          // Signed in, but the session could not be renewed just now (the
          // auth server unreachable for a moment after the app slept). The
          // question waits and goes once the session is renewed.
          markAsk(meId, "queued")
          parked = true
          return
        }
        if (!res.ok) {
          fail()
          const refused = res.status === 402 ? await errorBody(res) : undefined
          if (refused && noteRefusal(refused.code, refused.details)) {
            // Today's (or this month's) messages are used up: the chat
            // says when they come back, above the composer.
            toast.error(
              refused.code === "fern_monthly_limit_reached"
                ? `${companionName()} has reached this month's fair-use limit.`
                : `That's all of today's messages with ${companionName()}.`,
            )
            return
          }
          toast.error(
            `${companionName()} couldn't answer that. Tap Retry to ask again.`,
          )
          return
        }
        opened = true
        await readSse(res, view.onEvent)
        if (!view.ended) throw new NetworkError("stream ended early")
        if (
          view.failed &&
          stoppedByMe.has(meId) &&
          !view.code?.startsWith("fern_")
        )
          // Stopped by the person ("Send now"): what it said so far stays,
          // and the question reads as asked, never as failed.
          dropAskStatus(meId)
        else if (view.failed) {
          if (view.code?.startsWith("fern_")) fail()
          else markAsk(meId, "failed", view.code)
          toast.error(`${companionName()} couldn't finish that reply.`)
        }
      } catch (_error) {
        view.calm()
        if (view.echoed || (opened && deps.online())) {
          // The server runs the reply on its own whatever happened to this
          // stream: follow it again (the app was in the background, the
          // network blinked, a proxy cut the line).
          await recover(meId, view)
        } else {
          fail()
          toast.error(
            deps.online()
              ? `${companionName()} couldn't answer that. Tap Retry to ask again.`
              : OFFLINE,
          )
        }
      } finally {
        view.calm()
        // The server stored the question with its photos: copies kept while
        // it waited offline (keepAskPhotos) are no longer needed.
        if (view.echoed) for (const u of photos) deps.release?.(u)
        // A stream that ended without RUN_FINISHED or an error frame.
        if (
          !view.echoed &&
          !stoppedByMe.has(meId) &&
          companionStore
            .get()
            .messages.some((m) => m.id === meId && m.status === "sending")
        )
          fail()
      }
    })
    return parked
  }

  /** Coming back to the app with a reply still being written when it last
   * ran: show Fern at work, replay the reply so far, then follow it live. */
  function rejoin(meId: string, threadId: string) {
    const view = replyView(meId, threadId)
    if (companionStore.get().messages.some((m) => m.id === meId && m.status))
      markAsk(meId, "resuming")
    void busyWith(
      meId,
      threadId,
      async () => {
        await recover(meId, view)
        // The question was stored with the reply; a local copy left waiting
        // is the server's now.
        if (view.ended && !view.failed) dropAsk(meId)
      },
      true,
    )
  }

  const ask: AskBackend = (text, hint, routedToCapture, photos) => {
    const dictated = takeVoiceTurn()
    if (!deps.online()) {
      const thread = threadForSend()
      // Photos wait in the chat as the question they are, sent to Fern with
      // it once back online: the turn is then stored like any other, not a
      // photo capture outside the chat.
      if (photos?.length) {
        const id = newId()
        putAsk(id, text, hint, photos, "queued", thread, dictated)
        void keepAskPhotos(id, photos)
        toast.warning(`${companionName()} will answer when you're back online.`)
      } else if (routedToCapture && !dictated)
        logCaptureIn(send({ text, source: "text", hint }), thread)
      else {
        putAsk(newId(), text, hint, [], "queued", thread, dictated)
        toast.warning(`${companionName()} will answer when you're back online.`)
      }
      return
    }
    // One reply at a time: a question sent while Fern is still answering
    // waits, queued, and goes when the reply ends (or at once on Send now).
    if (replying.getState().id) {
      const id = newId()
      putAsk(id, text, hint, photos ?? [], "queued", threadForSend(), dictated)
      // Kept on the server at once: answered there even if the app closes.
      void handOver()
      return
    }
    void runAsk(text, hint, photos, newId(), dictated)
  }

  /** Hand every queued question the server does not hold yet to the
   * server's queue, oldest first, one request at a time (so it keeps their
   * order). Idempotent by id: one sent twice is kept once. A question that
   * does not get through stays queued for the next reconnect. */
  let handing: Promise<void> | null = null
  // A hand-over the server did not take (a timeout, a 5xx) is tried again
  // on its own while the app runs. It used to wait for the connection to
  // drop and return, so a message that failed once on a good connection
  // stayed on the phone until the app was opened again.
  let handTries = 0
  let handTimer: ReturnType<typeof setTimeout> | null = null
  const handAgain = () => {
    if (handTimer || disposed) return
    const wait =
      HAND_OVER_RETRY_MS[Math.min(handTries++, HAND_OVER_RETRY_MS.length - 1)]
    handTimer = setTimeout(() => {
      handTimer = null
      void handOver()
    }, wait)
  }
  let disposed = false
  const dispose = () => {
    disposed = true
    if (handTimer) clearTimeout(handTimer)
    handTimer = null
  }
  function handOver(): Promise<void> {
    if (handing) return handing.then(() => handOver())
    handing = (async () => {
      for (;;) {
        if (!deps.online()) return
        const next = companionStore
          .get()
          .messages.filter(
            (m) => m.role === "me" && m.status === "queued" && !m.held,
          )
          .sort((a, b) => a.at - b.at)[0]
        if (!next) return
        let mediaIds: string[]
        try {
          mediaIds = await uploadPhotos(next.id, photosOf(next))
          const res = await deps.post("/companion/messages", {
            text: (next.text ?? "").slice(0, 4000),
            id: next.id,
            ...(next.dictated ? { dictated: true } : {}),
            ...(mediaIds.length ? { media_ids: mediaIds } : {}),
            ...(next.threadId ? { thread_id: next.threadId } : {}),
            ...(retrying.has(next.id) ? { retry: true } : {}),
          })
          // Refused (an allowance, a session not renewed): the live send
          // says why when its turn comes.
          if (!res.ok) {
            // The server's own trouble passes; an allowance or a session
            // does not until something else changes.
            if (res.status >= 500 || res.status === 429 || res.status === 408)
              handAgain()
            return
          }
          retrying.delete(next.id)
        } catch {
          handAgain()
          return
        }
        handTries = 0
        markHeld(next.id)
      }
    })().finally(() => {
      handing = null
    })
    return handing
  }

  // Promote the tapped message by its original id. The server accepts
  // the promotion and the interrupt together, even if handOver won the race.
  const stop = (queuedId?: string) => {
    const id = replying.getState().id
    if (!id) return
    const waiting = companionStore
      .get()
      .messages.filter((m) => m.role === "me" && m.status === "queued")
    const next = queuedId
      ? waiting.find((m) => m.id === queuedId)
      : waiting.sort((a, b) => a.at - b.at)[0]
    // A stale second tap must not stop a reply that just began.
    if (queuedId && (!next || next.id === id)) return
    if (!deps.online()) {
      toast.warning(
        "Send now needs a connection. Your message is still queued.",
      )
      return
    }
    stoppedByMe.add(id)
    thinking.setState({ on: false, long: false })
    answering.setState({ id: null })
    if (next) {
      void runAsk(
        next.text ?? "",
        next.hint,
        photosOf(next),
        next.id,
        next.dictated,
        id,
      )
    } else {
      void deps
        .post(`/companion/messages/${id}/stop`, {})
        .catch(() => undefined)
      replying.setState({ id: null })
      if (companionStore.get().inFlight?.id === id) setInFlight(null)
    }
  }

  /** Send every queued question, oldest first (single-flight). */
  let flushing: Promise<void> | null = null
  function flushAsks(): Promise<void> {
    if (flushing) return flushing
    flushing = (async () => {
      // Everything waiting goes to the server's queue, oldest first, so it
      // is answered even if the app closes before its turn here. Not
      // awaited: a slow hand-over never holds up the reply followed here.
      void handOver()
      for (;;) {
        // One reply at a time: what waits goes when this reply ends.
        if (!deps.online() || replying.getState().id) return
        const next = companionStore
          .get()
          .messages.filter((m) => m.role === "me" && m.status === "queued")
          .sort((a, b) => a.at - b.at)[0]
        if (!next) return
        // Parked again (still unauthorised): wait for the next renewal.
        if (await runAsk(next.text ?? "", next.hint, photosOf(next), next.id))
          return
      }
    })().finally(() => {
      flushing = null
    })
    return flushing
  }

  const retry = (id: string) => {
    const m = companionStore.get().messages.find((x) => x.id === id)
    if (m?.role !== "me" || m.status !== "failed") return
    retrying.add(id)
    if (!deps.online()) {
      markAsk(id, "queued")
      toast.warning(`${companionName()} will answer when you're back online.`)
      return
    }
    // A Retry tapped while Fern is still answering another message waits
    // its turn. Run at once, it took over the "replying" state, and when it
    // ended it cleared it: the reply still being written looked gone, so
    // the person sent their message again.
    if (replying.getState().id) {
      markAsk(id, "queued")
      // Kept on the server at once, like any message sent meanwhile.
      void handOver()
      return
    }
    void runAsk(m.text ?? "", m.hint, photosOf(m), id)
  }

  // A reply still being written when the app last stopped (closed, or
  // killed): follow it again, from its first event.
  const was = companionStore.get().inFlight
  if (was) rejoin(was.id, was.threadId)
  // A reply that was being read back when the app last stopped: read it
  // once more; it fails (Retry) only if the server says it is not running.
  for (const m of companionStore.get().messages)
    if (m.role === "me" && m.status === "resuming" && m.id !== was?.id)
      void resume(m.id)
  // A question still "sending" when the app last stopped may or may not
  // have reached the server. The server keeps a message by its id, so it
  // is simply sent again: it runs once, or reads the reply it already has.
  companionStore.set((s) =>
    s.messages.some((m) => m.status === "sending" && m.id !== was?.id)
      ? {
          ...s,
          messages: s.messages.map((m) =>
            m.status === "sending" && m.id !== was?.id
              ? { ...m, status: "queued" }
              : m,
          ),
        }
      : s,
  )

  return {
    backend,
    ask,
    retry,
    stop,
    flushAsks,
    handOver,
    dispose,
  }
}

// ---------------------------------------------------------------------------
// Live wiring
// ---------------------------------------------------------------------------

async function openStream(
  method: "GET" | "POST",
  path: string,
  body?: unknown,
  after?: string,
): Promise<Response> {
  // Times out waiting for the stream to open; readSse watches the gaps.
  const send = (token: string | null) =>
    timed(REQUEST_TIMEOUT_MS, async (signal) => {
      try {
        return (await expoFetch(`${API_URL}${API_PREFIX}${path}`, {
          method,
          headers: {
            Authorization: `Bearer ${token ?? ""}`,
            Accept: "text/event-stream",
            ...(after ? { "Last-Event-ID": after } : {}),
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal,
        })) as unknown as Response
      } catch (error) {
        throw new NetworkError(String(error))
      }
    })
  return withFreshToken(tokens, send)
}
const postStream = (path: string, body: unknown) =>
  openStream("POST", path, body)
const getStream = (path: string, after?: string) =>
  openStream("GET", path, undefined, after)

const anyFetch: Fetch = (url, init) =>
  url.startsWith("http")
    ? (expoFetch(url, init as never) as unknown as Promise<Response>)
    : fetch(url, init)

/** Install the live capture path and the companion's streaming ask. */
/** Waits before a hand-over that failed is tried again: 3 s, 10 s, 30 s,
 * then every minute. */
export const HAND_OVER_RETRY_MS = [3000, 10000, 30000, 60000]

let unwatch: (() => void) | null = null
let installed: { dispose(): void; handOver(): Promise<void> } | null = null

/** Hands every waiting question to the server's queue, for the background
 * task (background-hand-over.ts): the server answers them and pushes each
 * reply, with the app still closed. ``false``: live mode has not started
 * within ``waitMs`` (signed out, or a launch too slow for this wake-up). */
export async function handOverWaiting(
  waitMs = 20_000,
  pause: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): Promise<boolean> {
  for (let waited = 0; !installed && waited < waitMs; waited += 500)
    await pause(500)
  if (!installed) return false
  await installed.handOver()
  return true
}
export function installLiveCapture(deps: LiveCaptureDeps) {
  installed?.dispose()
  const live = createLiveCapture(deps)
  installed = live
  setCaptureBackend(live.backend)
  setAskBackend(live.ask)
  setRetryAsk(live.retry)
  setStopReply(live.stop)
  unwatch?.()
  unwatch = deps.watch?.(() => void live.flushAsks()) ?? null
  void live.flushAsks()
  return live
}

/** The capture module's mapper factory (runtime.ts). Starting live mode for
 * a user also routes the capture actions and the companion through the server. */
export function captureMappers(userId: string) {
  installLiveCapture({
    http,
    post: postStream,
    get: getStream,
    fetch: anyFetch,
    keep: keepFile,
    release: releaseFile,
    online: isOnline,
    act: queueAction,
    // A capture's reply can write rows the sync engine pulls and server
    // lists it does not (Fern's library foods): refresh both.
    kick: () => {
      syncNow()
      refreshQueries("capture.done")
    },
    applyRows: (changes) => engine()?.apply(changes),
    cats: categoryIds(userId),
    // Back online, or the session renewed: send what was waiting.
    // Also each time the app comes to the front: a message that never
    // got through goes then, without waiting for the connection to change.
    watch: (then) => {
      const offline = onConnectivityChange(then)
      const renewed = onSessionRenewed(then)
      const front = AppState.addEventListener("change", (state) => {
        if (state === "active") then()
      })
      return () => {
        offline()
        renewed()
        front.remove()
      }
    },
    listen: onServerEvent,
  })
  return captureSyncMappers(userId)
}
