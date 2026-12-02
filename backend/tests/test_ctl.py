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
