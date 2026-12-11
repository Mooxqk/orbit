import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { addDays, parseYmd, ymd } from "../lib/time.js";

/** Text für iCalendar maskieren. */
function esc(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Zeilen auf 75 Bytes falten (RFC 5545). */
function fold(line: string): string {
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += b;
  }
  out.push(cur);
  return out.join("\r\n ");
}

const utc = (iso: string | Date) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateOnly = (d: Date) => ymd(d).replace(/-/g, "");

const STATUS_PREFIX: Record<string, string> = { done: "✓ ", partial: "◐ ", missed: "✗ ", skipped: "– " };

export function buildIcs(db: Db, now = new Date(), opts: { blocks?: boolean; exams?: boolean; tasks?: boolean } = {}): string {
  const want = { blocks: true, exams: true, tasks: true, ...opts };
  const stamp = utc(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Orbit//Lernplan//DE",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Orbit",
    "X-WR-TIMEZONE:Europe/Berlin",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  const event = (uid: string, fields: string[]) => {
    lines.push("BEGIN:VEVENT", `UID:${uid}@orbit`, `DTSTAMP:${stamp}`, ...fields, "END:VEVENT");
  };

  if (want.blocks) {
    const blocks = db.all<{ id: number; title: string; start_at: string; end_at: string; status: string; kind: string; code: string }>(
      `SELECT b.id, b.title, b.start_at, b.end_at, b.status, b.kind, s.code FROM study_blocks b JOIN subjects s ON s.id = b.subject_id
       WHERE b.status NOT IN ('cancelled', 'skipped') AND b.end_at > ? AND b.start_at < ? ORDER BY b.start_at`,
      addDays(now, -14).toISOString(),
      addDays(now, 120).toISOString(),
    );
    for (const b of blocks) {
      event(`block-${b.id}`, [
        `DTSTART:${utc(b.start_at)}`,
        `DTEND:${utc(b.end_at)}`,
        `SUMMARY:${esc((STATUS_PREFIX[b.status] ?? "") + b.title)}`,
        `DESCRIPTION:${esc(`${b.kind === "review" ? "Wiederholung" : "Lernblock"} ${b.code}. In Orbit abhaken: ${config.publicUrl}/`)}`,
        `CATEGORIES:${esc(b.code)}`,
        "TRANSP:OPAQUE",
      ]);
    }
  }

  if (want.exams) {
    const exams = db.all<{ id: number; title: string; starts_at: string; duration_min: number; location: string | null }>("SELECT id, title, starts_at, duration_min, location FROM exams ORDER BY id");
    const seen = new Set<string>();
    for (const e of exams) {
      // gemeinsame Klausur zweier Fächer nur einmal
      if (seen.has(e.starts_at)) continue;
      seen.add(e.starts_at);
      const end = new Date(new Date(e.starts_at).getTime() + e.duration_min * 60_000);
      event(`exam-${e.id}`, [`DTSTART:${utc(e.starts_at)}`, `DTEND:${utc(end)}`, `SUMMARY:${esc(e.title)}`, ...(e.location ? [`LOCATION:${esc(e.location)}`] : []), "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${esc(e.title)}`, "TRIGGER:-P1D", "END:VALARM"]);
    }
  }

  if (want.exams) {
    // Projekt-Fristen (z. B. PSE-Präsentationen) als ganztägige Termine
    const ms = db.all<{ id: number; title: string; due_date: string; code: string }>(
      "SELECT m.id, m.title, m.due_date, s.code FROM milestones m JOIN subjects s ON s.id = m.subject_id WHERE m.due_date IS NOT NULL AND m.done_at IS NULL",
    );
    for (const m of ms) {
      const d = parseYmd(m.due_date);
      event(`milestone-${m.id}`, [`DTSTART;VALUE=DATE:${dateOnly(d)}`, `DTEND;VALUE=DATE:${dateOnly(addDays(d, 1))}`, `SUMMARY:${esc(`${m.code}: ${m.title}`)}`, "TRANSP:TRANSPARENT"]);
    }
  }

  if (want.tasks) {
    const tasks = db.all<{ id: number; title: string; due_at: string; all_day: number }>("SELECT id, title, due_at, all_day FROM tasks WHERE done_at IS NULL AND due_at IS NOT NULL AND due_at > ?", addDays(now, -30).toISOString());
    for (const t of tasks) {
      const due = new Date(t.due_at);
      if (t.all_day) event(`task-${t.id}`, [`DTSTART;VALUE=DATE:${dateOnly(due)}`, `DTEND;VALUE=DATE:${dateOnly(addDays(due, 1))}`, `SUMMARY:${esc(`☐ ${t.title}`)}`, "TRANSP:TRANSPARENT"]);
      else event(`task-${t.id}`, [`DTSTART:${utc(due)}`, `DTEND:${utc(due)}`, `SUMMARY:${esc(`☐ ${t.title}`)}`, "TRANSP:TRANSPARENT"]);
    }
  }

  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}

export function feedSecret(db: Db): string | null {
  return db.getSetting<string | null>("calendar.feedSecret", null);
}

export function newFeedSecret(db: Db): string {
  const s = randomBytes(24).toString("base64url");
  db.setSetting("calendar.feedSecret", s);
  return s;
}

export function feedUrl(secret: string): string {
  return `${config.publicUrl}/api/feed/${secret}.ics`;
}

export function checkFeedSecret(db: Db, given: string): boolean {
  const s = feedSecret(db);
  if (!s) return false;
  const a = Buffer.from(s);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
