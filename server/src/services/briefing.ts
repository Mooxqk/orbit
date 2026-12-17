import { dropFreeLectures, getLectureSettings, lectureFreeRange } from "./lectures.js";
import { netErrorText } from "../lib/http.js";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { addDays, daysBetween, endOfDay, formatDuration, germanDate, hm, startOfDay, ymd } from "../lib/time.js";
import * as google from "./google.js";
import { eatenMeals, getMensaDays, getMensaPrefs, isUniDay, recommendDays, ScoredMeal, shortTitle } from "./mensa.js";
import { frostNight, getWeather, summarizeWeather, WeatherSummary } from "./weather.js";
import { bucketOf, dueSoon, listTasks } from "./tasks.js";
import { cardSummary } from "./cards.js";
import { lastExamBySubject, listExams, listSubjects, upcomingExams } from "./subjects.js";
import { milestonePhrase, upcomingMilestones } from "./projects.js";
import { examStatus, getDaysOff, getDaysOffReasons, getRules, listBlocks, NIGHTLY_AT, StudyBlock } from "./study.js";
import { personalHints, type Hint } from "./hints.js";
import { behindFromReport } from "./rescue.js";
import { computeStreak, countedEnd, listEntries } from "./timetracking.js";
import { awayInfo, type AwayInfo } from "./presence.js";
import { listIliasFiles } from "./ilias.js";
import { getLibraryPrefs, seatDays, toBookToday, type SeatDay } from "./library.js";
import { campusDays } from "./travel.js";
import { meetupEvents } from "../social.js";
import { countdownSpecials } from "./countdowns.js";
import { overlayAiStory } from "./ai-briefing.js";
import {
  examProgress,
  getBriefingPrefs,
  minutesOn,
  pickFocus,
  recapFor,
  specialDays,
  subjectMinutes,
  wakeTip,
  weekPreview,
  writeStory,
  type ExamProgress,
  type Focus,
  type Recap,
  type Special,
  type WakeTip,
  type WeekPreview,
} from "./story.js";

export interface BriefingEvent {
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  calendar?: string;
}

export interface Briefing {
  kind: "morning" | "evening";
  date: string;
  dateLabel: string;
  generatedAt: string;
  greeting: string;
  summary: string;
  weather: WeatherSummary | null;
  events: BriefingEvent[];
  blocks: (Pick<StudyBlock, "id" | "title" | "start_at" | "end_at" | "status" | "kind" | "subject_id"> & { code: string; color: string })[];
  tasks: { id: number; title: string; due_at: string | null; all_day: number; bucket: string; code?: string }[];
  mensa: {
    recommendation: ScoredMeal | null;
    alternatives: ScoredMeal[];
    open: boolean;
    /** Warum es keinen Plan gibt: Wochenende oder kein Plan für den Tag (Ferien, Feiertag) */
    closed?: "weekend" | "noplan" | "away";
    /** Nächster Tag mit Speiseplan und Tipp, wenn der Tag selbst zu ist */
    next?: { date: string; title: string; line: string } | null;
    /** Hinweis, warum heute nicht das Lieblingsessen (kommt später in der Woche) */
    note?: string;
  } | null;
  exams: { id: number; title: string; code: string; color: string; startsAt: string; daysLeft: number; location?: string | null; notes?: string | null }[];
  /** Fristen in Projektfächern (z. B. PSE) in den nächsten 14 Tagen (fehlt in älteren Briefings) */
  milestones?: { id: number; title: string; code: string; color: string; date: string; daysLeft: number }[];
  ilias: { count: number; files: { id: number; name: string; course: string }[] };
  /** Karteikarten: fällig zur Wiederholung und neue für heute (fehlt in älteren Briefings) */
  cards?: { due: number; fresh: number };
  time: { todayMinutes: number; yesterdayMinutes: number; streak: number; bySubjectToday: { code: string; minutes: number }[] };
  tomorrow?: { events: BriefingEvent[]; blocks: Briefing["blocks"]; mensa: Briefing["mensa"]; weather?: WeatherSummary | null };
  /** Klausuren der letzten 3 Tage, nach denen das Fach fertig ist, mit dessen noch offenen Aufgaben */
  examsDone?: { id: number; subjectId: number; code: string; title: string; color: string; startsAt: string; openTasks: { id: number; title: string }[] }[];
  /** Heute freigenommen (krank, Familie …): keine Lernblöcke */
  dayOff?: boolean;
  /** Grund des freien Tages, wenn einer eingetragen ist (z. B. „PSE: Zwischenpräsentation“) */
  dayOffReason?: string;
  /** Fächer, bei denen nicht mehr aller Stoff vor die Klausur passt (aus dem letzten Plan) */
  behind?: { subjectId: number; code: string; missingMinutes: number }[];
  /** Morgens: Lernblöcke von gestern, die der Nachtlauf als verpasst gewertet und neu eingeplant hat */
  missedYesterday?: number;
  /** Es gibt kommende Klausuren, aber noch nie einen übernommenen Lernplan (frisch eingerichtet) */
  noPlan?: boolean;
  /** Am Tag der Rückkehr nach mehreren Tagen ohne Orbit */
  away?: AwayInfo;
  /** Nur abends: wann der Nachtlauf Offenes als verpasst wertet und neu einplant (null = Neuplanen aus) */
  replanAt?: string | null;
  /** Heute vorlesungsfrei: bis wann (JJJJ-MM-TT) und wofür */
  lectureFree?: { until: string; label?: string };
  /** Persönliche Hinweise (Schirm nach dem Training, Fokuswoche, Lieblingsgericht …), wichtigste zuerst */
  hints?: Hint[];
  /** Das Briefing als kurzer Text im Ton eines Assistenten, Satz für Satz (fehlt in älteren Briefings) */
  story?: string[];
  /** Hinweise, die schon im Text stehen (werden darunter nicht noch einmal gezeigt) */
  storyHintIds?: string[];
  /** Die KI hat das Briefing umformuliert (Originalsätze stehen in storyPlain) */
  storyAi?: boolean;
  storyPlain?: string[];
  /** Morgens Rückblick auf gestern, abends auf heute */
  recap?: Recap;
  /** Stand pro kommender Klausur */
  progress?: ExamProgress[];
  /** Morgens: das Wichtigste heute */
  focus?: Focus | null;
  /** Abends: Wecker-Tipp für morgen */
  wake?: WakeTip | null;
  /** Montagmorgen diese Woche, Sonntagabend die nächste */
  week?: WeekPreview | null;
  /** Geburtstag, Feiertag, Ferienbeginn, Countdown, Serie */
  specials?: Special[];
  /** Sonnenaufgang und -untergang (HH:MM) */
  sun?: { rise: string; set: string } | null;
  /** Bib-Platz (anny): morgens für heute, abends für morgen */
  seats?: SeatDay[];
  /** Morgens: Tag, der heute buchbar wird, mit offenen Zeiten */
  seatToBook?: { date: string; ranges: { start: string; end: string }[] } | null;
  warnings: string[];
}

/** Termine eines Tages aus dem Kalender plus Klausuren aus Orbit, die dort (noch) nicht stehen. */
export async function eventsFor(db: Db, day: Date, warnings: string[]): Promise<BriefingEvent[]> {
  const events = await calendarEventsFor(db, day, warnings);
  const from = startOfDay(day).getTime();
  const to = endOfDay(day).getTime();
  const exams = listExams(db)
    .filter((e) => new Date(e.starts_at).getTime() >= from && new Date(e.starts_at).getTime() < to)
    // steht schon im Kalender (gleiche Zeit, gut eine Stunde Toleranz): nicht doppelt zeigen
    .filter((e) => !events.some((ev) => !ev.allDay && Math.abs(new Date(ev.start).getTime() - new Date(e.starts_at).getTime()) <= 60 * 60_000))
    // gemeinsame Klausur zweier Fächer (z. B. RO und DT): nur einmal im Tagesablauf
    .filter((e, i, all) => all.findIndex((x) => x.starts_at === e.starts_at) === i)
    .map((e) => ({
      title: e.title,
      start: e.starts_at,
      end: new Date(new Date(e.starts_at).getTime() + (e.duration_min || 120) * 60_000).toISOString(),
      allDay: false,
      ...(e.location ? { location: e.location } : {}),
      calendar: "Orbit",
    }));
  // Zugesagte Treffen mit Freunden (Mensa, zusammen lernen, Gruppenarbeit)
  const meetups = meetupEvents(db, startOfDay(day), endOfDay(day)).map((m) => ({
    title: m.title,
    start: m.start,
    end: m.end,
    allDay: false,
    ...(m.location ? { location: m.location } : {}),
    calendar: "Freunde",
  }));
  const extra = [...exams, ...meetups];
  return extra.length ? [...events, ...extra].sort((a, b) => a.start.localeCompare(b.start)) : events;
}

async function calendarEventsFor(db: Db, day: Date, warnings: string[]): Promise<BriefingEvent[]> {
  if (!google.googleStatus(db).connected) {
    const msg = db.getSetting<string | null>("google.lostAt", null) ? "Google Calendar ist abgemeldet. Unter Einstellungen › Verbindungen neu verbinden." : "Kalender nicht verbunden";
    if (!warnings.includes(msg)) warnings.push(msg);
    return [];
  }
  try {
    const hide = db.getSetting<string[]>("calendar.hideTitles", ["Schlaf"]).map((s) => s.toLowerCase());
    const events = dropFreeLectures(db, await google.listEvents(db, startOfDay(day), endOfDay(day)));
    return events
      .filter((e) => !hide.includes(e.title.toLowerCase()))
      .filter((e) => new Date(e.start) < endOfDay(day) && new Date(e.end) > startOfDay(day))
      .map((e) => ({ title: e.title, start: e.start, end: e.end, allDay: e.allDay, location: e.location, calendar: e.calendarName }));
  } catch (e) {
    warnings.push(`Kalender nicht erreichbar (${netErrorText(e)})`);
    return [];
  }
}

export function blocksFor(db: Db, day: Date): Briefing["blocks"] {
  const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
  return listBlocks(db, startOfDay(day), endOfDay(day)).map((b) => ({
    id: b.id,
    title: b.title,
    start_at: b.start_at,
    end_at: b.end_at,
    status: b.status,
    kind: b.kind,
    subject_id: b.subject_id,
    code: subjects.get(b.subject_id)?.code ?? "",
    color: subjects.get(b.subject_id)?.color ?? "#8E8E93",
  }));
}

export async function mensaFor(db: Db, day: Date, warnings: string[]): Promise<Briefing["mensa"]> {
  const { days, error } = await getMensaDays(db);
  if (error && days.length === 0) warnings.push(`Mensa nicht erreichbar (${error})`);
  const prefs = getMensaPrefs(db);
  const key = ymd(day);
  // Ab heute gemeinsam planen: Lieblingsessen am besten Tag der Woche, Abwechslung zwischen den Tagen
  const fromToday = [...days].filter((x) => x.date >= ymd(new Date(Math.min(day.getTime(), Date.now())))).sort((a, b) => a.date.localeCompare(b.date));
  const recs = recommendDays(fromToday, prefs, eatenMeals(db, ymd(new Date())));
  const rec = recs.get(key);
  if (rec?.recommendation) return { recommendation: rec.recommendation, alternatives: rec.alternatives, open: true, ...(rec.note ? { note: rec.note } : {}) };
  const weekend = day.getDay() === 0 || day.getDay() === 6;
  // Wochentag, an dem man nicht an der Uni ist (in den Einstellungen gewählt)
  const away = !weekend && !isUniDay(key, prefs);
  if (!days.length && !weekend && !away) return null;
  // Nächster Uni-Tag mit Essen, damit am Wochenende, in den Ferien oder an freien Tagen trotzdem etwas dasteht
  let next: { date: string; title: string; line: string } | null = null;
  for (const x of fromToday) {
    if (x.date <= key) continue;
    const top = recs.get(x.date)?.recommendation;
    if (top) {
      next = { date: x.date, title: top.title, line: top.line };
      break;
    }
  }
  return { recommendation: null, alternatives: [], open: false, closed: weekend ? "weekend" : away ? "away" : "noplan", next };
}

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

export function buildSummary(b: Pick<Briefing, "events" | "blocks" | "tasks" | "weather" | "exams" | "kind" | "time" | "cards" | "milestones" | "dayOff" | "dayOffReason" | "noPlan" | "behind" | "missedYesterday">): string {
  const parts: string[] = [];
  const timed = b.events.filter((e) => !e.allDay);
  const learn = b.blocks.filter((x) => x.status !== "skipped" && x.status !== "cancelled");
  const load = timed.length + learn.length;
  if (b.kind === "evening") {
    const t = b.time.todayMinutes;
    const tomorrow = b.exams.find((e) => e.daysLeft === 1);
    if (tomorrow) {
      // Vorabend einer Klausur: die Klausur zuerst, kein „Blöcke noch offen“ (die fallen jetzt ohnehin weg)
      const done = learn.filter((x) => x.status === "done").length;
      const today = t > 0 ? `Heute ${formatDuration(t)} erfasst${learn.length ? `, ${done} von ${learn.length} Blöcken erledigt` : ""}. ` : "";
      const phrase = examPhrase(tomorrow);
      return `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}. ${today}Gut schlafen und viel Erfolg!`;
    }
    if (b.dayOff && b.dayOffReason) parts.push(t > 0 ? `Lernfrei für ${b.dayOffReason}, ${formatDuration(t)} erfasst` : `Lernfrei für ${b.dayOffReason}`);
    else if (b.dayOff) parts.push(t > 0 ? `Freier Tag, trotzdem ${formatDuration(t)} erfasst` : "Freier Tag, gut erholen");
    else parts.push(t > 0 ? `Heute ${formatDuration(t)} erfasst` : "Heute keine Lernzeit erfasst");
    const doneBlocks = learn.filter((x) => x.status === "done").length;
    if (learn.length) parts.push(`${doneBlocks} von ${learn.length} Lernblöcken erledigt`);
    const open = learn.filter((x) => x.status === "planned").length;
    if (open) parts.push(`${plural(open, "Block ist", "Blöcke sind")} noch offen`);
    const due = b.milestones?.find((m) => m.daysLeft === 1);
    if (due) parts.push(milestonePhrase(due));
    return parts.join(", ") + ".";
  }
  const todayExam = b.exams.find((e) => e.daysLeft <= 0);
  if (todayExam) {
    // Klausurtag: das Wichtigste zuerst, der Rest ist Nebensache
    parts.push(`Heute ist die ${todayExam.code}-Klausur um ${hm(new Date(todayExam.startsAt))} Uhr${todayExam.location ? ` (${todayExam.location})` : ""}`);
    // Regen nur, wenn er auf den Weg zur Klausur fällt (die zwei Stunden davor)
    const h = new Date(todayExam.startsAt).getHours();
    const wet = b.weather?.rain.find((r) => r.to >= h - 2 && r.from <= h);
    if (wet) parts.push(`auf dem Hinweg Regen, Schirm einpacken`);
    return parts.join(", ") + ". Viel Erfolg!";
  }
  const head = b.dayOff ? (b.dayOffReason ? `Heute lernfrei für ${b.dayOffReason}` : "Heute hast du frei genommen") : load === 0 ? (b.noPlan ? "Noch kein Lernplan" : "Freier Tag") : load >= 5 ? "Voller Tag" : "Heute";
  const items: string[] = [];
  if (timed.length) items.push(plural(timed.length, "Termin", "Termine"));
  if (learn.length) {
    const codes = [...new Set(learn.map((x) => x.code))].join(", ");
    const minutes = learn.reduce((sum, x) => sum + (new Date(x.end_at).getTime() - new Date(x.start_at).getTime()) / 60_000, 0);
    items.push(`${plural(learn.length, "Lernblock", "Lernblöcke")}${minutes >= 60 ? ` mit ${formatDuration(minutes)}` : ""} (${codes})`);
  }
  const urgent = b.tasks.filter((t) => t.bucket === "ueberfaellig" || t.bucket === "heute").length;
  if (urgent) items.push(`${plural(urgent, "Aufgabe", "Aufgaben")} fällig`);
  if (b.cards && b.cards.due >= 5) items.push(`${b.cards.due} Karteikarten`);
  parts.push(items.length ? `${head}: ${items.join(", ")}` : head);
  if (b.missedYesterday) parts.push(`${plural(b.missedYesterday, "verpasster Block", "verpasste Blöcke")} von gestern neu verteilt`);
  if (b.weather?.rain.length) parts.push(`Regen ab ${b.weather.rain[0].from} Uhr`);
  else if (b.weather) parts.push("trocken");
  const next = b.exams[0];
  const behind = b.behind ?? [];
  if (next && next.daysLeft <= 21) {
    const own = behind.find((x) => x.code === next.code);
    parts.push(own ? `${examPhrase(next)} (${formatDuration(own.missingMinutes)} passen nicht mehr in den Plan)` : examPhrase(next));
  }
  for (const x of behind) if (!(next && next.daysLeft <= 21 && x.code === next.code)) parts.push(`für ${x.code} passen ${formatDuration(x.missingMinutes)} nicht mehr in den Plan`);
  const due = b.milestones?.find((m) => m.daysLeft <= 7);
  if (due) parts.push(milestonePhrase(due));
  return parts.join(", ") + ".";
}

/** „WT-Klausur heute um 17:30“, „morgen um 8:00“ oder „in 5 Tagen“ */
export function examPhrase(e: { code: string; startsAt: string; daysLeft: number; location?: string | null }): string {
  const time = hm(new Date(e.startsAt));
  const where = e.location ? ` (${e.location})` : "";
  if (e.daysLeft <= 0) return `${e.code}-Klausur heute um ${time} Uhr${where}`;
  if (e.daysLeft === 1) return `${e.code}-Klausur morgen um ${time} Uhr${where}`;
  return `${e.code}-Klausur in ${e.daysLeft} Tagen`;
}

export async function buildBriefing(db: Db, kind: "morning" | "evening", now = new Date()): Promise<Briefing> {
  const warnings: string[] = [];
  const today = startOfDay(now);
  const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
  const [events, mensa, weatherRes] = await Promise.all([eventsFor(db, today, warnings), mensaFor(db, today, warnings), getWeather(db)]);
  if (weatherRes.error && !weatherRes.weather) warnings.push(`Wetter nicht erreichbar (${weatherRes.error})`);
  const weather = weatherRes.weather ? summarizeWeather(weatherRes.weather, ymd(today), now.getHours()) : null;
  const blocks = blocksFor(db, today);
  const tasks = dueSoon(db, now, 3).map((t) => ({
    id: t.id,
    title: t.title,
    due_at: t.due_at,
    all_day: t.all_day,
    bucket: bucketOf(t, now),
    code: t.subject_id ? subjects.get(t.subject_id)?.code : undefined,
  }));
  const exams = upcomingExams(db, now)
    .slice(0, 6)
    .map((e) => ({ id: e.id, title: e.title, code: e.code, color: e.color, startsAt: e.starts_at, daysLeft: daysBetween(now, new Date(e.starts_at)), location: e.location ?? null, notes: e.notes ?? null }));
  const milestones = upcomingMilestones(db, now, 14).map((m) => ({ id: m.id, title: m.title, code: m.code, color: m.color, date: m.due_date!, daysLeft: m.daysLeft }));
  const lastMorning = db.get<{ created_at: string }>("SELECT created_at FROM briefings WHERE kind = 'morning' ORDER BY date DESC LIMIT 1");
  const iliasFiles = listIliasFiles(db, { unreadOnly: true, limit: 50 });
  const todayTime = minutesOn(db, today, now);
  const yesterdayTime = minutesOn(db, addDays(today, -1), now);
  const cardStats = cardSummary(db, now);
  const time = { todayMinutes: todayTime.total, yesterdayMinutes: yesterdayTime.total, streak: computeStreak(db, now), bySubjectToday: todayTime.bySubject };
  void lastMorning;

  const hour = now.getHours();
  const greeting =
    kind === "evening" ? `Guten Abend, ${config.userName}` : hour < 11 ? `Guten Morgen, ${config.userName}` : hour < 18 ? `Hallo, ${config.userName}` : `Guten Abend, ${config.userName}`;

  const b: Briefing = {
    kind,
    date: ymd(today),
    dateLabel: germanDate(today),
    generatedAt: now.toISOString(),
    greeting,
    summary: "",
    weather,
    events,
    blocks,
    tasks,
    mensa,
    exams,
    milestones,
    ilias: { count: iliasFiles.length, files: iliasFiles.slice(0, 8).map((f) => ({ id: f.id, name: f.name, course: f.course })) },
    cards: { due: cardStats.due, fresh: cardStats.fresh },
    time,
    warnings,
  };
  if (getDaysOff(db, now).includes(ymd(today))) {
    b.dayOff = true;
    const reason = getDaysOffReasons(db, now)[ymd(today)];
    if (reason) b.dayOffReason = reason;
  }
  const free = lectureFreeRange(getLectureSettings(db), ymd(today));
  if (free) b.lectureFree = { until: free.to, ...(free.label ? { label: free.label } : {}) };
  if (exams.length && !db.getSetting("planner.lastApplied", null)) b.noPlan = true;
  else if (exams.length) {
    const upcoming = new Set(exams.map((e) => e.code));
    const behind = behindFromReport(examStatus(db)).filter((x) => upcoming.has(x.code));
    if (behind.length) b.behind = behind;
  }
  const away = awayInfo(db, now);
  if (away) b.away = away;
  else if (kind === "morning") {
    // Was der Nachtlauf von gestern als verpasst gewertet hat (bei längerer Abwesenheit sagt das die Willkommen-Karte)
    const y = addDays(today, -1);
    const missed = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE status = 'missed' AND start_at >= ? AND start_at < ?", y.toISOString(), today.toISOString())!.c;
    if (missed > 0 && db.getSetting<boolean>("planner.autoReplan", true)) b.missedYesterday = missed;
  }
  const done = examsDoneRecently(db, now);
  if (done.length) b.examsDone = done;
  if (kind === "evening") {
    const tomorrow = addDays(today, 1);
    const [tEvents, tMensa] = await Promise.all([eventsFor(db, tomorrow, warnings), mensaFor(db, tomorrow, warnings)]);
    b.tomorrow = { events: tEvents, blocks: blocksFor(db, tomorrow), mensa: tMensa, weather: weatherRes.weather ? summarizeWeather(weatherRes.weather, ymd(tomorrow)) : null };
    b.replanAt = db.getSetting<boolean>("planner.autoReplan", true) ? NIGHTLY_AT : null;
  }
  const rules = getRules(db);
  const rec = b.mensa?.recommendation;
  b.hints = personalHints({
    now,
    kind,
    weather: weatherRes.weather,
    events,
    blocks,
    tomorrowEvents: b.tomorrow?.events,
    exams,
    rules: { learnDoneDays: rules.learnDoneDays, focusDays: rules.focusDays },
    tasks,
    mensaFavorite: rec?.favorite ? { title: shortTitle(rec.title), line: rec.line } : null,
    mensaNote: b.mensa?.note,
    lectureFreeUntil: b.lectureFree?.until,
  });
  b.summary = buildSummary(b);
  await addStory(db, b, now, weatherRes.weather);
  return b;
}

/** Text im Assistenten-Ton und die Bausteine dafür (Rückblick, Fortschritt, Wecker …). */
async function addStory(db: Db, b: Briefing, now: Date, weather: Awaited<ReturnType<typeof getWeather>>["weather"]) {
  const prefs = getBriefingPrefs(db);
  const rules = getRules(db);
  const today = startOfDay(now);
  b.recap = recapFor(db, b.kind, now);
  b.progress = examProgress(db, now, b.behind ?? [], rules.learnDoneDays);
  if (b.kind === "morning") b.focus = pickFocus({ now, exams: b.exams, tasks: b.tasks, milestones: b.milestones ?? [], blocks: b.blocks, cards: b.cards, dayOff: b.dayOff });
  if (b.kind === "evening" && b.tomorrow) {
    const campus = campusDays(db).includes(addDays(today, 1).getDay());
    b.wake = wakeTip(b.tomorrow.events, b.tomorrow.blocks, prefs, campus);
    // Frost in der Nacht vor der Abfahrt: Abdeckung auf die Scheibe (und ggf. Zeit zum Kratzen)
    if (b.wake?.leave && weather) {
      const [hh, mm] = b.wake.leave.split(":").map(Number);
      const at = addDays(today, 1);
      at.setHours(hh, mm, 0, 0);
      const frost = frostNight(weather, at);
      if (frost !== null) b.wake = wakeTip(b.tomorrow.events, b.tomorrow.blocks, prefs, campus, frost);
    }
  }
  b.week = weekPreview(db, b.kind, now);
  const lectures = getLectureSettings(db);
  const freeToday = lectureFreeRange(lectures, ymd(today));
  const freeTomorrow = lectureFreeRange(lectures, ymd(addDays(today, 1)));
  b.specials = specialDays({
    date: b.date,
    kind: b.kind,
    birthday: prefs.birthday,
    lectureFree: freeToday ?? null,
    lectureFreeTomorrow: freeTomorrow && freeTomorrow.from === ymd(addDays(today, 1)) ? freeTomorrow : null,
    nextExam: b.exams[0] ? { code: b.exams[0].code, daysLeft: b.exams[0].daysLeft } : null,
    // Serie nur abends feiern, wenn heute schon zählt (morgens stünde dieselbe Zahl noch einmal)
    streak: b.kind === "evening" && b.recap.minutes >= 15 ? b.recap.streak : 0,
  });
  // Eigene Countdowns (Urlaub, Konzert …) an runden Tagen, nur morgens
  if (b.kind === "morning") b.specials = [...b.specials, ...countdownSpecials(db, now)].slice(0, 3);
  const day = weather?.daily.find((d) => d.date === b.date);
  b.sun = day?.sunrise && day?.sunset ? { rise: day.sunrise.slice(11, 16), set: day.sunset.slice(11, 16) } : null;
  if (getLibraryPrefs(db).enabled) {
    const day = b.kind === "evening" ? addDays(today, 1) : today;
    const events = b.kind === "evening" ? (b.tomorrow?.events ?? []) : b.events;
    b.seats = seatDays(db, b.kind === "evening" ? day : now, events, 1).filter((d) => d.date === ymd(day));
    if (b.kind === "morning") {
      const lib = getLibraryPrefs(db);
      const target = addDays(today, lib.daysAhead);
      const targetEvents = await eventsFor(db, target, []);
      const due = toBookToday(seatDays(db, now, targetEvents, lib.daysAhead + 1).filter((d) => d.date === ymd(target)));
      b.seatToBook = due ? { date: due.day.date, ranges: due.ranges.map((r) => ({ start: r.start, end: r.end })) } : null;
    }
  }
  const examToday = upcomingExams(db, now).filter((e) => ymd(new Date(e.starts_at)) === b.date);
  const rec = b.mensa?.recommendation;
  const recTomorrow = b.tomorrow?.mensa?.recommendation;
  const story = writeStory({
    kind: b.kind,
    date: b.date,
    now,
    weather: b.weather,
    tomorrowWeather: b.tomorrow?.weather ?? null,
    events: b.events,
    blocks: b.blocks,
    tomorrow: b.tomorrow ? { events: b.tomorrow.events, blocks: b.tomorrow.blocks } : undefined,
    recap: b.recap,
    progress: b.progress,
    focus: b.focus,
    wake: b.wake,
    week: b.week,
    specials: b.specials,
    hints: b.hints,
    mensa: rec ? { title: shortTitle(rec.title), line: rec.line, favorite: rec.favorite } : null,
    mensaTomorrow: recTomorrow ? { title: shortTitle(recTomorrow.title), line: recTomorrow.line, favorite: recTomorrow.favorite } : null,
    exams: b.exams,
    dayOff: b.dayOff,
    dayOffReason: b.dayOffReason,
    missedYesterday: b.missedYesterday,
    examMinutes: examToday.length ? subjectMinutes(db, examToday.map((e) => e.subject_id), now) : undefined,
    seat: b.seats?.[0]?.ranges[0] ? { ...b.seats[0].ranges[0] } : null,
    seatToBook: b.seatToBook ?? null,
  });
  b.story = story.sentences;
  b.storyHintIds = story.hintIds;
  // Hat die KI das Briefing für diesen Tag schon umgeschrieben, bleibt es dabei (kein neuer Aufruf)
  overlayAiStory(db, b);
}

/** Letzte Klausur eines Fachs liegt höchstens 3 Tage zurück: Zeit für einen kurzen Abschluss. */
export function examsDoneRecently(db: Db, now = new Date()): NonNullable<Briefing["examsDone"]> {
  const last = lastExamBySubject(db);
  const open = listTasks(db);
  return listExams(db)
    .filter((e) => {
      const t = new Date(e.starts_at).getTime();
      return t < now.getTime() && now.getTime() - t < 3 * 86_400_000 && last.get(e.subject_id) === e.starts_at;
    })
    .map((e) => ({
      id: e.id,
      subjectId: e.subject_id,
      code: e.code,
      title: e.title,
      color: e.color,
      startsAt: e.starts_at,
      openTasks: open.filter((t) => t.subject_id === e.subject_id && !t.done_at).map((t) => ({ id: t.id, title: t.title })),
    }));
}

export function saveBriefing(db: Db, b: Briefing): number {
  db.run(
    "INSERT INTO briefings(date, kind, payload, created_at) VALUES(?, ?, ?, ?) ON CONFLICT(date, kind) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at",
    b.date,
    b.kind,
    JSON.stringify(b),
    b.generatedAt,
  );
  return db.get<{ id: number }>("SELECT id FROM briefings WHERE date = ? AND kind = ?", b.date, b.kind)!.id;
}

export function listBriefings(db: Db, limit = 30) {
  return db.all<{ id: number; date: string; kind: string; created_at: string; payload: string }>("SELECT * FROM briefings ORDER BY date DESC, kind LIMIT ?", limit).map((r) => {
    const p = JSON.parse(r.payload) as Briefing;
    return { id: r.id, date: r.date, kind: r.kind, created_at: r.created_at, summary: p.summary, dateLabel: p.dateLabel };
  });
}

export function getBriefingById(db: Db, id: number): Briefing | undefined {
  const r = db.get<{ payload: string }>("SELECT payload FROM briefings WHERE id = ?", id);
  return r ? (JSON.parse(r.payload) as Briefing) : undefined;
}

/** Die ersten Sätze bis etwa `max` Zeichen (ganze Sätze, mindestens einer). */
export function firstSentences(sentences: string[], max = 260): string {
  const out: string[] = [];
  let len = 0;
  for (const x of sentences) {
    if (out.length && len + x.length + 1 > max) break;
    out.push(x);
    len += x.length + 1;
  }
  return out.join(" ");
}

/** Kurzer Push-Text. */
export function pushText(b: Briefing): { title: string; body: string } {
  const icon = b.weather ? ` · ${Math.round(b.weather.temp)}°` : "";
  if (b.story?.length) {
    const title = b.kind === "evening" ? b.greeting : `${b.greeting}${icon}`;
    return { title, body: firstSentences(b.story) };
  }
  if (b.kind === "evening") {
    const t = b.tomorrow;
    const parts = [b.summary];
    if (t) {
      const first = [...t.events.filter((e) => !e.allDay).map((e) => e.start), ...t.blocks.map((x) => x.start_at)].sort()[0];
      const learn = t.blocks.filter((x) => x.status !== "skipped" && x.status !== "cancelled");
      parts.push(
        `Morgen: ${plural(t.events.filter((e) => !e.allDay).length, "Termin", "Termine")}, ${plural(learn.length, "Lernblock", "Lernblöcke")}${first ? `, los geht's um ${hm(new Date(first))}` : ""}.`,
      );
      const top = b.hints?.find((h) => h.prio >= 70);
      if (top) parts.push(top.text);
      else if (t.weather?.rain.length) parts.push(`Regen ab ${t.weather.rain[0].from} Uhr.`);
    }
    return { title: `${b.greeting}`, body: parts.join(" ") };
  }
  const parts = [b.summary];
  const top = b.hints?.find((h) => h.prio >= 70);
  if (top) parts.push(top.text);
  if (b.mensa?.recommendation && top?.id !== "mensa-fav") parts.push(`Mensa: ${shortTitle(b.mensa.recommendation.title)} (${b.mensa.recommendation.line}).`);
  return { title: `${b.greeting} · ${b.dateLabel}`, body: parts.join(" ") };
}

/** Als Text für Siri/Kurzbefehle. */
export function speakText(b: Briefing): string {
  if (b.story?.length) return [`${b.greeting}.`, ...b.story].join(" ");
  const lines = [`${b.greeting}. ${b.dateLabel}.`, b.summary];
  if (b.weather) lines.push(`Wetter: ${b.weather.line}.`);
  const timed = b.events.filter((e) => !e.allDay);
  if (timed.length) lines.push(`Termine: ${timed.map((e) => `${hm(new Date(e.start))} ${e.title}`).join(", ")}.`);
  if (b.blocks.length) lines.push(`Lernen: ${b.blocks.map((x) => `${hm(new Date(x.start_at))} ${x.title}`).join(", ")}.`);
  if (b.tasks.length) lines.push(`Aufgaben: ${b.tasks.map((t) => t.title).join(", ")}.`);
  if (b.cards && b.cards.due > 0) lines.push(`Karteikarten: ${b.cards.due} zum Wiederholen.`);
  if (b.mensa?.recommendation) lines.push(`Mensa-Tipp: ${shortTitle(b.mensa.recommendation.title)}, ${b.mensa.recommendation.line}.`);
  if (b.exams[0]) lines.push(`${examPhrase(b.exams[0])}.`.replace(/^(\w+)-Klausur/, "Nächste Klausur: $1"));
  const due = b.milestones?.find((m) => m.daysLeft <= 7);
  if (due) lines.push(`Frist: ${milestonePhrase(due)}.`);
  return lines.join(" ");
}
