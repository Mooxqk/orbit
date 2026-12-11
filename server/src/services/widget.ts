import type { Db } from "../db.js";
import { config } from "../config.js";
import { addDays, startOfDay } from "../lib/time.js";
import { blocksFor, buildBriefing, eventsFor, type Briefing } from "./briefing.js";
import { listSubjects } from "./subjects.js";
import * as time from "./timetracking.js";

export interface WidgetItem {
  kind: "termin" | "lernen";
  title: string;
  start: string;
  end: string;
  location: string | null;
  code: string | null;
  color: string | null;
}

/** Mensa-Tipp nur bis zum Ende der Essenszeit */
const MENSA_UNTIL_HOUR = 14;

function itemsOf(events: Briefing["events"], blocks: Briefing["blocks"]): WidgetItem[] {
  return [
    ...events.filter((e) => !e.allDay).map((e) => ({ kind: "termin" as const, title: e.title, start: e.start, end: e.end, location: e.location ?? null, code: null, color: null })),
    ...blocks.filter((x) => x.status === "planned").map((x) => ({ kind: "lernen" as const, title: x.title, start: x.start_at, end: x.end_at, location: null, code: x.code, color: x.color })),
  ].sort((a, z) => a.start.localeCompare(z.start));
}

/** Kompakte Daten für das Homescreen-Widget (Scriptable) und andere Kurzansichten. */
export async function widgetData(db: Db, now = new Date()) {
  const b = await buildBriefing(db, "morning", now);
  const items = itemsOf(b.events, b.blocks).filter((i) => new Date(i.end) > now);
  // Ist heute nichts mehr, zeigt das Widget den Anfang von morgen
  let tomorrow: WidgetItem[] = [];
  if (!items.length) {
    const day = addDays(startOfDay(now), 1);
    tomorrow = itemsOf(await eventsFor(db, day, []), blocksFor(db, day)).slice(0, 4);
  }
  const run = time.runningEntry(db);
  const runSubject = run?.subject_id ? listSubjects(db).find((s) => s.id === run.subject_id) : undefined;
  const exam = b.exams[0];
  return {
    generatedAt: now.toISOString(),
    url: config.publicUrl,
    current: items.find((i) => new Date(i.start) <= now) ?? null,
    upcoming: items.filter((i) => new Date(i.start) > now).slice(0, 4),
    tomorrow,
    exam: exam ? { code: exam.code, title: exam.title, daysLeft: exam.daysLeft, startsAt: exam.startsAt, color: exam.color } : null,
    exams: b.exams.slice(0, 4).map((e) => ({ code: e.code, daysLeft: e.daysLeft, color: e.color })),
    tasks: {
      overdue: b.tasks.filter((t) => t.bucket === "ueberfaellig").length,
      today: b.tasks.filter((t) => t.bucket === "heute").length,
      top: b.tasks.slice(0, 3).map((t) => t.title),
    },
    timeTodayMinutes: Math.round(b.time.todayMinutes),
    cards: b.cards ?? { due: 0, fresh: 0 },
    timer: run ? { code: runSubject?.code ?? null, activity: run.activity, since: run.start_at } : null,
    mensa: b.mensa?.recommendation && now.getHours() < MENSA_UNTIL_HOUR ? { title: b.mensa.recommendation.title, line: b.mensa.recommendation.line } : null,
    weather: b.weather ? { temp: Math.round(b.weather.temp), min: Math.round(b.weather.min), max: Math.round(b.weather.max), line: b.weather.line } : null,
  };
}
