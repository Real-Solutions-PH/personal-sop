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
      id: "deepseek/deepseek-v4.1-flash-1017",
      label: "DeepSeek V4.1 Flash",
      vendor: "DeepSeek",
      kind: "vision",
      usd_in: 0.04,
      usd_out: 0.3,
    },
    {
      id: "qwen/qwen3.8-27b",
      label: "Qwen3.8 27B",
      vendor: "Qwen",
      kind: "vision",
      usd_in: 0.06,
      usd_out: 1.96,
    },
    {
      id: "nvidia/nemotron-3.5-lightning",
      label: "Nemotron 3.5 Lightning",
      vendor: "NVIDIA",
      kind: "text",
      usd_in: 0.05,
      usd_out: 0.16,
    },
  ],
  serverDefault: {
    model: "deepseek/deepseek-v4.1-flash-1017",
    vision_model: "qwen/qwen3.8-27b",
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
