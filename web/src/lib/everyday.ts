// Gewohnheiten und Countdowns: gemeinsame Typen und Texte für „Heute“ und die Verwaltungsseite.
import { act, put, toast } from "./api";
import { confetti } from "./confetti";

export interface Habit {
  id: string;
  title: string;
  emoji: string | null;
  perWeek: number;
  doneToday: boolean;
  weekCount: number;
  streak: number;
  unit: "Tage" | "Wochen";
  /** die letzten 7 Tage, ältester zuerst */
  last7: boolean[];
}

export interface Countdown {
  id: string;
  title: string;
  date: string;
  emoji: string | null;
  daysLeft: number;
}

export function streakText(h: Pick<Habit, "streak" | "unit">) {
  const one = h.unit === "Tage" ? "Tag" : "Woche";
  return `${h.streak} ${h.streak === 1 ? one : h.unit} am Stück`;
}

export function habitStatus(h: Habit) {
  if (h.perWeek >= 7) return h.streak >= 2 ? `🔥 ${streakText(h)}` : h.doneToday ? "heute erledigt" : "heute noch offen";
  const week = `${h.weekCount} von ${h.perWeek} diese Woche`;
  return h.streak >= 2 ? `${week} · 🔥 ${h.streak} Wochen` : week;
}

export function frequencyText(perWeek: number) {
  return perWeek >= 7 ? "täglich" : `${perWeek}× pro Woche`;
}

export function countdownText(c: Pick<Countdown, "daysLeft">) {
  if (c.daysLeft === 0) return "heute!";
  if (c.daysLeft === 1) return "morgen";
  return `in ${c.daysLeft} Tagen`;
}

const PARTY = [7, 14, 21, 30, 50, 100, 365];

/** Abhaken oder zurücknehmen, bei runden Serien mit Konfetti. */
export async function toggleHabit(h: Habit) {
  const next = await act(() => put<Habit>(`/habits/${h.id}/done`, { done: !h.doneToday }));
  if (!next || !next.doneToday) return;
  const icon = h.emoji ?? "🔥";
  const weekGoal = h.perWeek < 7 && next.weekCount === h.perWeek;
  if (next.perWeek >= 7 && PARTY.includes(next.streak)) {
    confetti();
    toast(`${icon} ${streakText(next)}. Stark!`);
  } else if (weekGoal) {
    if (next.streak >= 2) confetti(80);
    toast(next.streak >= 2 ? `${icon} Wochenziel geschafft, ${streakText(next)}.` : `${icon} Wochenziel geschafft.`);
  } else if (next.perWeek >= 7 && next.streak >= 2) {
    toast(`${icon} ${streakText(next)}`);
  }
}
