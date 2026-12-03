"""Process-controller safety: stale PID files are cleaned up and unrelated processes are never claimed."""
import json
import os

import pytest

from app import ctl
from app.config import get_settings


@pytest.fixture
def run_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("TP_DATA_DIR", str(tmp_path))
    get_settings.cache_clear()
    get_settings().ensure_dirs()
    yield get_settings().run_dir
    get_settings.cache_clear()


def write_pid(run_dir, name, pid, ticks):
    (run_dir / f"{name}.pid").write_text(json.dumps({"pid": pid, "start_ticks": ticks, "cmd": ctl.MARKERS[name]}))


def test_dead_pid_is_stale_and_removed(run_dir):
    write_pid(run_dir, "backend", 2**22 + 12345, "1")  # no such process
    assert ctl.running("backend") is None
    assert not (run_dir / "backend.pid").exists()


def test_live_pid_without_our_marker_is_not_claimed(run_dir):
    # Our own test process is alive but is not the planner backend: must not be treated as ours.
    pid = os.getpid()
    write_pid(run_dir, "backend", pid, ctl._start_ticks(pid))
    assert ctl.running("backend") is None


def test_recycled_pid_with_different_start_time_is_not_claimed(run_dir):
    pid = os.getpid()
    write_pid(run_dir, "caddy", pid, "0")
    assert ctl.running("caddy") is None


def test_stop_when_nothing_runs_is_a_noop(run_dir, capsys):
    assert ctl.stop() == 0
    assert "not running" in capsys.readouterr().out


@pytest.mark.parametrize("address,expected", [
    (":8000", ("127.0.0.1", 8000, True)),
    ("192.168.1.5:8000", ("192.168.1.5", 8000, True)),
    ("http://planner.lan:8080", ("planner.lan", 8080, True)),
    ("planner.example.com", ("planner.example.com", 443, False)),
])
def test_site_address_parsing(address, expected):
    assert ctl._site_port(address) == expected


# --- Rendered Caddyfile ------------------------------------------------------------------

def render(monkeypatch, address):
    monkeypatch.setenv("TP_SITE_ADDRESS", address)
    get_settings.cache_clear()
    return ctl.render_caddyfile().read_text()


def adapt(path):
    """Caddy's own JSON for a rendered file (skipped if the caddy binary isn't available)."""
    import shutil
    import subprocess

    exe = ctl._caddy_bin()
    if not (os.path.exists(exe) or shutil.which(exe)):
        pytest.skip("caddy binary not available")
    out = subprocess.run([exe, "adapt", "--config", str(path), "--adapter", "caddyfile"],
                         capture_output=True, text=True, check=True).stdout
    return next(iter(json.loads(out)["apps"]["http"]["servers"].values()))


@pytest.mark.parametrize("address,site,bind", [
    ("127.0.0.1:8000", "http://:8000 {", "bind 127.0.0.1"),
    ("192.168.1.20:8000", "http://:8000 {", "bind 192.168.1.20"),
    ("http://127.0.0.1:8000", "http://:8000 {", "bind 127.0.0.1"),
    ("[::1]:8000", "http://:8000 {", "bind ::1"),
])
def test_ip_site_address_binds_that_ip_and_accepts_any_host(run_dir, monkeypatch, address, site, bind):
    text = render(monkeypatch, address)
    assert f"\n{site}\n\t{bind}\n" in text
    assert "auto_https off" in text


@pytest.mark.parametrize("address,site", [
    (":8000", "http://:8000 {"),
    ("localhost:8000", "http://localhost:8000 {"),
    ("http://planner.lan:8080", "http://planner.lan:8080 {"),
    ("planner.example.com", "planner.example.com {"),
])
def test_other_site_addresses_render_as_before_without_bind(run_dir, monkeypatch, address, site):
    text = render(monkeypatch, address)
    assert f"\n{site}\n" in text
    assert "\tbind " not in text
    assert ("auto_https off" in text) == (address != "planner.example.com")


def test_trusted_proxies_are_loopback_only(run_dir, monkeypatch):
    text = render(monkeypatch, ":8000")
    assert "trusted_proxies static 127.0.0.1/32 ::1/128" in text


def test_caddy_listens_on_loopback_only_and_routes_any_host(run_dir, monkeypatch):
    render(monkeypatch, "127.0.0.1:8000")
    srv = adapt(get_settings().run_dir / f"{ctl.MARKERS['caddy']}.Caddyfile")
    assert srv["listen"] == ["127.0.0.1:8000"]
    assert not any("host" in m for r in srv["routes"] for m in r.get("match", []))
    assert srv["trusted_proxies"] == {"source": "static", "ranges": ["127.0.0.1/32", "::1/128"]}


def test_all_interfaces_address_is_unchanged(run_dir, monkeypatch):
    render(monkeypatch, ":8000")
    srv = adapt(get_settings().run_dir / f"{ctl.MARKERS['caddy']}.Caddyfile")
    assert srv["listen"] == [":8000"]


@pytest.mark.parametrize("address,base", [
    (":8000", "http://127.0.0.1:8000"),
    ("127.0.0.1:8000", "http://127.0.0.1:8000"),
    ("192.168.1.20:8000", "http://192.168.1.20:8000"),
    ("[::1]:8000", "http://[::1]:8000"),
    ("localhost:8001", "http://127.0.0.1:8001"),
])
def test_local_probe_targets_the_bind_address(address, base):
    assert ctl._local_base(address) == base
