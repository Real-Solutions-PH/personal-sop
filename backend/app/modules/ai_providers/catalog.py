"""Models offered on the server key, by provider.

Nebius checked against the public endpoints list on 2026-10-20
(https://tokenfactory.nebius.com/endpoints). Ids are the API model ids; prices
are USD per million tokens as listed then, shown to the user as a guide only.
Embedding models are left out: nothing in the app chats with one.

Update these lists when a provider adds or retires an endpoint. A user's own
provider key is not limited to it; their provider's ``/models`` list is the
source of truth there.
"""

from dataclasses import dataclass
from typing import Literal

Kind = Literal["text", "vision"]


@dataclass(frozen=True)
class CatalogModel:
    id: str
    label: str
    vendor: str
    kind: Kind
    usd_in: float
    usd_out: float


NEBIUS: tuple[CatalogModel, ...] = (
    CatalogModel(
        "deepseek-ai/DeepSeek-V4-Flash-0731",
        "DeepSeek V4 Flash",
        "DeepSeek",
        "text",
        0.14,
        0.28,
    ),
    CatalogModel(
        "zai-org/GLM-5.3-Flash", "GLM-5.3 Flash", "Z.ai", "vision", 0.15, 0.50
    ),
    CatalogModel(
        "nvidia/Nemotron-3_5-Lightning",
        "Nemotron 3.5 Lightning",
        "NVIDIA",
        "text",
        0.06,
        0.24,
    ),
    CatalogModel("openai/gpt-oss-120b", "gpt-oss-120b", "OpenAI", "text", 0.15, 0.60),
    CatalogModel(
        "Qwen/Qwen3-235B-A22B-Instruct-2507",
        "Qwen3 235B Instruct",
        "Qwen",
        "text",
        0.20,
        0.60,
    ),
    CatalogModel(
        "Qwen/Qwen3-30B-A3B-Instruct-2507",
        "Qwen3 30B Instruct",
        "Qwen",
        "text",
        0.10,
        0.30,
    ),
    CatalogModel(
        "reflection/beam", "Reflection Beam 1.0", "Reflection", "text", 0.25, 1.00
    ),
    CatalogModel(
        "nvidia/Nemotron-3.5-Super-VL",
        "Nemotron 3.5 Super VL",
        "NVIDIA",
        "vision",
        0.30,
        0.90,
    ),
    CatalogModel(
        "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        "DeepSeek V4.1 Flash",
        "DeepSeek",
        "vision",
        0.30,
        1.20,
    ),
    CatalogModel("MiniMaxAI/MiniMax-M3", "MiniMax-M3", "MiniMax", "text", 0.30, 1.20),
    CatalogModel(
        "nvidia/nemotron-3-super-120b-a12b",
        "Nemotron 3 Super 120B",
        "NVIDIA",
        "text",
        0.30,
        0.90,
    ),
    CatalogModel("Qwen/Qwen3.8-27B", "Qwen3.8 27B", "Qwen", "vision", 0.45, 3.00),
    CatalogModel("Qwen/Qwen3.5-397B-A17B", "Qwen3.5 397B", "Qwen", "text", 0.60, 3.60),
    CatalogModel(
        "openbmb/MiniCPM-V-4_5", "MiniCPM-V 4.5", "OpenBMB", "vision", 0.658, 1.11
    ),
    CatalogModel(
        "moonshotai/Kimi-K2.6", "Kimi K2.6", "Moonshot AI", "vision", 0.95, 4.00
    ),
    CatalogModel(
        "moonshotai/Kimi-K2.7-Code",
        "Kimi K2.7 Code",
        "Moonshot AI",
        "text",
        0.95,
        4.00,
    ),
    CatalogModel(
        "nvidia/Nemotron-3-Ultra-550b-a55b",
        "Nemotron 3 Ultra 550B",
        "NVIDIA",
        "text",
        1.00,
        3.00,
    ),
    CatalogModel(
        "NousResearch/Hermes-4-405B",
        "Hermes 4 405B",
        "Nous Research",
        "text",
        1.00,
        3.00,
    ),
    CatalogModel(
        "meta-models/muse-spark-open", "Muse Spark Open", "Meta", "vision", 1.25, 4.25
    ),
    CatalogModel(
        "deepseek-ai/DeepSeek-V4-Pro-0813",
        "DeepSeek V4 Pro (0813)",
        "DeepSeek",
        "text",
        1.32,
        3.96,
    ),
    CatalogModel("zai-org/GLM-5.3", "GLM-5.3", "Z.ai", "text", 1.40, 4.40),
    CatalogModel("zai-org/GLM-5.2", "GLM-5.2", "Z.ai", "text", 1.40, 4.40),
    CatalogModel("zai-org/GLM-5.1", "GLM-5.1", "Z.ai", "text", 1.40, 4.40),
    CatalogModel(
        "deepseek-ai/DeepSeek-V4-Pro", "DeepSeek V4 Pro", "DeepSeek", "text", 1.75, 3.50
    ),
    CatalogModel("moonshotai/Kimi-K3", "Kimi K3", "Moonshot AI", "vision", 3.00, 15.00),
    CatalogModel("google/gemma-3-27b-it", "Gemma 3 27B", "Google", "text", 0.10, 0.30),
    CatalogModel(
        "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B",
        "Nemotron 3 Nano 30B",
        "NVIDIA",
        "text",
        0.06,
        0.24,
    ),
)

# OpenRouter /api/v1/models, 2026-12-31. Keep the provider's exact ids:
# a saved pick for another provider must never be sent to this endpoint.
OPENROUTER: tuple[CatalogModel, ...] = (
    CatalogModel("meta/muse-ember-1.1", "Muse Ember 1.1", "Meta", "vision", 0.07, 0.35),
    CatalogModel("openai/gpt-6.2-sol", "GPT-6.2 Sol", "OpenAI", "vision", 2, 10),
    CatalogModel(
        "anthropic/claude-opus-5.6", "Claude Opus 5.6", "Anthropic", "vision", 4, 20
    ),
    # Existing manual picks stay valid. Automatic routing uses only the three above.
    CatalogModel(
        "deepseek/deepseek-v4.1-flash-1017",
        "DeepSeek V4.1 Flash",
        "DeepSeek",
        "vision",
        0.04,
        0.30,
    ),
    CatalogModel("qwen/qwen3.8-27b", "Qwen3.8 27B", "Qwen", "vision", 0.06, 1.96),
    CatalogModel("z-ai/glm-5.3-flash", "GLM-5.3 Flash", "Z.ai", "vision", 0.075, 0.25),
    CatalogModel(
        "moonshotai/kimi-k3", "Kimi K3", "Moonshot AI", "vision", 0.192, 15.90
    ),
    CatalogModel(
        "nvidia/nemotron-3.5-lightning",
        "Nemotron 3.5 Lightning",
        "NVIDIA",
        "text",
        0.05,
        0.16,
    ),
    CatalogModel(
        "qwen/qwen3-235b-a22b-2507", "Qwen3 235B Instruct", "Qwen", "text", 0.09, 0.55
    ),
)

CATALOGS = {"openrouter": OPENROUTER, "nebius": NEBIUS}


def find(model_id: str, provider: str | None = None) -> CatalogModel | None:
    models = CATALOGS.get(provider, ()) if provider else OPENROUTER + NEBIUS
    return next((m for m in models if m.id == model_id), None)


# Context windows in tokens for Fern's history budget.
CONTEXT_WINDOWS: dict[str, int] = {
    "meta/muse-ember-1.1": 1_048_576,
    "openai/gpt-6.2-sol": 1_050_000,
    "anthropic/claude-opus-5.6": 1_000_000,
    "deepseek/deepseek-v4.1-flash-1017": 1_048_576,
    "qwen/qwen3.8-27b": 1_024_000,
    "z-ai/glm-5.3-flash": 1_048_576,
    "moonshotai/kimi-k3": 1_048_576,
    "nvidia/nemotron-3.5-lightning": 262_144,
    "qwen/qwen3-235b-a22b-2507": 262_144,
    "deepseek-ai/DeepSeek-V4-Flash-0731": 1_048_576,
    "zai-org/GLM-5.3-Flash": 1_048_576,
    "nvidia/Nemotron-3_5-Lightning": 1_048_576,
    "openai/gpt-oss-120b": 131_072,
    "Qwen/Qwen3-235B-A22B-Instruct-2507": 262_144,
    "Qwen/Qwen3-30B-A3B-Instruct-2507": 262_144,
    "reflection/beam": 1_048_576,
    "nvidia/Nemotron-3.5-Super-VL": 1_048_576,
    "deepseek-ai/DeepSeek-V4.1-Flash-1017": 1_048_576,
    "MiniMaxAI/MiniMax-M3": 1_048_576,
    "nvidia/nemotron-3-super-120b-a12b": 262_144,
    "Qwen/Qwen3.8-27B": 262_144,
    "Qwen/Qwen3.5-397B-A17B": 262_144,
    "openbmb/MiniCPM-V-4_5": 32_000,
    "moonshotai/Kimi-K2.6": 262_144,
    "moonshotai/Kimi-K2.7-Code": 262_144,
    "nvidia/Nemotron-3-Ultra-550b-a55b": 1_048_576,
    "NousResearch/Hermes-4-405B": 131_072,
    "meta-models/muse-spark-open": 1_048_576,
    "deepseek-ai/DeepSeek-V4-Pro-0813": 1_048_576,
    "zai-org/GLM-5.3": 1_048_576,
    "zai-org/GLM-5.2": 1_048_576,
    "zai-org/GLM-5.1": 202_752,
    "deepseek-ai/DeepSeek-V4-Pro": 1_048_576,
    "moonshotai/Kimi-K3": 1_048_576,
    "google/gemma-3-27b-it": 110_000,
    "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": 262_144,
}


def context_window(model_id: str) -> int | None:
    """The model's context window in tokens, when the catalogue lists it."""
    return CONTEXT_WINDOWS.get(model_id)
