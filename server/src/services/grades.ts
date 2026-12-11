// Studium: Module mit ECTS und Note (auch aus früheren Semestern), Fortschritt und Notenschnitt.

import type { Db } from "../db.js";
import { listSubjects } from "./subjects.js";

export type ModuleStatus = "passed" | "planned" | "failed";

export interface Module {
  id: number;
  /** „WS 26/27“ oder „SS 26“ */
  semester: string;
  title: string;
  ects: number;
  /** 1,0 bis 5,0; null = unbenotet oder noch offen */
  grade: number | null;
  status: ModuleStatus;
  /** zählt für den Schnitt (z. B. nicht bei Mehrleistungen) */
  counts: boolean;
  subject_id: number | null;
  note: string | null;
  created_at: string;
}

export interface ModuleInput {
  semester: string;
  title: string;
  ects: number;
  grade?: number | null;
  status?: ModuleStatus;
  counts?: boolean;
  subject_id?: number | null;
  note?: string | null;
}

/** Bachelor Informatik am KIT */
export const DEFAULT_TARGET_ECTS = 180;

type ModuleRow = Omit<Module, "counts"> & { counts: number };
const fromRow = (r: ModuleRow): Module => ({ ...r, counts: r.counts === 1 });

/** KIT: Wintersemester 1.10. bis 31.3., Sommersemester 1.4. bis 30.9. */
export function semesterOf(date: Date): string {
  const y = date.getFullYear() % 100;
  const m = date.getMonth() + 1;
  if (m >= 4 && m <= 9) return `SS ${pad(y)}`;
  const start = m >= 10 ? y : (y + 99) % 100;
  return `WS ${pad(start)}/${pad((start + 1) % 100)}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Sortierschlüssel: SS 26 < WS 26/27 < SS 27. Unbekanntes ganz nach hinten (0). */
export function semesterKey(label: string): number {
  const n = normalizeSemester(label);
  if (!n) return 0;
  const m = n.match(/^(WS|SS) (\d{2})/)!;
  return (2000 + Number(m[2])) * 2 + (m[1] === "WS" ? 1 : 0);
}

/**
 * Schreibweisen vereinheitlichen: „ws26/27“, „WiSe 2026/27“, „Wintersemester 2026“ → „WS 26/27“;
 * „SoSe 2026“, „ss26“, „Sommersemester 26“ → „SS 26“. Unbekanntes → null.
 */
export function normalizeSemester(input: string): string | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, " ");
  const m = s.match(/^(ws|wise|wintersemester|winter|ss|sose|sommersemester|sommer)\.? ?(\d{2}|\d{4})(?: ?\/ ?(\d{2}|\d{4}))?$/);
  if (!m) return null;
  const winter = m[1].startsWith("w");
  const y = Number(m[2]) % 100;
  if (!winter) return m[3] ? null : `SS ${pad(y)}`;
  if (m[3] && Number(m[3]) % 100 !== (y + 1) % 100) return null;
  return `WS ${pad(y)}/${pad((y + 1) % 100)}`;
}

/** Auswahlliste: die letzten Semester bis zum nächsten, neueste zuerst. */
export function semesterOptions(now = new Date(), back = 8): string[] {
  const cur = semesterKey(semesterOf(now));
  const out: string[] = [];
  for (let k = cur + 1; k >= cur - back; k--) out.push(labelOf(k));
  return out;
}

function labelOf(key: number): string {
  const year = Math.floor(key / 2) % 100;
  return key % 2 === 1 ? `WS ${pad(year)}/${pad((year + 1) % 100)}` : `SS ${pad(year)}`;
}

/** KIT-Notenregel: nach der ersten Nachkommastelle wird abgeschnitten, nicht gerundet. */
export function truncateGrade(avg: number): number {
  return Math.floor(avg * 10 + 1e-9) / 10;
}

/** Note über 4,0 heißt nicht bestanden, das gilt auch gegen einen mitgeschickten Status. */
const failing = (grade: number | null | undefined) => grade != null && grade > 4;

export function listModules(db: Db): Module[] {
  return db
    .all<ModuleRow>("SELECT * FROM modules ORDER BY id")
    .map(fromRow)
    .sort((a, b) => semesterKey(b.semester) - semesterKey(a.semester) || a.title.localeCompare(b.title, "de"));
}

export function getModule(db: Db, id: number): Module | undefined {
  const r = db.get<ModuleRow>("SELECT * FROM modules WHERE id = ?", id);
  return r ? fromRow(r) : undefined;
}

export function addModule(db: Db, m: ModuleInput, now = new Date()): Module {
  const semester = normalizeSemester(m.semester) ?? m.semester.trim();
  const status: ModuleStatus = failing(m.grade) ? "failed" : (m.status ?? "passed");
  const r = db.run(
    "INSERT INTO modules(semester, title, ects, grade, status, counts, subject_id, note, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
    semester,
    m.title.trim(),
    m.ects,
    m.grade ?? null,
    status,
    m.counts === false ? 0 : 1,
    m.subject_id ?? null,
    m.note?.trim() || null,
    now.toISOString(),
  );
  return getModule(db, r.lastInsertRowid)!;
}

export function updateModule(db: Db, id: number, patch: Partial<ModuleInput>): Module | undefined {
  const cur = getModule(db, id);
  if (!cur) return undefined;
  const grade = patch.grade !== undefined ? patch.grade : cur.grade;
  let status: ModuleStatus = patch.status ?? cur.status;
  if (!patch.status) {
    // Note neu eingetragen: aus „offen“ (oder einem Fehlversuch) wird „bestanden“
    if (patch.grade != null && !failing(patch.grade)) status = "passed";
    // Note zurückgenommen: ein durchgefallenes Modul ist wieder offen
    else if (patch.grade === null && cur.status === "failed") status = "planned";
  }
  if (failing(grade)) status = "failed";
  db.run(
    "UPDATE modules SET semester = ?, title = ?, ects = ?, grade = ?, status = ?, counts = ?, subject_id = ?, note = ? WHERE id = ?",
    patch.semester !== undefined ? (normalizeSemester(patch.semester) ?? patch.semester.trim()) : cur.semester,
    patch.title !== undefined ? patch.title.trim() : cur.title,
    patch.ects ?? cur.ects,
    grade,
    status,
    patch.counts !== undefined ? (patch.counts ? 1 : 0) : cur.counts ? 1 : 0,
    patch.subject_id !== undefined ? patch.subject_id : cur.subject_id,
    patch.note !== undefined ? patch.note?.trim() || null : cur.note,
    id,
  );
  return getModule(db, id);
}

export function deleteModule(db: Db, id: number): boolean {
  return db.run("DELETE FROM modules WHERE id = ?", id).changes > 0;
}

export interface SemesterStats {
  semester: string;
  passedEcts: number;
  plannedEcts: number;
  /** ECTS-gewichteter Schnitt der benoteten Module dieses Semesters */
  average: number | null;
  modules: number;
}

export interface StudiesSummary {
  current: string;
  targetEcts: number;
  passedEcts: number;
  plannedEcts: number;
  /** ECTS-gewichteter Schnitt aller benoteten, bestandenen Module, die zählen */
  average: number | null;
  /** so zählt der Schnitt nach KIT-Regel (abgeschnitten) */
  averageTruncated: number | null;
  /** Summe der ECTS hinter dem Schnitt (für eine Was-wäre-wenn-Rechnung im Web) */
  gradedEcts: number;
  failed: number;
  semesters: SemesterStats[];
  /** Semester mit bestandenen Modulen (ohne das laufende) und ECTS pro Semester */
  pace: { semesters: number; ectsPerSemester: number; semestersLeft: number | null } | null;
  /** Fächer in Orbit mit ECTS, für die es noch kein Modul gibt */
  missing: { id: number; code: string; name: string; ects: number }[];
  semesterOptions: string[];
}

function weighted(list: Module[]): { avg: number | null; ects: number } {
  const graded = list.filter((m) => m.status === "passed" && m.counts && m.grade != null);
  const ects = graded.reduce((s, m) => s + m.ects, 0);
  if (ects === 0) return { avg: null, ects: 0 };
  return { avg: graded.reduce((s, m) => s + m.grade! * m.ects, 0) / ects, ects };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function studiesSummary(db: Db, now = new Date()): StudiesSummary {
  const modules = listModules(db);
  const current = semesterOf(now);
  const passed = modules.filter((m) => m.status === "passed");
  const passedEcts = passed.reduce((s, m) => s + m.ects, 0);
  const plannedEcts = modules.filter((m) => m.status === "planned").reduce((s, m) => s + m.ects, 0);
  const all = weighted(modules);
  const targetEcts = db.getSetting<number>("studies.targetEcts", DEFAULT_TARGET_ECTS);

  const bySem = new Map<string, Module[]>();
  for (const m of modules) bySem.set(m.semester, [...(bySem.get(m.semester) ?? []), m]);
  const semesters = [...bySem.entries()]
    .map(([semester, list]) => {
      const w = weighted(list);
      return {
        semester,
        passedEcts: list.filter((m) => m.status === "passed").reduce((s, m) => s + m.ects, 0),
        plannedEcts: list.filter((m) => m.status === "planned").reduce((s, m) => s + m.ects, 0),
        average: w.avg === null ? null : round2(w.avg),
        modules: list.length,
      };
    })
    .sort((a, b) => semesterKey(b.semester) - semesterKey(a.semester));

  // Tempo: nur abgeschlossene Semester zählen, das laufende verfälscht sonst den Schnitt
  const curKey = semesterKey(current);
  const done = semesters.filter((s) => s.passedEcts > 0 && semesterKey(s.semester) < curKey && semesterKey(s.semester) > 0);
  const doneEcts = done.reduce((s, x) => s + x.passedEcts, 0);
  const perSem = done.length ? doneEcts / done.length : 0;
  const pace = done.length
    ? {
        semesters: done.length,
        ectsPerSemester: Math.round(perSem * 10) / 10,
        semestersLeft: perSem > 0 ? Math.max(0, Math.ceil((targetEcts - passedEcts - plannedEcts) / perSem)) : null,
      }
    : null;

  const linked = new Set(modules.map((m) => m.subject_id).filter((x): x is number => x != null));
  const missing = listSubjects(db)
    .filter((s) => s.ects != null && s.ects > 0 && !linked.has(s.id))
    .map((s) => ({ id: s.id, code: s.code, name: s.name, ects: s.ects! }));

  return {
    current,
    targetEcts,
    passedEcts,
    plannedEcts,
    average: all.avg === null ? null : round2(all.avg),
    averageTruncated: all.avg === null ? null : truncateGrade(all.avg),
    gradedEcts: all.ects,
    failed: modules.filter((m) => m.status === "failed").length,
    semesters,
    pace,
    missing,
    semesterOptions: semesterOptions(now),
  };
}

/** Laufende Fächer als offene Module ins aktuelle Semester übernehmen. */
export function importSubjects(db: Db, subjectIds: number[] | undefined, now = new Date()): Module[] {
  const want = subjectIds ? new Set(subjectIds) : null;
  const sem = semesterOf(now);
  return db.tx(() =>
    studiesSummary(db, now)
      .missing.filter((s) => !want || want.has(s.id))
      .map((s) => addModule(db, { semester: sem, title: s.name || s.code, ects: s.ects, status: "planned", subject_id: s.id }, now)),
  );
}

/** Modul zum Fach (für „Note eintragen“ nach der Klausur). */
export function moduleForSubject(db: Db, subjectId: number): Module | undefined {
  const r = db.get<ModuleRow>("SELECT * FROM modules WHERE subject_id = ? ORDER BY status = 'planned' DESC, id DESC LIMIT 1", subjectId);
  return r ? fromRow(r) : undefined;
}
