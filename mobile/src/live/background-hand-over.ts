// Questions for Fern typed with no connection wait on the phone ("queued").
// With the app open they go to the server the moment the connection is back
// (capture.ts ``handOver``). This is the same hand-over with the app in the
// background or closed: the system wakes the app now and then, it posts what
// is waiting, and the server answers and pushes each reply.
//
// The system decides when: at the earliest about 15 minutes after the app
// was left, usually later, only with a connection, and never for an app the
// person swiped away in the app switcher (iOS). So this shortens the wait;
// opening the app is still the sure way.

import { Platform } from "react-native"

type TaskManager = typeof import("expo-task-manager")
type BackgroundTask = typeof import("expo-background-task")

export const HAND_OVER_TASK = "unfurl-fern-hand-over"
/** Minutes; the system treats it as a floor. */
const EVERY_MINUTES = 15

function load<T>(name: "expo-task-manager" | "expo-background-task"): T | null {
  try {
    return (
      name === "expo-task-manager"
        ? require("expo-task-manager")
        : require("expo-background-task")
    ) as T
  } catch {
    return null // the native module is missing from this build
  }
}

/** What the wake-up does. A background launch starts the app as usual, so
 * live mode comes up by itself; this waits for it and for the hand-over. */
export async function runHandOver(
  // Loaded here, not at the top: the entry file imports this module before
  // the app's own start-up order has run.
  hand: () => Promise<boolean> = () =>
    (require("./capture") as typeof import("./capture")).handOverWaiting(),
): Promise<"sent" | "not-ready" | "failed"> {
  try {
    return (await hand()) ? "sent" : "not-ready"
  } catch {
    return "failed"
  }
}

/** Called once from the entry file, before anything renders: the system
 * may launch the app in the background just to run this. */
export function registerHandOverTask() {
  if (Platform.OS === "web") return
  const TM = load<TaskManager>("expo-task-manager")
  const BT = load<BackgroundTask>("expo-background-task")
  if (!TM || !BT || TM.isTaskDefined(HAND_OVER_TASK)) return
  TM.defineTask(HAND_OVER_TASK, async () =>
    (await runHandOver()) === "failed"
      ? BT.BackgroundTaskResult.Failed
      : BT.BackgroundTaskResult.Success,
  )
  // Registration is kept by the system across launches; asking again is
  // harmless. Restricted (Low Power Mode, Background App Refresh off): skip.
  void BT.getStatusAsync()
    .then((status) =>
      status === BT.BackgroundTaskStatus.Available
        ? BT.registerTaskAsync(HAND_OVER_TASK, {
            minimumInterval: EVERY_MINUTES,
          })
        : undefined,
    )
    .catch(() => undefined)
}
