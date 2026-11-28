// Sharing a workout template or the weekly routine: the wire calls, the
// accepted routine's "Replace my week" / "Add the workouts only", and the
// "from <name>" credit a shared copy carries.
import type { FitnessState, WorkoutTemplate } from "@domain/fitness/data"
import { fitStore } from "@domain/fitness/store"
import type { Http } from "../http"
import type { InviteAccepted } from "../invites"
import type { Mapper } from "../mapper"
import { fitnessMappers } from "../mappers/fitness"
import * as W from "../workout-shares"

jest.mock("../runtime", () => ({ syncNow: jest.fn() }))
jest.mock("../auth", () => ({ http: {} }))

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
const MINE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"

function fakeHttp(reply: unknown) {
  const calls: { method: string; path: string; body?: unknown }[] = []
  const http: Http = {
    request: async <T>(method: string, path: string, body?: unknown) => {
      calls.push({ method, path, body })
      return reply as T
    },
    raw: async () => {
      throw new Error("unused")
    },
  }
  return { http, calls }
}

const routineAccepted = (week: (string | null)[]): InviteAccepted => ({
  kind: "fitness_routine",
  href: "/fitness/routine",
  joined: true,
  result: { template_ids: [A, B], week },
})

beforeEach(() => fitStore.reset())

describe("accepting a shared routine", () => {
  const shared = [A, null, B, A, null, null, null]

  test("Replace my week sets the shared days", () => {
    fitStore.set((s) => ({
      ...s,
      schedule: [MINE, MINE, null, null, null, null, null],
    }))
    expect(W.applyAccepted(routineAccepted(shared), "replace")).toBe(
      "/fitness/routine",
    )
    expect(fitStore.get().schedule).toEqual(shared)
  })

  test("Add the workouts only keeps my week", () => {
    const mine = [MINE, MINE, null, null, null, null, null]
    fitStore.set((s) => ({ ...s, schedule: mine }))
    W.applyAccepted(routineAccepted(shared), "add")
    expect(fitStore.get().schedule).toEqual(mine)
  })

  test("a malformed week changes nothing", () => {
    const mine = [MINE, null, null, null, null, null, null]
    fitStore.set((s) => ({ ...s, schedule: mine }))
    W.applyAccepted(routineAccepted([A, B]), "replace")
    expect(fitStore.get().schedule).toEqual(mine)
  })
})

test("an accepted template goes to Templates and leaves the week alone", () => {
  const before = fitStore.get().schedule
  const next = W.applyAccepted(
    {
      kind: "fitness_template",
      href: "/fitness/templates",
      joined: true,
      result: { template_ids: [A], week: null },
    },
    "replace",
  )
  expect(next).toBe("/fitness/templates")
  expect(fitStore.get().schedule).toEqual(before)
})

test("send and link calls carry what is shared", async () => {
  const { http, calls } = fakeHttp({
    sent: 1,
    id: B,
    invite_kind: "fitness_routine",
  })
  expect(
    await W.sendShare({ kind: "template", templateId: A }, [MINE], { http }),
  ).toBe(1)
  expect(
    await W.linkTarget(
      { kind: "routine", week: [A, null, null, null, null, null, null] },
      { http },
    ),
  ).toEqual({ id: B, inviteKind: "fitness_routine" })
  expect(calls).toEqual([
    {
      method: "POST",
      path: "/fitness/shares/send",
      body: { kind: "template", template_id: A, member_ids: [MINE] },
    },
    {
      method: "POST",
      path: "/fitness/shares/package",
      body: { kind: "routine", week: [A, null, null, null, null, null, null] },
    },
  ])
})

test("a direct share's preview reads like a link's, with no expiry", async () => {
  const { http } = fakeHttp({
    state: "open",
    kind: "fitness_template",
    expires_at: null,
    inviter: { id: MINE, name: "Kai", handle: null },
    subject: {
      title: "Push day",
      label: "Workout template",
      points: ["It's added to your Templates"],
      sections: [{ title: "Exercises", lines: ["Bench · 3 sets · 8–12 reps"] }],
      href: "/fitness/templates",
    },
  })
  const p = await W.previewShare(A, { http })
  expect(p.expiresAt).toBeUndefined()
  expect(p.inviter).toEqual({ id: MINE, name: "Kai", handle: undefined })
  expect(p.subject?.sections[0].lines).toEqual(["Bench · 3 sets · 8–12 reps"])
})

test("a shared copy carries who it came from; the push never sends it", () => {
  const m = fitnessMappers(MINE).find(
    (x) => x.entity === "workout_template",
  ) as unknown as Mapper<FitnessState, WorkoutTemplate> | undefined
  if (!m) throw new Error("no template mapper")
  const row = {
    id: A,
    name: "Push day",
    sort_order: 0,
    is_global: false,
    shared_from: "Mia",
  }
  const t = m.fromServer(row, fitStore.get())
  if (!t) throw new Error("not mapped")
  expect(t.sharedFrom).toBe("Mia")
  const out = m.toServer({ ...t, items: [] }, fitStore.get())
  expect(out).not.toHaveProperty("shared_from")
  const plain = m.fromServer({ ...row, shared_from: null }, fitStore.get())
  expect(plain).not.toHaveProperty("sharedFrom")
})
