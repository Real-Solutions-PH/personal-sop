"""Admin CLI for the beta waitlist, for where the API's admin routes are not
handy (the web admin is not deployed; production runs this as a one-off
task). Same services as ``/waitlist/entries`` and ``/waitlist/approve``.

    python -m app.modules.waitlist.cli list [--status confirmed] [--platform ios] [--src x-beta]
    python -m app.modules.waitlist.cli approve <id> [<id> ...]
    python -m app.modules.waitlist.cli approve --next 20      # oldest confirmed first

Links in the invite email are built on ``PUBLIC_API_URL``, which must be set.
"""

import argparse
import sys
import uuid

from sqlmodel import Session, col, select

from app.core.config import settings
from app.core.db import engine
from app.modules.waitlist import services
from app.modules.waitlist.models import PLATFORMS, STATUSES, WaitlistEntry


def _say(text: str) -> None:
    sys.stdout.write(text + "\n")


def _list(session: Session, args: argparse.Namespace) -> int:
    page = services.list_entries(
        session,
        status=args.status,
        platform=args.platform,
        src=args.src,
        limit=args.limit,
        offset=0,
    )
    for e in page.data:
        _say(
            f"{e.id}  {e.status:<9}  {e.platform:<7}  {e.src or '-':<20}  "
            f"consent={'y' if e.marketing_consent else 'n'}  {e.email}"
        )
    _say(f"{len(page.data):,} shown of {page.count:,} matching")
    return 0


def _approve(session: Session, args: argparse.Namespace) -> int:
    if not settings.PUBLIC_API_URL:
        _say("PUBLIC_API_URL is not set: invite links would have no host.")
        return 2
    ids: list[uuid.UUID] = [uuid.UUID(i) for i in args.ids]
    if args.next:
        ids += list(
            session.exec(
                select(WaitlistEntry.id)
                .where(WaitlistEntry.status == "confirmed")
                .order_by(col(WaitlistEntry.created_at))
                .limit(args.next)
            ).all()
        )
    if not ids:
        _say("Nothing to approve.")
        return 0
    out = services.approve(session, ids, origin=settings.PUBLIC_API_URL.rstrip("/"))
    for r in out.results:
        _say(f"{r.id}  {r.outcome:<24}  {r.email or '-'}  {r.message}")
    _say(
        f"{out.emails_sent:,} invite email(s) sent of {len(out.results):,}."
        + ("" if out.email_enabled else " Email is OFF on this server.")
    )
    return 0 if out.emails_sent == len(out.results) else 1


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="waitlist")
    sub = parser.add_subparsers(dest="cmd", required=True)
    ls = sub.add_parser("list")
    ls.add_argument("--status", choices=STATUSES)
    ls.add_argument("--platform", choices=PLATFORMS)
    ls.add_argument("--src")
    ls.add_argument("--limit", type=int, default=200)
    ap = sub.add_parser("approve")
    ap.add_argument("ids", nargs="*")
    ap.add_argument("--next", type=int, default=0, help="also the N oldest confirmed")
    args = parser.parse_args(argv)
    with Session(engine) as session:
        if args.cmd == "list":
            return _list(session, args)
        return _approve(session, args)


if __name__ == "__main__":
    sys.exit(main())
