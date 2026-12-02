# Design decisions

## Trip-independent engine, trip data as records
Everything destination-specific lives in database rows or seed JSON: tags, slots, rules, holidays, hours and weather assumptions. The ranking engine (`backend/app/engine/`) is made of pure functions over frozen dataclasses. It has no database, no network and no FastAPI, so it can be unit-tested and reused. Seeds load through the same import code users get under **Import JSON**, which proves that a seed creates nothing special.

## Hard rules vs soft preferences
- **Hard rules block.** Examples are verified closures, distance classes not allowed for a day or slot, overlaps with locked items, known finish-by deadlines, locked slots and not enough time. A blocked placement returns `422 placement_blocked` with the reasons. The UI then offers **Schedule anyway** with a required reason, stored on the item as `override_reason` and `override_codes`.
- **Soft rules only move the ranking.** The score is a weighted sum of weather, interest, distance, priority and schedule fit, using trip-configurable weights that are normalized, plus small adjustments for preferences and pacing.
- **Not overridable:** data-integrity errors (outside trip dates, end before start, archived activity, times that DST skips) are validation errors, not reasons.

## Uncertainty is data
- **Opening hours:** each rule has a `verification_status` and source. A missing rule means unknown (a warning), never open. On a listed holiday, normal weekly hours turn into "holiday hours not confirmed".
- **Deadlines:** a finish-by rule can have `time: null`. The engine then reports the deadline as unknown instead of guessing.
- **Weather:** the planning weather is either the group's override (stored on the slot) or the forecast (stored in a cache table). The two are kept separate, so a refresh can't undo a manual choice, and the UI shows both when they differ.

## SQLite under concurrency
WAL mode lets reads run in parallel with one writer. Every write request runs in a single short transaction that starts with `BEGIN IMMEDIATE`, through a separate write engine. That takes the write lock up front and waits up to `busy_timeout` (10 seconds) instead of failing partway through with "database is locked". Network calls such as weather refresh never happen inside a transaction. For fewer than 10 users, writes take milliseconds, so contention isn't an issue.

**When to move to PostgreSQL:** many concurrent trips or users, more than one app server, or long analytical queries. The models use portable SQLAlchemy types. The one SQLite-specific choice is that timestamps are stored as sortable UTC ISO strings (`UTCDateTime`), which would map to `timestamptz`. Migrations already run in Alembic batch mode.

## Collaboration and conflicts
- **Source of truth:** the server. The browser keeps a cached snapshot and short-lived optimistic changes.
- **Revisions:** every mutation bumps the trip's `revision` and the entity's own `revision`, and writes a change-log row in the same transaction.
- **Stale edits:** edits send `expected_revision`. If it's out of date, the server rejects the edit with `409 stale_revision` and includes the current server copy. The UI rolls back the optimistic change and opens a conflict dialog: keep their version, or **Reapply my change** on top of the latest.
- **Concurrent edits:** two people moving the same item are resolved deterministically. The first commit wins, and the second sees a conflict, so nothing is lost silently. Edits to different entities never conflict.
- **Retries:** important creates and moves carry an `X-Mutation-Id`. The server stores the response, and a retried request gets the same response back (`X-Mutation-Replayed`) instead of creating a duplicate.
- **Events:** after commit, the server broadcasts a typed event over the trip's WebSocket (`trip_revision`, `mutation_id`, actor, entities, timestamp). Clients then fetch the snapshot again (debounced). On reconnect they always fetch the full snapshot, so they never rely on events having arrived.
- **Presence:** who's online and what they're viewing is ephemeral information, not a lock.

## Scratchpad drafts are separate rows
Drafts (`scratch_items`) store wall-clock date and time and are never evaluated as itinerary items, so overlaps and odd placements are fine. They share the same revision checks, change log and live events as everything else. **Move to itinerary** goes through the same scheduling code as a normal placement (`place_new_item`), so the hard-rule and override behaviour is identical. A free-text draft becomes a candidate activity first.

## WebSocket fan-out in one process
Broadcasting from an in-memory hub keeps the system free of Redis or a message bus. The cost is a single uvicorn worker, which is plenty for this scale. Synchronous endpoints publish through `run_coroutine_threadsafe` after commit. On shutdown, sockets close with code 1012 and clients reconnect with backoff.

## Authentication
- **Accounts come from invites:** people create an account when they redeem an invite, or an owner creates one from the CLI. There are no shared passwords and no third-party identity providers.
- **Passwords** are hashed with scrypt from the standard library.
- **Sessions** use opaque random tokens. Only a SHA-256 hash is stored, and the cookie is HTTP-only with `SameSite=Lax`. It's also `Secure` when HTTPS is configured.
- **CSRF:** mutations need a double-submit CSRF token and a same-origin `Origin` header.
- **WebSockets** check the session, trip membership and origin before subscribing.
- **Abuse limits:** login and invite redemption are rate-limited per IP and per username.
- **Trade-off:** plain-HTTP deployments expose passwords on the network, which the README says clearly. There's no email-based password reset, because no email service is required. Owners reset passwords from the CLI.

## Process control instead of systemd
"Manual start and stop, no autostart" is a hard requirement. `app/ctl.py` starts uvicorn and the app's own Caddy as detached children. It records the PID, kernel start time and a command marker, and checks identity before sending any signal. Caddy runs with `admin off` and its own storage directory, so it can't interfere with any other Caddy on the host. Optional systemd units were left out on purpose, so nothing needs root.

## Deviations from the brief
- **Data location:** data lives in `./var` (git-ignored) instead of `/var/lib/travel-planner`. The owner asked for everything under the project folder, and the account has no root access. `TP_DATA_DIR` moves it anywhere.
- **Conda environment:** it's a prefix environment (`./conda-env`) for the same reason. A named `travel-planner` environment also works and is detected automatically.
- **UI library:** the UI primitives are hand-written on Radix with Tailwind, in the shadcn/ui style, rather than generated by the shadcn CLI.
- **Itinerary dates:** dates follow the brief (November 2026), even though the repo's sample folder is named 2027.
