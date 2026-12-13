// Gewohnheiten mit Serien: Tischtennis, Sport, Wasser … Täglich oder x-mal pro Woche, abhaken auf „Heute“.
import type { Db } from "../db.js";
import { addDays, startOfDay, ymd } from "../lib/time.js";

export interface Habit {
  id: string;
  title: string;
  emoji: string | null;
  /** 7 = jeden Tag, sonst so oft pro Woche */
  perWeek: number;
}

export interface HabitView extends Habit {
  doneToday: boolean;
  weekCount: number;
  /** Tage am Stück (täglich) oder Wochen am Stück (x-mal pro Woche) */
  streak: number;
  unit: "Tage" | "Wochen";
  /** die letzten 7 Tage, ältester zuerst */
  last7: boolean[];
}

const KEY = "habits";
const LOG = "habits.log";

const monday = (d: Date) => startOfDay(addDays(d, -((d.getDay() + 6) % 7)));

export function listHabits(db: Db, now = new Date()): HabitView[] {
  const log = db.getSetting<Record<string, string[]>>(LOG, {});
  const today = ymd(now);
  return db.getSetting<Habit[]>(KEY, []).map((h) => {
    const days = new Set(log[h.id] ?? []);
    const wk = monday(now);
    const weekCount = [...days].filter((d) => d >= ymd(wk) && d <= today).length;
    let streak = 0;
    if (h.perWeek >= 7) {
      // heute zählt mit, sobald abgehakt; sonst ab gestern
      let d = days.has(today) ? startOfDay(now) : addDays(startOfDay(now), -1);
      while (days.has(ymd(d))) {
        streak++;
        d = addDays(d, -1);
      }
    } else {
      const countIn = (from: Date) => [...days].filter((d) => d >= ymd(from) && d < ymd(addDays(from, 7))).length;
      let w = weekCount >= h.perWeek ? wk : addDays(wk, -7);
      while (countIn(w) >= h.perWeek) {
        streak++;
        w = addDays(w, -7);
      }
    }
    const last7 = Array.from({ length: 7 }, (_, i) => days.has(ymd(addDays(startOfDay(now), i - 6))));
    return { ...h, doneToday: days.has(today), weekCount, streak, unit: h.perWeek >= 7 ? ("Tage" as const) : ("Wochen" as const), last7 };
  });
}

export function addHabit(db: Db, h: { title: string; emoji?: string | null; perWeek: number }): Habit {
  const item: Habit = { id: Math.random().toString(36).slice(2, 10), title: h.title.trim(), emoji: h.emoji?.trim() || null, perWeek: Math.max(1, Math.min(7, Math.round(h.perWeek))) };
  db.setSetting(KEY, [...db.getSetting<Habit[]>(KEY, []), item]);
  return item;
}

export function updateHabit(db: Db, id: string, patch: { title?: string; emoji?: string | null; perWeek?: number }): Habit | null {
  const all = db.getSetting<Habit[]>(KEY, []);
  const h = all.find((x) => x.id === id);
  if (!h) return null;
  if (patch.title !== undefined && patch.title.trim()) h.title = patch.title.trim();
  if (patch.emoji !== undefined) h.emoji = patch.emoji?.trim() || null;
  if (patch.perWeek !== undefined) h.perWeek = Math.max(1, Math.min(7, Math.round(patch.perWeek)));
  db.setSetting(KEY, all);
  return h;
}

export function deleteHabit(db: Db, id: string): boolean {
  const all = db.getSetting<Habit[]>(KEY, []);
  db.setSetting(KEY, all.filter((h) => h.id !== id));
  const log = db.getSetting<Record<string, string[]>>(LOG, {});
  delete log[id];
  db.setSetting(LOG, log);
  return all.some((h) => h.id === id);
}

/** Abhaken oder zurücknehmen; Einträge älter als ein Jahr fallen weg. */
export function setHabitDone(db: Db, id: string, date: string, done: boolean, now = new Date()) {
  const log = db.getSetting<Record<string, string[]>>(LOG, {});
  const keep = ymd(addDays(now, -366));
  const set = new Set((log[id] ?? []).filter((d) => d >= keep));
  if (done) set.add(date);
  else set.delete(date);
  log[id] = [...set].sort();
  db.setSetting(LOG, log);
  return listHabits(db, now).find((h) => h.id === id) ?? null;
}
