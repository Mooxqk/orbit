// Eigene Countdowns: Urlaub, Konzert, Heimfahrt … Auf „Heute“ und an runden Tagen im Morgenbriefing.
import type { Db } from "../db.js";
import { parseYmd, startOfDay, ymd } from "../lib/time.js";
import type { Special } from "./story.js";

export interface Countdown {
  id: string;
  title: string;
  /** JJJJ-MM-TT */
  date: string;
  emoji: string | null;
}

const KEY = "countdowns";

export function listCountdowns(db: Db, now = new Date()): (Countdown & { daysLeft: number })[] {
  const today = ymd(now);
  return db
    .getSetting<Countdown[]>(KEY, [])
    .filter((c) => c.date >= today)
    .map((c) => ({ ...c, daysLeft: Math.round((parseYmd(c.date).getTime() - startOfDay(now).getTime()) / 86_400_000) }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function addCountdown(db: Db, c: { title: string; date: string; emoji?: string | null }): Countdown {
  const all = db.getSetting<Countdown[]>(KEY, []);
  const item: Countdown = { id: Math.random().toString(36).slice(2, 10), title: c.title.trim(), date: c.date, emoji: c.emoji?.trim() || null };
  db.setSetting(KEY, [...all, item]);
  return item;
}

export function deleteCountdown(db: Db, id: string): boolean {
  const all = db.getSetting<Countdown[]>(KEY, []);
  const next = all.filter((c) => c.id !== id);
  db.setSetting(KEY, next);
  return next.length !== all.length;
}

/** An diesen Abständen erwähnt das Morgenbriefing einen Countdown */
const ROUND = [0, 1, 3, 7, 14, 30, 50, 100];

/** Countdown-Banner fürs Morgenbriefing: heute, morgen und runde Abstände. */
export function countdownSpecials(db: Db, now = new Date()): Special[] {
  return listCountdowns(db, now)
    .filter((c) => ROUND.includes(c.daysLeft))
    .slice(0, 2)
    .map((c) => {
      const e = c.emoji ? `${c.emoji} ` : "";
      const text =
        c.daysLeft === 0 ? `${e}Heute ist es so weit: ${c.title}!` : c.daysLeft === 1 ? `${e}Morgen ist es so weit: ${c.title}.` : `${e}Noch ${c.daysLeft} Tage bis ${c.title}.`;
      return { id: `countdown-${c.id}-${c.daysLeft}`, text, tone: c.daysLeft <= 1 ? ("party" as const) : ("milestone" as const) };
    });
}
