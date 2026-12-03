"""Manual process controller: start / stop / status for the backend (uvicorn) and the app-owned Caddy.

* Nothing here installs services, cron jobs or boot hooks; after a reboot the app stays stopped.
* Each process is tracked by a PID file holding its PID, kernel start time and a command marker; we only
  signal a PID when all three still match, so a recycled PID is never killed by mistake.
* Commands are idempotent: `start` twice does not duplicate processes; `stop` on a stopped app is a no-op.
"""
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from .config import REPO_ROOT, get_settings

COMPONENTS = ("caddy", "backend")  # stop order; start order is reversed
MARKERS = {"backend": "app.main:app_factory", "caddy": "travel-planner-caddy"}
DIST = REPO_ROOT / "frontend" / "dist"
TEMPLATE = REPO_ROOT / "deploy" / "Caddyfile.template"


def _pidfile(name: str) -> Path:
    return get_settings().run_dir / f"{name}.pid"


def _start_ticks(pid: int) -> str | None:
    try:
        stat = Path(f"/proc/{pid}/stat").read_text()
    except OSError:
        return None
    return stat.rsplit(")", 1)[1].split()[19]  # field 22: start time in clock ticks since boot


def _cmdline(pid: int) -> str:
    try:
        return Path(f"/proc/{pid}/cmdline").read_bytes().replace(b"\0", b" ").decode(errors="replace")
    except OSError:
        return ""


def _read(name: str) -> dict | None:
    try:
        return json.loads(_pidfile(name).read_text())
    except (OSError, ValueError):
        return None


def running(name: str) -> int | None:
    """PID if our process for `name` is alive; cleans up stale PID files."""
    info = _read(name)
    if not info:
        return None
    pid = int(info.get("pid", 0))
    if pid > 0 and _start_ticks(pid) == info.get("start_ticks") and MARKERS[name] in _cmdline(pid):
        return pid
    _pidfile(name).unlink(missing_ok=True)
    return None


def _port_in_use(host: str, port: int) -> bool:
    host = host.strip("[]")
    host = host if host not in ("", "0.0.0.0", "::") else "127.0.0.1"
    with socket.socket(socket.AF_INET6 if ":" in host else socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex((host, port)) == 0


def _http_ok(url: str, timeout: float = 2.0) -> bool:
    try:
        with urllib.request.urlopen(url, timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


def _site_port(address: str) -> tuple[str, int, bool]:
    """(host, port, plain_http) for a Caddy site address.

    ':8000', 'http://anything:8000', '192.168.1.5:8000' and 'localhost:8000' are plain HTTP;
    a hostname such as 'planner.example.com' gets automatic HTTPS on 443.
    """
    import ipaddress

    a = address.strip()
    scheme_http = a.startswith("http://")
    rest = a.split("//")[-1].rstrip("/")
    host, _, port = rest.rpartition(":")
    if not port.isdigit():
        host, port = rest, ""
    try:
        is_ip = bool(host) and ipaddress.ip_address(host.strip("[]")) is not None
    except ValueError:
        is_ip = False
    plain = scheme_http or host in ("", "localhost") or is_ip
    return host or "127.0.0.1", int(port) if port else (80 if plain else 443), plain


def _bind_ip(address: str) -> str | None:
    """The IP literal a plain site address names ('127.0.0.1:8000' -> '127.0.0.1'), else None.

    Caddy treats the host part of a site address as a Host-header matcher, not a listen address:
    'http://127.0.0.1:8000' listens on every interface and only routes requests whose Host is
    127.0.0.1. So for an IP we render 'http://:<port>' plus 'bind <ip>' instead: listen on that IP
    only and accept any Host (behind a reverse proxy the Host is the public hostname).
    """
    import ipaddress

    _, _, plain = _site_port(address)
    rest = address.strip().split("//")[-1].rstrip("/")
    host, _, port = rest.rpartition(":")
    if not port.isdigit():
        host = rest
    if not plain or not host:  # ':8000' means every interface: no bind
        return None
    try:
        return str(ipaddress.ip_address(host.strip("[]")))
    except ValueError:
        return None


def _local_base(address: str) -> str:
    """Base URL for probing our own Caddy locally (the bind IP when there is one)."""
    _, port, _ = _site_port(address)
    ip = _bind_ip(address)
    if ip in (None, "0.0.0.0", "::"):
        ip = "127.0.0.1"
    return f"http://{f'[{ip}]' if ':' in ip else ip}:{port}"


def _tail(path: Path, n: int = 25) -> str:
    try:
        return "\n".join(path.read_text(errors="replace").splitlines()[-n:])
    except OSError:
        return ""


def _spawn(name: str, cmd: list[str], cwd: Path, env: dict, log: Path) -> int:
    log.parent.mkdir(parents=True, exist_ok=True)
    with open(log, "ab") as out:
        out.write(f"\n--- {time.strftime('%Y-%m-%d %H:%M:%S')} starting {name} ---\n".encode())
        proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=out, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, start_new_session=True)
    for _ in range(50):  # wait for /proc to show the exec'd command line
        if MARKERS[name] in _cmdline(proc.pid) or proc.poll() is not None:
            break
        time.sleep(0.02)
    tmp = _pidfile(name).with_suffix(".tmp")
    tmp.write_text(json.dumps({"pid": proc.pid, "start_ticks": _start_ticks(proc.pid), "cmd": MARKERS[name],
                               "started_at": time.strftime("%Y-%m-%dT%H:%M:%S%z")}))
    tmp.replace(_pidfile(name))
    return proc.pid


def _terminate(name: str, timeout: float = 10.0) -> bool:
    pid = running(name)
    if pid is None:
        return False
    os.kill(pid, signal.SIGTERM)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if _start_ticks(pid) is None:
            break
        try:  # reap if it's our child (rare; normally it was started by an earlier command)
            os.waitpid(pid, os.WNOHANG)
        except ChildProcessError:
            pass
        time.sleep(0.1)
    else:
        if running(name) == pid:
            os.kill(pid, signal.SIGKILL)
    _pidfile(name).unlink(missing_ok=True)
    return True


def render_caddyfile() -> Path:
    s = get_settings()
    _, port, plain = _site_port(s.site_address)
    ip = _bind_ip(s.site_address)
    if ip:
        site = f"http://:{port}"  # see _bind_ip: listen on the IP via `bind`, accept any Host
    elif plain and "://" not in s.site_address:
        site = f"http://{s.site_address}"  # Caddy assumes HTTPS for a bare non-80 port
    else:
        site = s.site_address
    text = TEMPLATE.read_text()
    values = {
        "@@SITE_ADDRESS@@": site,
        "@@BIND@@": f"bind {ip}" if ip else "",
        "@@BACKEND@@": f"{s.backend_host}:{s.backend_port}",
        "@@DIST@@": str(DIST),
        "@@LOG_DIR@@": str(s.log_dir),
        "@@CADDY_DATA@@": str(s.data_dir / "caddy"),
        "@@AUTO_HTTPS@@": "auto_https off" if plain else "",
        "@@MARKER@@": MARKERS["caddy"],
    }
    for k, v in values.items():
        text = text.replace(k, v)
    out = s.run_dir / f"{MARKERS['caddy']}.Caddyfile"  # the marker in the path identifies our process
    out.write_text(text)
    return out


def _caddy_bin() -> str:
    exe = Path(sys.executable).parent / "caddy"
    return str(exe) if exe.exists() else (shutil.which("caddy") or "caddy")


def start() -> int:
    s = get_settings()
    s.ensure_dirs()
    if not (DIST / "index.html").exists():
        print("The frontend isn't built yet. Run ./scripts/install.sh (or ./scripts/update.sh) first.")
        return 1
    from .cli import migrate

    migrate(quiet=True)

    env = {**os.environ, "PYTHONPATH": str(REPO_ROOT / "backend"), "PYTHONUNBUFFERED": "1"}
    backend_url = f"http://{s.backend_host}:{s.backend_port}/api/health"

    if running("backend"):
        print(f"backend  already running (pid {running('backend')})")
    else:
        if _port_in_use(s.backend_host, s.backend_port):
            print(f"Port {s.backend_port} on {s.backend_host} is already used by another program. "
                  f"Set TP_BACKEND_PORT in .env to a free port.")
            return 1
        log_cfg = s.run_dir / "logging.json"
        from .main import LOG_CONFIG

        log_cfg.write_text(json.dumps(LOG_CONFIG))
        cmd = [sys.executable, "-m", "uvicorn", MARKERS["backend"], "--factory", "--host", s.backend_host,
               "--port", str(s.backend_port), "--workers", "1", "--ws-max-size", "65536", "--proxy-headers",
               "--forwarded-allow-ips", "127.0.0.1", "--log-config", str(log_cfg), "--timeout-graceful-shutdown", "5"]
        pid = _spawn("backend", cmd, REPO_ROOT / "backend", env, s.log_dir / "backend.log")
        for _ in range(100):
            if _http_ok(backend_url, 1):
                break
            if running("backend") is None:
                break
            time.sleep(0.2)
        if not _http_ok(backend_url):
            print("backend  failed to start. Last log lines:\n" + _tail(s.log_dir / "backend.log"))
            _terminate("backend")
            return 1
        print(f"backend  started (pid {pid}) on {s.backend_host}:{s.backend_port} (localhost only)")

    _, port, plain = _site_port(s.site_address)
    if running("caddy"):
        print(f"caddy    already running (pid {running('caddy')})")
    else:
        if _port_in_use((_bind_ip(s.site_address) or "127.0.0.1") if plain else "127.0.0.1", port):
            print(f"Port {port} is already in use by another program. Change TP_SITE_ADDRESS in .env, "
                  f"or stop that program. (The planner backend is running; run ./scripts/stop.sh to stop it.)")
            return 1
        caddyfile = render_caddyfile()
        cmd = [_caddy_bin(), "run", "--config", str(caddyfile), "--adapter", "caddyfile"]
        cenv = {**env, "XDG_DATA_HOME": str(s.data_dir / "caddy"), "XDG_CONFIG_HOME": str(s.data_dir / "caddy")}
        pid = _spawn("caddy", cmd, REPO_ROOT, cenv, s.log_dir / "caddy.log")
        probe = f"{_local_base(s.site_address)}/api/health" if plain else None
        ok = False
        for _ in range(50):
            ok = _http_ok(probe, 1) if probe else _port_in_use("127.0.0.1", port)
            if ok or running("caddy") is None:
                break
            time.sleep(0.2)
        if not ok:
            print("caddy    failed to start. Last log lines:\n" + _tail(s.log_dir / "caddy.log"))
            _terminate("caddy")
            return 1
        print(f"caddy    started (pid {pid}) serving {s.site_address}")

    try:
        import sqlite3

        con = sqlite3.connect(f"file:{s.db_path}?mode=ro", uri=True)
        users = con.execute("SELECT count(*) FROM users").fetchone()[0]
        con.close()
        if not users:
            print("\nNo accounts yet. Create the first one:  ./scripts/admin.sh create-user <username>")
    except Exception:
        pass
    print(f"\nPlanner is running: {s.public_url}")
    print(f"Logs: {s.log_dir}/backend.log, {s.log_dir}/caddy.log, {s.log_dir}/caddy-access.log")
    print("Stop it with: ./scripts/stop.sh")
    return 0


def stop() -> int:
    any_stopped = False
    for name in COMPONENTS:
        if _terminate(name):
            print(f"{name:8} stopped")
            any_stopped = True
        else:
            print(f"{name:8} not running")
    if any_stopped:
        print("The planner is no longer being served.")
    return 0


def status() -> int:
    s = get_settings()
    _, port, plain = _site_port(s.site_address)
    states = {}
    for name in reversed(COMPONENTS):
        pid = running(name)
        states[name] = pid
        print(f"{name:8} {'running (pid ' + str(pid) + ')' if pid else 'stopped'}")
    if states["backend"]:
        ok = _http_ok(f"http://{s.backend_host}:{s.backend_port}/api/health")
        print(f"health   backend {'ok' if ok else 'NOT responding'}")
    if states["caddy"] and plain:
        ok = _http_ok(f"{_local_base(s.site_address)}/api/health")
        print(f"health   via caddy {'ok' if ok else 'NOT responding'} ({s.site_address})")
    if all(states.values()):
        print(f"url      {s.public_url}")
    return 0 if all(states.values()) else (3 if not any(states.values()) else 1)


def main(argv=None) -> None:
    argv = argv if argv is not None else sys.argv[1:]
    cmd = argv[0] if argv else "status"
    fn = {"start": start, "stop": stop, "status": status}.get(cmd)
    if fn is None:
        sys.exit("usage: python -m app.ctl {start|stop|status}")
    sys.exit(fn())


if __name__ == "__main__":
    main()
