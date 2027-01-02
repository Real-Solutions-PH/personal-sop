// Live reads and edits of the food library (GET/PATCH /nutrition/foods,
// ADR-0024). The library is server-owned: built-in foods (a public database
// import, ``is_global``) are every member's and read-only, every other food
// is the member's own (Fern saves foods it reads from labels). It is read on
// demand rather than synced, through keyed queries under
// ``["nutrition", "foods"]``.

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { ApiError, NetworkError } from "./http"
import { MediaRejected, uploadMedia } from "./media"

export interface LibraryFood {
  id: string
  name: string
  aliases: string[]
  basis: "100g" | "piece" | "serving" | string
  unit_grams: number | null
  kcal: number
  protein: number
  carbs: number
  fat: number
  fiber: number | null
  fiber_soluble?: number | null
  fiber_insoluble?: number | null
  sat_fat: number | null
  sugar: number | null
  sodium: number | null
  source: string
  /** The page the values came from (a USDA food, an Open Food Facts product). */
  source_url?: string | null
  /** A packaged product's EAN/UPC barcode. */
  barcode?: string | null
  verified: boolean
  use_count: number
  last_used_at: string | null
  /** Raw, cooked or as sold; null when not said. */
  state?: "raw" | "cooked" | "as_sold" | null
  notes?: string | null
  photo_media_id?: string | null
  /** A short-lived link to the photo, or null. */
  photo_url?: string | null
  /** Whether the signed-in member may edit it: their own food, never a
   * built-in one. */
  can_edit?: boolean
  /** Built in: every member's, read-only; copy it to make your own. */
  is_global?: boolean
  /** Who it came from: the person, Fern (saved from a label or what it was
   * told), or a public database the server imported (USDA and others). */
  origin?: "you" | "fern" | "database"
}

/** Where a food's numbers came from, as the app credits it: Open Food
 * Facts data is used under the Open Database License, which asks for this
 * attribution wherever it is shown. Null for the household's own foods. */
export function sourceCredit(
  f: Pick<LibraryFood, "source">,
): { text: string; site: string } | null {
  switch (f.source) {
    case "usda":
      return {
        text: "From USDA FoodData Central (public domain)",
        site: "fdc.nal.usda.gov",
      }
    case "off":
      return {
        text: "From Open Food Facts, under the Open Database License (ODbL)",
        site: "openfoodfacts.org",
      }
    case "philfct":
      return {
        text: "From the Philippine Food Composition Tables, FNRI-DOST",
        site: "i.fnri.dost.gov.ph",
      }
    default:
      return null
  }
}

/** What the verified tick means for this food. */
export function verifiedLabel(f: Pick<LibraryFood, "source">): string {
  return f.source === "usda" || f.source === "philfct"
    ? "Lab-analysed values"
    : "Read from a label"
}

/** A PATCH body: only the fields that changed. */
export type FoodPatch = Partial<
  Pick<
    LibraryFood,
    | "name"
    | "aliases"
    | "basis"
    | "unit_grams"
    | "state"
    | "kcal"
    | "protein"
    | "carbs"
    | "fat"
    | "fiber"
    | "fiber_soluble"
    | "fiber_insoluble"
    | "sat_fat"
    | "sugar"
    | "sodium"
    | "notes"
    | "photo_media_id"
  >
>

export interface FoodsPage {
  data: LibraryFood[]
  count: number
}

/** A short list on a quiet screen: give up sooner than the default so a
 * stalled server shows the retry card instead of a long skeleton. */
const FOODS_TIMEOUT_MS = 8_000

/** Up to 100 foods: with ``q``, the foods holding every word, the
 * household's own and most recently eaten first; ``origin`` keeps one
 * source. Auth is loaded lazily, so prototype mode never builds it. */
export async function fetchFoods(
  q = "",
  origin?: LibraryFood["origin"],
  page?: { skip: number; limit: number; signal: AbortSignal },
): Promise<FoodsPage> {
  const auth = require("./auth") as typeof import("./auth")
  const query =
    (q.trim() ? `&q=${encodeURIComponent(q.trim())}` : "") +
    (origin ? `&origin=${origin}` : "")
  return auth.http.request(
    "GET",
    `/nutrition/foods?limit=${page?.limit ?? 100}${page ? `&skip=${page.skip}` : ""}${query}`,
    undefined,
    { timeoutMs: FOODS_TIMEOUT_MS, signal: page?.signal },
  )
}

export const foodsKey = (q: string, origin?: LibraryFood["origin"]) =>
  origin
    ? ["nutrition", "foods", q.trim(), origin]
    : ["nutrition", "foods", q.trim()]

/** The library for ``q`` (and one ``origin``). Off (never pending) outside
 * live mode; while a new search runs, the last answer stays on screen. A
 * failure settles as an error after one retry, never as a skeleton left
 * running. */
export function useFoods(
  q: string,
  enabled: boolean,
  origin?: LibraryFood["origin"],
) {
  return useQuery({
    queryKey: foodsKey(q, origin),
    queryFn: () => fetchFoods(q, origin),
    enabled,
    retry: 1,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  })
}

/** The browser and meal pickers have different cache shapes. Both are
 * invalidated when a food is edited or logged. */
export function useFoodPages(
  q: string,
  enabled: boolean,
  origin?: LibraryFood["origin"],
) {
  return useInfiniteQuery({
    queryKey: ["nutrition", "foods", "pages", origin ?? "all", q.trim()],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      fetchFoods(q, origin, { skip: pageParam, limit: 20, signal }),
    getNextPageParam: (last, _pages, skip) => {
      const next = skip + last.data.length
      return last.data.length && next < last.count ? next : undefined
    },
    enabled,
    retry: 1,
    staleTime: 60_000,
    gcTime: 60_000,
  })
}

export const foodKey = (id: string) => ["nutrition", "foods", "id", id]

const auth = () => require("./auth") as typeof import("./auth")

export async function fetchFood(id: string): Promise<LibraryFood> {
  return auth().http.request(
    "GET",
    `/nutrition/foods/${encodeURIComponent(id)}`,
    undefined,
    { timeoutMs: FOODS_TIMEOUT_MS },
  )
}

/** One food. Off outside live mode; a missing food (404) is not retried. */
export function useFood(id: string, enabled: boolean) {
  return useQuery({
    queryKey: foodKey(id),
    queryFn: () => fetchFood(id),
    enabled,
    retry: (n, error) =>
      !(error instanceof ApiError && error.status === 404) && n < 1,
  })
}

export async function patchFood(
  id: string,
  body: FoodPatch,
): Promise<LibraryFood> {
  return auth().http.request(
    "PATCH",
    `/nutrition/foods/${encodeURIComponent(id)}`,
    body,
  )
}

/** A food of the member's own with ``id``'s numbers (a built-in food, to
 * customise). The server keeps the name, or adds " (copy)" when one of
 * their own foods has it. */
export async function copyFood(id: string): Promise<LibraryFood> {
  return auth().http.request(
    "POST",
    `/nutrition/foods/${encodeURIComponent(id)}/copy`,
  )
}

/** Copies a food into the member's own; the answer is cached as that food
 * and the lists refresh. */
export function useCopyFood() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => copyFood(id),
    onSuccess: (food: LibraryFood) => {
      client.setQueryData(foodKey(food.id), food)
      void client.invalidateQueries({ queryKey: ["nutrition", "foods"] })
    },
  })
}

/** Uploads a picked photo (a data or file URI) and sets it on the food. */
export async function setFoodPhoto(
  id: string,
  uri: string,
): Promise<LibraryFood> {
  const media = await uploadMedia(
    { kind: "image", uri, mime: "image/jpeg" },
    { http: auth().http, fetch: (input, init) => fetch(input, init) },
  )
  return patchFood(id, { photo_media_id: media.id })
}

/** Counts one use of a library food (it was logged into a meal). Nothing
 * waits on it, and a failure is not the person's problem. */
export function markFoodUsed(id: string): void {
  try {
    void auth()
      .http.request("POST", `/nutrition/foods/${encodeURIComponent(id)}/use`)
      .catch(() => {})
  } catch {
    // Auth not built (prototype): nothing to count.
  }
}

/** The edits to one food: a field save and a photo change. Each answer
 * replaces the cached food and refreshes the lists. */
export function useFoodEdits(id: string) {
  const client = useQueryClient()
  const done = (food: LibraryFood) => {
    client.setQueryData(foodKey(id), food)
    void client.invalidateQueries({ queryKey: ["nutrition", "foods"] })
  }
  return {
    save: useMutation({
      mutationFn: (body: FoodPatch) => patchFood(id, body),
      onSuccess: done,
    }),
    photo: useMutation({
      mutationFn: (uri: string) => setFoodPhoto(id, uri),
      onSuccess: done,
    }),
  }
}

/** What to tell the person when a food edit fails. */
export function foodEditError(error: unknown): string {
  if (error instanceof NetworkError)
    return "You're offline. Nothing was saved — try again when you're back."
  if (error instanceof MediaRejected)
    return "That image couldn't be used. Try another photo."
  if (error instanceof ApiError) {
    // The server's envelope carries the route's own code (catalog_read_only).
    const code = error.code
    if (error.status === 403 || code === "catalog_read_only")
      return "This food is built in and can't be changed. Copy it to make your own."
    if (error.status === 409 || code === "food_name_taken")
      return "Another food already has that name. Pick a different one."
    if (code === "media_not_ready")
      return "The photo is still processing. Try again in a moment."
    if (error.status === 404) return "This food no longer exists."
  }
  return "Couldn't save this food. Please try again."
}
