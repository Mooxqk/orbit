// Teilfach: ein zweites Fach für dieselbe Klausur, z. B. Digitaltechnik (DT) neben Rechnerorganisation (RO)
// in der TI-Klausur. Beide teilen sich die Fokuswoche, jedes hat eigene Themen, Karten und Zeiten.

import type { Db } from "../db.js";
import { HttpError } from "../lib/http.js";
import { addDays, parseYmd, startOfDay, ymd } from "../lib/time.js";
import { reassignIliasFiles } from "./ilias.js";
import { getLectureSettings } from "./lectures.js";
import type { DayRange, SubjectRule } from "./planner.js";
import { getSubject, upcomingExams, type Subject } from "./subjects.js";
import { getRules } from "./study.js";

/** Farben der Fächer-Palette (dunkle Töne, wie im Web gespeichert), in fester Reihenfolge */
const COLORS = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];

export interface PartInput {
  code: string;
  name: string;
  /** Stoff kennt man schon: halbe Zeit pro Thema */
  reviewOnly?: boolean;
  /** Nur in vorlesungsfreien Zeiten und in den 14 Tagen vor der Klausur planen */
  onlyFreeAndExam?: boolean;
}

export interface PartResult {
  subject: Subject;
  examId: number;
  rule: SubjectRule | null;
  movedFiles: number;
  movedTopics: number;
}

const LEARN_DONE_WINDOW = 14;

export function addPartSubject(db: Db, parentId: number, input: PartInput, now = new Date()): PartResult {
  const parent = getSubject(db, parentId);
  if (!parent) throw new HttpError(404, "Fach nicht gefunden");
  const exam = upcomingExams(db, now).find((e) => e.subject_id === parentId);
  if (!exam) throw new HttpError(400, `Für ${parent.code} ist keine Klausur eingetragen.`);
  const code = input.code.trim();
  const name = input.name.trim() || code;
  const taken = db.get<{ code: string }>("SELECT code FROM subjects WHERE lower(code) = lower(?)", code)?.code;
  if (taken) throw new HttpError(409, `Ein Fach mit dem Kürzel ${taken} gibt es schon.`);

  return db.tx(() => {
    const used = new Set(db.all<{ color: string }>("SELECT color FROM subjects WHERE archived = 0").map((r) => r.color.toLowerCase()));
    const color = COLORS.find((c) => !used.has(c)) ?? COLORS[6];

    // ILIAS: was zum neuen Fach passt (Name oder Kürzel), gehört nicht mehr zum alten
    const lname = name.toLowerCase();
    const parentParts = (parent.ilias_match || parent.code).split("|").filter(Boolean);
    // kurze Muster (Kürzel) nur bei Gleichheit, längere, wenn sie im Namen stecken („Digitaltechnik“)
    const belongsToPart = (p: string) => {
      const l = p.toLowerCase();
      return l === code.toLowerCase() || (l.length >= 5 && (lname.includes(l) || (lname.length >= 5 && l.includes(lname))));
    };
    const keep = parentParts.filter((p) => !belongsToPart(p));
    const moved = parentParts.filter((p) => !keep.includes(p));
    if (moved.length && keep.length) db.run("UPDATE subjects SET ilias_match = ? WHERE id = ?", keep.join("|"), parentId);
    const match = [...new Set([...moved, ...(name !== code ? [name] : []), code])].join("|");

    // gleich hinter das Hauptfach einsortieren
    db.run("UPDATE subjects SET position = position + 1 WHERE position > ?", parent.position);
    const r = db.run(
      "INSERT INTO subjects(code, name, color, ects, ilias_match, position, kind) VALUES(?, ?, ?, NULL, ?, ?, 'exam')",
      code,
      name,
      color,
      match,
      parent.position + 1,
    );
    const sid = r.lastInsertRowid;
    const e = db.run(
      "INSERT INTO exams(subject_id, title, starts_at, duration_min, location, review_days, notes) VALUES(?, ?, ?, ?, ?, ?, ?)",
      sid,
      `${exam.title} (Teil ${code})`,
      exam.starts_at,
      exam.duration_min,
      exam.location ?? null,
      exam.review_days,
      `Gemeinsame Klausur mit ${parent.code}`,
    );

    // Themen wie „DT: Boolesche Algebra“ aus der Vorlage des Hauptfachs ziehen ins neue Fach um
    const prefix = new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[:–-]\\s*`, "i");
    let movedTopics = 0;
    for (const t of db.all<{ id: number; title: string }>("SELECT id, title FROM topics WHERE subject_id = ?", parentId)) {
      if (!prefix.test(t.title)) continue;
      db.run("UPDATE topics SET subject_id = ?, title = ? WHERE id = ?", sid, t.title.replace(prefix, ""), t.id);
      movedTopics++;
    }

    let rule: SubjectRule | null = null;
    if (input.reviewOnly || input.onlyFreeAndExam) {
      const examDay = startOfDay(new Date(exam.starts_at));
      const only: DayRange[] = [];
      if (input.onlyFreeAndExam) {
        const today = ymd(now);
        for (const f of getLectureSettings(db).free) if (f.to >= today && parseYmd(f.from) < examDay) only.push({ from: f.from, to: f.to });
        only.push({ from: ymd(addDays(examDay, -LEARN_DONE_WINDOW)), to: ymd(examDay) });
      }
      rule = { only, skip: [], reviewOnly: Boolean(input.reviewOnly) };
      const rules = getRules(db);
      db.setSetting("planner.rules", { ...db.getSetting<Record<string, unknown>>("planner.rules", {}), subjectRules: { ...(rules.subjectRules ?? {}), [String(sid)]: rule } });
    }
    const movedFiles = reassignIliasFiles(db);
    return { subject: getSubject(db, sid)!, examId: e.lastInsertRowid, rule, movedFiles, movedTopics };
  });
}
