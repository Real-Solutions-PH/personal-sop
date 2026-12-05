import { HAND_OVER_TASK, runHandOver } from "../background-hand-over"

test("the wake-up reports what happened and never throws", async () => {
  expect(await runHandOver(async () => true)).toBe("sent")
  // Signed out, or live mode not up in time: nothing to do, not a failure
  // (a failure makes the system back off).
  expect(await runHandOver(async () => false)).toBe("not-ready")
  expect(
    await runHandOver(async () => {
      throw new Error("the launch broke")
    }),
  ).toBe("failed")
})

test("the task name is fixed: the system stores it across launches", () => {
  expect(HAND_OVER_TASK).toBe("unfurl-fern-hand-over")
})
