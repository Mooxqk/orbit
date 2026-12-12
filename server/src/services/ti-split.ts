// TI-Klausur aufteilen: Rechnerorganisation (RO) wird normal gelernt, Digitaltechnik (DT) nur wiederholt,
// und zwar in den Weihnachtsferien und in den 14 Tagen vor der Klausur. Max' Wunsch vom 12.12.2026.
// Läuft einmal über die Kommandozeile (ti-einrichten.ts) und darf mehrfach laufen, ohne etwas doppelt anzulegen.

import type { Db } from "../db.js";
import { HttpError } from "../lib/http.js";
import { addDays, startOfDay, ymd } from "../lib/time.js";
import { getLectureSettings } from "./lectures.js";
import { addPartSubject } from "./parts.js";
import type { DayRange, SubjectRule } from "./planner.js";
import { getRules } from "./study.js";
import { addTopics, listSubjects, listTopics, upcomingExams, type Subject } from "./subjects.js";
import { sameTopic, templateFor, templateForSubject } from "./templates.js";

export interface TiSplitResult {
  ro: Subject;
  dt: Subject;
  /** DT wurde neu angelegt (sonst gab es das Fach schon) */
  createdDt: boolean;
  /** DT hatte noch keinen Klausureintrag und hat jetzt einen */
  addedExam: boolean;
  /** Themen, die von RO zu DT gewandert sind */
  movedTopics: string[];
  addedRo: string[];
  addedDt: string[];
  /** Was an der RO-Regel aufgehoben wurde, z. B. „Nur wiederholen“ */
  clearedRo: string[];
  dtOnly: DayRange[];
}

const PREFIX = /^(DT|Digitaltechnik)\s*[:–-]\s*/i;
const EXAM_WINDOW_DAYS = 14;

/** Weihnachtsferien des laufenden Wintersemesters: der eingetragene vorlesungsfreie Zeitraum um den 24.12., sonst 22.12. bis 10.01. */
export function christmasRange(db: Db, now = new Date()): DayRange {
  const year = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  const xmas = `${year}-12-24`;
  const free = getLectureSettings(db).free.find((r) => r.from <= xmas && r.to >= xmas);
  return free ? { from: free.from, to: free.to } : { from: `${year}-12-22`, to: `${year + 1}-01-10` };
}

function byCode(code: string): (s: Subject) => boolean {
  return (s) => s.code.trim().toUpperCase() === code;
}

export function splitRoDt(db: Db, now = new Date()): TiSplitResult {
  const ro = listSubjects(db).find(byCode("RO"));
  if (!ro) throw new HttpError(404, "Es gibt kein Fach mit dem Kürzel RO.");
  const roExam = upcomingExams(db, now).find((e) => e.subject_id === ro.id);
  if (!roExam) throw new HttpError(400, "Bei RO ist keine Klausur eingetragen. Trag die TI-Klausur bei RO ein und starte den Befehl dann noch einmal.");

  return db.tx(() => {
    // 1. DT als Teilfach derselben Klausur
    let dt = listSubjects(db).find(byCode("DT"));
    const createdDt = !dt;
    let addedExam = false;
    const movedTopics: string[] = [];
    if (!dt) {
      const r = addPartSubject(db, ro.id, { code: "DT", name: "Digitaltechnik", reviewOnly: true }, now);
      dt = r.subject;
      // addPartSubject zieht schon alle „DT: …“-Themen um
      movedTopics.push(...listTopics(db, dt.id).map((t) => t.title));
    } else if (!upcomingExams(db, now).some((e) => e.subject_id === dt!.id)) {
      db.run(
        "INSERT INTO exams(subject_id, title, starts_at, duration_min, location, review_days, notes) VALUES(?, ?, ?, ?, ?, ?, ?)",
        dt.id,
        `${roExam.title} (Teil DT)`,
        roExam.starts_at,
        roExam.duration_min,
        roExam.location ?? null,
        roExam.review_days,
        "Gemeinsame Klausur mit RO",
      );
      addedExam = true;
    }
    const dtId = dt.id;

    // 2. DT-Themen, die noch bei RO stehen, zu DT (mit Vorsilbe „DT:“ oder passend zur DT-Vorlage)
    const dtTemplate = templateFor("DT")!.topics.map(([t]) => t);
    const roTemplate = (templateFor("RO")?.topics ?? []).map(([t]) => t).filter((t) => !PREFIX.test(t));
    for (const t of listTopics(db, ro.id)) {
      const isRoTopic = roTemplate.some((x) => sameTopic(x, t.title));
      const isDt = PREFIX.test(t.title) || (!isRoTopic && dtTemplate.some((x) => sameTopic(x, t.title)));
      if (!isDt) continue;
      const title = t.title.replace(PREFIX, "").trim() || t.title;
      const twin = listTopics(db, dtId).find((x) => sameTopic(x.title, title));
      if (twin) {
        // gibt es bei DT schon: zusammenlegen, erledigt bleibt erledigt
        db.run("UPDATE study_blocks SET topic_id = ?, subject_id = ? WHERE topic_id = ?", twin.id, dtId, t.id);
        if (t.done_at && !twin.done_at) db.run("UPDATE topics SET done_at = ? WHERE id = ?", t.done_at, twin.id);
        db.run("DELETE FROM topics WHERE id = ?", t.id);
      } else {
        const pos = db.get<{ p: number | null }>("SELECT MAX(position) AS p FROM topics WHERE subject_id = ?", dtId)?.p ?? -1;
        db.run("UPDATE topics SET subject_id = ?, title = ?, position = ? WHERE id = ?", dtId, title, pos + 1, t.id);
        db.run("UPDATE study_blocks SET subject_id = ? WHERE topic_id = ?", dtId, t.id);
      }
      movedTopics.push(title);
    }
    // Blöcke, die addPartSubject schon umgezogenen Themen gehören, zählen ab jetzt bei DT
    db.run("UPDATE study_blocks SET subject_id = ? WHERE topic_id IN (SELECT id FROM topics WHERE subject_id = ?)", dtId, dtId);

    // 3. Fehlende Themen aus den Vorlagen ergänzen (RO ohne die DT-Hälfte)
    const missing = (sid: number, list: [string, number][]) => {
      const have = listTopics(db, sid).map((t) => t.title);
      return list.filter(([title]) => !have.some((h) => sameTopic(h, title))).map(([title, minutes]) => ({ title, minutes }));
    };
    const roNew = missing(ro.id, templateForSubject(db, ro.id)?.topics ?? []);
    const dtNew = missing(dtId, templateFor("DT")!.topics);
    if (roNew.length) addTopics(db, ro.id, roNew, "vorlage");
    if (dtNew.length) addTopics(db, dtId, dtNew, "vorlage");

    // 4. Zeitregeln: RO immer, DT nur Weihnachtsferien + 14 Tage vor der Klausur, nur wiederholen
    const rules = getRules(db);
    const subjectRules: Record<string, SubjectRule> = { ...(rules.subjectRules ?? {}) };
    const clearedRo: string[] = [];
    const roRule = subjectRules[String(ro.id)];
    if (roRule) {
      if (roRule.only.length) clearedRo.push("Nur in");
      if (roRule.reviewOnly) clearedRo.push("Nur wiederholen");
      if (roRule.skip.length) subjectRules[String(ro.id)] = { only: [], skip: roRule.skip, reviewOnly: false };
      else delete subjectRules[String(ro.id)];
    }
    const examDay = startOfDay(new Date(roExam.starts_at));
    const dtOnly: DayRange[] = [christmasRange(db, now), { from: ymd(addDays(examDay, -EXAM_WINDOW_DAYS)), to: ymd(examDay) }];
    subjectRules[String(dtId)] = { only: dtOnly, skip: subjectRules[String(dtId)]?.skip ?? [], reviewOnly: true };
    db.setSetting("planner.rules", { ...db.getSetting<Record<string, unknown>>("planner.rules", {}), subjectRules });

    return {
      ro,
      dt: listSubjects(db).find((s) => s.id === dtId)!,
      createdDt,
      addedExam,
      movedTopics,
      addedRo: roNew.map((t) => t.title),
      addedDt: dtNew.map((t) => t.title),
      clearedRo,
      dtOnly,
    };
  });
}
