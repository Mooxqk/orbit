import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "../db.js";
import { daysBetween, parseYmd } from "../lib/time.js";

export interface Subject {
  id: number;
  code: string;
  name: string;
  color: string;
  ects: number | null;
  ilias_match: string | null;
  archived: number;
  position: number;
  /** "exam" = Fach mit Klausur, "project" = Projektfach mit Meilensteinen (z. B. PSE) */
  kind: "exam" | "project";
}

export interface Exam {
  id: number;
  subject_id: number;
  title: string;
  starts_at: string;
  duration_min: number;
  location: string | null;
  review_days: number;
  effort_hours: number | null;
  notes: string | null;
  /** Letzter Tag für die Anmeldung (YYYY-MM-DD), null = nicht eingetragen */
  register_by: string | null;
  /** Letzter Tag für die Abmeldung (YYYY-MM-DD) */
  withdraw_by: string | null;
  /** 1 = zur Prüfung angemeldet (dann keine Anmelde-Erinnerung mehr, dafür die zur Abmeldung) */
  registered: number;
  /** Schon verschickte Fristen-Erinnerungen, kommagetrennt (reg7, reg1, wd7, wd1) */
  reminders_sent: string;
}

export interface Topic {
  id: number;
  subject_id: number;
  title: string;
  est_minutes: number;
  done_at: string | null;
  position: number;
  source: string;
  created_at: string;
}

interface SeedFile {
  subjects: { code: string; name: string; color: string; ects?: number; ilias_match?: string; kind?: "exam" | "project" }[];
  exams: { subject: string; title: string; starts_at: string; duration_min?: number; location?: string; review_days?: number }[];
  milestones?: { subject: string; title: string; due_date?: string; note?: string; done?: boolean }[];
  settings?: Record<string, unknown>;
}

function seedPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [path.resolve(here, "../../seed/defaults.json"), path.resolve(here, "../seed/defaults.json"), path.resolve(process.cwd(), "seed/defaults.json")];
  return candidates.find((p) => fs.existsSync(p)) ?? candidates[0];
}

/** Legt beim allerersten Start Fächer, Klausuren und Einstellungen aus seed/defaults.json an. */
export function seedIfEmpty(db: Db) {
  if (db.getSetting<boolean>("seeded", false)) return;
  const file = seedPath();
  if (!fs.existsSync(file)) {
    db.setSetting("seeded", true);
    return;
  }
  const seed = JSON.parse(fs.readFileSync(file, "utf8")) as SeedFile;
  db.tx(() => {
    seed.subjects.forEach((s, i) => {
      db.run(
        "INSERT OR IGNORE INTO subjects(code, name, color, ects, ilias_match, position, kind) VALUES(?, ?, ?, ?, ?, ?, ?)",
        s.code,
        s.name,
        s.color,
        s.ects ?? null,
        s.ilias_match ?? s.code,
        i,
        s.kind ?? "exam",
      );
    });
    const created = new Date().toISOString();
    for (const m of seed.milestones ?? []) {
      const subj = db.get<{ id: number }>("SELECT id FROM subjects WHERE code = ?", m.subject);
      if (!subj) continue;
      db.run(
        "INSERT INTO milestones(subject_id, title, due_date, note, done_at, created_at) VALUES(?, ?, ?, ?, ?, ?)",
        subj.id,
        m.title,
        m.due_date ?? null,
        m.note ?? null,
        m.done ? created : null,
        created,
      );
    }
    for (const e of seed.exams) {
      const subj = db.get<{ id: number }>("SELECT id FROM subjects WHERE code = ?", e.subject);
      if (!subj) continue;
      db.run(
        "INSERT INTO exams(subject_id, title, starts_at, duration_min, location, review_days) VALUES(?, ?, ?, ?, ?, ?)",
        subj.id,
        e.title,
        new Date(e.starts_at).toISOString(),
        e.duration_min ?? 120,
        e.location ?? null,
        e.review_days ?? 2,
      );
    }
    for (const [k, v] of Object.entries(seed.settings ?? {})) db.setSetting(k, v);
    db.setSetting("seeded", true);
  });
}

export function listSubjects(db: Db, includeArchived = false): Subject[] {
  return db.all<Subject>(`SELECT * FROM subjects ${includeArchived ? "" : "WHERE archived = 0"} ORDER BY position, code`);
}

export function getSubject(db: Db, id: number): Subject | undefined {
  return db.get<Subject>("SELECT * FROM subjects WHERE id = ?", id);
}

export function listExams(db: Db): (Exam & { code: string; color: string; subject_name: string })[] {
  return db.all("SELECT e.*, s.code, s.color, s.name AS subject_name FROM exams e JOIN subjects s ON s.id = e.subject_id ORDER BY e.starts_at");
}

/** Beginn der letzten Klausur je Fach (auch vergangene). Fächer ohne Klausur fehlen. */
export function lastExamBySubject(db: Db): Map<number, string> {
  return new Map(db.all<{ subject_id: number; last: string }>("SELECT subject_id, MAX(starts_at) AS last FROM exams GROUP BY subject_id").map((r) => [r.subject_id, r.last]));
}

export function upcomingExams(db: Db, now = new Date()) {
  return listExams(db).filter((e) => new Date(e.starts_at) > now);
}

export interface DeadlineReminder {
  examId: number;
  /** Merker in `reminders_sent`: reg7, reg1, wd7, wd1 */
  key: "reg7" | "reg1" | "wd7" | "wd1";
  body: string;
}

function daysUntil(date: string, now: Date): number {
  return daysBetween(now, parseYmd(date));
}

function whenText(days: number): string {
  return days <= 0 ? "heute" : days === 1 ? "morgen" : `in ${days} Tagen`;
}

/**
 * Fällige Erinnerungen an Anmelde- und Abmeldefristen (7 Tage und 1 Tag vorher).
 * Anmeldung nur, solange die Klausur nicht als angemeldet markiert ist; Abmeldung nur, wenn sie es ist.
 * Wer erst kurz vor der Frist eintippt, bekommt nur die dringendste Erinnerung statt zwei auf einmal.
 */
export function dueDeadlineReminders(db: Db, now = new Date()): DeadlineReminder[] {
  const out: DeadlineReminder[] = [];
  for (const e of upcomingExams(db, now)) {
    const sent = new Set(e.reminders_sent.split(",").filter(Boolean));
    const check = (date: string | null, short: "reg" | "wd", text: (when: string) => string) => {
      if (!date) return;
      const days = daysUntil(date, now);
      if (days < 0 || days > 7) return;
      if (days <= 1 && !sent.has(`${short}1`)) out.push({ examId: e.id, key: `${short}1`, body: text(whenText(days)) });
      else if (days > 1 && !sent.has(`${short}7`) && !sent.has(`${short}1`)) out.push({ examId: e.id, key: `${short}7`, body: text(whenText(days)) });
    };
    if (!e.registered) check(e.register_by, "reg", (when) => `Die Anmeldefrist für „${e.title}“ (${e.code}) endet ${when} (${ymdGerman(e.register_by!)}). Du bist noch nicht angemeldet.`);
    else check(e.withdraw_by, "wd", (when) => `Die Abmeldefrist für „${e.title}“ (${e.code}) endet ${when} (${ymdGerman(e.withdraw_by!)}). Du bist angemeldet.`);
  }
  return out;
}

function ymdGerman(s: string): string {
  const [y, m, d] = s.split("-");
  return `${d}.${m}.${y}`;
}

/** Merkt sich eine verschickte Erinnerung. Bei „1 Tag“ gilt die „7 Tage“-Erinnerung damit auch als erledigt. */
export function markDeadlineReminderSent(db: Db, r: DeadlineReminder) {
  const cur = db.get<{ reminders_sent: string }>("SELECT reminders_sent FROM exams WHERE id = ?", r.examId);
  if (!cur) return;
  const sent = new Set(cur.reminders_sent.split(",").filter(Boolean));
  sent.add(r.key);
  db.run("UPDATE exams SET reminders_sent = ? WHERE id = ?", [...sent].join(","), r.examId);
}

export function listTopics(db: Db, subjectId?: number): Topic[] {
  if (subjectId) return db.all<Topic>("SELECT * FROM topics WHERE subject_id = ? ORDER BY position, id", subjectId);
  return db.all<Topic>("SELECT * FROM topics ORDER BY subject_id, position, id");
}

/** Mehrere Themen auf einmal, eine Zeile pro Thema. Optional "| 120" oder "(2h)" für den Aufwand. */
export function parseTopicLines(text: string, defaultMinutes = 90): { title: string; minutes: number }[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*([-*•]|\d+[.)])\s*/, "").trim())
    .filter(Boolean)
    .map((line) => {
      let minutes = defaultMinutes;
      let title = line;
      const pipe = line.match(/^(.*?)\s*\|\s*(\d+(?:[.,]\d+)?)\s*(h|std|min)?\s*$/i);
      const paren = line.match(/^(.*?)\s*\((\d+(?:[.,]\d+)?)\s*(h|std|min)\)\s*$/i);
      const m = pipe ?? paren;
      if (m) {
        title = m[1].trim();
        const n = Number(m[2].replace(",", "."));
        const unit = (m[3] ?? (pipe ? "min" : "h")).toLowerCase();
        minutes = unit === "min" ? Math.round(n) : Math.round(n * 60);
      }
      return { title, minutes };
    });
}

export function addTopics(db: Db, subjectId: number, items: { title: string; minutes: number }[], source = "manual"): Topic[] {
  const maxPos = db.get<{ p: number | null }>("SELECT MAX(position) AS p FROM topics WHERE subject_id = ?", subjectId)?.p ?? -1;
  const now = new Date().toISOString();
  const ids: number[] = [];
  db.tx(() => {
    items.forEach((it, i) => {
      ids.push(db.run("INSERT INTO topics(subject_id, title, est_minutes, position, source, created_at) VALUES(?, ?, ?, ?, ?, ?)", subjectId, it.title, it.minutes, maxPos + 1 + i, source, now).lastInsertRowid);
    });
  });
  return ids.map((id) => db.get<Topic>("SELECT * FROM topics WHERE id = ?", id)!);
}

/** Lernfortschritt pro Fach: Themen gesamt/erledigt, Minuten gesamt/erledigt. */
export function subjectProgress(db: Db) {
  return db.all<{ subject_id: number; total: number; done: number; minutes_total: number; minutes_done: number }>(
    `SELECT subject_id, COUNT(*) AS total, SUM(done_at IS NOT NULL) AS done,
            SUM(est_minutes) AS minutes_total, SUM(CASE WHEN done_at IS NOT NULL THEN est_minutes ELSE 0 END) AS minutes_done
     FROM topics GROUP BY subject_id`,
  );
}
