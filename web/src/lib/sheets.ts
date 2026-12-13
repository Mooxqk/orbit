// Übungsblätter: Typen, Texte und Kalender-Hilfen.
import { addDays, pad, startOfDay, ymd } from "./format";

export type SheetStatus = "open" | "working" | "submitted" | "graded" | "skipped";

export interface Sheet {
  id: number;
  subject_id: number | null;
  number: number | null;
  title: string;
  due_at: string | null;
  due_all_day: number;
  points: number | null;
  max_points: number | null;
  status: SheetStatus;
  notion_id: string | null;
  notion_url: string | null;
  subject: { id: number; code: string; color: string } | null;
}

export interface SheetSummary {
  subjectId: number;
  code: string;
  name: string;
  color: string;
  sheets: number;
  graded: number;
  open: number;
  collected: number;
  possibleSoFar: number;
  rate: number | null;
  avgMax: number | null;
  totalPossible: number | null;
  target: number | null;
  targetPct: number | null;
  expected: number | null;
  needed: number | null;
  perSheet: number | null;
  perSheetPct: number | null;
  state: "safe" | "ok" | "tight" | "lost" | "unknown";
  next: { id: number; title: string; due_at: string } | null;
  notionGoal: boolean;
}

export interface SheetsData {
  sheets: Sheet[];
  summary: SheetSummary[];
  notion: {
    available: boolean;
    mapping: {
      sourceName: string;
      typeProp: string;
      typeValue: string;
      points: string | null;
      max: string | null;
      due: string | null;
      status: string | null;
      goals: { sourceName: string; target: string | null } | null;
      pushNew: boolean;
    } | null;
    lastSync: { at: string; imported: number; updated: number; removed: number; goals: number } | null;
  };
}

export const STATUS_LABEL: Record<SheetStatus, string> = {
  open: "Offen",
  working: "In Arbeit",
  submitted: "Abgegeben",
  graded: "Bewertet",
  skipped: "Ausgelassen",
};

export const STATE_LABEL: Record<SheetSummary["state"], string> = {
  safe: "Schein sicher",
  ok: "Auf Kurs",
  tight: "Knapp",
  lost: "Nicht mehr erreichbar",
  unknown: "Ziel fehlt",
};

export function sheetLabel(s: Pick<Sheet, "number" | "title">) {
  return s.number != null ? `Blatt ${s.number}` : s.title;
}

export const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ","));

export function pointsText(s: Pick<Sheet, "points" | "max_points">) {
  if (s.points == null) return s.max_points != null ? `– / ${num(s.max_points)}` : "–";
  return s.max_points != null ? `${num(s.points)} / ${num(s.max_points)}` : num(s.points);
}

/** Zu spät und noch nicht abgegeben? */
export function overdue(s: Sheet, now = new Date()) {
  if (!s.due_at || s.points != null || !["open", "working"].includes(s.status)) return false;
  const due = s.due_all_day ? addDays(startOfDay(new Date(s.due_at)), 1) : new Date(s.due_at);
  return due < now;
}

/** Wochen (Mo–So) eines Monats für die Kalenderansicht */
export function monthWeeks(year: number, month: number): Date[][] {
  const first = new Date(year, month, 1);
  const last = new Date(year, month + 1, 0);
  const start = addDays(first, -((first.getDay() + 6) % 7));
  const end = addDays(last, 6 - ((last.getDay() + 6) % 7));
  const weeks: Date[][] = [];
  for (let d = start; d <= end; d = addDays(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(d, i)));
  return weeks;
}

export const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

export function dayKey(iso: string) {
  return ymd(new Date(iso));
}

export function dueText(s: Pick<Sheet, "due_at" | "due_all_day">) {
  if (!s.due_at) return "ohne Abgabe";
  const d = new Date(s.due_at);
  return s.due_all_day ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.` : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
