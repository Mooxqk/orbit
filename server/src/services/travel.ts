// Fahrzeit zur Uni: vor dem ersten und nach dem letzten Termin außer Haus braucht Max 30–45 Minuten.
// Dazwischen bleibt er an der Uni (Bib, Mensa), dort reicht der normale Abstand zu Terminen.
import type { Db } from "../db.js";
import type { Interval } from "../lib/time.js";
import { ymd } from "../lib/time.js";

export const ONLINE = /online|zoom|teams|webex|discord|meet\.google/i;
export const DEFAULT_COMMUTE_MIN = 45;

/** Weg zur Uni in Minuten (Einstellungen › Mitteilungen › Briefing) */
export function commuteMinutes(db: Db): number {
  const p = db.getSetting<{ commuteMin?: number }>("briefing.prefs", {});
  return Math.max(0, Math.min(180, p.commuteMin ?? DEFAULT_COMMUTE_MIN));
}

/** Termin mit Ort, der nicht online ist: dafür muss man aus dem Haus. */
export function needsTravel(e: { title: string; allDay: boolean; location?: string | null }): boolean {
  return !e.allDay && Boolean(e.location?.trim()) && !ONLINE.test(`${e.location} ${e.title}`);
}

/**
 * Zusätzliche belegte Zeit für den Weg: vor dem ersten und nach dem letzten Termin außer Haus an einem Tag.
 * Der Planer hält um jede belegte Zeit ohnehin bufferMinutes frei, das wird abgezogen.
 * An Tagen, an denen Max ganz an der Uni ist (Bib-Tage), entfällt das: Lernblöcke liegen dann auch dort.
 */
export function travelIntervals(
  events: { title: string; start: string; end: string; allDay: boolean; location?: string | null }[],
  commuteMin: number,
  bufferMin: number,
  campusDays: number[] = [],
): Interval[] {
  const lead = Math.max(0, commuteMin - bufferMin);
  if (lead === 0) return [];
  const byDay = new Map<string, { first: Date; last: Date }>();
  for (const e of events) {
    if (!needsTravel(e)) continue;
    const s = new Date(e.start);
    const t = new Date(e.end);
    if (campusDays.includes(s.getDay())) continue;
    const k = ymd(s);
    const cur = byDay.get(k);
    if (!cur) byDay.set(k, { first: s, last: t });
    else {
      if (s < cur.first) cur.first = s;
      if (t > cur.last) cur.last = t;
    }
  }
  const out: Interval[] = [];
  for (const { first, last } of byDay.values()) {
    out.push({ start: new Date(first.getTime() - lead * 60_000), end: first });
    out.push({ start: last, end: new Date(last.getTime() + lead * 60_000) });
  }
  return out;
}

/** Bib-Tage (wenn Bib-Platz eingeschaltet ist): an denen ist Max ohnehin den ganzen Tag an der Uni. */
export function campusDays(db: Db): number[] {
  const p = db.getSetting<{ enabled?: boolean; days?: number[] }>("library.prefs", {});
  return p.enabled ? (p.days ?? [1, 2, 3, 4, 5]) : [];
}
