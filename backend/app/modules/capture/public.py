"""Cross-module contract of the capture module (implemented by capture).

None of these commit unless the docstring says so: the calling use case does.
"""

import re
import time
import uuid
from collections.abc import Callable, Iterable
from datetime import date, timedelta
from typing import Any, Literal

from fastapi import HTTPException
from langchain_core.messages import BaseMessage
from langchain_core.tools import BaseTool
from sqlmodel import col

from app.core.config import settings
from app.modules.ai_providers.public import ResolvedModel
from app.modules.capture import (
    agent,
    engine,
    journal,
    module_off,
    photo_read,
    ports,
    rules,
    seams,
)
from app.modules.capture import cards as C
from app.modules.capture.models import AISettings, Capture, JournalEntry, RecordCard
from app.modules.capture.schema import CaptureIn
from app.shared import owned_repo
from app.shared.context import Ctx
from app.shared.currency import money

SeamError = seams.SeamError
LoopHooks = agent.LoopHooks
ChatRun = agent.Run
sse = engine.sse
stream_work = engine.stream_work
CHAT_TEXT_CHARS = 4000


def add_journal_entry(
    ctx: Ctx,
    *,
    body: str,
    source: Literal["voice", "text", "wrapup"] = "text",
    day: date | None = None,
    mood: int | None = None,
    tags: list[str] | None = None,
    area: str | None = None,
    entry_id: uuid.UUID | None = None,
) -> JournalEntry:
    """A private journal entry (replay-safe on ``entry_id``). Flushes."""
    return journal.add_entry(
        ctx,
        body=body,
        source=source,
        day=day,
        mood=mood,
        tags=tags,
        area=area,
        entry_id=entry_id,
    )


def submit_capture(
    ctx: Ctx,
    *,
    client_uuid: uuid.UUID,
    text: str,
    source: Literal[
        "text", "voice", "photo", "file", "quick_add", "connector"
    ] = "text",
    emit: Callable[[str, dict[str, Any]], None] | None = None,
) -> Capture:
    """Record (idempotently on ``client_uuid``) and process a text capture;
    used by the companion when a message is a log rather than a question. A replay
    returns the capture already made. COMMITS (it is a whole use case: the
    capture pipeline commits its own savepoints). A budget refusal keeps the
    capture as ``failed`` and raises the 402/403."""
    out = engine.submit_and_keep(
        ctx, CaptureIn(client_uuid=client_uuid, text=text, source=source)
    )
    if not out.created:
        return out.capture
    return engine.process(ctx, out.capture, emit or engine._noop)


def ask_json(
    ctx: Ctx, resolved: ResolvedModel, schema: Any, *, system: str, text: str
) -> Any:
    """One metered model call that must answer JSON matching ``schema``
    (a pydantic model). ``SeamError`` on a provider failure or bad output."""
    return seams.ask_json(ctx, resolved, schema, system=system, text=text)


def ask_text(ctx: Ctx, resolved: ResolvedModel, *, system: str, text: str) -> str:
    """One metered model call answering plain text. ``SeamError`` on a
    provider failure."""
    return seams.ask_text(ctx, resolved, system=system, text=text, images=[])


def describe_photos(
    ctx: Ctx, media_ids: list[uuid.UUID], said: str, *, careful: bool = False
) -> tuple[str, list[uuid.UUID]]:
    """What the attached photos show, as text for the chat agent, and the
    ids of the photos that were read. Never raises for a model failure: the
    text says the photos could not be read."""
    from app.modules.ai_providers import public as ai
    from app.modules.media import public as media

    n = len(media_ids)
    label = f"{n} photo{'' if n == 1 else 's'}"
    if not journal.settings_row(ctx).send_photos:
        return (f"[{label} attached; photo reading is off in AI settings]", [])
    readers = ai.vision_readers(ctx)
    if not readers:
        return (f"[{label} attached; no model that can read photos is set up]", [])
    images: list[tuple[bytes, str]] = []
    read: list[uuid.UUID] = []
    for mid in media_ids:
        # A photo still uploading (or gone) is left out with a note instead
        # of failing the whole reply.
        try:
            m = media.require_ready(ctx, mid, kinds=("image",))
            data = media.read_bytes(m, max_bytes=seams.IMAGE_MAX_BYTES)
        except HTTPException:
            continue
        images.append(photo_read.prepare(data, m.mime))
        read.append(mid)
    if not images:
        return (f"[{label} attached; they could not be opened just now]", [])
    said_text = f"The message with them says: {said or '(no text)'}"
    system = photo_read.READER + (photo_read.CAREFUL if careful else "")
    per_photo = _read_photos(ctx, readers, images, said_text, system)
    merged = photo_read.merge(per_photo)
    if merged:
        return (photo_read.render(merged, label), read)
    # Readers that answered in words instead of the JSON asked for: every
    # photo's words, by photo (taking only the first answer dropped every
    # photo after it from a message with several).
    by_photo = [next((a for a in answers if a), None) for answers in per_photo]
    if any(by_photo):
        if len(by_photo) == 1:
            words = str(by_photo[0])
        else:
            words = "\n".join(
                f"Photo {i + 1}: {a}" for i, a in enumerate(by_photo) if a
            )
        return (f"[{label} attached. What they show:\n{words}]", read)
    return (f"[{label} attached; they could not be read just now]", read)


def _read_photos(
    ctx: Ctx,
    readers: list[ResolvedModel],
    images: list[tuple[bytes, str]],
    said_text: str,
    system: str,
) -> list[list[str | None]]:
    """Every photo's answers, readers in order of preference.

    Measured on real labels (the reason for several readers): one model
    misreads a label digit now and then, and two that agree are right. But
    every photo used to wait for all three readers, the slowest (and
    dearest) included, up to the 30 s deadline, before Fern said a word.
    Now each photo goes to the first two readers at once, and:

    - a plate, a receipt or a screen uses the first reader's answer as soon
      as it is in (its numbers are estimates or plain text; no vote);
    - a label waits for the second reader too and votes;
    - only when those two disagree on a label number does the third reader
      look, carefully, as the tie-breaker.
    """
    n = len(images)
    calls = seams.Calls(system=system, workers=max(1, min(2 * n, 8)))
    deadline = time.monotonic() + settings.VISION_READ_DEADLINE_SECONDS

    def text(i: int) -> str:
        return f"{said_text}\nThis is photo {i + 1} of {n}."

    first = [calls.start(readers[0], text(i), [img]) for i, img in enumerate(images)]
    second = (
        [calls.start(readers[1], text(i), [img]) for i, img in enumerate(images)]
        if len(readers) > 1
        else []
    )
    try:
        calls.wait(first, deadline)
        out: list[list[str | None]] = []
        for i in range(n):
            a = calls.answer(ctx, first[i])
            got = photo_read.parse(a)
            kind = str(got[0].get("kind")) if got else None
            answers = [a]
            if second and kind in (None, "label"):
                # A label is voted on; a photo the first could not read is
                # read by the second.
                calls.wait([second[i]], deadline)
                answers.append(calls.answer(ctx, second[i]))
                if (
                    len(readers) > 2
                    and kind == "label"
                    and (photo_read.merge_photo(answers) or {}).get("unclear")
                ):
                    third = calls.start(readers[2], text(i), [images[i]])
                    calls.wait([third], deadline)
                    answers.append(calls.answer(ctx, third))
            out.append(answers if any(answers) else [None])
        return out
    finally:
        calls.close(ctx)


def cards_in_states(ctx: Ctx, card_ids: list[str], states: tuple[str, ...]) -> int:
    """How many of the person's cards ``card_ids`` are in one of ``states``
    (Fern's feedback counts a discarded or undone card against its reply)."""
    ids = []
    for c in card_ids:
        try:
            ids.append(uuid.UUID(c))
        except ValueError:
            continue
    if not ids:
        return 0
    return owned_repo.count_rows(
        ctx,
        RecordCard,
        col(RecordCard.id).in_(ids),
        col(RecordCard.state).in_(states),
    )


def speak_text(ctx: Ctx, text: str) -> bytes:
    """``text`` read aloud as MP3 by the server's voice; checks the spend
    cap first and meters the call. 503 ``speech_unavailable`` without a
    voice set up, 502 when the voice provider fails."""
    from app.modules.ai_providers import public as ai
    from app.shared.domain import domain_error

    voice = ai.speech_model()
    if voice is None:
        raise domain_error(503, "speech_unavailable", "Read aloud isn't set up yet")
    ai.check_budget(ctx)
    try:
        audio = seams.speak(voice, text)
    except seams.SeamError as exc:
        ai.record_usage(ctx, voice, input_tokens=0, output_tokens=0, ok=False)
        raise domain_error(502, exc.code, "Couldn't read that aloud") from None
    ai.record_usage(
        ctx,
        voice,
        input_tokens=len(text),
        output_tokens=0,
        cost_minor=ai.speech_minor(len(text)),
    )
    return audio


def detail_for_client(ctx: Ctx, client_uuid: uuid.UUID) -> dict[str, Any] | None:
    """The person's capture made for ``client_uuid``, as ``capture_detail``
    shows it, or None when there is none."""
    cap = owned_repo.find_one(ctx, Capture, col(Capture.client_uuid) == client_uuid)
    return capture_detail(ctx, cap.id) if cap is not None else None


def capture_detail(ctx: Ctx, capture_id: uuid.UUID) -> dict[str, Any]:
    from app.modules.capture.cards import require_capture

    return engine.detail(ctx, require_capture(ctx, capture_id)).model_dump(mode="json")


def preferred_model(ctx: Ctx) -> str | None:
    """The model this user picked for the server's own key, if any. Reads
    only: resolving a model never creates the settings row."""
    row = owned_repo.find_one(ctx, AISettings)
    return row.model if row is not None else None


def ai_settings(ctx: Ctx) -> dict[str, Any]:
    """The user's AI settings (``journal_in_qa``, ``finance_scope``, ...)."""
    row = journal.settings_row(ctx)
    return {
        "journal_in_qa": row.journal_in_qa,
        "finance_scope": row.finance_scope,
        "language": row.language,
        "ai_enabled": row.ai_enabled,
    }


def run_agent(
    ctx: Ctx,
    resolved: ResolvedModel,
    *,
    system: str,
    messages: list[BaseMessage],
    tools: list[BaseTool],
    on_text: Callable[[str], None],
    max_turns: int = agent.MAX_TURNS,
    max_tool_calls: int | None = None,
    hooks: agent.LoopHooks | None = None,
    think_first: bool = False,
    think_every: bool = False,
    deferred: list[BaseTool] | None = None,
    writes: frozenset[str] | None = None,
    final_note: str | None = None,
) -> str:
    """The metered model/tools LangGraph loop capture runs, for the other AI
    surfaces (the companion, the finance advisor). Raises :class:`SeamError` when the
    provider fails; nothing a provider said reaches the error."""
    return agent.run_loop(
        ctx,
        resolved,
        system=system,
        messages=messages,
        tools=tools,
        on_text=on_text,
        max_turns=max_turns,
        max_tool_calls=max_tool_calls,
        hooks=hooks,
        think_first=think_first,
        think_every=think_every,
        deferred=deferred,
        writes=writes,
        final_note=final_note,
    )


def chat_write_tools(
    ctx: Ctx,
    *,
    client_uuid: uuid.UUID,
    text: str,
    emit: Callable[[str, dict[str, Any]], None],
    said: str | None = None,
) -> tuple[list[BaseTool], agent.Run]:
    """Capture's writing tools for one chat turn (ADR-0015). Each write is a
    card on the turn's own capture (source ``chat``), tiered and undoable
    like any capture card. The capture is made on the first write and is
    replay-safe on ``client_uuid``; a turn that only answers makes none.
    ``said`` is the person's words the turn answers (``text`` and what they
    said just before); a task keeps a date only when they name one.
    Flushes only."""

    def open_cap() -> Capture:
        existing = owned_repo.find_one(
            ctx, Capture, col(Capture.client_uuid) == client_uuid, include_deleted=True
        )
        if existing is not None:
            return existing
        return owned_repo.insert(
            ctx,
            Capture,
            {
                "client_uuid": client_uuid,
                "at": ctx.now,
                "source": "chat",
                "text": text.strip()[:CHAT_TEXT_CHARS],
                "status": "processing",
                "started_at": ctx.now,
                "engine": "ai",
            },
        )

    run = agent.Run(
        ctx=ctx,
        cap=None,
        world=ports.build_world(ctx),
        emit=emit,
        journal_in_qa=journal.settings_row(ctx).journal_in_qa,
        open_cap=open_cap,
        said=text if said is None else said,
    )
    return agent.write_tools(run), run


def finish_chat_capture(ctx: Ctx, run: agent.Run, *, reply: str) -> uuid.UUID | None:
    """Settle the turn's capture status from its cards (``done``, or
    ``needs_input`` while a card waits for the user). Flushes; returns the
    capture id, or None when the turn wrote nothing."""
    cap = run.cap
    if cap is None:
        return None
    cap.status = rules.status_of(engine._views(ctx, cap))
    cap.reply_text = reply[:8000] or None
    ctx.session.add(cap)
    ctx.session.flush()
    return cap.id


def meter(
    ctx: Ctx, resolved: ResolvedModel, msg: BaseMessage | None, *, ok: bool = True
) -> None:
    seams.meter(ctx, resolved, msg, ok=ok)


def answer_question(ctx: Ctx, question: str) -> dict[str, Any]:
    """The deterministic answer card for a question about the user's data."""
    from app.modules.capture import qa

    return qa.answer(
        ctx, question, journal_in_qa=journal.settings_row(ctx).journal_in_qa
    )


# How far back "confirm it" in chat reaches: the cards a recent chat turn
# left waiting, never a week-old proposal the person has forgotten.
WAITING_HOURS = 36


def card_label(ctx: Ctx, card: RecordCard) -> str:
    """A few words naming what a card would record ("expense ₱62.40 · Lunch")."""
    p: dict[str, Any] = dict(card.payload or {})
    kind = str(p.get("kind") or card.kind)
    if kind in ("expense", "income", "transfer"):
        amt = money(int(p.get("amount_minor") or 0), ctx.currency)
        what = p.get("payee") or p.get("note")
        return f"{kind} {amt}{f' · {what}' if what else ''}"
    if kind == "task":
        titles = [str(t.get("title", "")) for t in p.get("tasks") or []]
        return "task: " + ", ".join(t for t in titles if t)
    if kind == "weighIn":
        fat, waist = p.get("body_fat_pct"), p.get("waist_cm")
        return (
            f"weigh-in {p.get('kg', '')} kg"
            f"{f', {fat}% body fat' if fat else ''}"
            f"{f', {waist} cm waist' if waist else ''}"
        )
    if kind == "meal":
        names = [str(i.get("name", "")) for i in (p.get("items") or [])[:2]]
        return "meal: " + ", ".join(n for n in names if n)
    setup = {
        "habitCreate": "habit",
        "accountCreate": "account",
        "budgetCreate": "budget",
        "categoryCreate": "category",
        "routineCreate": "routine",
        "templateCreate": "workout template",
        "listCreate": "list",
    }
    if kind in setup:
        return f"{setup[kind]}: {p.get('name', '')}"
    if kind == "accountBalance":
        return f"balance: {p.get('name', '')}"
    if kind == "routineUpdate":
        return f"routine changed: {p.get('name', '')}"
    if kind == "habitUpdate":
        return f"habit changed: {p.get('name', '')}"
    if kind in ("edit", "remove"):
        verb = "changed" if kind == "edit" else "removed"
        return f"{p.get('entity', '')} {verb}: {p.get('name', '')}"
    return kind.replace("_", " ")


def waiting_chat_cards(ctx: Ctx) -> list[RecordCard]:
    """Cards that recent chat turns left waiting for the person (proposed,
    or needing an answer), oldest first."""
    caps = owned_repo.list_rows(
        ctx,
        Capture,
        col(Capture.source) == "chat",
        col(Capture.at) >= ctx.now - timedelta(hours=WAITING_HOURS),
    )
    if not caps:
        return []
    return owned_repo.list_rows(
        ctx,
        RecordCard,
        col(RecordCard.capture_id).in_([c.id for c in caps]),
        col(RecordCard.state).in_(["proposed", "needs_input"]),
        order_by=[col(RecordCard.created_at), col(RecordCard.position)],
    )


MACROS = ("kcal", "protein", "carbs", "fat")
MEAL_NUTRIENTS = tuple(agent.MEAL_NUTRIENTS.values())


def waiting_meals(
    ctx: Ctx, day: date, *, skip: Iterable[str] = ()
) -> list[dict[str, Any]]:
    """Meals the chat logged for ``day`` that still wait for the person's
    OK, each with its label and totals (not in the records yet, so the
    day's totals leave them out). ``skip``: card ids already counted."""
    left_out = {str(s) for s in skip}
    out: list[dict[str, Any]] = []
    caps: dict[uuid.UUID, Capture | None] = {}
    for c in waiting_chat_cards(ctx):
        p = c.payload
        if p.get("kind") != "meal" or str(c.id) in left_out:
            continue
        if c.capture_id not in caps:
            caps[c.capture_id] = owned_repo.get(ctx, Capture, c.capture_id)
        cap = caps[c.capture_id]
        if cap is None:
            continue
        if ctx.clock.day_of(cap.at) + timedelta(days=c.day_offset or 0) != day:
            continue
        raw = p.get("items")
        items = [i for i in raw if isinstance(i, dict)] if isinstance(raw, list) else []
        meal: dict[str, Any] = {"card_id": str(c.id), "meal": p.get("label")}
        meal.update(agent.meal_nutrients(items))
        out.append(meal)
    return out


def card_states(ctx: Ctx, ids: list[str]) -> dict[str, str]:
    """The current state of each of the person's cards, by id, in one read.
    An id that is not a card of theirs (or not an id) is absent."""
    wanted: list[uuid.UUID] = []
    for i in ids:
        try:
            wanted.append(uuid.UUID(str(i)))
        except ValueError:
            continue
    if not wanted:
        return {}
    rows = owned_repo.list_rows(ctx, RecordCard, col(RecordCard.id).in_(wanted))
    return {str(r.id): str(r.state) for r in rows}


def off_module_notes(
    ctx: Ctx,
    ids: list[uuid.UUID],
    *,
    skip: Iterable[str] = (),
    quiet: Iterable[str] = (),
) -> list[dict[str, Any]]:
    """Fern's ``module_off`` blocks for the cards ``ids``: one per module
    switched off that a live card landed in (see ``module_off``). ``skip``:
    modules already offered back in this reply; ``quiet``: modules the
    person turned down ("Not for me"), whose note no longer asks."""
    left, hush = set(skip), set(quiet)
    out: list[dict[str, Any]] = []
    for m in module_off.off_written(ctx, card_kinds(ctx, ids)):
        if m in left:
            continue
        note: dict[str, Any] = {
            "t": "module_off",
            "module": m,
            "text": module_off.line(m, ask=m not in hush),
        }
        if m in hush:
            note["ask"] = False
        out.append(note)
    return out


def written_parts(ctx: Ctx, ids: list[uuid.UUID]) -> list[str]:
    """The modules (and the Journal) the live cards ``ids`` landed in,
    once each, in order, whatever their switches."""
    parts = (module_off.part_of(k, t) for k, t in card_kinds(ctx, ids))
    return list(dict.fromkeys(p for p in parts if p is not None))


def card_kinds(ctx: Ctx, ids: list[uuid.UUID]) -> list[tuple[str, str]]:
    """Each live card's kind and target (undone and discarded ones left
    out), in the order of ``ids``."""
    if not ids:
        return []
    rows = {
        r.id: r
        for r in owned_repo.list_rows(ctx, RecordCard, col(RecordCard.id).in_(ids))
    }
    return [
        (str(rows[i].kind), str(rows[i].target))
        for i in ids
        if i in rows and rows[i].state not in ("undone", "discarded")
    ]


def settle_waiting(
    ctx: Ctx,
    *,
    action: Literal["confirm", "discard"],
    keep_capture: uuid.UUID | None = None,
    matching: str | None = None,
) -> dict[str, Any]:
    """Confirm or discard what recent chat turns left waiting (Fern's
    ``confirm_pending`` / ``discard_pending``). A card the module refuses
    stays waiting and is reported with the reason (an expense with no
    account says so). Cards on ``keep_capture`` (the asking turn's own) are
    left alone: they have their own Confirm and Discard. ``matching`` (words
    naming an entry) narrows it to the entries whose label holds one of
    them. Flushes only."""
    words = {w for w in re.findall(r"\w+", (matching or "").lower()) if len(w) > 2}
    done: list[str] = []
    refused: list[dict[str, str]] = []
    for card in waiting_chat_cards(ctx):
        if keep_capture is not None and card.capture_id == keep_capture:
            continue
        label = card_label(ctx, card)
        if words and not words & set(re.findall(r"\w+", label.lower())):
            continue
        if action == "discard":
            C.discard_row(ctx, card)
            done.append(label)
            continue
        if card.state == "needs_input":
            q = (card.ask or {}).get("question")
            refused.append({"what": label, "why": str(q or "needs a detail first")})
            continue
        cap = C.require_capture(ctx, card.capture_id)
        why = C.try_save(ctx, card, cap, actor="user")
        C.refresh_status(ctx, cap)
        if why is None:
            done.append(label)
        else:
            refused.append({"what": label, "why": why.message})
    key = "confirmed" if action == "confirm" else "discarded"
    return {
        key: done,
        "not_saved": refused,
        "nothing_waiting": not done and not refused,
    }
