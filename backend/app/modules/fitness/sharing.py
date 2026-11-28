"""Sharing a workout template or the weekly routine with someone else.

What sharing gives is a COPY, made when the other person accepts: each
person logs their own workouts and keeps their own progression.

- A template becomes the recipient's own template (its exercises, set
  counts and timed goals; rep ranges come with the exercises; nothing from
  the sharer's workout history), its name kept and de-duplicated with
  "(2)", credited ``shared_from`` the sharer's name. A built-in template is
  already everyone's: accepting it copies nothing and points at it.
- A routine copies every template its days use (one copy each, however
  many days use it) and returns the seven days mapped to the copies. The
  week itself lives on the phone, so the app applies it: "Replace my week"
  sets it, "Add the workouts only" keeps the recipient's week.
- Exercises: a built-in one stays the same built-in one. The sharer's own
  becomes the recipient's own, reusing one the recipient already sees under
  the same name (``catalog.exercise_key``) and load type rather than adding
  a duplicate.

Two ways to hand it over, one row shape (``FitnessShare``):
- Straight to a friend (``social.connected``: either follows the other):
  one row per recipient, an Activity notification, accepted or declined
  once. Only that recipient can see it; anyone else gets 404
  ``share_not_found``.
- An invite link (``app.modules.invites``, kinds ``fitness_template`` and
  ``fitness_routine``): ``invite.object_id`` is the sharer's link package,
  a row with no recipient (one per template, one routine per sharer).
"""

import uuid
from typing import Any

from sqlmodel import col, select

from app.modules.dashboard import public as dashboard
from app.modules.fitness import catalog, repo, services
from app.modules.fitness.models import (
    Exercise,
    FitnessShare,
    TemplateItem,
    WorkoutTemplate,
)
from app.modules.iam.users.models import User
from app.modules.invites import registry as invites
from app.modules.invites.models import Invite
from app.modules.invites.schema import (
    InviteAccepted,
    InvitePerson,
    InvitePreview,
    InviteSection,
    InviteState,
    InviteSubject,
)
from app.modules.social import public as social
from app.shared import owned_repo
from app.shared.context import Ctx, make_ctx
from app.shared.domain import conflict, domain_error, invalid, not_found

TEMPLATE_KIND = "fitness_template"
ROUTINE_KIND = "fitness_routine"
INVITE_KINDS = {"template": TEMPLATE_KIND, "routine": ROUTINE_KIND}
DAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
TEMPLATES_HREF = "/fitness/templates"
ROUTINE_HREF = "/fitness/routine"
# People one send may reach (the same bound a joint account has).
MAX_RECIPIENTS = 20


def forbidden(code: str, message: str) -> Exception:
    return domain_error(403, code, message)


def href(share_id: uuid.UUID) -> str:
    """The accept screen of a share sent straight to someone."""
    return f"/fitness/shared/{share_id}"


def _name(ctx: Ctx, user_id: uuid.UUID) -> str:
    b = social.briefs(ctx, [user_id]).get(user_id)
    return (b.name if b else "") or "Someone"


def _person(ctx: Ctx, user_id: uuid.UUID) -> InvitePerson:
    b = social.briefs(ctx, [user_id]).get(user_id)
    if b is None:
        return InvitePerson(id=user_id, name="Someone")
    return InvitePerson(
        id=user_id,
        name=b.name or "Someone",
        handle=b.handle,
        photo_media_id=b.photo_media_id,
    )


def _sharer_ctx(ctx: Ctx, share: FitnessShare) -> Ctx:
    """The sharer's view of the catalog (their own rows and the built-in
    ones), to read what they shared. Same session, read only."""
    if share.owner_id == ctx.user_id:
        return ctx
    user = ctx.session.get(User, share.owner_id)
    if user is None:
        raise not_found("share")
    return make_ctx(ctx.session, user, now=ctx.now)


# ---------------------------------------------------------------- what is shared


def _template(ctx: Ctx, template_id: uuid.UUID) -> WorkoutTemplate:
    """A template ``ctx`` sees (its own or a built-in one); 404 otherwise."""
    return owned_repo.require(ctx, WorkoutTemplate, template_id, what="template")


def _clean_week(ctx: Ctx, week: list[uuid.UUID | None] | None) -> list[str | None]:
    if week is None or len(week) != 7:
        raise invalid("routine_week_required", "A week has seven days")
    for tid in week:
        if tid is not None:
            _template(ctx, tid)
    if all(tid is None for tid in week):
        raise invalid("routine_empty", "Pick a workout for at least one day first")
    return [str(tid) if tid is not None else None for tid in week]


def _what(
    ctx: Ctx,
    kind: str,
    template_id: uuid.UUID | None,
    week: list[uuid.UUID | None] | None,
) -> tuple[uuid.UUID | None, list[str | None] | None]:
    if kind == "template":
        if template_id is None:
            raise invalid("template_required", "Pick a template to share")
        return _template(ctx, template_id).id, None
    if kind == "routine":
        return None, _clean_week(ctx, week)
    raise invalid("share_kind_unknown", "That can't be shared")


def package(
    ctx: Ctx,
    *,
    kind: str,
    template_id: uuid.UUID | None = None,
    week: list[uuid.UUID | None] | None = None,
) -> FitnessShare:
    """The sharer's link package for this template, or for their routine
    (its week replaced by ``week``): what their invite links point at."""
    tid, days = _what(ctx, kind, template_id, week)
    q = select(FitnessShare).where(
        FitnessShare.owner_id == ctx.user_id,
        FitnessShare.tenant_id == ctx.tenant_id,
        FitnessShare.kind == kind,
        col(FitnessShare.recipient_id).is_(None),
        col(FitnessShare.deleted_at).is_(None),
    )
    if tid is not None:
        q = q.where(FitnessShare.template_id == tid)
    row = ctx.session.exec(q.with_for_update()).first()
    if row is None:
        row = FitnessShare(
            **ctx.owned(),
            kind=kind,
            template_id=tid,
            week=days,
            created_at=ctx.now,
            updated_at=ctx.now,
        )
    elif days is not None:
        row.week = days
        row.updated_at = ctx.now
    ctx.session.add(row)
    ctx.commit()
    return row


def _friends(ctx: Ctx, ids: list[uuid.UUID]) -> list[uuid.UUID]:
    """Who a share may go to straight: real, not me, connected to me."""
    out = list(dict.fromkeys(ids))
    if not out or len(out) > MAX_RECIPIENTS:
        raise invalid("recipients_required", "Pick who to share with")
    for uid in out:
        if uid == ctx.user_id:
            raise invalid("self_member", "That's you")
        social.person(ctx, uid)
        if not social.connected(ctx, ctx.user_id, uid):
            raise forbidden(
                "not_connected", "Follow them (or have them follow you) first"
            )
    return out


def _title(ctx: Ctx, share: FitnessShare) -> str:
    sctx = _sharer_ctx(ctx, share)
    if share.kind == "template":
        assert share.template_id is not None
        t = owned_repo.get(sctx, WorkoutTemplate, share.template_id)
        if t is None:
            raise not_found("share")
        return t.name
    return f"{_name(ctx, share.owner_id)}'s week"


def send(
    ctx: Ctx,
    *,
    kind: str,
    member_ids: list[uuid.UUID],
    template_id: uuid.UUID | None = None,
    week: list[uuid.UUID | None] | None = None,
) -> int:
    """Send it straight to friends, each to accept or decline. A friend who
    still has the same template (or a routine) waiting is not sent a second
    one; a waiting routine takes the new week. Returns how many were new."""
    tid, days = _what(ctx, kind, template_id, week)
    ids = _friends(ctx, member_ids)
    waiting = {
        s.recipient_id: s
        for s in ctx.session.exec(
            select(FitnessShare).where(
                FitnessShare.owner_id == ctx.user_id,
                FitnessShare.tenant_id == ctx.tenant_id,
                FitnessShare.kind == kind,
                FitnessShare.status == "pending",
                col(FitnessShare.recipient_id).in_(ids),
                col(FitnessShare.deleted_at).is_(None),
                *([FitnessShare.template_id == tid] if tid is not None else []),
            )
        ).all()
    }
    who = _name(ctx, ctx.user_id)
    new = 0
    for uid in ids:
        held = waiting.get(uid)
        if held is not None:
            if days is not None:
                held.week = days
                held.updated_at = ctx.now
                ctx.session.add(held)
            continue
        row = FitnessShare(
            **ctx.owned(),
            kind=kind,
            template_id=tid,
            week=days,
            recipient_id=uid,
            created_at=ctx.now,
            updated_at=ctx.now,
        )
        ctx.session.add(row)
        ctx.session.flush()
        title = _title(ctx, row)
        dashboard.notify(
            ctx,
            kind="social",
            title=(
                f"{who} shared a workout with you: {title}"
                if kind == "template"
                else f"{who} shared their weekly routine with you"
            ),
            body="Open it to see what's in it and add it to yours",
            href=href(row.id),
            dedupe_key=f"fitness_share:{row.id}",
            push=True,
            recipient_id=uid,
        )
        new += 1
    ctx.commit()
    return new


# ---------------------------------------------------------------- the preview


def _exercise_line(ex: Exercise | None, item: TemplateItem) -> str:
    name = ex.name if ex is not None else "Exercise"
    if ex is not None and ex.load_type == "time":
        if item.target_sec:
            mins = max(1, round(item.target_sec / 60))
            return f"{name} · {mins} min"
        return name
    sets = f"{item.sets} set{'' if item.sets == 1 else 's'}"
    if ex is None:
        return f"{name} · {sets}"
    reps = (
        f"{ex.rep_min} reps"
        if ex.rep_min == ex.rep_max
        else f"{ex.rep_min}–{ex.rep_max} reps"
    )
    return f"{name} · {sets} · {reps}"


def _exercise_lines(sctx: Ctx, t: WorkoutTemplate) -> list[str]:
    items = repo.template_items(sctx, t.id)
    exs = {e.id: e for e in ctx_exercises(sctx, [i.exercise_id for i in items])}
    return [_exercise_line(exs.get(i.exercise_id), i) for i in items]


def ctx_exercises(ctx: Ctx, ids: list[uuid.UUID]) -> list[Exercise]:
    if not ids:
        return []
    return list(
        ctx.session.exec(
            select(Exercise).where(
                col(Exercise.id).in_(ids), Exercise.tenant_id == ctx.tenant_id
            )
        ).all()
    )


def _week_templates(sctx: Ctx, week: list[str | None]) -> dict[str, WorkoutTemplate]:
    """The templates a shared week's days still point at (a template the
    sharer deleted since is left out: that day comes over as rest)."""
    out: dict[str, WorkoutTemplate] = {}
    for tid in dict.fromkeys(t for t in week if t is not None):
        t = owned_repo.get(sctx, WorkoutTemplate, uuid.UUID(tid))
        if t is not None:
            out[tid] = t
    return out


def _copies_line(tpls: list[WorkoutTemplate]) -> str:
    """What accepting a week adds: only the sharer's own workouts are
    copied; a built-in one is already everyone's."""
    own = sum(1 for t in tpls if not t.is_global)
    built = len(tpls) - own
    if not own:
        return "Its workouts are built in, so you already have them"
    line = (
        f"Its {own} workout{'' if own == 1 else 's'}"
        f" {'is' if own == 1 else 'are'} added to your Templates as your own"
    )
    if built:
        line += (
            f" ({built} built-in {'one' if built == 1 else 'ones'} you already have)"
        )
    return line


def subject(ctx: Ctx, share: FitnessShare) -> InviteSubject:
    """What the accept screen previews. 404 when what was shared is gone."""
    sctx = _sharer_ctx(ctx, share)
    who = _name(ctx, share.owner_id)
    if share.kind == "template":
        assert share.template_id is not None
        t = owned_repo.get(sctx, WorkoutTemplate, share.template_id)
        if t is None:
            raise not_found("share")
        points = (
            [
                "It's built in, so it's already in your Templates",
            ]
            if t.is_global
            else [
                "It's added to your Templates as your own: change it any way you like",
                f"You log your own workouts. {who}'s weights stay theirs",
            ]
        )
        return InviteSubject(
            title=t.name,
            label="Workout template",
            points=points,
            sections=[InviteSection(title="Exercises", lines=_exercise_lines(sctx, t))],
            href=TEMPLATES_HREF,
        )
    assert share.week is not None
    tpls = _week_templates(sctx, share.week)
    days = [
        f"{day} · {tpls[tid].name}"
        if tid is not None and tid in tpls
        else f"{day} · Rest"
        for day, tid in zip(DAYS, share.week, strict=True)
    ]
    sections = [InviteSection(title="The week", lines=days)]
    sections += [
        InviteSection(title=t.name, lines=_exercise_lines(sctx, t))
        for t in tpls.values()
    ]
    return InviteSubject(
        title=f"{who}'s week",
        label="Weekly routine",
        points=[
            _copies_line(list(tpls.values())),
            "You choose: replace your week with it, or add the workouts only",
            f"You log your own workouts. {who}'s weights stay theirs",
        ],
        sections=sections,
        href=ROUTINE_HREF,
    )


# ---------------------------------------------------------------- the copy


def _unique_name(taken: set[str], name: str) -> str:
    if name.lower() not in taken:
        return name
    n = 2
    while True:
        suffix = f" ({n})"
        candidate = f"{name[: 80 - len(suffix)]}{suffix}"
        if candidate.lower() not in taken:
            return candidate
        n += 1


class _Copier:
    """One accept's copies, so a template or exercise several slots share
    is copied once."""

    def __init__(self, ctx: Ctx, sctx: Ctx, credit: str) -> None:
        self.ctx = ctx
        self.sctx = sctx
        self.credit = credit[:80]
        self.exercises: dict[uuid.UUID, uuid.UUID | None] = {}
        self.templates: dict[uuid.UUID, uuid.UUID] = {}
        self.catalog = services.catalog_exercises(ctx)
        self.taken = {
            t.name.lower() for t in owned_repo.list_rows(ctx, WorkoutTemplate)
        }

    def exercise(self, ex_id: uuid.UUID) -> uuid.UUID | None:
        """The recipient's exercise for one of the sharer's slots; None when
        it is gone (the slot is dropped)."""
        if ex_id in self.exercises:
            return self.exercises[ex_id]
        ex = owned_repo.get(self.sctx, Exercise, ex_id, include_deleted=True)
        hops = 0
        while ex is not None and ex.merged_into_id is not None and hops < 5:
            ex = owned_repo.get(
                self.sctx, Exercise, ex.merged_into_id, include_deleted=True
            )
            hops += 1
        out: uuid.UUID | None
        if ex is None:
            out = None
        elif ex.is_global:
            out = ex.id
        else:
            key = catalog.exercise_key(ex.name)
            mine = next(
                (
                    e
                    for e in self.catalog
                    if e.load_type == ex.load_type
                    and key
                    and key
                    in {catalog.exercise_key(n) for n in [e.name, *(e.aliases or [])]}
                ),
                None,
            )
            if mine is None:
                mine, _ = owned_repo.upsert(
                    self.ctx,
                    Exercise,
                    uuid.uuid4(),
                    {
                        "name": ex.name,
                        "equipment": ex.equipment,
                        "muscle": ex.muscle,
                        "load_type": ex.load_type,
                        "rep_min": ex.rep_min,
                        "rep_max": ex.rep_max,
                        "increment": ex.increment,
                        "track": ex.track,
                    },
                )
                self.catalog.append(mine)
            out = mine.id
        self.exercises[ex_id] = out
        return out

    def template(self, t: WorkoutTemplate) -> uuid.UUID:
        if t.is_global:
            return t.id
        if t.id in self.templates:
            return self.templates[t.id]
        slots: list[tuple[uuid.UUID, int]] = []
        secs: list[int | None] = []
        for item in repo.template_items(self.sctx, t.id):
            ex = self.exercise(item.exercise_id)
            if ex is None:
                continue
            slots.append((ex, item.sets))
            secs.append(item.target_sec)
        name = _unique_name(self.taken, t.name)
        self.taken.add(name.lower())
        copy = services._put_template(
            self.ctx, uuid.uuid4(), name, slots, target_secs=secs
        )
        copy.shared_from = self.credit
        self.ctx.session.add(copy)
        self.templates[t.id] = copy.id
        return copy.id


def _copy(ctx: Ctx, share: FitnessShare) -> dict[str, Any]:
    """Give ``ctx`` their copy. Flushes only. Returns the templates made (or
    pointed at, for built-in ones) and, for a routine, its seven days mapped
    to them."""
    services.ensure_settings(ctx)
    sctx = _sharer_ctx(ctx, share)
    copier = _Copier(ctx, sctx, _name(ctx, share.owner_id))
    if share.kind == "template":
        assert share.template_id is not None
        t = owned_repo.get(sctx, WorkoutTemplate, share.template_id)
        if t is None:
            raise not_found("share")
        ctx.session.flush()
        return {"template_ids": [str(copier.template(t))], "week": None}
    assert share.week is not None
    tpls = _week_templates(sctx, share.week)
    mapped = {tid: str(copier.template(t)) for tid, t in tpls.items()}
    ctx.session.flush()
    return {
        "template_ids": list(dict.fromkeys(mapped.values())),
        "week": [mapped.get(tid) if tid is not None else None for tid in share.week],
    }


def _thank(ctx: Ctx, share: FitnessShare, title: str, via: str) -> None:
    dashboard.notify(
        ctx,
        kind="social",
        title=f"{_name(ctx, ctx.user_id)} added {title}",
        body=f"From your {via}. They log their own workouts with it",
        href=TEMPLATES_HREF if share.kind == "template" else ROUTINE_HREF,
        dedupe_key=f"fitness_share:{share.id}:added:{ctx.user_id}:{ctx.now.isoformat()}",
        push=False,
        recipient_id=share.owner_id,
    )


# ---------------------------------------------------------------- sent straight


def _received(ctx: Ctx, share_id: uuid.UUID, *, lock: bool = False) -> FitnessShare:
    q = select(FitnessShare).where(
        FitnessShare.id == share_id,
        FitnessShare.tenant_id == ctx.tenant_id,
        FitnessShare.recipient_id == ctx.user_id,
        col(FitnessShare.deleted_at).is_(None),
    )
    if lock:
        q = q.with_for_update()
    row = ctx.session.exec(q).first()
    if row is None:
        raise not_found("share")
    return row


_STATE: dict[str, InviteState] = {
    "pending": "open",
    "accepted": "member",
    "declined": "declined",
}


def preview(ctx: Ctx, *, share_id: uuid.UUID) -> InvitePreview:
    row = _received(ctx, share_id)
    state = _STATE[row.status]
    return InvitePreview(
        state=state,
        kind=INVITE_KINDS[row.kind],
        expires_at=None,
        inviter=_person(ctx, row.owner_id),
        subject=subject(ctx, row) if state != "declined" else None,
    )


def accept(ctx: Ctx, *, share_id: uuid.UUID) -> InviteAccepted:
    row = _received(ctx, share_id, lock=True)
    kind = INVITE_KINDS[row.kind]
    if row.status == "accepted":
        s = subject(ctx, row)
        ctx.commit()
        return InviteAccepted(kind=kind, object_id=row.id, href=s.href, joined=False)
    if row.status != "pending":
        raise conflict("already_answered", "You already answered this")
    s = subject(ctx, row)
    result = _copy(ctx, row)
    row.status = "accepted"
    row.responded_at = ctx.now
    row.updated_at = ctx.now
    ctx.session.add(row)
    _thank(ctx, row, s.title, "share")
    ctx.commit()
    return InviteAccepted(
        kind=kind, object_id=row.id, href=s.href, joined=True, result=result
    )


def decline(ctx: Ctx, *, share_id: uuid.UUID) -> str:
    row = _received(ctx, share_id, lock=True)
    if row.status == "declined":
        return "declined"
    if row.status != "pending":
        raise conflict("already_answered", "You already answered this")
    row.status = "declined"
    row.responded_at = ctx.now
    row.updated_at = ctx.now
    ctx.session.add(row)
    ctx.commit()
    return "declined"


# ---------------------------------------------------------------- invite links


def _package(ctx: Ctx, object_id: uuid.UUID, owner_id: uuid.UUID) -> FitnessShare:
    row = ctx.session.exec(
        select(FitnessShare).where(
            FitnessShare.id == object_id,
            FitnessShare.tenant_id == ctx.tenant_id,
            FitnessShare.owner_id == owner_id,
            col(FitnessShare.recipient_id).is_(None),
            col(FitnessShare.deleted_at).is_(None),
        )
    ).first()
    if row is None:
        raise not_found("share")
    return row


def _link_kind(kind: str) -> invites.InviteKind:
    share_kind = "template" if kind == TEMPLATE_KIND else "routine"

    def check(ctx: Ctx, object_id: uuid.UUID) -> None:
        row = _package(ctx, object_id, ctx.user_id)
        if row.kind != share_kind:
            raise not_found("share")
        if row.template_id is not None:
            _template(ctx, row.template_id)

    def describe(ctx: Ctx, inv: Invite) -> InviteSubject:
        return subject(ctx, _package(ctx, inv.object_id, inv.owner_id))

    def accept_link(ctx: Ctx, inv: Invite) -> dict[str, Any]:
        row = _package(ctx, inv.object_id, inv.owner_id)
        result = _copy(ctx, row)
        _thank(ctx, row, _title(ctx, row), "link")
        return result

    return invites.InviteKind(
        name=kind,
        check_inviter=check,
        describe=describe,
        # A copy is never "already in": each link gives a new copy once.
        is_member=lambda _ctx, _oid: False,
        accept=accept_link,
    )


for _k in (TEMPLATE_KIND, ROUTINE_KIND):
    invites.register(_link_kind(_k))
