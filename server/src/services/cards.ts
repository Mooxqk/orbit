import type { Db } from "../db.js";
import { addDays, startOfDay } from "../lib/time.js";

export interface Card {
  id: number;
  subject_id: number;
  topic_id: number | null;
  front: string;
  back: string;
  source: string;
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string;
  last_reviewed: string | null;
  suspended: number;
  created_at: string;
}

/** 1 = Nochmal, 2 = Schwer, 3 = Gut, 4 = Leicht */
export type Rating = 1 | 2 | 3 | 4;

export interface Scheduled {
  ease: number;
  interval_days: number;
  reps: number;
  lapses: number;
  due_at: string;
}

const RELEARN_MIN = 10;

/**
 * Wiederholungsplan nach SM-2 (vereinfacht). Vor einer Klausur rückt der nächste
 * Termin spätestens auf den Vortag, damit jede Karte vorher noch einmal drankommt.
 */
export function schedule(card: Pick<Card, "ease" | "interval_days" | "reps" | "lapses">, rating: Rating, now: Date, examAt: Date | null = null): Scheduled {
  let { ease, reps, lapses } = card;
  let interval: number;
  if (rating === 1) {
    if (reps > 0) lapses++;
    ease = Math.max(1.3, ease - 0.2);
    return { ease, interval_days: 0, reps: 0, lapses, due_at: new Date(now.getTime() + RELEARN_MIN * 60_000).toISOString() };
  }
  if (reps === 0) interval = rating === 4 ? 4 : rating === 3 ? 1 : 1;
  else if (reps === 1) interval = rating === 2 ? 3 : rating === 3 ? 6 : 8;
  else interval = card.interval_days * (rating === 2 ? 1.2 : rating === 3 ? ease : ease * 1.3);
  if (rating === 2) ease = Math.max(1.3, ease - 0.15);
  if (rating === 4) ease = ease + 0.15;
  interval = Math.max(1, Math.round(interval));
  reps++;
  let due = startOfDay(addDays(now, interval));
  if (examAt && examAt > now) {
    const lastChance = startOfDay(addDays(examAt, -1));
    // Am Vorabend oder Klausurtag selbst nicht mehr vorziehen: sonst wäre alles, was er am Vorabend
    // wiederholt, am Klausurtag gleich wieder fällig. Nach der Klausur ruht das Fach ohnehin.
    if (due > lastChance && lastChance > startOfDay(now)) {
      due = lastChance;
      interval = Math.max(1, Math.round((due.getTime() - startOfDay(now).getTime()) / 86_400_000));
    }
  }
  return { ease: Math.round(ease * 100) / 100, interval_days: interval, reps, lapses, due_at: due.toISOString() };
}

export function intervalLabel(s: Scheduled, now: Date): string {
  const min = (new Date(s.due_at).getTime() - now.getTime()) / 60_000;
  if (min < 60) return `${Math.max(1, Math.round(min))} min`;
  const d = s.interval_days;
  if (d < 30) return `${d} T`;
  if (d < 365) return `${Math.round(d / 30)} Mon.`;
  return `${(d / 365).toFixed(1).replace(".", ",")} J.`;
}

/** Zeilen wie "Frage | Antwort", "Frage :: Antwort" oder mit Tab getrennt. */
export function parseCardLines(text: string): { front: string; back: string }[] {
  const out: { front: string; back: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*([-*•]|\d+[.)]|\[[ xX]\])\s*/, "").trim();
    if (!line) continue;
    const m = line.match(/^(.+?)\s*(?:\t|::|\s\|\s|\s→\s|\s->\s)\s*(.+)$/);
    if (m) out.push({ front: m[1].trim(), back: m[2].trim() });
  }
  return out;
}

export function nextExamFor(db: Db, subjectId: number, now = new Date()): Date | null {
  const row = db.get<{ starts_at: string }>("SELECT starts_at FROM exams WHERE subject_id = ? AND starts_at > ? ORDER BY starts_at LIMIT 1", subjectId, now.toISOString());
  return row ? new Date(row.starts_at) : null;
}

export function addCards(db: Db, subjectId: number, items: { front: string; back: string; topic_id?: number | null }[], source = "manual", now = new Date()): Card[] {
  const ids: number[] = [];
  const existing = new Set(db.all<{ front: string }>("SELECT front FROM cards WHERE subject_id = ?", subjectId).map((c) => c.front.trim().toLowerCase()));
  db.tx(() => {
    for (const it of items) {
      const key = it.front.trim().toLowerCase();
      if (!key || !it.back.trim() || existing.has(key)) continue;
      existing.add(key);
      ids.push(
        db.run(
          "INSERT INTO cards(subject_id, topic_id, front, back, source, due_at, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)",
          subjectId,
          it.topic_id ?? null,
          it.front.trim(),
          it.back.trim(),
          source,
          now.toISOString(),
          now.toISOString(),
        ).lastInsertRowid,
      );
    }
  });
  return ids.map((id) => db.get<Card>("SELECT * FROM cards WHERE id = ?", id)!);
}

export function newPerDay(db: Db): number {
  return db.getSetting<number>("cards.newPerDay", 20);
}

function newSeenToday(db: Db, now: Date, subjectId?: number): number {
  const since = startOfDay(now).toISOString();
  if (subjectId)
    return db.get<{ c: number }>("SELECT COUNT(*) AS c FROM card_reviews r JOIN cards c ON c.id = r.card_id WHERE r.was_new = 1 AND r.at >= ? AND c.subject_id = ?", since, subjectId)?.c ?? 0;
  return db.get<{ c: number }>("SELECT COUNT(*) AS c FROM card_reviews WHERE was_new = 1 AND at >= ?", since)?.c ?? 0;
}

/**
 * Fächer, deren Klausur vorbei ist und für die keine weitere ansteht. Ihre Karten ruhen:
 * Sie tauchen nicht mehr in „Alle lernen“, im Briefing oder im Widget auf, lassen sich
 * aber über das Fach gezielt weiterlernen. Fächer ganz ohne Klausur (z. B. PSE) ruhen nie.
 */
export function restingSubjects(db: Db, now = new Date()): Set<number> {
  const rows = db.all<{ subject_id: number }>("SELECT subject_id FROM exams GROUP BY subject_id HAVING MAX(starts_at) <= ?", now.toISOString());
  return new Set(rows.map((r) => r.subject_id));
}

/** Fällige Karten zuerst, dann neue bis zum Tageslimit. */
export function queue(db: Db, opts: { subjectId?: number; limit?: number } = {}, now = new Date()): Card[] {
  const limit = opts.limit ?? 100;
  const resting = opts.subjectId ? [] : [...restingSubjects(db, now)];
  const where = opts.subjectId ? "AND subject_id = ?" : resting.length ? `AND subject_id NOT IN (${resting.map(Number).join(",")})` : "";
  const params = opts.subjectId ? [opts.subjectId] : [];
  const due = db.all<Card>(`SELECT * FROM cards WHERE suspended = 0 AND last_reviewed IS NOT NULL AND due_at <= ? ${where} ORDER BY due_at LIMIT ${limit}`, now.toISOString(), ...params);
  const room = Math.max(0, newPerDay(db) - newSeenToday(db, now));
  const fresh =
    room > 0
      ? db.all<Card>(
          `SELECT * FROM cards WHERE suspended = 0 AND last_reviewed IS NULL AND created_at <= ? ${where} ORDER BY created_at, id LIMIT ${Math.min(room, limit)}`,
          now.toISOString(),
          ...params,
        )
      : [];
  return [...due, ...fresh].slice(0, limit);
}

export function review(db: Db, id: number, rating: Rating, now = new Date()): Card | undefined {
  const card = db.get<Card>("SELECT * FROM cards WHERE id = ?", id);
  if (!card) return undefined;
  const s = schedule(card, rating, now, nextExamFor(db, card.subject_id, now));
  db.tx(() => {
    db.run(
      "UPDATE cards SET ease = ?, interval_days = ?, reps = ?, lapses = ?, due_at = ?, last_reviewed = ? WHERE id = ?",
      s.ease,
      s.interval_days,
      s.reps,
      s.lapses,
      s.due_at,
      now.toISOString(),
      id,
    );
    db.run("INSERT INTO card_reviews(card_id, rating, was_new, at, interval_days) VALUES(?, ?, ?, ?, ?)", id, rating, card.last_reviewed ? 0 : 1, now.toISOString(), s.interval_days);
  });
  return db.get<Card>("SELECT * FROM cards WHERE id = ?", id);
}

export function previews(db: Db, card: Card, now = new Date()): Record<Rating, string> {
  const exam = nextExamFor(db, card.subject_id, now);
  return {
    1: intervalLabel(schedule(card, 1, now, exam), now),
    2: intervalLabel(schedule(card, 2, now, exam), now),
    3: intervalLabel(schedule(card, 3, now, exam), now),
    4: intervalLabel(schedule(card, 4, now, exam), now),
  };
}

export interface CardSummary {
  due: number;
  fresh: number;
  /** Wie viele neue Karten heute noch drankommen dürfen (Tageslimit minus schon gesehene) */
  room: number;
  reviewedToday: number;
  total: number;
  bySubject: { subjectId: number; code: string; color: string; due: number; fresh: number; total: number; mature: number; resting: boolean }[];
}

export function cardSummary(db: Db, now = new Date()): CardSummary {
  const rows = db.all<{ id: number; code: string; color: string; due: number; fresh: number; total: number; mature: number }>(
    `SELECT s.id, s.code, s.color,
       SUM(CASE WHEN c.suspended = 0 AND c.last_reviewed IS NOT NULL AND c.due_at <= ? THEN 1 ELSE 0 END) AS due,
       SUM(CASE WHEN c.suspended = 0 AND c.last_reviewed IS NULL THEN 1 ELSE 0 END) AS fresh,
       COUNT(c.id) AS total,
       SUM(CASE WHEN c.interval_days >= 21 THEN 1 ELSE 0 END) AS mature
     FROM subjects s LEFT JOIN cards c ON c.subject_id = s.id
     WHERE s.archived = 0 GROUP BY s.id ORDER BY s.position, s.id`,
    now.toISOString(),
  );
  const room = Math.max(0, newPerDay(db) - newSeenToday(db, now));
  const resting = restingSubjects(db, now);
  const active = rows.filter((r) => !resting.has(r.id));
  const freshTotal = active.reduce((a, r) => a + (r.fresh ?? 0), 0);
  return {
    due: active.reduce((a, r) => a + (r.due ?? 0), 0),
    fresh: Math.min(room, freshTotal),
    room,
    reviewedToday: db.get<{ c: number }>("SELECT COUNT(*) AS c FROM card_reviews WHERE at >= ?", startOfDay(now).toISOString())?.c ?? 0,
    total: rows.reduce((a, r) => a + r.total, 0),
    bySubject: rows.map((r) => ({ subjectId: r.id, code: r.code, color: r.color, due: r.due ?? 0, fresh: r.fresh ?? 0, total: r.total, mature: r.mature ?? 0, resting: resting.has(r.id) })),
  };
}
