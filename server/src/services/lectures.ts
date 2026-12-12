// Vorlesungsfreie Zeit: In eingetragenen Zeiträumen zählen Termine aus den Uni-Kalendern (z. B. „KIT“,
// „KIT-Tuts“) nicht. Wiederkehrende Vorlesungen laufen im Kalender oft durch die Ferien weiter, obwohl
// keine stattfinden. Dann würde der Lernplan dort Zeit freihalten und das Briefing falsche Termine zeigen.

import type { Db } from "../db.js";
import { ymd } from "../lib/time.js";
import type { CalendarEvent } from "./google.js";

export interface DayRange {
  from: string;
  to: string;
  label?: string;
}

export interface LectureSettings {
  /** IDs der Uni-Kalender. null = automatisch: alle Kalender, deren Name mit „KIT“ beginnt */
  calendars: string[] | null;
  free: DayRange[];
}

export const AUTO_LECTURE_CALENDAR = /^(kit|uni|vorlesung)/i;

export function getLectureSettings(db: Db): LectureSettings {
  return { calendars: null, free: [], ...db.getSetting<Partial<LectureSettings>>("lectures", {}) };
}

export function setLectureSettings(db: Db, patch: Partial<LectureSettings>): LectureSettings {
  const next = { ...getLectureSettings(db), ...patch };
  next.free = [...next.free].filter((r) => r.from && r.to && r.from <= r.to).sort((a, b) => a.from.localeCompare(b.from));
  db.setSetting("lectures", next);
  return next;
}

export function isLectureCalendar(s: LectureSettings, ev: { calendarId: string; calendarName?: string }): boolean {
  if (s.calendars) return s.calendars.includes(ev.calendarId);
  return AUTO_LECTURE_CALENDAR.test(ev.calendarName ?? "");
}

/** Der vorlesungsfreie Zeitraum, in dem der Tag liegt (oder undefined). */
export function lectureFreeRange(s: LectureSettings, day: string): DayRange | undefined {
  return s.free.find((r) => day >= r.from && day <= r.to);
}

/** Lässt Uni-Termine weg, die in eine vorlesungsfreie Zeit fallen. */
export function dropFreeLectures<T extends Pick<CalendarEvent, "calendarId" | "calendarName" | "start">>(db: Db, events: T[]): T[] {
  const s = getLectureSettings(db);
  if (s.free.length === 0) return events;
  return events.filter((e) => !(isLectureCalendar(s, e) && lectureFreeRange(s, ymd(new Date(e.start)))));
}

/**
 * Wochentage mit Uni-Terminen (0 = Sonntag … 6 = Samstag), z. B. als Vorschlag, an welchen Tagen man in der Mensa isst.
 * Ganztägige Termine und Tage in vorlesungsfreien Zeiten zählen nicht.
 */
export function lectureWeekdays(s: LectureSettings, events: Pick<CalendarEvent, "calendarId" | "calendarName" | "start" | "allDay">[]): number[] {
  const days = new Set<number>();
  for (const e of events) {
    if (e.allDay || !isLectureCalendar(s, e)) continue;
    const d = new Date(e.start);
    if (lectureFreeRange(s, ymd(d))) continue;
    days.add(d.getDay());
  }
  return [...days].sort();
}

/** Ein Kalendereintrag, der eine Platzbuchung in der Bib ist (z. B. aus der anny-Bestätigung übernommen). Zählt als Lernzeit, nicht als Termin. */
export function isSeatBooking(e: { title: string; location?: string }): boolean {
  const t = `${e.title} ${e.location ?? ""}`;
  return /\b(lernplatz|einzelarbeitsplatz|einzelplatz|leseplatz|bib-platz|bibplatz)\b/i.test(t) || (/\banny\b/i.test(e.title) && /bib|platz|kit/i.test(t));
}
