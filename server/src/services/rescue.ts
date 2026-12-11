import type { Db } from "../db.js";
import { addDays, parseHm, startOfDay, ymd } from "../lib/time.js";
import { planStudy, PlannerInput, PlannerRules, PlanResult } from "./planner.js";
import { applyPlan, buildPlannerInput, calendarBusy, setExtraDays } from "./study.js";
import { upcomingExams } from "./subjects.js";

/**
 * Rückstand: Für ein Fach passt nicht mehr aller Stoff vor die Klausur. Orbit rechnet durch,
 * was konkret hilft (zusätzliche Lerntage, mehr Blöcke, längere Tage), und zeigt, wie viel
 * davon jeweils wieder hineinpasst. Übernehmen ändert die Lernregeln oder trägt die Tage ein
 * und plant neu; alles lässt sich unter Lernregeln bzw. Lernplan wieder zurückstellen.
 */

export interface Behind {
  examId: number;
  subjectId: number;
  code: string;
  startsAt: string;
  /** So viel Stoff passt im jetzigen Plan nicht mehr hinein */
  missingMinutes: number;
}

export type RescueKey = "extraDays" | "moreBlocks" | "longerDays";

export interface RescueOption {
  key: RescueKey;
  label: string;
  /** z. B. „So 14.02.“ oder „gilt für alle Klausurphasen“ */
  detail: string;
  /** So viel vom Fehlenden passt damit wieder hinein */
  gainMinutes: number;
  /** Danach passt alles */
  fits: boolean;
}

export interface Rescue {
  behind: Behind[];
  options: RescueOption[];
  /** Fehlt auch mit allen Vorschlägen zusammen noch */
  restMinutes: number;
}

const MAX_BLOCKS = 6;
const LATEST_END = 22 * 60;
const WEEKDAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

const dayLabel = (d: string) => {
  const [y, m, day] = d.split("-").map(Number);
  return `${WEEKDAY[new Date(y, m - 1, day).getDay()]} ${String(day).padStart(2, "0")}.${String(m).padStart(2, "0")}.`;
};

function missingFor(result: PlanResult, subjects: Set<number>): number {
  return result.unplaced.filter((u) => subjects.has(u.subjectId)).reduce((sum, u) => sum + u.minutes, 0);
}

interface Variant {
  key: RescueKey;
  label: string;
  detail: string;
  apply: (input: PlannerInput) => PlannerInput;
  /** Was beim Übernehmen dauerhaft gespeichert wird */
  commit: (db: Db, now: Date) => void;
}

function variants(db: Db, input: PlannerInput, behind: Behind[], now: Date): Variant[] {
  const rules = input.rules;
  const out: Variant[] = [];
  const last = new Date(Math.max(...behind.map((b) => new Date(b.startsAt).getTime())));
  const first = new Date(Math.min(...behind.map((b) => new Date(b.startsAt).getTime())));

  // 1) Freie Wochentage bis zur Klausur dazunehmen (meist Sonntage)
  const extra: string[] = [];
  for (let d = startOfDay(now); d < startOfDay(last); d = addDays(d, 1)) {
    const key = ymd(d);
    if (!rules.freeWeekdays.includes(d.getDay())) continue;
    if (input.daysOff?.includes(key) || input.extraDays?.includes(key)) continue;
    extra.push(key);
  }
  if (extra.length) {
    out.push({
      key: "extraDays",
      label: extra.length === 1 ? `${dayLabel(extra[0])} dazunehmen` : `${extra.length} freie Tage dazunehmen`,
      detail: extra.length === 1 ? "sonst ein freier Tag" : extra.length <= 3 ? extra.map(dayLabel).join(", ") : `${dayLabel(extra[0])} bis ${dayLabel(extra[extra.length - 1])}`,
      apply: (i) => ({ ...i, extraDays: [...(i.extraDays ?? []), ...extra] }),
      commit: (db, now) => void setExtraDays(db, extra, true, now),
    });
  }

  // 2) Ein Block mehr am Tag (in der Klausurphase, wenn die Klausur schon darin liegt)
  const daysToFirst = Math.round((startOfDay(first).getTime() - startOfDay(now).getTime()) / 86_400_000);
  const inPhase = rules.examPhaseDays > 0 && daysToFirst <= rules.examPhaseDays;
  if (inPhase && rules.examPhaseMaxBlocksPerDay < MAX_BLOCKS) {
    const n = Math.max(rules.maxBlocksPerDay, rules.examPhaseMaxBlocksPerDay) + 1;
    const patch: Partial<PlannerRules> = { examPhaseMaxBlocksPerDay: n };
    out.push({
      key: "moreBlocks",
      label: `Bis zu ${n} Blöcke am Tag`,
      detail: "nur in der Klausurphase",
      apply: (i) => ({ ...i, rules: { ...i.rules, ...patch } }),
      commit: (db) => saveRules(db, patch),
    });
  } else if (!inPhase && rules.maxBlocksPerDay < MAX_BLOCKS) {
    const n = rules.maxBlocksPerDay + 1;
    const patch: Partial<PlannerRules> = { maxBlocksPerDay: n, examPhaseMaxBlocksPerDay: Math.max(n, rules.examPhaseMaxBlocksPerDay) };
    out.push({
      key: "moreBlocks",
      label: `Bis zu ${n} Blöcke am Tag`,
      detail: "gilt für alle Lerntage",
      apply: (i) => ({ ...i, rules: { ...i.rules, ...patch } }),
      commit: (db) => saveRules(db, patch),
    });
  }

  // 3) Abends eine Stunde länger
  const end = parseHm(rules.dayEnd);
  if (end + 60 <= LATEST_END) {
    const hm = `${String(Math.floor((end + 60) / 60)).padStart(2, "0")}:${String((end + 60) % 60).padStart(2, "0")}`;
    const patch: Partial<PlannerRules> = { dayEnd: hm };
    out.push({
      key: "longerDays",
      label: `Bis ${hm.replace(/^0/, "")} Uhr lernen`,
      detail: `statt bis ${rules.dayEnd.replace(/^0/, "")} Uhr`,
      apply: (i) => ({ ...i, rules: { ...i.rules, ...patch } }),
      commit: (db) => saveRules(db, patch),
    });
  }
  return out;
}

function saveRules(db: Db, patch: Partial<PlannerRules>) {
  db.setSetting("planner.rules", { ...db.getSetting<Partial<PlannerRules>>("planner.rules", {}), ...patch });
}

async function prepare(db: Db, now: Date) {
  const exams = upcomingExams(db, now);
  if (!exams.length) return null;
  const { busy } = await calendarBusy(db, now, new Date(exams[exams.length - 1].starts_at));
  const input = buildPlannerInput(db, now, busy);
  const base = planStudy(input);
  const codes = new Map(exams.map((e) => [e.id, e]));
  const behind: Behind[] = [];
  for (const r of base.exams) {
    if (r.status !== "rueckstand") continue;
    const missing = missingFor(base, new Set([r.subjectId]));
    if (missing <= 0) continue;
    behind.push({ examId: r.examId, subjectId: r.subjectId, code: r.label, startsAt: codes.get(r.examId)?.starts_at ?? "", missingMinutes: missing });
  }
  return { input, base, behind };
}

export async function rescueOptions(db: Db, now = new Date()): Promise<Rescue> {
  const p = await prepare(db, now);
  if (!p || !p.behind.length) return { behind: [], options: [], restMinutes: 0 };
  const subjects = new Set(p.behind.map((b) => b.subjectId));
  const before = missingFor(p.base, subjects);
  const options: RescueOption[] = [];
  let all = p.input;
  for (const v of variants(db, p.input, p.behind, now)) {
    const after = missingFor(planStudy(v.apply(p.input)), subjects);
    const gain = before - after;
    if (gain < 30) continue;
    options.push({ key: v.key, label: v.label, detail: v.detail, gainMinutes: gain, fits: after === 0 });
    all = v.apply(all);
  }
  const restMinutes = options.length ? missingFor(planStudy(all), subjects) : before;
  return { behind: p.behind, options, restMinutes };
}

/** Einen Vorschlag übernehmen (oder alle mit „all“) und neu planen. */
export async function applyRescue(db: Db, keys: RescueKey[], now = new Date()) {
  const p = await prepare(db, now);
  if (!p) return { applied: [] as RescueKey[], rescue: await rescueOptions(db, now) };
  const applied: RescueKey[] = [];
  if (!p.behind.length) return { applied: [] as RescueKey[], rescue: await rescueOptions(db, now) };
  for (const v of variants(db, p.input, p.behind, now)) {
    if (!keys.includes(v.key)) continue;
    v.commit(db, now);
    applied.push(v.key);
  }
  if (applied.length && db.getSetting("planner.lastApplied", null)) await applyPlan(db, now);
  return { applied, rescue: await rescueOptions(db, now) };
}

/** Rückstand aus dem zuletzt übernommenen Plan, ohne neu zu rechnen (fürs Briefing). */
export function behindFromReport(report: { exams: PlanResult["exams"]; unplaced: PlanResult["unplaced"] } | null): { subjectId: number; code: string; missingMinutes: number }[] {
  if (!report) return [];
  return report.exams
    .filter((e) => e.status === "rueckstand")
    .map((e) => ({ subjectId: e.subjectId, code: e.label, missingMinutes: report.unplaced.filter((u) => u.subjectId === e.subjectId).reduce((s, u) => s + u.minutes, 0) }))
    .filter((b) => b.missingMinutes > 0);
}
