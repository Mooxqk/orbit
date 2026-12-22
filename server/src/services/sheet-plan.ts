// Übungsblätter im Lernplan: wie viel Arbeit pro Blatt noch offen ist und welche Blätter der Planer einplant.
// Die Verteilung selbst steckt in planner.ts (planStudy), das Anwenden und der Google-Abgleich in study.ts.

import type { Db } from "../db.js";
import { startOfDay } from "../lib/time.js";
import type { PlannerSheet } from "./planner.js";
import { listSheets, type Sheet } from "./sheets.js";
import { listSubjects } from "./subjects.js";

/** Ohne Angabe am Blatt oder Fach: so viele Minuten braucht ein Blatt (drei Stunden) */
export const SHEET_DEFAULT_MINUTES = 180;
export const SHEET_MIN_MINUTES = 15;
export const SHEET_MAX_MINUTES = 1200;

const SETTING = "sheets.minutes";

/** Aufwand pro Blatt je Fach (Schlüssel = Fach-ID), in Minuten */
export function subjectSheetMinutes(db: Db): Record<string, number> {
  return db.getSetting<Record<string, number>>(SETTING, {});
}

export function setSubjectSheetMinutes(db: Db, subjectId: number, minutes: number | null) {
  const all = { ...subjectSheetMinutes(db) };
  if (minutes == null) delete all[String(subjectId)];
  else all[String(subjectId)] = minutes;
  db.setSetting(SETTING, all);
  return all;
}

export interface SheetEstimateInfo {
  minutes: number;
  source: "sheet" | "subject" | "default";
}

/** Geschätzter Aufwand: erst das Blatt, dann das Fach, sonst der Standard */
export function sheetEstimate(sheet: Pick<Sheet, "est_minutes" | "subject_id">, perSubject: Record<string, number>): SheetEstimateInfo {
  if (sheet.est_minutes && sheet.est_minutes > 0) return { minutes: sheet.est_minutes, source: "sheet" };
  const own = sheet.subject_id != null ? perSubject[String(sheet.subject_id)] : undefined;
  if (own && own > 0) return { minutes: own, source: "subject" };
  return { minutes: SHEET_DEFAULT_MINUTES, source: "default" };
}

/** „Blatt 7“, sonst der Titel */
export function sheetLabel(s: Pick<Sheet, "number" | "title">): string {
  return s.number != null ? `Blatt ${s.number}` : s.title;
}

/** Wird dieses Blatt noch bearbeitet? (Abgegeben, bewertet oder übersprungen: nein; „zählt nicht“ auch nicht.) */
export function isWorkable(s: Pick<Sheet, "status" | "kind">): boolean {
  return (s.status === "open" || s.status === "working") && s.kind !== "excluded";
}

/**
 * Bereits für das Blatt gearbeitete Minuten: erledigte Blöcke voll, teilweise nach den gelernten Minuten,
 * dazu von Hand verschobene (angeheftete) offene Blöcke, die in der Zukunft liegen.
 */
export function sheetCreditMinutes(db: Db, now: Date): Map<number, number> {
  const rows = db.all<{ sheet_id: number; status: string; done_minutes: number | null; minutes: number }>(
    `SELECT sheet_id, status, done_minutes, (julianday(end_at) - julianday(start_at)) * 1440 AS minutes
     FROM study_blocks
     WHERE sheet_id IS NOT NULL AND (status IN ('done', 'partial') OR (status = 'planned' AND pinned = 1 AND start_at > ?))`,
    now.toISOString(),
  );
  const m = new Map<number, number>();
  for (const r of rows) {
    const share = r.status === "done" || r.status === "planned" ? 1 : r.done_minutes == null || r.minutes <= 0 ? 0.5 : Math.min(1, Math.max(0, r.done_minutes / r.minutes));
    m.set(r.sheet_id, (m.get(r.sheet_id) ?? 0) + r.minutes * share);
  }
  return m;
}

/** Offene Blätter mit Abgabe in der Zukunft, wie der Planer sie braucht. */
export function plannerSheets(db: Db, now: Date): PlannerSheet[] {
  const subjects = new Map(listSubjects(db).map((s) => [s.id, s]));
  const perSubject = subjectSheetMinutes(db);
  const credit = sheetCreditMinutes(db, now);
  const out: PlannerSheet[] = [];
  for (const s of listSheets(db)) {
    if (!s.due_at || s.subject_id == null || !isWorkable(s)) continue;
    const subject = subjects.get(s.subject_id);
    if (!subject) continue;
    const allDay = Boolean(s.due_all_day);
    const due = allDay ? startOfDay(new Date(s.due_at)) : new Date(s.due_at);
    // Ganztägig fällig heißt bis Ende des Tages; vorbei ist es erst danach
    const over = allDay ? startOfDay(now) > due : due <= now;
    if (over) continue;
    const minutes = Math.round(sheetEstimate(s, perSubject).minutes - (credit.get(s.id) ?? 0));
    if (minutes <= 10) continue;
    out.push({ id: s.id, subjectId: s.subject_id, code: subject.code, label: sheetLabel(s), due, allDay, minutes, started: s.status === "working" });
  }
  return out;
}
