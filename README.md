# Trip Planner

A self-hosted, collaborative trip planner for small groups (2–10 people). A trip has **activities** (things you might do), **time slots** (when the group is free) and **rules** (what fits when). The planner ranks activities for each slot and explains why. People then drag ideas into the itinerary together, and see each other's changes live.

It ships with one sample trip, **Boston Thanksgiving 2026**. That trip is only data (`seed/boston_thanksgiving_2026.json`): nothing about Boston is built into the code. A second example (`seed/example_kyoto_2027.json`) shows another city, country and timezone.

- **Stack:** FastAPI, SQLAlchemy, Alembic, SQLite (WAL), React, TypeScript, Vite, Tailwind, Radix, dnd-kit and Leaflet, with Caddy in front.
- **Runs natively on Ubuntu** from a Conda environment. No Docker and no cloud accounts.
- **Starts and stops only when you say so.** Nothing runs at boot.

There's also a **Scratchpad** tab: a shared free-form calendar for drafting plans (drag to create, move or resize; overlaps allowed) before moving them into the itinerary.

![Planning board: ideas on the left, days in the middle, trip overview, weather and warnings on the right, three people online](docs/screenshots/02-board.png)

### Plan together, live

Everyone in the trip sees changes within about a second. Here Alice drags an idea into Wednesday evening, and it appears in Bob's browser:

![Alice drags "North End food walk" into Wednesday evening and it appears in Bob's browser](docs/screenshots/live-sync.gif)

### Sketch first on the Scratchpad

Drag across empty time to add a draft, drag it to another day, and stretch it by its edge. Drafts can overlap, and nothing touches the real plan until someone clicks **Move to itinerary**.

![Creating a draft on Friday, moving it to Saturday and making it longer](docs/screenshots/scratchpad.gif)

### More screens

<table>
  <tr>
    <td width="50%"><a href="docs/screenshots/04-slot-suggestions.png"><img src="docs/screenshots/04-slot-suggestions.png" alt="Ranked suggestions for a time slot"></a><br><b>Suggestions for a slot</b>, ranked by weather, interest, distance and priority, each with reasons</td>
    <td width="50%"><a href="docs/screenshots/03-scratchpad.png"><img src="docs/screenshots/03-scratchpad.png" alt="Scratchpad with overlapping drafts"></a><br><b>Scratchpad</b>: overlapping drafts over a faint copy of the real plan, with a fit check</td>
  </tr>
  <tr>
    <td><a href="docs/screenshots/05-activity-detail.png"><img src="docs/screenshots/05-activity-detail.png" alt="Activity details"></a><br><b>Activity details</b>: opening hours and how sure we are of them, group votes, comments, where it fits</td>
    <td><a href="docs/screenshots/06-map.png"><img src="docs/screenshots/06-map.png" alt="Map of one day's plan"></a><br><b>Map</b>: one day's plan as numbered pins, or every idea at once</td>
  </tr>
  <tr>
    <td><a href="docs/screenshots/07-day.png"><img src="docs/screenshots/07-day.png" alt="Day timeline"></a><br><b>Day view</b>: a calendar timeline with slots and weather</td>
    <td><a href="docs/screenshots/08-rules.png"><img src="docs/screenshots/08-rules.png" alt="Rules and preferences"></a><br><b>Rules</b>: hard rules that block and soft preferences that only rank</td>
  </tr>
  <tr>
    <td><a href="docs/screenshots/10-print.png"><img src="docs/screenshots/10-print.png" alt="Printable itinerary"></a><br><b>Print / PDF</b>: a clean day-by-day itinerary</td>
    <td><a href="docs/screenshots/01-trips.png"><img src="docs/screenshots/01-trips.png" alt="Trips page"></a><br><b>Trips</b>: any city or timezone; import, export and duplicate</td>
  </tr>
</table>

<p align="center"><img src="docs/screenshots/09-mobile.png" width="300" alt="Phone itinerary view"><br><b>On a phone</b>: a read-first itinerary for use during the trip</p>

Full tour: [docs/WALKTHROUGH.md](docs/WALKTHROUGH.md). Design trade-offs: [DECISIONS.md](DECISIONS.md).

## Layout

```
backend/        FastAPI app (app/), Alembic migrations, pytest suite
  app/engine/   constraint matching and ranking: pure functions, no I/O
  app/services/ planning, weather adapter, import/export, undo, geocoding
  app/routers/  REST + WebSocket endpoints
frontend/       React app, Vitest unit tests, Playwright end-to-end tests (e2e/)
seed/           trip fixtures (Boston, Kyoto example)
scripts/        install / start / stop / status / update / backup / restore / admin / e2e
deploy/         Caddyfile template
docs/           walkthrough and screenshots
conda-env/      the Conda environment (created by install; git-ignored)
var/            database, backups, logs, PID files (git-ignored; back this up)
```

## Install (fresh Ubuntu host)

Prerequisites: [Miniforge](https://github.com/conda-forge/miniforge) (or any Conda) and `git`. Node, Python and Caddy all come from conda-forge, so you don't need sudo.

```bash
./scripts/install.sh            # creates ./conda-env, builds the frontend, migrates the DB, writes .env
./scripts/admin.sh create-user alice --display-name "Alice"     # prompts for a password
./scripts/admin.sh seed seed/boston_thanksgiving_2026.json --owner alice   # optional sample trip
./scripts/start.sh
```

`install.sh` runs `conda env create -f environment.yml -p ./conda-env`. To use a named environment instead, run `conda env create -f environment.yml` (the name is `travel-planner`); the scripts find it automatically. Set `TP_CONDA_PREFIX` to point at any other location. For an exact, fully pinned environment on linux-64, use `conda create -p ./conda-env --file conda-linux-64.lock`. Frontend builds use `frontend/package-lock.json` through `npm ci`.

## Run, stop, status

```bash
./scripts/start.sh    # migrates if needed, starts the backend and Caddy, waits until healthy, prints the URL and logs
./scripts/status.sh   # running/stopped per component plus health checks (exit 0 = running, 3 = stopped)
./scripts/stop.sh     # stops only this app's processes; the URL stops serving the app
```

- **Safe to repeat:** running `start` twice doesn't start duplicates, and running `stop` on a stopped app does nothing.
- **Tracked processes:** each one has a PID file holding its PID, kernel start time and a command marker. `stop` only signals a process when all three still match, so it can never kill an unrelated program that reused the PID.
- **No autostart:** no systemd units, cron jobs or boot hooks are installed. After a reboot the planner stays stopped until someone runs `start.sh`.
- **Stopping disconnects everyone:** while the app is stopped, nobody can reach it. Open browsers show "Reconnecting…". When you start it again they reconnect and reload the latest state.
- **Logs:** `var/logs/backend.log` (JSON lines), `var/logs/caddy.log` and `var/logs/caddy-access.log`. To follow them: `tail -f var/logs/backend.log`.
- **Health:** `curl http://127.0.0.1:8765/api/health` (backend) or `<public url>/api/health` (through Caddy).

## Configuration (`.env`)

`.env.example` lists every setting. The most important ones:

| Variable | Default | Meaning |
|---|---|---|
| `TP_SITE_ADDRESS` | `:8000` | What Caddy serves: `:8000` (HTTP on all interfaces), an IP and port such as `192.168.1.20:8000` or `127.0.0.1:8000` (HTTP on that address only), or `planner.example.com` (automatic HTTPS) |
| `TP_PUBLIC_URL` | `http://localhost:8000` | URL people open; used in invite links |
| `TP_COOKIE_SECURE` | `false` | Set to `true` when served over HTTPS |
| `TP_DATA_DIR` | `./var` | Database, backups, logs and PID files |
| `TP_BACKEND_PORT` | `8765` | FastAPI port, bound to 127.0.0.1 only |
| `TP_WEATHER_PROVIDER` | `open-meteo` | `open-meteo` or `none` |
| `TP_GEOCODER` | `none` | `nominatim` turns on address lookup (cached, max 1 request per second) |

FastAPI only ever listens on localhost. Caddy is the only public entry point and serves the built React app, `/api` and `/ws`.

**HTTPS.** Plain HTTP sends passwords and session cookies unencrypted, so use it only on trusted networks or for short tests. For real use, point a domain at the host and set `TP_SITE_ADDRESS=planner.example.com`, `TP_PUBLIC_URL=https://planner.example.com` and `TP_COOKIE_SECURE=true`. Caddy then gets certificates automatically. It needs ports 80 and 443, so grant the binary permission once: `sudo setcap cap_net_bind_service=+ep conda-env/bin/caddy`.

**If the host already runs Caddy (or another reverse proxy) for other sites,** leave it alone and put the planner behind it. Run this app's Caddy on loopback only (`TP_SITE_ADDRESS=127.0.0.1:8001`, `TP_PUBLIC_URL=https://planner.example.com`, `TP_COOKIE_SECURE=true`) and add one route to the shared Caddyfile:

```
planner.example.com {
	reverse_proxy 127.0.0.1:8001
}
```

With an IP address, the app's Caddy listens on that address only and accepts any `Host`, so the proxied hostname is routed normally. It trusts `X-Forwarded-For` only from loopback, so rate limits and the access log see real client addresses, not `127.0.0.1`. The shared proxy terminates HTTPS; the planner never needs ports 80 or 443.

When the planner is stopped, nothing listens on 8001, so the shared Caddy returns 502 and serves no planner UI. To remove the planner, delete that block and reload the shared Caddy. Never stop the shared Caddy for this.

## Inviting people

1. Open the trip, then **Members** (people icon), then **Create link**. Choose a role, how many uses and how long it lasts.
2. Send the link. It is shown once. Only a hash of the token is stored, and you can revoke it at any time.
3. The person opens the link, picks a name, username and password, and lands in the trip. Someone who already has an account just logs in and joins.

Roles: **owner** (everything, including invites, roles and deleting the trip), **editor** (plan and edit) and **viewer** (read, vote, comment). There's also a CLI fallback: `./scripts/admin.sh invite <trip-id> --role editor`, with trip IDs from `./scripts/admin.sh list-trips`.

## Backups and restore

```bash
./scripts/backup.sh                 # online backup (sqlite3 backup API), safe while running → var/backups/
./scripts/backup.sh --dest /mnt/usb --keep 10
./scripts/stop.sh && ./scripts/restore.sh var/backups/planner-20261124-101500.sqlite3 && ./scripts/start.sh
```

- **Restore safety:** `restore.sh` refuses to run while the app is running. It saves the current database first, checks the backup's integrity, then applies migrations.
- **What to back up:** `var/` (or `TP_DATA_DIR`) plus `.env`. Neither is in git, and neither is touched by updates.
- **Exports:** you can also export each trip as JSON (trip menu, then Export) and re-import it on the Trips page.

## Updating

```bash
git pull
./scripts/update.sh            # if stopped: env update, npm ci + build, DB backup, migrations; it stays stopped
./scripts/update.sh --restart  # if running: stop, update, start again (explicit)
```

`update.sh` never starts a stopped app. Migrations are Alembic revisions in `backend/alembic/versions`. To apply them by hand, run `./scripts/admin.sh migrate`.

**Recovery:** if a migration fails, the pre-update backup is in `var/backups/`. Restore it as shown above, fix the problem, and run `update.sh` again.

## Development

```bash
source scripts/_env.sh                                 # PATH + PYTHONPATH (run from repo root)
uvicorn app.main:app_factory --factory --reload --port 8765    # backend (localhost)
cd frontend && npm run dev                             # Vite on :5173, proxies /api and /ws to :8765
npm run gen:api                                        # regenerate typed API client from OpenAPI
```

OpenAPI docs are at `/api/docs` while the app runs.

## Tests

```bash
cd backend && ../conda-env/bin/python -m pytest       # 72 tests: engine, API acceptance, WebSocket, scratchpad, migrations, process control, Caddyfile rendering
cd frontend && npm test                               # Vitest + React Testing Library
./scripts/e2e.sh                                      # Playwright in system Chrome against a throwaway instance
```

To regenerate the screenshots and GIFs in `docs/screenshots`, run `./scripts/screenshots.sh`. It needs Chrome, internet access for live weather and map tiles, and a `python3` with Pillow.

The end-to-end suite uses three or more browser contexts. It covers invites, drag and drop syncing across browsers, live comments, catching up after a dropped WebSocket, a forced edit conflict resolved through the conflict dialog, the Sunday local-only override, the Thanksgiving hours warning, the cloudy weather setting, the phone layout and the print view. It needs Google Chrome; to use Playwright's bundled browser instead, set `E2E_BROWSER_CHANNEL=chromium` after running `npx playwright install chromium`.

## Creating a second, unrelated trip

Use **New trip** on the Trips page: any city, dates and timezone, with optional default morning, afternoon and evening slots. You can also import `seed/example_kyoto_2027.json`. Trips are fully isolated: every query is scoped to the trip, and people outside a trip get 404s.

## Assumptions and limitations

- **Seed data:** the Boston seed is planning data, not verified facts. Durations, tags and coordinates are estimates. Weekly opening hours are left unknown. Thanksgiving closures for the MFA and Merrimack Outlets are seeded as **needs verification**. Arrival and departure times and car availability are recorded as not set. There are no bookings, prices, people or forecasts in the seed.
- **Weather:** forecasts come from Open-Meteo (no API key) about 16 days ahead, cached for an hour. If the provider is down, the planner keeps working and shows the weather as unknown. A manual **Plan as** setting on a slot always wins over the forecast, and refreshing the forecast never changes it.
- **Travel times** are your own estimates or straight-line distances, always labelled as estimates. There is no live routing or traffic.
- **One server process:** WebSocket broadcast happens in memory, so run a single backend process. See DECISIONS.md for when to move to PostgreSQL and a message bus.
- **Offline use:** the app needs a connection to save. When offline it says so and never pretends an unsaved change was saved.
- **Plain-HTTP origins:** on plain HTTP, the browser blocks the clipboard API, so invite links fall back to select-and-copy.

## License

MIT. See [LICENSE](LICENSE).
