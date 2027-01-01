// The models the server's own AI key offers, and its
// defaults. Live mode reads them from GET /ai/providers/presets (the backend's
// checked catalogue); the prototype shows a fixed sample of the same list.

import { useQuery } from "@tanstack/react-query"
import { http } from "./auth"
import { liveMode } from "./config"

export interface OfferedModel {
  id: string
  label: string
  vendor: string
  kind: "text" | "vision"
  usd_in: number
  usd_out: number
}

export interface ServerModels {
  providerLabel: string
  models: OfferedModel[]
  /** null: the server has no key of its own; the rule-based engine answers. */
  serverDefault: { model: string; vision_model: string } | null
}

interface PresetsOut {
  data: { name: string; label: string; models?: OfferedModel[] }[]
  server_default: {
    provider: string
    model: string
    vision_model: string
  } | null
}

const SAMPLE: ServerModels = {
  providerLabel: "OpenRouter",
  models: [
    {
      id: "meta/muse-ember-1.1",
      label: "Muse Ember 1.1",
      vendor: "Meta",
      kind: "vision",
      usd_in: 0.07,
      usd_out: 0.35,
    },
    {
      id: "openai/gpt-6.2-sol",
      label: "GPT-6.2 Sol",
      vendor: "OpenAI",
      kind: "vision",
      usd_in: 2,
      usd_out: 10,
    },
    {
      id: "anthropic/claude-opus-5.6",
      label: "Claude Opus 5.6",
      vendor: "Anthropic",
      kind: "vision",
      usd_in: 4,
      usd_out: 20,
    },
  ],
  serverDefault: {
    model: "openai/gpt-6.2-sol",
    vision_model: "openai/gpt-6.2-sol",
  },
}

async function fetchServerModels(): Promise<ServerModels> {
  const out = await http.request<PresetsOut>("GET", "/ai/providers/presets")
  const provider = out.data.find((p) => p.name === out.server_default?.provider)
  return {
    providerLabel: provider?.label ?? "Server",
    models: provider?.models ?? [],
    serverDefault: out.server_default
      ? {
          model: out.server_default.model,
          vision_model: out.server_default.vision_model,
        }
      : null,
  }
}

export function useServerModels() {
  return useQuery({
    queryKey: ["ai", "server-models"],
    queryFn: liveMode ? fetchServerModels : async () => SAMPLE,
    staleTime: 60 * 60 * 1000,
  })
}

/** "$0.14 / $0.28 per 1M tokens" */
const usd = (n: number) => `$${n.toFixed(Math.round(n * 1000) % 10 ? 3 : 2)}`
export const priceText = (m: OfferedModel) =>
  `${usd(m.usd_in)} / ${usd(m.usd_out)} per 1M tokens`
