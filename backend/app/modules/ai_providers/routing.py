"""Local, deterministic selection for Fern's automatic OpenRouter setting."""

import re
from typing import Literal, NamedTuple

Effort = Literal["low", "medium", "high", "xhigh", "max"]


class Route(NamedTuple):
    model: str
    effort: Effort


CHAT = Route("meta/muse-ember-1.1", "max")
VISION = Route("openai/gpt-6.1-terra", "high")
REASONING = Route(VISION.model, "xhigh")
# Explicit Terra picks and standalone photo readers use high. Only automatic
# routing can raise the effort to xhigh for a reasoning task.
DEFAULT_EFFORT = {r.model: r.effort for r in (CHAT, VISION)}

# Match intent, not message length or the mere presence of money or numbers.
_COMPLEX = re.compile(
    r"\b(?:multi[- ]step|scenario analysis|sensitivity analysis|trade[- ]?offs?|"
    r"step by step|different scenarios|multiple scenarios|what[- ]if scenarios)\b"
)
_FINANCE = re.compile(
    r"\b(?:budget|spending|expenses?|savings?|investments?|loans?|debts?|mortgage|"
    r"cash ?flow|income|finances?|financial|payoff|credit card|gastos|utang|ipon|sahod)\b"
)
_ANALYSIS = re.compile(
    r"\b(?:analy[sz]e|analysis|forecast|project(?:ion)?|optimi[sz]e|compare|"
    r"afford|breakdown|strategy|plan|pay off|why|bakit|suriin|ihambing|magkano ang kaya)\b"
)
_PLAN = re.compile(
    r"\b(?:plan(?:ning)?|coach(?:ing)?|recommend|suggest|improve|goals?|"
    r"routine|schedule|training program|should i|how (?:can|do) i|paano|plano)\b"
)
_FOOD = re.compile(
    r"\b(?:calories|kcal|macros?|nutrients?|nutrition(?:al)?|protein|carbs?|fiber|"
    r"food|meals?|breakfast|lunch|dinner|snack)\b"
)
_ESTIMATE = re.compile(
    r"\b(?:estimate|calculate|count|breakdown|how (?:much|many)|ilan|analy[sz]e|analysis)\b"
)
_RECEIPT = re.compile(r"\b(?:receipts?|resibo)\b")


def select(text: str, *, advisor: bool = False, media: bool = False) -> Route:
    q = " ".join(text.casefold().split())
    analysis = bool(_ANALYSIS.search(q))
    if (
        advisor
        or _PLAN.search(q)
        or _COMPLEX.search(q)
        or (analysis and _FINANCE.search(q))
        or (
            analysis
            and re.search(r"\b(?:and then|then calculate|then compare|then build)\b", q)
        )
    ):
        return REASONING
    if media or _RECEIPT.search(q) or (_FOOD.search(q) and _ESTIMATE.search(q)):
        return VISION
    return CHAT
