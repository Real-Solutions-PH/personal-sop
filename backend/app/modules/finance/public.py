"""Cross-module contract of the finance module (implemented by finance).

Amounts are integer centavos. These functions only flush: the calling use
case (the capture or companion module) commits.
"""

import re
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any, Literal

from sqlalchemy import and_, case, func, or_
from sqlmodel import col, select

from app.modules.finance import advisor, fx, imports, repo, services
from app.modules.finance import calc as calc
from app.modules.finance import schema as S
from app.modules.finance.models import (
    Account,
    Budget,
    Category,
    FinRecord,
    PlannedItem,
    StatementImport,
)
from app.shared import owned_repo
from app.shared.context import Ctx

# ``calc`` is re-exported for read-only use: the deterministic Q&A computes
# over ``load_state`` with it.

RecordSource = Literal[
    "chat", "quick-add", "photo", "import", "planned", "manual", "adjustment"
]

# Free-text words people use for a category ("sweldo" is Tagalog for salary).
CATEGORY_WORDS: dict[str, tuple[str, ...]] = {
    "pet-food": ("pet food", "dog food", "cat food", "kibble"),
    "vet": ("vet", "veterinarian", "vet clinic"),
    "delivery": ("food delivery", "foodpanda", "grabfood"),
    "fuel": ("gasoline", "gasolina", "diesel", "fuel"),
    "parking": ("parking", "toll", "tolls"),
    "water-bill": ("water bill", "maynilad", "manila water"),
    "tuition": ("tuition", "school fees"),
    "dental": ("dentist", "dental"),
    "flights": ("flight", "airfare"),
    "lodging": ("hotel", "airbnb"),
    "dining": (
        "lunch",
        "dinner",
        "breakfast",
        "merienda",
        "jollibee",
        "mcdo",
        "resto",
        "food",
    ),
    "coffee": ("coffee", "kape", "starbucks", "latte"),
    "groceries": ("grocery", "groceries", "palengke", "market", "supermarket"),
    "grab": ("grab", "taxi", "angkas", "joyride"),
    "commute": ("jeep", "mrt", "lrt", "bus", "fare", "commute", "trike"),
    "electricity": ("meralco", "electric", "kuryente"),
    "internet": ("pldt", "wifi", "internet", "converge", "globe fiber"),
    "phone": ("load", "smart", "postpaid", "mobile plan"),
    "rent": ("rent", "upa"),
    "subs": ("netflix", "spotify", "icloud", "subscription", "youtube"),
    "shopping": ("shopee", "lazada", "shopping", "clothes"),
    "entertainment": ("movie", "cinema", "concert", "games"),
    "health": ("medicine", "gamot", "mercury", "doctor", "clinic", "pharmacy"),
    "personal": ("haircut", "barber", "salon", "spa"),
    "gifts": ("gift", "regalo", "padala"),
    "fees": ("fee", "charge"),
    "salary": ("salary", "sweldo", "payroll", "pay"),
    "freelance": ("freelance", "client", "side", "raket"),
    "interest": ("interest",),
    "other-in": ("refund", "cashback", "bonus"),
}


def seed_default_categories(ctx: Ctx) -> None:
    """Create the user's default categories (ids derived from the slug, as
    the device mints them) unless they exist already, live or deleted: a
    default the user deleted is not brought back. Called when sign-up
    completes, so the first ``/sync/pull`` already carries them; finance's
    own first-touch bootstrap seeds the same rows and skips existing ones."""
    repo.seed_categories(ctx)


def default_account(ctx: Ctx) -> Account | None:
    """Settings' default account, else the last used, else the first cash."""
    st = repo.settings_row(ctx)
    for aid in (st.default_account_id, st.last_account_id):
        if aid:
            acc = owned_repo.get(ctx, Account, aid)
            if acc is not None and not acc.archived:
                return acc
    live = owned_repo.list_rows(
        ctx,
        Account,
        col(Account.archived).is_(False),
        order_by=[col(Account.sort_order)],
    )
    return next((a for a in live if a.type == "cash"), live[0] if live else None)


def resolve_category(
    ctx: Ctx, hint: str, *, kind: Literal["expense", "income"] = "expense"
) -> Category | None:
    """Match a free-text hint ("grab", "food", "sweldo") to a category: an
    exact name, then a known word for a seeded category, then the category
    last used with a payee starting with the hint."""
    h = " ".join(hint.lower().split())
    if not h:
        return None
    repo.settings_row(ctx)
    cats = owned_repo.list_rows(
        ctx, Category, col(Category.kind) == kind, col(Category.archived).is_(False)
    )
    for c in cats:
        if c.name.lower() == h or (c.slug and c.slug == h):
            return c
    by_slug = {c.slug: c for c in cats if c.slug}
    for slug, words in CATEGORY_WORDS.items():
        if slug in by_slug and any(re.search(rf"\b{re.escape(w)}\b", h) for w in words):
            return by_slug[slug]
    for c in cats:
        if h in c.name.lower():
            return c
    s = repo.load_state(ctx)
    cid = calc.suggest_category(s, h)
    if cid:
        hit = next((c for c in cats if str(c.id) == cid), None)
        if hit is not None:
            return hit
    return None


def require_account(ctx: Ctx, account_id: uuid.UUID) -> Account:
    """The caller's own live account; 404 ``account_not_found``."""
    return owned_repo.require(ctx, Account, account_id, what="account")


def get_account(ctx: Ctx, account_id: uuid.UUID) -> Account | None:
    """The caller's own live account, or None."""
    return owned_repo.get(ctx, Account, account_id)


def _account_or_default(
    ctx: Ctx, account_id: uuid.UUID | None, *, for_income: bool
) -> uuid.UUID:
    return account_id or services.default_account_id(ctx, for_income=for_income)


@dataclass(frozen=True)
class Foreign:
    """An amount spent in another currency, and the rate it was converted
    at into the user's currency."""

    currency: str
    amount_minor: int
    rate: Decimal


def fx_rate(ctx: Ctx, base: str) -> Decimal:
    """The latest rate from ``base`` to the user's currency (422
    ``fx_unavailable`` when it can't be had)."""
    return services.fx_rate_for(ctx, base).rate


def convert(amount_minor: int, rate: Decimal) -> int:
    return fx.convert_minor(amount_minor, rate)


def _keep_foreign(ctx: Ctx, foreign: Foreign | None, rec: FinRecord) -> FinRecord:
    if foreign is not None:
        rec.orig_currency = foreign.currency
        rec.orig_amount_minor = foreign.amount_minor
        rec.fx_rate = foreign.rate
        ctx.session.add(rec)
        ctx.session.flush()
    return rec


def log_expense(
    ctx: Ctx,
    *,
    amount_minor: int,
    category_id: uuid.UUID | None = None,
    account_id: uuid.UUID | None = None,
    payee: str | None = None,
    note: str | None = None,
    source: RecordSource = "chat",
    at: datetime | None = None,
    receipt_media_id: uuid.UUID | None = None,
    record_id: uuid.UUID | None = None,
    pending: bool = False,
    foreign: "Foreign | None" = None,
) -> FinRecord:
    acct = _account_or_default(ctx, account_id, for_income=False)
    return _keep_foreign(
        ctx,
        foreign,
        services._add_record(
            ctx,
            record_id=record_id,
            type="expense",
            amount_minor=amount_minor,
            account_id=acct,
            category_id=category_id,
            at=at,
            payee=payee,
            note=note,
            source=source,
            status="pending" if pending else "cleared",
            receipt_media_id=receipt_media_id,
            **services.due_link(
                ctx,
                type="expense",
                amount_minor=amount_minor,
                account_id=acct,
                at=at,
                category_id=category_id,
                payee=payee,
                record_id=record_id,
            ),
        )[0],
    )


def log_income(
    ctx: Ctx,
    *,
    amount_minor: int,
    category_id: uuid.UUID | None = None,
    account_id: uuid.UUID | None = None,
    payee: str | None = None,
    source: RecordSource = "chat",
    at: datetime | None = None,
    record_id: uuid.UUID | None = None,
    is_refund: bool = False,
    note: str | None = None,
    foreign: "Foreign | None" = None,
) -> FinRecord:
    if category_id is None and not is_refund:
        other = repo.category_by_slug(ctx, "other-in")
        category_id = other.id if other else None
    acct = _account_or_default(ctx, account_id, for_income=True)
    return _keep_foreign(
        ctx,
        foreign,
        services._add_record(
            ctx,
            record_id=record_id,
            type="income",
            amount_minor=amount_minor,
            account_id=acct,
            category_id=category_id,
            at=at,
            payee=payee,
            note=note,
            source=source,
            is_refund=is_refund,
            **services.due_link(
                ctx,
                type="income",
                amount_minor=amount_minor,
                account_id=acct,
                at=at,
                category_id=category_id,
                payee=payee,
                is_refund=is_refund,
                record_id=record_id,
            ),
        )[0],
    )


def log_fee(
    ctx: Ctx,
    *,
    parent_id: uuid.UUID,
    amount_minor: int,
    label: str | None = None,
    record_id: uuid.UUID | None = None,
    logged_by: uuid.UUID | None = None,
) -> FinRecord:
    """A fee charged on top of an expense or a transfer (a transfer fee, a
    service charge): its own expense in the Fees category on the same
    account, linked to the record it was charged on. Flushes only."""
    return services.add_fee(
        ctx,
        parent=services._record(ctx, parent_id),
        amount_minor=amount_minor,
        label=label,
        record_id=record_id,
        logged_by=logged_by,
    )


def log_transfer(
    ctx: Ctx,
    *,
    amount_minor: int,
    from_account_id: uuid.UUID,
    to_account_id: uuid.UUID,
    fee_minor: int = 0,
    source: RecordSource = "chat",
    at: datetime | None = None,
    record_id: uuid.UUID | None = None,
    note: str | None = None,
) -> list[FinRecord]:
    """Returns the transfer and, when ``fee_minor`` > 0, its fee expense."""
    return services._add_record(
        ctx,
        record_id=record_id,
        type="transfer",
        amount_minor=amount_minor,
        account_id=from_account_id,
        to_account_id=to_account_id,
        at=at,
        note=note,
        source=source,
        fee_minor=fee_minor,
    )


def add_planned(
    ctx: Ctx,
    *,
    name: str,
    amount_minor: int,
    day: date,
    account_id: uuid.UUID | None = None,
    category_id: uuid.UUID | None = None,
    type: Literal["expense", "income"] = "expense",
    planned_id: uuid.UUID | None = None,
    repeat: Literal["once", "monthly"] = "once",
    every: int = 1,
) -> PlannedItem:
    """A planned item starting on ``day``: one-off, or every ``every`` months
    on that day of the month (chat: "netflix 549 every 5th" is monthly, as in
    the prototype's capture engine; "insurance every 3 months" has every=3)."""
    data = S.PlannedCreate(
        id=planned_id,
        name=name,
        type=type,
        amount_minor=amount_minor,
        account_id=_account_or_default(ctx, account_id, for_income=type == "income"),
        category_id=category_id,
        schedule=(
            S.MonthlySchedule(kind="monthly", day=day.day, every=every)
            if repeat == "monthly"
            else S.OnceSchedule(kind="once", date=day)
        ),
        start=day,
    )
    values = services._planned_values(data)
    p, _ = owned_repo.upsert(ctx, PlannedItem, data.id or uuid.uuid4(), values)
    services._check_planned(ctx, p)
    services._dirty(ctx, day)
    return p


def find_account(ctx: Ctx, hint: str) -> Account | None:
    """An account by name ("gcash", "bpi card", "cash")."""
    h = " ".join(hint.lower().split())
    if not h:
        return None
    live = owned_repo.list_rows(
        ctx,
        Account,
        col(Account.archived).is_(False),
        order_by=[col(Account.sort_order)],
    )
    for test in (
        lambda a: a.name.lower() == h,
        lambda a: a.name.lower().startswith(h),
        lambda a: h in a.name.lower(),
        lambda a: all(w in a.name.lower() for w in h.split()),
        lambda a: a.type == h
        or (h in ("card", "credit card", "cc") and a.type == "credit"),
    ):
        hit = next((a for a in live if test(a)), None)
        if hit is not None:
            return hit
    return None


def delete_records(ctx: Ctx, *, record_ids: list[uuid.UUID]) -> None:
    services._delete_records(ctx, record_ids)


def restore_records(ctx: Ctx, *, record_ids: list[uuid.UUID]) -> None:
    services._restore_records(ctx, record_ids)


def delete_planned(ctx: Ctx, *, planned_id: uuid.UUID) -> None:
    """Undo of ``add_planned`` from chat: tombstones the item, like the REST
    delete (paid records keep their link to the tombstone)."""
    owned_repo.soft_delete(ctx, services._planned(ctx, planned_id))


def spend_between(
    ctx: Ctx,
    first: date,
    last: date,
    category_ids: list[uuid.UUID] | None = None,
) -> int:
    """Total spend (expenses minus refunds, no transfers/adjustments) over
    the business days ``[first, last]``; with ``category_ids``, only in those
    categories and their sub-categories."""
    lo, hi = ctx.clock.window(first, last)
    signed = case(
        (col(FinRecord.type) == "expense", col(FinRecord.amount_minor)),
        else_=-col(FinRecord.amount_minor),
    )
    q = select(func.coalesce(func.sum(signed), 0)).where(
        col(FinRecord.owner_id) == ctx.user_id,
        col(FinRecord.tenant_id) == ctx.tenant_id,
        col(FinRecord.deleted_at).is_(None),
        col(FinRecord.is_adjustment).is_(False),
        or_(
            col(FinRecord.type) == "expense",
            and_(col(FinRecord.type) == "income", col(FinRecord.is_refund).is_(True)),
        ),
        col(FinRecord.at) >= lo,
        col(FinRecord.at) < hi,
    )
    if category_ids is not None:
        subs = select(Category.id).where(
            col(Category.owner_id) == ctx.user_id,
            col(Category.parent_id).in_(category_ids),
        )
        q = q.where(
            or_(
                col(FinRecord.category_id).in_(category_ids),
                col(FinRecord.category_id).in_(subs),
            )
        )
    return int(ctx.session.exec(q).one())


def advisor_answer(
    ctx: Ctx, text: str, *, scope: Literal["aggregates", "records"] = "aggregates"
) -> dict[str, Any]:
    """The deterministic advisor answer for a question (the companion's
    fallback when no model answers)."""
    st = repo.settings_row(ctx)
    s = repo.load_state(ctx, st)
    return advisor.answer(
        s,
        advisor.advisor_question(text),
        scope=scope,
        safety_floor_minor=st.safety_floor_minor,
    )


def list_accounts(ctx: Ctx) -> list[Account]:
    """Every account, archived included, in the user's order."""
    return owned_repo.list_rows(ctx, Account, order_by=[col(Account.sort_order)])


def frequent_payees(ctx: Ctx, *, limit: int = 30, days: int = 120) -> list[str]:
    """The payees the person paid most often lately (shops, cafés, people),
    most frequent first: words speech to text should expect."""
    since = ctx.now - timedelta(days=days)
    rows = ctx.session.exec(
        select(FinRecord.payee, func.count())
        .where(
            *owned_repo.scope(ctx, FinRecord),
            col(FinRecord.deleted_at).is_(None),
            col(FinRecord.payee).is_not(None),
            col(FinRecord.at) >= since,
        )
        .group_by(FinRecord.payee)
        .order_by(func.count().desc())
        .limit(limit)
    ).all()
    return [str(p) for p, _ in rows if p]


def list_categories(ctx: Ctx) -> list[Category]:
    """The non-archived categories (both kinds) in the user's order."""
    return owned_repo.list_rows(
        ctx,
        Category,
        col(Category.archived).is_(False),
        order_by=[col(Category.sort_order)],
    )


def main_category(ctx: Ctx, name: str) -> Category | None:
    """A live main (top-level) category whose name matches ``name``,
    ignoring case and spacing: where a new sub-category can go."""
    h = " ".join(name.lower().split())
    return next(
        (
            c
            for c in list_categories(ctx)
            if c.parent_id is None and " ".join(c.name.lower().split()) == h
        ),
        None,
    )


def create_category(
    ctx: Ctx,
    *,
    name: str,
    kind: Literal["expense", "income"],
    parent_id: uuid.UUID | None = None,
    icon: str = "🏷️",
    discretionary: bool = False,
    category_id: uuid.UUID | None = None,
) -> Category:
    """A new category, or a sub-category under ``parent_id`` (one level
    deep, same kind), as the Categories screen's add does. Flushes only."""
    repo.settings_row(ctx)
    cid = category_id or uuid.uuid4()
    services._check_parent(ctx, cid, kind, parent_id)
    cat, _ = owned_repo.upsert(
        ctx,
        Category,
        cid,
        {
            "name": name,
            "kind": kind,
            "parent_id": parent_id,
            "icon": icon,
            "discretionary": discretionary,
            "system": False,
        },
    )
    return cat


def delete_category(ctx: Ctx, *, category_id: uuid.UUID) -> None:
    """Undo of ``create_category`` from chat: refused once records use it.
    Its sub-categories become main ones. Flushes only."""
    services._delete_category(ctx, category_id, None)


def expense_category_counts(ctx: Ctx, *, since: datetime) -> dict[uuid.UUID, int]:
    """How many categorised, non-adjustment expenses each category had after
    ``since``. Keys are in order of each category's first expense in the
    window, so ties keep a stable order."""
    counts: dict[uuid.UUID, int] = {}
    for cid in ctx.session.exec(
        select(FinRecord.category_id)
        .where(
            FinRecord.owner_id == ctx.user_id,
            FinRecord.tenant_id == ctx.tenant_id,
            col(FinRecord.deleted_at).is_(None),
            FinRecord.type == "expense",
            col(FinRecord.is_adjustment).is_(False),
            col(FinRecord.category_id).is_not(None),
            col(FinRecord.at) > since,
        )
        .order_by(col(FinRecord.at))
    ).all():
        if cid is not None:
            counts[cid] = counts.get(cid, 0) + 1
    return counts


def find_duplicate_expense(
    ctx: Ctx, *, amount_minor: int, at: datetime
) -> tuple[datetime, str | None] | None:
    """The earliest live expense of exactly ``amount_minor`` strictly within
    a day either side of ``at``: its time and payee."""
    row = ctx.session.exec(
        select(FinRecord.at, FinRecord.payee)
        .where(
            FinRecord.owner_id == ctx.user_id,
            FinRecord.tenant_id == ctx.tenant_id,
            col(FinRecord.deleted_at).is_(None),
            FinRecord.type == "expense",
            FinRecord.amount_minor == amount_minor,
            col(FinRecord.at) > at - timedelta(days=1),
            col(FinRecord.at) < at + timedelta(days=1),
        )
        .order_by(col(FinRecord.at))
        .limit(1)
    ).first()
    return (row[0], row[1]) if row else None


def budget_left(ctx: Ctx, *, category_id: str) -> tuple[str, int] | None:
    """This month's first non-archived budget covering ``category_id`` (or
    its parent): its name and what is left in centavos (negative when
    over). None when no budget covers it."""
    s = repo.load_state(ctx)
    cats = calc.cat_map(s)
    parent = cats[category_id].parent_id if category_id in cats else None
    b = next(
        (
            x
            for x in s.budgets
            if not x.archived
            and x.category_ids
            and (category_id in x.category_ids or (parent and parent in x.category_ids))
        ),
        None,
    )
    if b is None:
        return None
    v = calc.budget_view(s, b)
    return b.name, v.limit - v.spent


def load_state(ctx: Ctx) -> calc.State:
    """The user's whole finance state: the input to every ``calc``
    calculation."""
    return repo.load_state(ctx)


def start_statement_import(
    ctx: Ctx,
    *,
    account_id: uuid.UUID,
    file_name: str,
    file_type: str,
    media_id: uuid.UUID | None,
    import_id: uuid.UUID,
    rows: list[dict[str, Any]] | None = None,
) -> uuid.UUID:
    """Start a statement import for review, with the rows already read from
    it when given. Replay-safe: an existing ``import_id`` is returned as
    is. Flushes only, like every function here."""
    was = ctx.in_batch
    ctx.in_batch = True  # the import use cases end in ctx.commit()
    try:
        existing = owned_repo.get(ctx, StatementImport, import_id)
        if existing is not None:
            return existing.id
        imp = imports.start_import(
            ctx,
            data=S.ImportStart.model_validate(
                {
                    "id": import_id,
                    "account_id": account_id,
                    "file_name": file_name[:255] or "statement",
                    "file_type": file_type,
                    "file_media_id": media_id,
                }
            ),
        )
        if rows:
            imports.ingest_rows(
                ctx,
                import_id=imp.id,
                data=S.ExtractedIn.model_validate({"rows": rows}),
            )
        return imp.id
    finally:
        ctx.in_batch = was


def create_account(
    ctx: Ctx,
    *,
    name: str,
    type: S.AccountType,
    opening_minor: int = 0,
    limit_minor: int | None = None,
    account_id: uuid.UUID | None = None,
    color: str | None = None,
) -> Account:
    """A new account opening today (the first one becomes the default), as
    the Accounts screen's add does. ``color`` is a bare account colour token
    ("blue"), the form the app stores; left out, the server default."""
    return services._add_account(
        ctx,
        data=S.AccountCreate(
            id=account_id,
            name=name,
            type=type,
            opening_minor=opening_minor,
            limit_minor=limit_minor,
            color=color,
        ),
    )


def delete_account(ctx: Ctx, *, account_id: uuid.UUID) -> None:
    """Undo of ``create_account`` from chat: refused (409) once the account
    has records. Settings stop pointing at it."""
    services._delete_account(ctx, account_id)
    st = repo.settings_row(ctx)
    if account_id in (st.default_account_id, st.last_account_id):
        if st.default_account_id == account_id:
            st.default_account_id = None
        if st.last_account_id == account_id:
            st.last_account_id = None
        ctx.session.add(st)


def account_has_records(ctx: Ctx, *, account_id: uuid.UUID) -> bool:
    return bool(
        owned_repo.count_rows(
            ctx,
            FinRecord,
            or_(
                col(FinRecord.account_id) == account_id,
                col(FinRecord.to_account_id) == account_id,
            ),
        )
    )


def account_balance(ctx: Ctx, *, account_id: uuid.UUID) -> int:
    """What an account holds today, in minor units, as its screen shows it."""
    acc = services._account(ctx, account_id)
    return calc.balance_of(repo.load_state(ctx), repo.acct_of(acc))


def set_balance(
    ctx: Ctx,
    *,
    account_id: uuid.UUID,
    balance_minor: int,
    record_id: uuid.UUID | None = None,
) -> tuple[Literal["opening", "adjusted", "unchanged"], uuid.UUID | None]:
    """Make an existing account show ``balance_minor`` today, from chat.

    An account with no records yet gets it as its opening balance (what the
    person means by "the initial balance"); one with records gets an
    adjustment record for the difference, as the Accounts screen's
    "Update balance" does, so its history stays true. Returns which, and the
    adjustment's id. Flushes only."""
    acc = services._account(ctx, account_id)
    if not account_has_records(ctx, account_id=acc.id):
        if acc.opening_minor == balance_minor:
            return "unchanged", None
        acc.opening_minor = balance_minor
        ctx.session.add(acc)
        ctx.session.flush()
        services._dirty(ctx, ctx.today)
        return "opening", None
    rec = services._adjust(ctx, acc.id, balance_minor, None, record_id)
    return ("adjusted", rec.id) if rec is not None else ("unchanged", None)


def restore_opening(ctx: Ctx, *, account_id: uuid.UUID, opening_minor: int) -> None:
    """Undo of ``set_balance``'s opening case: the earlier opening balance."""
    acc = services._account(ctx, account_id)
    acc.opening_minor = opening_minor
    ctx.session.add(acc)
    ctx.session.flush()
    services._dirty(ctx, ctx.today)


def create_budget(
    ctx: Ctx,
    *,
    name: str,
    limit_minor: int,
    category_ids: list[uuid.UUID],
    budget_id: uuid.UUID | None = None,
) -> Budget:
    """A monthly budget from this month on, over ``category_ids`` (empty:
    every expense category)."""
    return services._add_budget(
        ctx,
        data=S.BudgetCreate(
            id=budget_id, name=name, limit_minor=limit_minor, category_ids=category_ids
        ),
    )


def delete_budget(ctx: Ctx, *, budget_id: uuid.UUID) -> None:
    services._delete_budget(ctx, budget_id)


def find_budget(ctx: Ctx, name: str) -> Budget | None:
    """A live budget with this name (case-insensitive), if any."""
    n = name.strip().lower()
    return next(
        (b for b in owned_repo.list_rows(ctx, Budget) if b.name.lower() == n), None
    )


# ------------------------------------------------- edits from chat (Fern)

FinEntity = Literal["record", "planned", "account", "budget"]
_EDIT: dict[str, tuple[type[Any], type[Any], Any]] = {
    "record": (FinRecord, S.RecordUpdate, services._update_record),
    "planned": (PlannedItem, S.PlannedFields, services._update_planned),
    "account": (Account, S.AccountFields, services._update_account),
    "budget": (Budget, S.BudgetFields, services._update_budget),
}


def _plain(v: Any) -> Any:
    """A column value as JSON keeps it (ids and dates as text)."""
    if isinstance(v, uuid.UUID):
        return str(v)
    if isinstance(v, (date, datetime)):
        return v.isoformat()
    if isinstance(v, Decimal):
        return str(v)
    return v


def edit_row(
    ctx: Ctx, *, entity: FinEntity, row_id: uuid.UUID, changes: dict[str, Any]
) -> dict[str, Any]:
    """Apply ``changes`` to one record, planned item, account or budget through
    the same rules as its screen, and return the changed fields' earlier
    values (what ``edit_row`` needs to put it back). Flushes only."""
    model, fields, update = _EDIT[entity]
    row = owned_repo.require(ctx, model, row_id, what=entity)
    before = {k: _plain(getattr(row, k)) for k in changes if hasattr(row, k)}
    update(ctx, row_id, fields.model_validate(changes))
    return before


def describe_row(ctx: Ctx, *, entity: FinEntity, row_id: uuid.UUID) -> str:
    """A few words naming one row for a card ("Shopee · ₱1,088")."""
    model = _EDIT[entity][0]
    row = owned_repo.require(ctx, model, row_id, what=entity)
    return str(getattr(row, "name", None) or getattr(row, "payee", None) or entity)


def find_records(
    ctx: Ctx, *, query: str | None, days: int, limit: int = 15
) -> list[FinRecord]:
    """Recent records, newest first, whose payee, note or category name holds
    every word of ``query`` (all of them when it is empty)."""
    since = ctx.now - timedelta(days=days)
    rows = owned_repo.list_rows(
        ctx,
        FinRecord,
        col(FinRecord.at) >= since,
        order_by=[col(FinRecord.at).desc()],
    )
    if not query:
        return rows[:limit]
    cats = {c.id: c.name.lower() for c in list_categories(ctx)}
    words = query.lower().split()

    def text(r: FinRecord) -> str:
        return " ".join(
            filter(
                None,
                [
                    (r.payee or "").lower(),
                    (r.note or "").lower(),
                    cats.get(r.category_id, "") if r.category_id else "",
                    str(r.amount_minor // 100),
                ],
            )
        )

    return [r for r in rows if all(w in text(r) for w in words)][:limit]


def list_planned_items(ctx: Ctx) -> list[PlannedItem]:
    """Every live, unarchived planned item."""
    return owned_repo.list_rows(ctx, PlannedItem, col(PlannedItem.archived).is_(False))


def list_budgets(ctx: Ctx) -> list[Budget]:
    return owned_repo.list_rows(ctx, Budget, col(Budget.archived).is_(False))


def record_facts(ctx: Ctx, first: date, last: date) -> list[dict[str, Any]]:
    """One row per expense, income or transfer over the business days
    ``[first, last]``. An expense has ``spent_minor`` (a refund has it
    negative: it takes spending back); income that isn't a refund has
    ``received_minor``; a transfer has neither. Balance adjustments are left
    out: nothing was spent or received."""
    lo, hi = ctx.clock.window(first, last)
    # Archived and deleted categories still name the records filed in them.
    cats = {
        c.id: c.name for c in owned_repo.list_rows(ctx, Category, include_deleted=True)
    }
    accounts = {
        a.id: a.name for a in owned_repo.list_rows(ctx, Account, include_deleted=True)
    }
    out = []
    for r in owned_repo.list_rows(
        ctx,
        FinRecord,
        col(FinRecord.at) >= lo,
        col(FinRecord.at) < hi,
        col(FinRecord.is_adjustment).is_(False),
        order_by=[col(FinRecord.at)],
    ):
        refund = r.type == "income" and r.is_refund
        row: dict[str, Any] = {
            "day": ctx.clock.day_of(r.at).isoformat(),
            "type": "refund" if refund else r.type,
            "category": cats.get(r.category_id) if r.category_id else None,
            "payee": r.payee,
            "note": r.note,
            "account": accounts.get(r.account_id),
        }
        if r.type == "expense":
            row["spent_minor"] = r.amount_minor
        elif refund:
            row["spent_minor"] = -r.amount_minor
        elif r.type == "income":
            row["received_minor"] = r.amount_minor
        out.append(row)
    return out
