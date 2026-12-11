// Erste Schritte nach der Einrichtung: vom leeren Orbit zum ersten Lernplan mit wenigen Tipps.
import type { Db } from "../db.js";
import { addCards } from "./cards.js";
import { googleStatus } from "./google.js";
import { getRules } from "./study.js";
import { addTopics, listSubjects, listTopics, upcomingExams } from "./subjects.js";
import { templateView } from "./templates.js";

export interface StartSubject {
  id: number;
  code: string;
  color: string;
  topics: number;
  /** Themen aus der Vorlage, die noch fehlen (0 = keine Vorlage oder alles da) */
  templateTopics: number;
  templateMinutes: number;
  templateCards: number;
}

export interface StartState {
  /** Alles erledigt: Themen für jedes Klausurfach und ein übernommener Plan */
  done: boolean;
  subjects: StartSubject[];
  google: { configured: boolean; connected: boolean };
  planApplied: boolean;
  /** Kurzfassung der Lernregeln, z. B. „8–21 Uhr, bis 3 Blöcke à 90 min, sonntags frei“ */
  rules: string;
}

const WEEKDAYS = ["sonntags", "montags", "dienstags", "mittwochs", "donnerstags", "freitags", "samstags"];

export function rulesText(db: Db): string {
  const r = getRules(db);
  const hour = (t: string) => t.replace(/^0/, "").replace(/:00$/, "");
  const free = r.freeWeekdays.length ? `, ${r.freeWeekdays.map((d) => WEEKDAYS[d]).join(" und ")} frei` : "";
  const weekendDays = [6, 0].filter((d) => !r.freeWeekdays.includes(d));
  const later = r.weekendStart > r.dayStart && weekendDays.length > 0;
  const weekend = later ? ` (${weekendDays.length === 2 ? "am Wochenende" : WEEKDAYS[weekendDays[0]]} ab ${hour(r.weekendStart)})` : "";
  return `${hour(r.dayStart)}–${hour(r.dayEnd)} Uhr${weekend}, bis ${r.maxBlocksPerDay} Blöcke à ${r.blockMinutes} min${free}`;
}

/** Klausurfächer mit kommender Klausur, in der Reihenfolge der Klausuren. */
function examSubjects(db: Db, now: Date) {
  const order = [...new Set(upcomingExams(db, now).map((e) => e.subject_id))];
  const subjects = new Map(listSubjects(db).map((s) => [s.id, s]));
  return order.map((id) => subjects.get(id)).filter((s): s is NonNullable<typeof s> => !!s && s.kind !== "project");
}

export function startState(db: Db, now = new Date()): StartState {
  const subjects = examSubjects(db, now).map((s) => {
    const t = templateView(db, s.id);
    const missing = t?.topics.filter((x) => !x.exists) ?? [];
    return {
      id: s.id,
      code: s.code,
      color: s.color,
      topics: listTopics(db, s.id).length,
      templateTopics: missing.length,
      templateMinutes: missing.reduce((a, x) => a + x.minutes, 0),
      templateCards: t?.cards.filter((x) => !x.exists).length ?? 0,
    };
  });
  const g = googleStatus(db);
  const planApplied = Boolean(db.getSetting("planner.lastApplied", null));
  return {
    done: planApplied && subjects.every((s) => s.topics > 0),
    subjects,
    google: { configured: g.configured, connected: g.connected },
    planApplied,
    rules: rulesText(db),
  };
}

/**
 * Übernimmt die Vorlagen für Klausurfächer, die noch keine Themen haben (oder die angegebenen).
 * Fächer mit eigenen Themen bleiben unangetastet, damit nichts doppelt hineinkommt.
 */
export function applyStartTemplates(db: Db, opts: { subjectIds?: number[]; cards?: boolean } = {}, now = new Date()) {
  const added: { code: string; topics: number; minutes: number; cards: number }[] = [];
  db.tx(() => {
    for (const s of examSubjects(db, now)) {
      if (opts.subjectIds ? !opts.subjectIds.includes(s.id) : listTopics(db, s.id).length > 0) continue;
      const t = templateView(db, s.id);
      if (!t) continue;
      const topics = t.topics.filter((x) => !x.exists);
      if (topics.length) addTopics(db, s.id, topics.map(({ title, minutes }) => ({ title, minutes })), "vorlage");
      const cards = opts.cards ? t.cards.filter((x) => !x.exists) : [];
      if (cards.length) addCards(db, s.id, cards.map(({ front, back }) => ({ front, back })), "vorlage", now);
      if (topics.length || cards.length) added.push({ code: s.code, topics: topics.length, minutes: topics.reduce((a, x) => a + x.minutes, 0), cards: cards.length });
    }
  });
  return { added };
}
