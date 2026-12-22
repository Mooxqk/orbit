// Übungsblätter: Typen, Texte und Kalender-Hilfen.
import { addDays, pad, startOfDay, ymd } from "./format";

export type SheetStatus = "open" | "working" | "submitted" | "graded" | "skipped";
export type SheetKind = "normal" | "bonus" | "excluded";
export type GoalKind = "points" | "pct" | "sheets";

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
  kind: SheetKind;
  note: string | null;
  /** geschätzter Aufwand in Minuten für den Lernplan; leer = Wert vom Fach oder Standard */
  est_minutes?: number | null;
  /** Aufwand, mit dem der Lernplan rechnet, und woher er kommt */
  est?: { minutes: number; source: "sheet" | "subject" | "default" };
  notion_id: string | null;
  notion_url: string | null;
  subject: { id: number; code: string; color: string } | null;
}

export interface SheetSummary {
  subjectId: number;
  code: string;
  name: string;
  color: string;
  mode: GoalKind | null;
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
  passed: number | null;
  requiredSheets: number | null;
  passPct: number | null;
  dropWorst: number;
  dropped: number;
  bonus: number;
  state: "safe" | "ok" | "tight" | "lost" | "unknown";
  next: { id: number; title: string; due_at: string } | null;
  notionGoal: boolean;
  expectedEstimated?: boolean;
  estimatedUntil?: string | null;
}

export interface SheetsData {
  /** Aufwand pro Blatt je Fach (Schlüssel = Fach-ID), in Minuten */
  sheetMinutes?: Record<string, number>;
  sheets: Sheet[];
  summary: SheetSummary[];
  notion: {
    available: boolean;
    mapping: SheetsMappingView | null;
    lastSync: { at: string; imported: number; updated: number; removed: number; goals: number } | null;
    goalsError: { at: string; message: string } | null;
  };
}

export interface SheetsMappingView {
  sourceId: string;
  sourceName: string;
  typeProp: string;
  typeValue: string;
  subject: string | null;
  points: string | null;
  max: string | null;
  due: string | null;
  status: string | null;
  statusOptions: Partial<Record<SheetStatus, string>>;
  relation: string | null;
  goals: { sourceId: string; sourceName: string; target: string | null; kind: "points" | "pct" } | null;
  goalsOff: boolean;
  pushNew: boolean;
}

export interface NotionSource {
  id: string;
  title: string;
  properties: { name: string; type: string; options?: string[] }[];
}

export const KIND_LABEL: Record<SheetKind, string> = {
  normal: "Zählt normal",
  bonus: "Bonus",
  excluded: "Zählt nicht",
};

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

/** Bestanden im Modus „Blätter bestehen“? (null: noch keine Punkte) */
export function sheetPassed(s: Pick<Sheet, "points" | "max_points">, passPct: number | null): boolean | null {
  if (s.points == null || passPct == null) return null;
  const r = s.max_points ? s.points / s.max_points : 1;
  return r >= passPct / 100 - 1e-9;
}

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
