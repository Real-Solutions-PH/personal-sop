"""Local, deterministic selection for Fern's automatic OpenRouter setting."""

import re
from typing import Literal, NamedTuple

Effort = Literal["low", "medium", "high", "max"]


class Route(NamedTuple):
    model: str
    effort: Effort


LOG = Route("meta/muse-ember-1.1", "max")
CHAT = Route("openai/gpt-6.2-sol", "medium")
PLAN = Route(CHAT.model, "high")
FINANCE = Route("anthropic/claude-opus-5.6", "low")
COMPLEX = Route(FINANCE.model, "high")
DEFAULT_EFFORT = {r.model: r.effort for r in (LOG, CHAT, FINANCE)}

# Match intent, not message length or the mere presence of money or numbers.
_COMPLEX = re.compile(
    r"\b(?:multi[- ]step|scenario analysis|sensitivity analysis|trade[- ]?offs?|"
    r"step by step|different scenarios|multiple scenarios|what[- ]if scenarios)\b"
)
_FINANCE = re.compile(
    r"\b(?:budget|spending|expenses?|savings?|investments?|loans?|debts?|mortgage|"
    r"cash ?flow|income|finances?|payoff|credit card|gastos|utang|ipon|sahod)\b"
)
_ANALYSIS = re.compile(
    r"\b(?:analy[sz]e|analysis|forecast|project(?:ion)?|optimi[sz]e|compare|"
    r"afford|strategy|plan|pay off|why|bakit|suriin|ihambing|magkano ang kaya)\b"
)
_PLAN = re.compile(
    r"\b(?:plan(?:ning)?|coach(?:ing)?|recommend|suggest|improve|goals?|"
    r"routine|schedule|training program|should i|how (?:can|do) i|paano|plano)\b"
)
_LOG = re.compile(
    r"^(?:(?:please |i |pa-?|i-)?(?:log|record|track|add|ate|drank|spent|paid|"
    r"bought|weighed|ran|walked|slept|kumain|uminom|gumastos|nagbayad|bumili)\b|"
    r"(?:breakfast|lunch|dinner|snack|weight|water|steps|expense|gastos)\s*[:\d₱]|"
    r"(?:₱|php\s*)\d|\d+(?:\.\d+)?\s*(?:kg|km|steps|ml|kcal|pesos)\b)"
)


def select(text: str, *, advisor: bool = False, media: bool = False) -> Route:
    q = " ".join(text.casefold().split())
    analysis = bool(_ANALYSIS.search(q))
    if _COMPLEX.search(q) or (
        analysis
        and re.search(r"\b(?:and then|then calculate|then compare|then build)\b", q)
    ):
        return COMPLEX
    if advisor or (analysis and _FINANCE.search(q)):
        return FINANCE
    if _PLAN.search(q):
        return PLAN
    if not media and len(q) <= 180 and "?" not in q and not analysis and _LOG.match(q):
        return LOG
    return CHAT
