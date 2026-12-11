// Wann Max Orbit zuletzt selbst geöffnet hat. Zählt nur die App mit Anmeldung, nicht Widget oder Kurzbefehle.
import type { Db } from "../db.js";
import { DAY, MINUTE, ymd } from "../lib/time.js";

/** Ab so vielen Tagen ohne Orbit gibt es bei der Rückkehr eine Übersicht. */
export const AWAY_DAYS = 3;
/** Nach so vielen Tagen ohne Orbit schickt Orbit abends keine Abendbriefings mehr (morgens weiter). */
export const QUIET_AFTER_DAYS = 2;

export function lastSeen(db: Db): Date | null {
  const v = db.getSetting<string | null>("app.lastSeen", null);
  return v ? new Date(v) : null;
}

/** Bei jeder Anfrage aus der App; schreibt höchstens alle 5 Minuten. */
export function markSeen(db: Db, now = new Date()) {
  const prev = lastSeen(db);
  if (prev && now.getTime() - prev.getTime() < 5 * MINUTE) return;
  if (prev && now.getTime() - prev.getTime() >= AWAY_DAYS * DAY) db.setSetting("app.away", { since: prev.toISOString(), back: now.toISOString() });
  db.setSetting("app.lastSeen", now.toISOString());
}

/** Länger nicht in Orbit gewesen (Abendbriefing nicht mehr schicken)? Ohne Wert: nein. */
export function isIdle(db: Db, now = new Date()): boolean {
  const prev = lastSeen(db);
  return !!prev && now.getTime() - prev.getTime() >= QUIET_AFTER_DAYS * DAY;
}

export interface AwayInfo {
  since: string;
  days: number;
  /** Lernblöcke, die in der Zeit liegen geblieben sind */
  missed: number;
  /** Fächer, für die es nach dem Neuplanen knapp ist oder nicht mehr alles passt */
  tight: { code: string; status: "knapp" | "rueckstand" }[];
}

/** Am Tag der Rückkehr: wie lange weg, was liegen blieb und wie der Plan jetzt aussieht. */
export function awayInfo(db: Db, now = new Date()): AwayInfo | null {
  const a = db.getSetting<{ since: string; back: string } | null>("app.away", null);
  if (!a || ymd(new Date(a.back)) !== ymd(now)) return null;
  const since = new Date(a.since);
  const missed = db.get<{ n: number }>("SELECT COUNT(*) AS n FROM study_blocks WHERE status = 'missed' AND start_at >= ? AND start_at < ?", since.toISOString(), a.back)?.n ?? 0;
  const report = db.getSetting<{ exams: { label: string; status: string }[] } | null>("planner.lastReport", null);
  const tight = (report?.exams ?? []).filter((e) => e.status === "knapp" || e.status === "rueckstand").map((e) => ({ code: e.label, status: e.status as "knapp" | "rueckstand" }));
  return { since: a.since, days: Math.floor((new Date(a.back).getTime() - since.getTime()) / DAY), missed, tight };
}
