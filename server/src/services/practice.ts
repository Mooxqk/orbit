// Altklausuren: was wurde gerechnet, mit wie vielen Punkten, und wie entwickelt es sich.

import type { Db } from "../db.js";

export interface PracticeExam {
  id: number;
  subject_id: number;
  title: string;
  done_at: string;
  points: number | null;
  max_points: number | null;
  minutes: number | null;
  notes: string | null;
  block_id: number | null;
  created_at: string;
}

export interface PracticeInput {
  subject_id: number;
  title: string;
  done_at?: string;
  points?: number | null;
  max_points?: number | null;
  minutes?: number | null;
  notes?: string | null;
  block_id?: number | null;
}

export interface PracticeSummary {
  subjectId: number;
  count: number;
  /** Anzahl mit Punkten (nur die zählen für Durchschnitt und Verlauf) */
  scored: number;
  avgPct: number | null;
  lastPct: number | null;
  bestPct: number | null;
  /** Letzte minus vorletzte Bewertung in Prozentpunkten */
  trend: number | null;
  lastAt: string | null;
}

/** Anteil in Prozent, gerundet auf eine Nachkommastelle; null ohne gültige Punkte. */
export function percent(p: Pick<PracticeExam, "points" | "max_points">): number | null {
  if (p.points == null || p.max_points == null || p.max_points <= 0 || p.points < 0) return null;
  return Math.round((Math.min(p.points, p.max_points) / p.max_points) * 1000) / 10;
}

export function listPractice(db: Db, subjectId?: number): (PracticeExam & { pct: number | null })[] {
  const rows = subjectId
    ? db.all<PracticeExam>("SELECT * FROM practice_exams WHERE subject_id = ? ORDER BY done_at DESC, id DESC", subjectId)
    : db.all<PracticeExam>("SELECT * FROM practice_exams ORDER BY done_at DESC, id DESC");
  return rows.map((r) => ({ ...r, pct: percent(r) }));
}

export function getPractice(db: Db, id: number): PracticeExam | undefined {
  return db.get<PracticeExam>("SELECT * FROM practice_exams WHERE id = ?", id);
}

export function addPractice(db: Db, p: PracticeInput, now = new Date()): PracticeExam {
  const id = db.run(
    "INSERT INTO practice_exams(subject_id, title, done_at, points, max_points, minutes, notes, block_id, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)",
    p.subject_id,
    p.title.trim(),
    p.done_at ?? now.toISOString(),
    p.points ?? null,
    p.max_points ?? null,
    p.minutes ?? null,
    p.notes?.trim() || null,
    p.block_id ?? null,
    now.toISOString(),
  ).lastInsertRowid;
  return getPractice(db, id)!;
}

export function updatePractice(db: Db, id: number, patch: Partial<PracticeInput>): PracticeExam | undefined {
  const cur = getPractice(db, id);
  if (!cur) return undefined;
  const next = { ...cur, ...patch };
  db.run(
    "UPDATE practice_exams SET subject_id = ?, title = ?, done_at = ?, points = ?, max_points = ?, minutes = ?, notes = ? WHERE id = ?",
    next.subject_id,
    next.title.trim(),
    next.done_at,
    next.points ?? null,
    next.max_points ?? null,
    next.minutes ?? null,
    next.notes?.trim() || null,
    id,
  );
  return getPractice(db, id);
}

export function deletePractice(db: Db, id: number): boolean {
  return db.run("DELETE FROM practice_exams WHERE id = ?", id).changes > 0;
}

export function practiceSummary(db: Db, since?: Date): PracticeSummary[] {
  const rows = since
    ? db.all<PracticeExam>("SELECT * FROM practice_exams WHERE done_at >= ? ORDER BY done_at, id", since.toISOString())
    : db.all<PracticeExam>("SELECT * FROM practice_exams ORDER BY done_at, id");
  const by = new Map<number, PracticeExam[]>();
  for (const r of rows) by.set(r.subject_id, [...(by.get(r.subject_id) ?? []), r]);
  return [...by.entries()].map(([subjectId, list]) => {
    const pcts = list.map(percent).filter((x): x is number => x !== null);
    const avg = pcts.length ? Math.round((pcts.reduce((a, b) => a + b, 0) / pcts.length) * 10) / 10 : null;
    return {
      subjectId,
      count: list.length,
      scored: pcts.length,
      avgPct: avg,
      lastPct: pcts.length ? pcts[pcts.length - 1] : null,
      bestPct: pcts.length ? Math.max(...pcts) : null,
      trend: pcts.length >= 2 ? Math.round((pcts[pcts.length - 1] - pcts[pcts.length - 2]) * 10) / 10 : null,
      lastAt: list[list.length - 1].done_at,
    };
  });
}

/** Vorschlag für den Titel der nächsten Altklausur: zählt hoch („Altklausur 3“). */
/* ------------------------------------------------ Altklausuren im ILIAS-Ordner */

const EXAM_NAME = /klausur|(^|[^a-z])exams?([^a-z]|$)/i;
/** Ordner wie „Klausuren“, „Altklausuren“ oder „Wahrscheinlichkeitstheorie Klausuren“ */
const EXAM_FOLDER = /klausur|(^|[^a-z])exams?([^a-z]|$)/i;
const SOLUTION = /l(ö|oe)sung|solution/i;

export interface PracticeFile {
  /** ILIAS-Datei (Download über /api/ilias/files/:id/download) */
  id: number;
  title: string;
  name: string;
  relPath: string;
  /** passende Lösung im selben Fach, falls PFERD eine geladen hat */
  solutionId: number | null;
  /** schon als Altklausur eingetragen (gleicher Titel) */
  done: boolean;
}

/** „Klausur_WS23-24.pdf“ → „Klausur WS23-24“ */
export function fileTitle(name: string): string {
  return name
    .replace(/\.[^.]+$/, "")
    .replace(/_+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Schlüssel, unter dem Klausur und Lösung zusammenpassen („Klausur_WS23_Loesung“ = „Klausur_WS23“). */
function pairKey(name: string): string {
  return name
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/muster/g, "")
    .replace(/l(ö|oe)sung(en)?|solutions?/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Zeitpunkt einer Klausur aus dem Dateinamen, zum Sortieren: „WS22-23“ → 2022,5, „SS24“ → 2024,
 * „SoSe 2023“ → 2023, „2021“ → 2021. Ohne erkennbares Semester null.
 */
export function semesterKey(name: string): number | null {
  const n = name.toLowerCase();
  const m = n.match(/(wise|ws|wintersemester|sose|ss|sommersemester)[\s_.-]*(\d{2,4})/);
  if (m) {
    const d = m[2];
    const year = d.length === 4 && d.startsWith("20") ? Number(d) : 2000 + Number(d.slice(0, 2));
    return year + (m[1].startsWith("w") ? 0.5 : 0);
  }
  const y = n.match(/(^|[^0-9])(20\d{2})([^0-9]|$)/);
  return y ? Number(y[2]) : null;
}

/** PDFs im ILIAS-Ordner eines Fachs, die nach Altklausur aussehen, mit Lösung, falls vorhanden. Älteste zuerst. */
export function practiceFiles(db: Db, subjectId: number): PracticeFile[] {
  const files = db
    .all<{ id: number; name: string; rel_path: string }>("SELECT id, name, rel_path FROM ilias_files WHERE subject_id = ? ORDER BY rel_path", subjectId)
    .filter((f) => /\.pdf$/i.test(f.name) && (EXAM_NAME.test(f.name) || EXAM_FOLDER.test(f.rel_path.split("/").slice(0, -1).join("/"))));
  const solutions = files.filter((f) => SOLUTION.test(f.name));
  const done = new Set(listPractice(db, subjectId).map((p) => p.title.trim().toLowerCase()));
  return files
    .filter((f) => !SOLUTION.test(f.name))
    .map((f) => {
      const title = fileTitle(f.name);
      const sol = solutions.find((s) => pairKey(s.name) === pairKey(f.name));
      return { id: f.id, title, name: f.name, relPath: f.rel_path, solutionId: sol?.id ?? null, done: done.has(title.toLowerCase()) };
    })
    .sort((a, b) => {
      const ka = semesterKey(a.name);
      const kb = semesterKey(b.name);
      if (ka !== null && kb !== null && ka !== kb) return ka - kb;
      if (ka === null && kb !== null) return 1;
      if (kb === null && ka !== null) return -1;
      return a.relPath.localeCompare(b.relPath, "de");
    });
}

/** Titel für die nächste Altklausur: die erste noch nicht gerechnete aus dem ILIAS-Ordner, sonst „Altklausur N“. */
export function suggestTitle(db: Db, subjectId: number): string {
  const next = practiceFiles(db, subjectId).find((f) => !f.done);
  if (next) return next.title;
  const n = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM practice_exams WHERE subject_id = ?", subjectId)?.c ?? 0;
  return `Altklausur ${n + 1}`;
}
