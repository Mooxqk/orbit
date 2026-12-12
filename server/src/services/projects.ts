// Projektfächer (z. B. PSE): Meilensteine statt Klausur, Stundenbudget aus den ECTS und Verlauf der Projektzeit.

import type { Db } from "../db.js";
import { addDays, parseYmd, startOfDay, startOfWeek, ymd } from "../lib/time.js";
import { getSubject, listSubjects } from "./subjects.js";
import { computeStats } from "./timetracking.js";

const DAY = 86_400_000;
/** Arbeitsaufwand pro ECTS-Punkt laut Modulhandbuch */
export const HOURS_PER_ECTS = 30;

export interface Milestone {
  id: number;
  subject_id: number;
  title: string;
  /** YYYY-MM-DD, null = Datum noch offen */
  due_date: string | null;
  note: string | null;
  done_at: string | null;
  created_at: string;
}

export interface MilestoneInput {
  title: string;
  due_date?: string | null;
  note?: string | null;
}

export function listMilestones(db: Db, subjectId?: number): Milestone[] {
  return db.all<Milestone>(
    `SELECT * FROM milestones ${subjectId ? "WHERE subject_id = ?" : ""} ORDER BY due_date IS NULL, due_date, id`,
    ...(subjectId ? [subjectId] : []),
  );
}

export function getMilestone(db: Db, id: number): Milestone | undefined {
  return db.get<Milestone>("SELECT * FROM milestones WHERE id = ?", id);
}

export function addMilestone(db: Db, subjectId: number, m: MilestoneInput, now = new Date()): Milestone {
  const r = db.run(
    "INSERT INTO milestones(subject_id, title, due_date, note, created_at) VALUES(?, ?, ?, ?, ?)",
    subjectId,
    m.title.trim(),
    m.due_date ?? null,
    m.note?.trim() || null,
    now.toISOString(),
  );
  return getMilestone(db, Number(r.lastInsertRowid))!;
}

export function updateMilestone(db: Db, id: number, patch: Partial<MilestoneInput> & { done?: boolean }, now = new Date()): Milestone | undefined {
  const cur = getMilestone(db, id);
  if (!cur) return undefined;
  db.run(
    "UPDATE milestones SET title = ?, due_date = ?, note = ?, done_at = ? WHERE id = ?",
    patch.title !== undefined ? patch.title.trim() : cur.title,
    patch.due_date !== undefined ? patch.due_date : cur.due_date,
    patch.note !== undefined ? patch.note?.trim() || null : cur.note,
    patch.done === undefined ? cur.done_at : patch.done ? (cur.done_at ?? now.toISOString()) : null,
    id,
  );
  return getMilestone(db, id);
}

export function deleteMilestone(db: Db, id: number): boolean {
  return db.run("DELETE FROM milestones WHERE id = ?", id).changes > 0;
}

/** Tage bis zum Meilenstein (0 = heute, negativ = vorbei). */
export function daysUntil(dueDate: string, now = new Date()): number {
  return Math.round((parseYmd(dueDate).getTime() - startOfDay(now).getTime()) / DAY);
}

/**
 * Nächster offener Meilenstein: der nächste mit Datum ab heute. Ein Meilenstein ohne Datum, der vor
 * diesem angelegt wurde, geht vor (z. B. „Zwischenpräsentation, Datum offen“ vor „Projektabschluss Ende März“).
 */
export function nextMilestone(db: Db, subjectId: number, now = new Date()): Milestone | null {
  const open = listMilestones(db, subjectId).filter((m) => !m.done_at);
  const today = ymd(now);
  const dated = open.find((m) => m.due_date && m.due_date >= today);
  const undated = open.filter((m) => !m.due_date).sort((a, b) => a.id - b.id)[0];
  if (dated && undated) return undated.id < dated.id ? undated : dated;
  return dated ?? undated ?? null;
}

export type UpcomingMilestone = Milestone & { code: string; color: string; daysLeft: number };

/** Offene Meilensteine mit Datum in den nächsten `days` Tagen (heute eingeschlossen), für Briefing und Rückblick. */
export function upcomingMilestones(db: Db, now = new Date(), days = 14): UpcomingMilestone[] {
  const subjects = new Map(listSubjects(db).map((s) => [s.id, s]));
  return listMilestones(db)
    .filter((m) => !m.done_at && m.due_date && subjects.has(m.subject_id))
    .map((m) => ({ ...m, code: subjects.get(m.subject_id)!.code, color: subjects.get(m.subject_id)!.color, daysLeft: daysUntil(m.due_date!, now) }))
    .filter((m) => m.daysLeft >= 0 && m.daysLeft <= days);
}

/** „PSE: Zwischenpräsentation heute“, „morgen“ oder „in 5 Tagen“ */
export function milestonePhrase(m: { code: string; title: string; daysLeft: number }): string {
  const when = m.daysLeft <= 0 ? "heute" : m.daysLeft === 1 ? "morgen" : `in ${m.daysLeft} Tagen`;
  return `${m.code}: ${m.title} ${when}`;
}

/* ------------------------------------------------------------------ Projektzeit */

export interface ProjectSettings {
  /** Projektbeginn (YYYY-MM-DD), sonst Semesterbeginn */
  start?: string;
  /** Vor Orbit schon gearbeitete Minuten, zählen zum Stand dazu */
  priorMinutes?: number;
  /** Arbeitsblöcke pro Woche im Lernplan (Stunden); ohne Angabe aus dem Richtwert, 2 bis 6 h */
  weeklyHours?: number;
}

/** Wochenziel für Projekt-Arbeitsblöcke in Minuten */
export function projectWeeklyMinutes(db: Db, subjectId: number, now = new Date()): number {
  return projectView(db, subjectId, now)?.weeklyMinutes ?? 0;
}

function weeklyFrom(settings: ProjectSettings, perWeekNeeded: number | null): number {
  if (settings.weeklyHours !== undefined && settings.weeklyHours !== null) return Math.max(0, Math.round(settings.weeklyHours * 60));
  return perWeekNeeded === null ? 240 : Math.max(120, Math.min(360, perWeekNeeded));
}

export function getProjectSettings(db: Db, subjectId: number): ProjectSettings {
  return db.getSetting<Record<string, ProjectSettings>>("project.settings", {})[String(subjectId)] ?? {};
}

export function setProjectSettings(db: Db, subjectId: number, patch: ProjectSettings): ProjectSettings {
  const all = db.getSetting<Record<string, ProjectSettings>>("project.settings", {});
  const next = { ...all[String(subjectId)], ...patch };
  for (const k of Object.keys(next) as (keyof ProjectSettings)[]) if (next[k] === undefined || next[k] === null) delete next[k];
  all[String(subjectId)] = next;
  db.setSetting("project.settings", all);
  return next;
}

export interface ProjectView {
  start: string;
  /** letzter Meilenstein mit Datum, null wenn keiner */
  end: string | null;
  ects: number | null;
  /** Richtwert: ECTS × 30 h, in Minuten */
  budgetMinutes: number | null;
  trackedMinutes: number;
  priorMinutes: number;
  totalMinutes: number;
  /** so viel wäre bei gleichmäßiger Verteilung bis heute fällig */
  expectedMinutes: number | null;
  pace: "ahead" | "ok" | "behind" | null;
  remainingMinutes: number | null;
  weeksLeft: number | null;
  perWeekNeededMinutes: number | null;
  /** Schnitt der letzten 4 Wochen */
  recentPerWeekMinutes: number;
  weeks: { week: string; minutes: number }[];
  byActivity: { activity: string; minutes: number }[];
  milestones: Milestone[];
  next: Milestone | null;
  /** Wochenziel für Arbeitsblöcke im Lernplan (Minuten) und ob es von Hand gesetzt ist */
  weeklyMinutes: number;
  weeklySet: boolean;
}

export function projectView(db: Db, subjectId: number, now = new Date()): ProjectView | null {
  const s = getSubject(db, subjectId);
  if (!s) return null;
  const settings = getProjectSettings(db, subjectId);
  const start = settings.start ?? db.getSetting<string>("semester.start", ymd(addDays(now, -60)));
  const milestones = listMilestones(db, subjectId);
  const dated = milestones.filter((m) => m.due_date).map((m) => m.due_date!);
  const end = dated.length ? dated.sort().at(-1)! : null;

  const from = parseYmd(start);
  const stats = computeStats(db, from < now ? from : addDays(now, -1), now, now);
  const mine = (rec: Record<string, number>) => rec[s.code] ?? 0;
  const trackedMinutes = Math.round(stats.bySubject.find((b) => b.subjectId === subjectId)?.minutes ?? 0);
  const priorMinutes = Math.max(0, Math.round(settings.priorMinutes ?? 0));
  const totalMinutes = trackedMinutes + priorMinutes;
  const budgetMinutes = s.ects ? Math.round(s.ects * HOURS_PER_ECTS * 60) : null;

  let expectedMinutes: number | null = null;
  let pace: ProjectView["pace"] = null;
  let remainingMinutes: number | null = null;
  let weeksLeft: number | null = null;
  let perWeekNeededMinutes: number | null = null;
  if (budgetMinutes !== null) remainingMinutes = Math.max(0, budgetMinutes - totalMinutes);
  if (budgetMinutes !== null && end) {
    const endAt = addDays(parseYmd(end), 1); // Ende des letzten Tages
    const span = endAt.getTime() - from.getTime();
    const frac = span > 0 ? Math.min(1, Math.max(0, (now.getTime() - from.getTime()) / span)) : 1;
    expectedMinutes = Math.round(budgetMinutes * frac);
    // Erst nach einer Woche bewerten, vorher sagt das Tempo noch nichts
    if (now.getTime() - from.getTime() >= 7 * DAY && expectedMinutes > 0) {
      const ratio = totalMinutes / expectedMinutes;
      pace = ratio >= 1.1 ? "ahead" : ratio >= 0.85 ? "ok" : "behind";
    }
    weeksLeft = Math.max(0, (endAt.getTime() - now.getTime()) / (7 * DAY));
    perWeekNeededMinutes = remainingMinutes === null ? null : weeksLeft >= 1 ? Math.round(remainingMinutes / weeksLeft) : remainingMinutes;
  }

  const recentFrom = addDays(now, -28);
  const recent = computeStats(db, recentFrom, now, now).bySubject.find((b) => b.subjectId === subjectId)?.minutes ?? 0;
  const firstWeek = startOfWeek(from > addDays(now, -7 * 15) ? from : addDays(now, -7 * 15));
  const weeks = stats.byWeek
    .map((w) => ({ week: w.week, minutes: Math.round(mine(w.bySubject)) }))
    .filter((w) => parseYmd(w.week) >= firstWeek);
  const byActivity = stats.byActivity
    .map((a) => ({ activity: a.activity, minutes: Math.round(mine(a.bySubject)) }))
    .filter((a) => a.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);

  return {
    start,
    end,
    ects: s.ects,
    budgetMinutes,
    trackedMinutes,
    priorMinutes,
    totalMinutes,
    expectedMinutes,
    pace,
    remainingMinutes,
    weeksLeft: weeksLeft === null ? null : Math.round(weeksLeft * 10) / 10,
    perWeekNeededMinutes,
    recentPerWeekMinutes: Math.round(recent / 4),
    weeks,
    byActivity,
    milestones,
    next: nextMilestone(db, subjectId, now),
    weeklyMinutes: weeklyFrom(settings, perWeekNeededMinutes),
    weeklySet: settings.weeklyHours !== undefined && settings.weeklyHours !== null,
  };
}
