// Starts and stops live mode's background machinery for a signed-in user:
// the sync engine (outbox push, cursor pull) and the event stream. Called
// from the session when it signs in, and again at launch when a session is
// restored. Everything here is silent: the UI only ever reads its stores.

import { dashStore } from "@domain/dash/store"
import { setFxSource } from "@domain/finance/fx"
import { installStarter, setSyncHooks } from "@domain/fitness/actions"
import { getConnectivity } from "@domain/lib/platform"
import type { StorageAdapter } from "@domain/lib/store"
import { fetch as expoFetch } from "expo/fetch"
import { AppState } from "react-native"
import { refreshPlan } from "@/prototype/plan"
import { http, tokens } from "./auth"
import { clearToBlank } from "./blank"
import { captureMappers } from "./capture"
import { API_PREFIX, API_URL } from "./config"
import { forgetSyncState, SyncEngine } from "./engine"
import { runEventStream, type ServerEvent } from "./events"
import { settleDeviceExtras } from "./extras-upload"
import { foregroundStream } from "./foreground-stream"
import { transcribePending } from "./journal-audio"
import type { AnyMapper } from "./mapper"
import { billingMappers } from "./mappers/billing"
import { companionMappers } from "./mappers/companion"
import { dashMappers } from "./mappers/dash"
import { financeMappers } from "./mappers/finance"
import { fitnessMappers } from "./mappers/fitness"
import { focusMappers } from "./mappers/focus"
import { habitsMappers } from "./mappers/habits"
import { modulePrefMapper, weatherPrefMapper } from "./mappers/reference"
import { scheduleMappers } from "./mappers/schedule"
import { screenMappers } from "./mappers/screen"
import { sharedMappers } from "./mappers/shared"
import { tasksMappers } from "./mappers/tasks"
import { createOutbox } from "./outbox"
import { configurePurchases } from "./purchases"
import { registerPushDevice } from "./push"
import { syncReady } from "./ready"
import { startSocialLive } from "./social"
import { createStats, type LiveStats } from "./stats"
import { createSyncSchedule } from "./sync-schedule"
import {
  prewarmYesterdayAnalysis,
  resetYesterdayPrewarm,
} from "./yesterday-analysis"

export type MapperFactory = (userId: string) => AnyMapper[]

// Module mapper factories register here (one per domain module).
const factories: MapperFactory[] = [
  (uid) => [weatherPrefMapper(uid), modulePrefMapper(uid)],
  dashMappers,
  financeMappers,
  // After finance: a loan action books records in the ledger.
  sharedMappers,
  fitnessMappers,
  // Before habits: a habit's screen-time rule names a group.
  screenMappers,
  habitsMappers,
  tasksMappers,
  // After tasks and habits: a moved occurrence names one of them.
  scheduleMappers,
  // After tasks and habits: a session names one of them.
  focusMappers,
  captureMappers,
  companionMappers,
  // The plan (pulled only).
  billingMappers,
]
export const registerMappers = (f: MapperFactory) => void factories.push(f)

type Listener = (e: ServerEvent) => void
const listeners = new Set<Listener>()
/** Social, notifications and capture subscribe to live events here. */
export function onServerEvent(l: Listener) {
  listeners.add(l)
  return () => void listeners.delete(l)
}

let active: {
  engine: SyncEngine
  stats: LiveStats
  stop: () => void
} | null = null

export function engine() {
  return active?.engine ?? null
}

/** The server statistics source (live mode, signed in). */
export function liveStats() {
  return active?.stats ?? null
}

// Events that mean "pull now": another device changed something, the
// server put a notice in the inbox, or Fern stored a reply.
const PULL_EVENTS = new Set([
  "sync.changed",
  "dashboard.notification",
  "companion.reply",
])

const OWNER_KEY = "sop-live:owner"

let owner: string | null = null
/** The signed-in account sync runs for; null when it is stopped. */
export const liveOwner = () => owner

/** `isNew`: an account created just now, so its state is already known
 * (blank, not onboarded) without waiting for the first pull. */
export function startLive(
  userId: string,
  storage: StorageAdapter,
  isNew = false,
) {
  stopLive()
  owner = userId
  if (storage.getItem(OWNER_KEY) !== userId) {
    // First run of this account on this device: no demo data, no other
    // account's leftovers, no stale cursor.
    forgetSyncState(storage)
    clearToBlank()
    storage.setItem(OWNER_KEY, userId)
  }
  // A device that has pulled before already holds this account's state.
  const pulledBefore = () => Number(storage.getItem("sop-live:cursor") ?? 0) > 0
  syncReady.setState({ ready: isNew || pulledBefore(), failed: false })
  let reached = false
  let syncing: SyncEngine | null = null
  // The safety poll, and which syncs the statistics follow (sync-schedule).
  const schedule = createSyncSchedule({
    sync: () => void syncing?.sync(),
    refreshStats: () => void stats.refreshAll(),
    appState: () => AppState.currentState ?? "active",
  })
  const stats = createStats({
    http,
    online: getConnectivity,
    settled: () => syncing?.settled() ?? true,
  })
  stats.start(userId)
  setFxSource(async (base) => {
    const r = await http.request<{
      rate: string
      as_of: string
      quote: string
    }>("GET", `/finance/fx?base=${encodeURIComponent(base)}`)
    return { rate: Number(r.rate), asOf: r.as_of, quote: r.quote }
  })
  const engine = new SyncEngine({
    http,
    storage,
    outbox: createOutbox(storage),
    mappers: factories.flatMap((f) => f(userId)),
    online: getConnectivity,
    onSynced: (changed) => {
      reached = true
      syncReady.setState({ failed: false })
      // Once per account on this device, after a pull really reached the
      // server (a new account's first pull can be empty): the gym library
      // and splits, measured against the account's own rows.
      const starter = `sop-live:starter:${userId}`
      if (!storage.getItem(starter)) {
        installStarter(userId)
        storage.setItem(starter, "1")
      }
      // The extras switches move from this phone to the account, once.
      void settleDeviceExtras(userId, storage, http)
      // A quiet poll (nothing pushed or pulled) cannot have moved the
      // server's figures: refetching every watched one each minute was most
      // of the app's requests.
      schedule.onSynced(changed)
      // The server is reachable: voice entries saved offline get their words.
      void transcribePending()
      // App opened or back in the foreground (each runs a sync): Fern's read
      // of yesterday, once a day, so the Yesterday page opens on it.
      void prewarmYesterdayAnalysis({
        owner: userId,
        online: getConnectivity,
        loadMisses: (key) => stats.load(key),
      })
    },
    onRejected: (name) => {
      // A loan change the server refused (the other member answered first,
      // or more than what is left): the loans are pulled again, and a new
      // loan it never took is dropped.
      if (/^finance\.(loan|goal|budget|shared)\./.test(name)) {
        void import("@domain/finance/loans").then((m) =>
          m.dropUnconfirmed(name.endsWith(".create")),
        )
        void import("sonner-native").then(({ toast }) =>
          toast.error("Couldn't save that shared change — it was refreshed"),
        )
      }
      // Loaded on use: the toaster pulls in the UI's animation runtime.
      if (name === "fitness.merge_exercises")
        void import("sonner-native").then(({ toast }) =>
          toast.error("Couldn't merge — exercises changed on another device"),
        )
    },
  })
  syncing = engine
  // A merge flushes pending edits, then keeps its repointed rows out of
  // the diff (the server's merge action moves them).
  setSyncHooks({
    flush: () => engine.capture(),
    adopt: (entity, ids) => engine.adopt(entity, ids),
  })
  engine.start((m, onChange) => {
    let last = m.store.get()
    return m.store.subscribe(() => {
      const next = m.store.get()
      if (next !== last) {
        last = next
        stats.markEdited()
        onChange()
      }
    })
  })
  // Web: a reload or a closed tab never reaches the debounce either.
  const onPageHide = () => engine.flush()
  const page = typeof window !== "undefined" ? window : null
  page?.addEventListener?.("pagehide", onPageHide)
  // Open only while the app is in the foreground (see foregroundStream).
  // Each foreground starts a fresh stream; resume from the last event seen so
  // what arrived while the app was away replays instead of being lost.
  let resumeId: string | null = null
  const stream = foregroundStream(() =>
    runEventStream({
      online: getConnectivity,
      open: async (streamId, signal) => {
        const lastId = streamId ?? resumeId
        const token = await tokens.current()
        const res = await expoFetch(`${API_URL}${API_PREFIX}/events/stream`, {
          headers: {
            Authorization: `Bearer ${token ?? ""}`,
            Accept: "text/event-stream",
            ...(lastId ? { "Last-Event-ID": lastId } : {}),
          },
          signal,
        })
        if (res.status === 401) await tokens.refresh()
        return res.ok ? (res.body as ReadableStream<Uint8Array>) : null
      },
      onEvent: (e) => {
        if (e.id) resumeId = e.id
        if (PULL_EVENTS.has(e.type)) schedule.onPullEvent()
        for (const l of listeners) l(e)
      },
      onOpen: (open) => schedule.onStreamOpen(open),
    }),
  )
  // Permission may be granted well after launch. Retry a missing registration
  // on return from system settings, without re-posting a working token.
  let permission = dashStore.get().push.permission
  let registered = false
  let registering = false
  let stopped = false
  const register = async () => {
    if (registered || registering || stopped || permission === "denied") return
    registering = true
    const before = permission
    try {
      registered = !!(await registerPushDevice({ http }))
    } finally {
      registering = false
      if (before !== permission && permission === "granted") void register()
    }
  }
  const stopPush = dashStore.subscribe(() => {
    const next = dashStore.get().push.permission
    if (next === permission) return
    permission = next
    if (next === "granted") void register()
  })
  const appState = AppState.addEventListener("change", (s) => {
    stream.onAppState(s)
    if (s === "active") void register()
    // Leaving the foreground: an edit still in the debounce window would be
    // lost if the OS kills the app, so queue it now.
    if (s !== "active") engine.flush()
    schedule.onAppState(s)
  })
  schedule.start()
  const stopSocial = startSocialLive(userId, onServerEvent)
  void engine.sync().finally(() =>
    syncReady.setState({
      ready: true,
      failed: !isNew && !reached && !pulledBefore(),
    }),
  )
  void register()
  // Unfurl Plus: RevenueCat signs in as this account, and the server is
  // asked what the account holds now (it asks RevenueCat; a webhook missed
  // while the server was down is caught here).
  void configurePurchases(userId)
  void refreshPlan()
  active = {
    engine,
    stats,
    stop: () => {
      setSyncHooks(null)
      engine.stop()
      stats.stop()
      stopped = true
      stopPush()
      appState.remove()
      page?.removeEventListener?.("pagehide", onPageHide)
      schedule.stop()
      void stream.stop()
      stopSocial()
    },
  }
  return engine
}

export function stopLive() {
  active?.stop()
  active = null
  owner = null
  resetYesterdayPrewarm()
  setFxSource(null)
}

/** Re-send everything this device holds to the server (it lost its copy).
 * Returns how many changes were queued, or null when not signed in live. */
export function reuploadAll(): number | null {
  return active ? active.engine.reupload() : null
}

/** Queue a domain action through the outbox. False when live sync is not
 * running (the caller falls back to calling the API directly). */
export function queueAction(name: string, data: Record<string, unknown>) {
  if (!active) return false
  active.engine.act(name, data)
  return true
}

/** Push now (connectivity regained). */
export function syncNow() {
  void active?.engine.sync()
}
