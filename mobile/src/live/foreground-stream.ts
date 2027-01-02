/** Hold realtime presence only in the foreground. A glance at Control
 * Center ("inactive") keeps it. Reply pushes are independent of presence. */
export function foregroundStream(start: () => { stop(): Promise<void> }) {
  let open: { stop(): Promise<void> } | null = start()
  let stopped = false
  return {
    onAppState(state: string) {
      if (stopped) return
      if (state === "active") open ??= start()
      else if (state === "background") {
        void open?.stop()
        open = null
      }
    },
    stop() {
      stopped = true
      const s = open
      open = null
      return s?.stop() ?? Promise.resolve()
    },
  }
}
