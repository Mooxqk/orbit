// Persönliche Hinweise im Stil eines Assistenten: verknüpft Wetter, Termine, Lernplan, Mensa und Klausuren
// zu wenigen konkreten Sätzen („Nach deinem Tischtennistraining könnte es regnen, nimm einen Schirm mit“).
// Reine Funktionen, damit sie gut testbar sind; buildBriefing und der Minutentakt rufen sie auf.

import { hm, ymd } from "../lib/time.js";
import type { Weather, WeatherHour } from "./weather.js";

export type HintIcon = "umbrella" | "frost" | "cold" | "heat" | "alarm" | "mensa" | "exam" | "task" | "free";

export interface Hint {
  id: string;
  icon: HintIcon;
  text: string;
  /** höher = wichtiger; ab 70 kommt der Hinweis auch in die Mitteilung */
  prio: number;
}

export interface HintEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  calendar?: string;
}

export interface HintInput {
  now: Date;
  kind: "morning" | "evening";
  weather: Weather | null;
  events: HintEvent[];
  blocks: { start_at: string; end_at: string; status: string }[];
  tomorrowEvents?: HintEvent[];
  exams: { code: string; startsAt: string; daysLeft: number }[];
  rules: { learnDoneDays: number; focusDays: number };
  tasks: { title: string; bucket: string }[];
  mensaFavorite?: { title: string; line: string } | null;
  /** z. B. „Pizza heb dir für Mittwoch auf: Salami-Pizza (Linie 6).“ */
  mensaNote?: string;
  lectureFreeUntil?: string;
}

const ONLINE = /online|zoom|teams|webex|discord|meet\.google/i;

export function hourOf(weather: Weather | null, d: Date): WeatherHour | undefined {
  if (!weather) return undefined;
  const key = `${ymd(d)}T${String(d.getHours()).padStart(2, "0")}:00`;
  return weather.hourly.find((h) => h.time === key);
}

export const isWet = (h: WeatherHour | undefined) => Boolean(h && h.precipProb >= 50 && h.precip >= 0.1);

/** Regnet es in der Stunde vor dem Termin (Hinweg) bzw. in der Stunde danach (Rückweg)? */
export function rainAround(weather: Weather | null, ev: HintEvent): { before: boolean; after: boolean } {
  const start = new Date(ev.start);
  const end = new Date(ev.end);
  const before = isWet(hourOf(weather, new Date(start.getTime() - 60 * 60_000))) || isWet(hourOf(weather, start));
  const after = isWet(hourOf(weather, end)) || isWet(hourOf(weather, new Date(end.getTime() + 30 * 60_000)));
  return { before, after };
}

const quote = (t: string) => `„${t}“`;
const goingOut = (e: HintEvent) => !e.allDay && e.calendar !== "Orbit" && !ONLINE.test(`${e.location ?? ""} ${e.title}`);

/** Regen auf dem Weg zu oder von einem Termin, der noch kommt. */
export function rainHints(weather: Weather | null, events: HintEvent[], now: Date, tomorrow = false): Hint[] {
  if (!weather) return [];
  const out: Hint[] = [];
  for (const e of events.filter(goingOut)) {
    const start = new Date(e.start);
    const end = new Date(e.end);
    if (end <= now) continue;
    const { before, after } = rainAround(weather, e);
    const way = `${tomorrow ? "Morgen auf" : "Auf"} dem Weg zu ${quote(e.title)} (${hm(start)})`;
    if (before && start > now) {
      out.push({
        id: `rain-before-${e.start}`,
        icon: "umbrella",
        text: after ? `${way} und danach regnet es wahrscheinlich. Nimm einen Schirm mit.` : `${way} regnet es wahrscheinlich. Schirm einpacken.`,
        prio: 90,
      });
    } else if (after) {
      out.push({
        id: `rain-after-${e.start}`,
        icon: "umbrella",
        text: `${tomorrow ? "Morgen nach" : "Nach"} ${quote(e.title)} (bis ${hm(end)}) könnte es regnen. Nimm einen Schirm mit.`,
        prio: 85,
      });
    }
  }
  return out;
}

/** Kalt nach einem späten Termin (Rückweg im Dunkeln) und Frost am Morgen. */
function coldHints(weather: Weather | null, events: HintEvent[], now: Date): Hint[] {
  if (!weather) return [];
  const out: Hint[] = [];
  const day = weather.daily.find((d) => d.date === ymd(now));
  const early = events.filter(goingOut).find((e) => new Date(e.start) > now && new Date(e.start).getHours() < 11);
  if (day && day.min <= 0 && early) {
    out.push({ id: "frost", icon: "frost", text: `Morgens Frost (${Math.round(day.min)} °C). Auf dem Weg zu ${quote(early.title)} kann es glatt sein.`, prio: 60 });
  }
  const late = events.filter(goingOut).filter((e) => new Date(e.end) > now && new Date(e.end).getHours() >= 18);
  for (const e of late) {
    const h = hourOf(weather, new Date(e.end));
    if (h && h.temp <= 2 && !isWet(h)) {
      out.push({ id: `cold-${e.start}`, icon: "cold", text: `Nach ${quote(e.title)} (bis ${hm(new Date(e.end))}) sind es nur noch ${Math.round(h.temp)} °C. Warme Jacke mitnehmen.`, prio: 50 });
      break;
    }
  }
  if (day && day.max >= 30) out.push({ id: "heat", icon: "heat", text: `Bis ${Math.round(day.max)} °C heute. Genug trinken und Lernblöcke lieber in den kühleren Stunden.`, prio: 45 });
  return out;
}

/** Freie Zeit zwischen 11:30 und 14 Uhr (für die Mensa), mindestens 40 Minuten. */
export function lunchWindow(events: HintEvent[], blocks: HintInput["blocks"], day: Date): { from: Date; to: Date } | null {
  const at = (h: number, m: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
  const busy = [
    ...events.filter((e) => !e.allDay).map((e) => ({ s: new Date(e.start), e: new Date(e.end) })),
    ...blocks.filter((b) => b.status !== "skipped" && b.status !== "cancelled").map((b) => ({ s: new Date(b.start_at), e: new Date(b.end_at) })),
  ].sort((a, b) => a.s.getTime() - b.s.getTime());
  let cursor = at(11, 30);
  const end = at(14, 0);
  let best: { from: Date; to: Date } | null = null;
  for (const b of [...busy, { s: end, e: end }]) {
    if (b.e <= cursor) continue;
    const gapEnd = b.s < end ? b.s : end;
    if (gapEnd.getTime() - cursor.getTime() >= 40 * 60_000 && (!best || gapEnd.getTime() - cursor.getTime() > best.to.getTime() - best.from.getTime())) best = { from: cursor, to: gapEnd };
    if (b.e > cursor) cursor = b.e;
    if (cursor >= end) break;
  }
  return best;
}

function joinCodes(codes: string[]): string {
  const u = [...new Set(codes)];
  return u.length > 1 ? `${u.slice(0, -1).join(", ")} und ${u[u.length - 1]}` : u[0];
}

export function personalHints(input: HintInput): Hint[] {
  const { now, kind } = input;
  const out: Hint[] = [];
  if (kind === "morning") {
    out.push(...rainHints(input.weather, input.events, now));
    out.push(...coldHints(input.weather, input.events, now));
    if (input.mensaFavorite) {
      const w = lunchWindow(input.events, input.blocks, now);
      const lunch = w && w.to > now ? ` Zwischen ${hm(w.from)} und ${hm(w.to)} hast du Zeit.` : "";
      out.push({ id: "mensa-fav", icon: "mensa", text: `Heute gibt's ${input.mensaFavorite.title} (${input.mensaFavorite.line}).${lunch}`, prio: 72 });
    }
    if (!input.mensaFavorite && input.mensaNote) out.push({ id: "mensa-note", icon: "mensa", text: input.mensaNote, prio: 35 });
    // Klausuren am selben Tag (z. B. RO und DT als TI) bekommen einen gemeinsamen Hinweis
    const focus = input.rules.focusDays > 0 ? input.exams.filter((e) => e.daysLeft === input.rules.focusDays) : [];
    const learnDone = input.rules.learnDoneDays > 0 ? input.exams.filter((e) => e.daysLeft === input.rules.learnDoneDays && !focus.includes(e)) : [];
    if (focus.length) {
      const codes = joinCodes(focus.map((e) => e.code));
      const text =
        focus.length === 1
          ? `Ab heute Fokuswoche: Bis zur ${codes}-Klausur plant Orbit nur noch ${codes}.`
          : `Ab heute Fokuswoche für ${codes}: Bis zur Klausur plant Orbit nur noch diese Fächer.`;
      out.push({ id: `focus-${focus.map((e) => e.code).join("-")}`, icon: "exam", text, prio: 80 });
    }
    if (learnDone.length) {
      const codes = joinCodes(learnDone.map((e) => e.code));
      out.push({
        id: `learndone-${learnDone.map((e) => e.code).join("-")}`,
        icon: "exam",
        text: `Noch ${learnDone[0].daysLeft} Tage bis ${codes}: Ab heute kein neuer Stoff mehr, nur Wiederholung und Altklausuren.`,
        prio: 75,
      });
    }
    const overdue = input.tasks.filter((t) => t.bucket === "ueberfaellig");
    if (overdue.length) {
      out.push({ id: "overdue", icon: "task", text: overdue.length === 1 ? `${quote(overdue[0].title)} ist überfällig.` : `${overdue.length} Aufgaben sind überfällig, zuerst ${quote(overdue[0].title)}.`, prio: 55 });
    }
    if (input.lectureFreeUntil) {
      const until = new Date(`${input.lectureFreeUntil}T12:00:00`);
      out.push({ id: "lecture-free", icon: "free", text: `Vorlesungsfrei bis ${until.getDate()}.${until.getMonth() + 1}. Uni-Termine zählen bis dahin nicht, der Lernplan nutzt die Zeit.`, prio: 30 });
    }
  } else {
    const tmr = (input.tomorrowEvents ?? []).filter(goingOut).sort((a, b) => a.start.localeCompare(b.start));
    const first = tmr[0];
    if (first && new Date(first.start).getHours() < 9) {
      out.push({ id: "early", icon: "alarm", text: `Morgen geht's schon um ${hm(new Date(first.start))} los (${quote(first.title)}). Wecker stellen und nicht zu spät schlafen.`, prio: 70 });
    }
    out.push(...rainHints(input.weather, tmr, now, true));
  }
  // Höchstens zwei Schirm-Hinweise, sonst wird es bei Regen und vielen Terminen zur Liste
  let umbrellas = 0;
  const seen = new Set<string>();
  return out
    .filter((h) => (h.icon !== "umbrella" ? true : ++umbrellas <= 2))
    .filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true)))
    .sort((a, b) => b.prio - a.prio)
    .slice(0, 4);
}
