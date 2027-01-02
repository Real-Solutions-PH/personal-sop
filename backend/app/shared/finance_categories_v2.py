"""Frozen catalog expansion used by the finance seed and migration 7fc6b9032e15."""

from collections.abc import Iterable
from datetime import datetime
from typing import Any, Protocol
from uuid import UUID

from app.shared.ids import derived_id

Definition = tuple[str, str, str, bool, str | None, str]
ADDITIONS: tuple[Definition, ...] = (
    ("delivery", "Food delivery", "🥡", True, "food", "expense"),
    ("snacks", "Snacks & drinks", "🥨", True, "food", "expense"),
    ("work-meals", "Work meals", "🍱", False, "food", "expense"),
    ("fuel", "Fuel", "⛽", False, "transport", "expense"),
    ("parking", "Parking & tolls", "🅿️", False, "transport", "expense"),
    ("auto", "Vehicle maintenance", "🔧", False, "transport", "expense"),
    ("water-bill", "Water bill", "🚰", False, "bills", "expense"),
    ("gas", "Cooking gas", "🔥", False, "bills", "expense"),
    ("insurance", "Insurance", "🛡️", False, "bills", "expense"),
    ("home-rent", "Home rent", "🏠", False, "rent", "expense"),
    ("storage", "Storage rental", "📦", False, "rent", "expense"),
    ("streaming", "Streaming", "📺", True, "subs", "expense"),
    ("software", "Software & cloud", "☁️", True, "subs", "expense"),
    ("clothing", "Clothing", "👕", True, "shopping", "expense"),
    ("electronics", "Electronics", "🎧", True, "shopping", "expense"),
    ("supplies", "Household supplies", "🧻", False, "shopping", "expense"),
    ("movies", "Movies", "🍿", True, "entertainment", "expense"),
    ("games", "Games", "🎮", True, "entertainment", "expense"),
    ("shows", "Concerts", "🎤", True, "entertainment", "expense"),
    ("medicine", "Medicine", "💊", False, "health", "expense"),
    ("checkup", "Doctor visits", "🩺", False, "health", "expense"),
    ("dental", "Dental care", "🦷", False, "health", "expense"),
    ("fitness", "Fitness membership", "🏋️", True, "health", "expense"),
    ("hair", "Haircuts", "✂️", True, "personal", "expense"),
    ("skincare", "Skin care", "🧴", True, "personal", "expense"),
    ("birthday", "Birthdays", "🎂", True, "gifts", "expense"),
    ("donation", "Donations", "🤲", True, "gifts", "expense"),
    ("hospital", "Hospital care", "🏥", False, "health", "expense"),
    ("dues", "Association dues", "🧾", False, "bills", "expense"),
    ("home", "Home", "🏡", False, None, "expense"),
    ("repairs", "Home repairs", "🛠️", False, "home", "expense"),
    ("furniture", "Furniture", "🛋️", True, "home", "expense"),
    ("appliances", "Appliances", "🧺", False, "home", "expense"),
    ("cleaning", "Cleaning", "🧹", False, "home", "expense"),
    ("family", "Family", "👪", False, None, "expense"),
    ("childcare", "Childcare", "🍼", False, "family", "expense"),
    ("allowance", "Allowance", "🪙", False, "family", "expense"),
    ("support", "Family support", "🤝", False, "family", "expense"),
    ("pet-care", "Pet care", "🐾", False, None, "expense"),
    ("pet-food", "Pet food", "🦴", False, "pet-care", "expense"),
    ("vet", "Veterinary care", "🩺", False, "pet-care", "expense"),
    ("grooming", "Pet grooming", "🐩", True, "pet-care", "expense"),
    ("education", "Education", "🎓", False, None, "expense"),
    ("tuition", "Tuition", "🏫", False, "education", "expense"),
    ("books", "Books & stationery", "📚", False, "education", "expense"),
    ("courses", "Online courses", "🧑\u200d💻", False, "education", "expense"),
    ("travel", "Travel", "🧳", True, None, "expense"),
    ("flights", "Flights", "✈️", True, "travel", "expense"),
    ("lodging", "Accommodation", "🏨", True, "travel", "expense"),
    ("tours", "Sightseeing", "🗺️", True, "travel", "expense"),
    ("business", "Work & business", "💼", False, None, "expense"),
    ("equipment", "Equipment", "🖥️", False, "business", "expense"),
    ("office", "Office supplies", "📎", False, "business", "expense"),
    ("courier", "Courier", "📦", False, "business", "expense"),
    ("taxes", "Taxes & dues", "🏛️", False, None, "expense"),
    ("tax", "Income tax", "🧾", False, "taxes", "expense"),
    ("contributions", "Government contributions", "🪪", False, "taxes", "expense"),
    ("debt", "Debt payments", "💳", False, None, "expense"),
    ("loan", "Loan repayments", "🏦", False, "debt", "expense"),
    ("installment", "Installments", "📅", False, "debt", "expense"),
    ("base", "Base pay", "💵", False, "salary", "income"),
    ("bonus", "Bonuses", "🎉", False, "salary", "income"),
    ("overtime", "Overtime", "⏱️", False, "salary", "income"),
    ("consult", "Consulting", "💻", False, "freelance", "income"),
    ("sales", "Online sales", "🛍️", False, "freelance", "income"),
    ("savings-int", "Savings interest", "🏦", False, "interest", "income"),
    ("deposit-int", "Time deposit interest", "🏛️", False, "interest", "income"),
    ("cashback", "Cashback", "💳", False, "other-in", "income"),
    ("refund", "Refunds", "↩️", False, "other-in", "income"),
    ("received", "Gifts received", "🎁", False, "other-in", "income"),
    ("investments", "Investment income", "📊", False, None, "income"),
    ("dividends", "Dividends", "📈", False, "investments", "income"),
    ("rental", "Rental income", "🏘️", False, "investments", "income"),
)


class ExistingCategory(Protocol):
    id: UUID
    name: str
    kind: str
    slug: str | None
    parent_id: UUID | None
    archived: bool
    deleted_at: datetime | None


def missing_categories(
    owner_id: UUID,
    existing: Iterable[ExistingCategory],
    catalog: Iterable[Definition],
) -> list[dict[str, Any]]:
    """Resolve parents before children, respecting custom names and tombstones."""
    slugs = {}
    names = {}
    for row in existing:
        if row.slug:
            slugs[row.slug] = row
        names[(row.kind, row.name.strip().casefold())] = row
    parents = {
        (row.kind, slug): row.id
        for slug, row in slugs.items()
        if not row.parent_id and not row.archived and not row.deleted_at
    }
    additions = []
    for slug, name, icon, discretionary, parent, kind in catalog:
        if slug in slugs:
            continue
        match = names.get((kind, name.casefold()))
        if match and slug not in {"fees", "adjust"}:
            if (
                not parent
                and not match.parent_id
                and not match.archived
                and not match.deleted_at
            ):
                parents[kind, slug] = match.id
            continue
        parent_id = parents.get((kind, parent)) if parent else None
        if parent and not parent_id:
            continue
        key = derived_id("category", owner_id, slug)
        if not parent:
            parents[kind, slug] = key
        additions.append(
            {
                "id": key,
                "name": name,
                "kind": kind,
                "slug": slug,
                "icon": icon,
                "discretionary": discretionary,
                "parent_id": parent_id,
            }
        )
    return additions
