#!/usr/bin/env python3
"""Ruft PFERD regelmäßig auf und meldet Orbit den Stand.

Konfiguration: /config/pferd.cfg, Zugangsdaten: /config/login.txt (nur hier, Orbit sieht beides nicht).
Status für Orbit: /pferd-status/status.json. Orbit legt dort die Datei `run-now` ab, wenn du „Jetzt prüfen“ drückst.

Einstellungen über Umgebungsvariablen (docker-compose.yml / .env):
  PFERD_INTERVAL_MINUTES  Abstand zwischen zwei Läufen (Standard 180)
  PFERD_JITTER_MINUTES    zufällige Verzögerung je Lauf, damit ILIAS nicht immer zur vollen Stunde belastet wird (Standard 10)
  PFERD_QUIET_FROM / _TO  Ruhezeit in vollen Stunden, in der nicht nach Plan synchronisiert wird (Standard 1 bis 6 Uhr)
  PFERD_TIMEOUT_MINUTES   ein Lauf wird nach so langer Zeit abgebrochen (Standard 60)
"""

import collections
import json
import os
import random
import re
import subprocess
import sys
import threading
import time
from datetime import datetime, timedelta

CONFIG = os.environ.get("PFERD_CONFIG", "/config/pferd.cfg")
LOGIN = os.environ.get("PFERD_LOGIN", "/config/login.txt")
STATUS_DIR = os.environ.get("PFERD_STATUS_DIR", "/pferd-status")
PFERD = os.environ.get("PFERD_CMD", "pferd")
INTERVAL = max(15, int(os.environ.get("PFERD_INTERVAL_MINUTES", "180")))
JITTER = max(0, int(os.environ.get("PFERD_JITTER_MINUTES", "10")))
QUIET_FROM = int(os.environ.get("PFERD_QUIET_FROM", "1"))
QUIET_TO = int(os.environ.get("PFERD_QUIET_TO", "6"))
TIMEOUT = max(5, int(os.environ.get("PFERD_TIMEOUT_MINUTES", "60")))
POLL = float(os.environ.get("PFERD_POLL_SECONDS", "5"))

STATUS_FILE = os.path.join(STATUS_DIR, "status.json")
TRIGGER_FILE = os.path.join(STATUS_DIR, "run-now")

# Anmeldung abgelehnt: nicht jede drei Stunden erneut versuchen, sonst sperrt das KIT das Konto
LOGIN_FAILED = re.compile(r"invalid credentials|invalid username|invalid password|incorrect credentials|login failed", re.I)
REPORT_LINE = re.compile(r"^\s+(Added|Changed|Deleted|Not deleted)\s+(.+?)\s*$")
REPORT_HEAD = re.compile(r"^Report for crawl:(.+?)\s*$")


def now() -> datetime:
    return datetime.now().astimezone()


def stamp(d: datetime | None) -> str | None:
    return d.isoformat(timespec="seconds") if d else None


def quiet(d: datetime) -> bool:
    if QUIET_FROM == QUIET_TO:
        return False
    if QUIET_FROM < QUIET_TO:
        return QUIET_FROM <= d.hour < QUIET_TO
    return d.hour >= QUIET_FROM or d.hour < QUIET_TO


def after_quiet(d: datetime) -> datetime:
    """Frühester Zeitpunkt ab d, der nicht in der Ruhezeit liegt."""
    while quiet(d):
        d = (d + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)
    return d


def next_after(d: datetime) -> datetime:
    return after_quiet(d + timedelta(minutes=INTERVAL, seconds=random.randint(0, JITTER * 60)))


def write_status(state: dict) -> None:
    state["version"] = 1
    state["updatedAt"] = stamp(now())
    tmp = STATUS_FILE + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(state, f, ensure_ascii=False)
        os.chmod(tmp, 0o644)
        os.replace(tmp, STATUS_FILE)
    except OSError as e:
        print(f"[pferd] Status nicht schreibbar: {e}", flush=True)


def login_mtime() -> float | None:
    try:
        return os.stat(LOGIN).st_mtime
    except OSError:
        return None


def parse_report(lines: list[str]) -> dict:
    added: list[str] = []
    changed: list[str] = []
    deleted = 0
    crawler = ""
    for line in lines:
        head = REPORT_HEAD.match(line)
        if head:
            crawler = head.group(1)
            continue
        m = REPORT_LINE.match(line)
        if not m or not crawler:
            continue
        kind, path = m.group(1), m.group(2).strip("'\"")
        full = f"{crawler}/{path}"
        if kind == "Added":
            added.append(full)
        elif kind == "Changed":
            changed.append(full)
        elif kind == "Deleted":
            deleted += 1
    return {"added": added[:500], "changed": changed[:500], "deleted": deleted}


def run_pferd(trigger: str, state: dict) -> dict:
    """Ein Lauf. Gibt den neuen Status zurück."""
    started = now()
    state = {**state, "state": "laeuft", "startedAt": stamp(started), "finishedAt": None, "trigger": trigger, "exitCode": None, "blocked": None, "timedOut": False, "tail": []}
    write_status(state)
    print(f"[pferd] {started:%d.%m. %H:%M} Synchronisiere ILIAS ({trigger}) ...", flush=True)
    lines: collections.deque[str] = collections.deque(maxlen=3000)
    try:
        proc = subprocess.Popen(
            [PFERD, "--config", CONFIG, "--no-status", "--report", "--no-check-for-updates"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
    except OSError as e:
        state.update(state="wartet", finishedAt=stamp(now()), exitCode=127, tail=[f"PFERD lässt sich nicht starten: {e}"])
        return state

    def reader() -> None:
        assert proc.stdout is not None
        for raw in proc.stdout:
            line = raw.rstrip("\n")
            lines.append(line)
            print(line, flush=True)

    t = threading.Thread(target=reader, daemon=True)
    t.start()
    timed_out = False
    last_write = time.monotonic()
    while proc.poll() is None:
        time.sleep(1)
        if (now() - started).total_seconds() > TIMEOUT * 60:
            timed_out = True
            proc.terminate()
            try:
                proc.wait(20)
            except subprocess.TimeoutExpired:
                proc.kill()
            break
        if time.monotonic() - last_write > 20:
            write_status({**state, "tail": [l for l in list(lines)[-12:] if l.strip()]})
            last_write = time.monotonic()
    t.join(5)
    code = proc.wait()
    all_lines = list(lines)
    tail = [l for l in all_lines if l.strip() and not REPORT_LINE.match(l) and not REPORT_HEAD.match(l) and not l.startswith(("Loading ", "Running "))][-40:]
    result = {**state, "state": "wartet", "finishedAt": stamp(now()), "exitCode": code, "timedOut": timed_out, "tail": tail, **parse_report(all_lines)}
    if code != 0 and LOGIN_FAILED.search("\n".join(all_lines)):
        result["blocked"] = "login"
        result["state"] = "pausiert"
    print(f"[pferd] fertig, Code {code}", flush=True)
    return result


def main() -> None:
    os.makedirs(STATUS_DIR, exist_ok=True)
    try:
        # Orbit läuft als anderer Benutzer und muss hier den Auftrag „Jetzt prüfen“ ablegen können
        os.chmod(STATUS_DIR, 0o777)
    except OSError:
        pass
    state: dict = {"state": "wartet", "intervalMinutes": INTERVAL, "added": [], "changed": [], "deleted": 0, "tail": []}
    next_run = now() + timedelta(seconds=20)
    blocked_mtime: float | None = None
    first = True
    while True:
        if not os.path.isfile(CONFIG):
            if state.get("state") != "ohne-config":
                print("[pferd] Keine /config/pferd.cfg gefunden. Vorlage: pferd/pferd.example.cfg nach pferd/pferd.cfg kopieren und anpassen.", flush=True)
                write_status({**state, "state": "ohne-config", "nextRunAt": None})
            state["state"] = "ohne-config"
            time.sleep(30)
            continue
        if state.get("state") == "ohne-config":
            state["state"] = "wartet"
            next_run = now() + timedelta(seconds=20)

        manual = os.path.exists(TRIGGER_FILE)
        due = now() >= next_run
        # nach abgelehnter Anmeldung erst wieder, wenn login.txt geändert wurde
        if state.get("blocked") == "login" and not manual and login_mtime() != blocked_mtime:
            state["blocked"] = None
            state["state"] = "wartet"
            due = True
        blocked = state.get("blocked") == "login"
        if manual or (due and not blocked):
            if manual:
                try:
                    os.remove(TRIGGER_FILE)
                except OSError:
                    pass
            elif quiet(now()):
                next_run = after_quiet(now()) + timedelta(seconds=random.randint(0, JITTER * 60))
                write_status({**state, "nextRunAt": stamp(next_run)})
                time.sleep(POLL)
                continue
            trigger = "manuell" if manual else ("start" if first else "zeitplan")
            first = False
            state = run_pferd(trigger, state)
            if state.get("blocked") == "login":
                blocked_mtime = login_mtime()
            next_run = next_after(now())
            state["nextRunAt"] = None if state.get("blocked") else stamp(next_run)
            write_status(state)
        elif state.get("nextRunAt") != stamp(next_run) and not blocked:
            state["nextRunAt"] = stamp(next_run)
            write_status(state)
        time.sleep(POLL)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
