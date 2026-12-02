"""Admin commands. Run from the repo with:  ./scripts/admin.sh <command> ...

  create-user      add an account (prompts for the password)
  reset-password   set a new password for an account
  list-users       show accounts
  seed FILE        import a trip JSON/seed file for an owner
  invite TRIP_ID   print a fresh invite link for a trip
  list-trips       show trips and their IDs
  migrate          apply database migrations
  backup           online backup of the SQLite database
  restore FILE     restore a backup (the app must be stopped)
  export-openapi   write the OpenAPI schema (used to generate frontend types)
"""
import argparse
import getpass
import json
import os
import shutil
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import select

from .config import REPO_ROOT, get_settings
from .db import Database, utcnow


def _path(arg: str) -> Path:
    """Resolve a file argument relative to where the user ran the script."""
    p = Path(arg).expanduser()
    return p if p.is_absolute() else Path(os.environ.get("TP_CALLER_CWD", os.getcwd())) / p


def _db() -> Database:
    s = get_settings()
    s.ensure_dirs()
    return Database(str(s.db_path))


def migrate(quiet: bool = False) -> None:
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(REPO_ROOT / "backend" / "alembic.ini"))
    cfg.attributes["configure_logging"] = not quiet
    command.upgrade(cfg, "head")


def _password(args) -> str:
    if getattr(args, "password_stdin", False):
        pw = sys.stdin.readline().rstrip("\n")
    else:
        pw = getpass.getpass("Password (8+ characters): ")
        if pw != getpass.getpass("Repeat password: "):
            sys.exit("Passwords don't match.")
    if len(pw) < 8:
        sys.exit("Password must be at least 8 characters.")
    return pw


def cmd_create_user(args) -> None:
    from .models import User
    from .schemas import AccountIn
    from .security import hash_password

    pw = _password(args)
    acct = AccountIn(username=args.username, display_name=args.display_name or args.username, password=pw)
    db = _db()
    with db.WriteSession() as s:
        if s.scalar(select(User).where(User.username == acct.username.lower())):
            sys.exit(f"User '{acct.username}' already exists.")
        s.add(User(username=acct.username.lower(), display_name=acct.display_name, password_hash=hash_password(pw)))
        s.commit()
    print(f"Created user '{acct.username.lower()}'.")


def cmd_reset_password(args) -> None:
    from sqlalchemy import delete

    from .models import AuthSession, User
    from .security import hash_password

    db = _db()
    with db.WriteSession() as s:
        u = s.scalar(select(User).where(User.username == args.username.lower()))
        if u is None:
            sys.exit(f"No user '{args.username}'.")
        u.password_hash = hash_password(_password(args))
        s.execute(delete(AuthSession).where(AuthSession.user_id == u.id))
        s.commit()
    print("Password updated; existing sessions were signed out.")


def cmd_list_users(_args) -> None:
    from .models import User

    with _db().ReadSession() as s:
        for u in s.scalars(select(User).order_by(User.username)):
            print(f"{u.username:20} {u.display_name:24} {'active' if u.is_active else 'disabled'}")


def cmd_list_trips(_args) -> None:
    from .models import Trip

    with _db().ReadSession() as s:
        for t in s.scalars(select(Trip).order_by(Trip.start_date)):
            print(f"{t.id}  {t.start_date} – {t.end_date}  {t.name}")


def cmd_seed(args) -> None:
    from .models import User
    from .services.trips import import_trip

    data = json.loads(_path(args.file).read_text())
    db = _db()
    with db.WriteSession() as s:
        owner = s.scalar(select(User).where(User.username == args.owner.lower()))
        if owner is None:
            sys.exit(f"No user '{args.owner}'. Create one first: ./scripts/admin.sh create-user {args.owner}")
        trip = import_trip(s, owner, data, name=args.name)
        s.commit()
        print(f"Imported '{trip.name}' ({trip.id}) for {owner.username}.")


def cmd_invite(args) -> None:
    from .models import Invite, Trip, TripMembership
    from .security import hash_token, new_token

    db = _db()
    with db.WriteSession() as s:
        trip = s.get(Trip, args.trip_id)
        if trip is None:
            sys.exit("No such trip. See: ./scripts/admin.sh list-trips")
        owner = s.scalar(select(TripMembership).where(TripMembership.trip_id == trip.id, TripMembership.role == "owner"))
        token = new_token()
        s.add(Invite(trip_id=trip.id, token_hash=hash_token(token), label=args.label, role=args.role,
                     expires_at=utcnow() + timedelta(days=args.days), max_uses=args.uses, created_by=owner.user_id))
        s.commit()
    print(f"{get_settings().public_url.rstrip('/')}/join/{token}")
    print(f"(role {args.role}, {args.uses} use(s), expires in {args.days} day(s))")


def backup(dest_dir: Path | None = None, keep: int = 30) -> Path:
    s = get_settings()
    s.ensure_dirs()
    if not s.db_path.exists():
        raise SystemExit(f"No database at {s.db_path}.")
    dest_dir = dest_dir or s.backup_dir
    dest_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    final = dest_dir / f"planner-{stamp}.sqlite3"
    tmp = final.with_suffix(".partial")
    src = sqlite3.connect(f"file:{s.db_path}?mode=ro", uri=True)
    dst = sqlite3.connect(tmp)
    try:
        src.backup(dst)  # consistent online copy, safe while the app is running
        ok = dst.execute("PRAGMA integrity_check").fetchone()[0]
        if ok != "ok":
            raise SystemExit(f"Backup failed integrity check: {ok}")
    finally:
        dst.close()
        src.close()
    tmp.rename(final)
    olds = sorted(dest_dir.glob("planner-*.sqlite3"))
    for old in olds[:-keep] if keep > 0 else []:
        old.unlink()
    return final


def cmd_backup(args) -> None:
    path = backup(_path(args.dest) if args.dest else None, args.keep)
    print(f"Backup written: {path}")


def cmd_restore(args) -> None:
    from . import ctl

    if any(ctl.running(c) for c in ctl.COMPONENTS):
        sys.exit("Stop the app first: ./scripts/stop.sh")
    src = _path(args.file)
    if not src.is_file():
        sys.exit(f"No such file: {src}")
    con = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
    try:
        ok = con.execute("PRAGMA integrity_check").fetchone()[0]
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    finally:
        con.close()
    if ok != "ok" or "trips" not in tables:
        sys.exit("That file isn't a valid planner backup.")
    s = get_settings()
    s.ensure_dirs()
    if s.db_path.exists():
        safety = backup(s.backup_dir, keep=0)
        print(f"Saved the current database first: {safety}")
        for suffix in ("", "-wal", "-shm"):
            p = Path(str(s.db_path) + suffix)
            if p.exists():
                p.unlink()
    shutil.copy2(src, s.db_path)
    migrate(quiet=True)
    print(f"Restored {src} -> {s.db_path}. Start the app with ./scripts/start.sh")


def cmd_migrate(_args) -> None:
    migrate()
    print("Database is up to date.")


def cmd_export_openapi(args) -> None:
    from .main import create_app

    Path(args.out).write_text(json.dumps(create_app().openapi(), indent=2))
    print(f"Wrote {args.out}")


def main(argv=None) -> None:
    p = argparse.ArgumentParser(prog="admin", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    c = sub.add_parser("create-user")
    c.add_argument("username")
    c.add_argument("--display-name")
    c.add_argument("--password-stdin", action="store_true", help="read the password from stdin")
    c.set_defaults(fn=cmd_create_user)

    c = sub.add_parser("reset-password")
    c.add_argument("username")
    c.add_argument("--password-stdin", action="store_true")
    c.set_defaults(fn=cmd_reset_password)

    sub.add_parser("list-users").set_defaults(fn=cmd_list_users)
    sub.add_parser("list-trips").set_defaults(fn=cmd_list_trips)

    c = sub.add_parser("seed")
    c.add_argument("file")
    c.add_argument("--owner", required=True)
    c.add_argument("--name", help="override the trip name")
    c.set_defaults(fn=cmd_seed)

    c = sub.add_parser("invite")
    c.add_argument("trip_id")
    c.add_argument("--role", choices=["editor", "viewer"], default="editor")
    c.add_argument("--uses", type=int, default=5)
    c.add_argument("--days", type=int, default=7)
    c.add_argument("--label", default="")
    c.set_defaults(fn=cmd_invite)

    sub.add_parser("migrate").set_defaults(fn=cmd_migrate)

    c = sub.add_parser("backup")
    c.add_argument("--dest")
    c.add_argument("--keep", type=int, default=30, help="how many backups to keep (0 = all)")
    c.set_defaults(fn=cmd_backup)

    c = sub.add_parser("restore")
    c.add_argument("file")
    c.set_defaults(fn=cmd_restore)

    c = sub.add_parser("export-openapi")
    c.add_argument("out")
    c.set_defaults(fn=cmd_export_openapi)

    args = p.parse_args(argv)
    args.fn(args)


if __name__ == "__main__":
    main()
