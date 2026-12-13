// Das Briefing als kurzer Text im Ton eines persönlichen Assistenten, dazu die Bausteine dafür:
// Rückblick, Klausur-Fortschritt, das Wichtigste des Tages, Wecker-Tipp, Wochenvorschau und besondere Tage.
// Die Rechenteile lesen aus der Datenbank, writeStory und specialDays sind reine Funktionen (gut testbar).

import type { Db } from "../db.js";
import { DEFAULT_COMMUTE_MIN, needsTravel, ONLINE } from "./travel.js";
import { addDays, andList, endOfDay, formatDuration, hm, parseYmd, startOfDay, startOfWeek, ymd } from "../lib/time.js";
import { listSubjects, listTopics, upcomingExams } from "./subjects.js";
import { bestStreak, computeStreak, countedEnd, listEntries, totalMinutes } from "./timetracking.js";
import { doneMinutesByTopic, effortFactorFor, getDaysOff, listBlocks } from "./study.js";
import { listTasks } from "./tasks.js";
import { milestonePhrase, upcomingMilestones } from "./projects.js";
import type { Hint } from "./hints.js";

/* ------------------------------------------------------------------ Einstellungen */

export interface BriefingPrefs {
  /** Weg zur Uni in Minuten (für den Wecker-Tipp) */
  commuteMin: number;
  /** Aufstehen bis Losgehen in Minuten */
  readyMin: number;
  /** Gewünschte Schlafdauer in Stunden */
  sleepHours: number;
  /** Geburtstag als MM-TT, optional */
  birthday: string | null;
  /** Mitteilung so viele Minuten vor dem Losgehen zur Uni, null = aus */
  leaveReminderMin: number | null;
  /** Mitteilung, kurz bevor es anfängt zu regnen */
  rainAlerts: boolean;
  /** Gute-Nacht-Erinnerung vor frühen Tagen */
  bedReminder: boolean;
  /** Frostwarnung am Vorabend (Abdeckung auf die Scheibe) */
  frostEvening: boolean;
  /** Minuten zum Scheibenkratzen bei Frost, 0 = keine (Max hat eine Abdeckung) */
  frostScrapeMin: number;
}

export const DEFAULT_BRIEFING_PREFS: BriefingPrefs = {
  commuteMin: DEFAULT_COMMUTE_MIN,
  readyMin: 45,
  sleepHours: 7.5,
  birthday: null,
  leaveReminderMin: 10,
  rainAlerts: true,
  bedReminder: true,
  frostEvening: true,
  frostScrapeMin: 0,
};

export function getBriefingPrefs(db: Db): BriefingPrefs {
  return { ...DEFAULT_BRIEFING_PREFS, ...db.getSetting<Partial<BriefingPrefs>>("briefing.prefs", {}) };
}

export function setBriefingPrefs(db: Db, patch: Partial<BriefingPrefs>): BriefingPrefs {
  const next = { ...getBriefingPrefs(db), ...patch };
  db.setSetting("briefing.prefs", next);
  return next;
}

/* ------------------------------------------------------------------ Lernzeit */

/** Erfasste Minuten eines Tages, gesamt und pro Fach (laufender Timer zählt bis jetzt). */
export function minutesOn(db: Db, day: Date, now: Date) {
  const from = startOfDay(day);
  const to = endOfDay(day);
  const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s.code]));
  const per = new Map<string, number>();
  let total = 0;
  for (const e of listEntries(db, from, to)) {
    const s = Math.max(new Date(e.start_at).getTime(), from.getTime());
    const en = Math.min(countedEnd(e, now).getTime(), to.getTime());
    const m = Math.max(0, (en - s) / 60_000);
    if (m < 1) continue; // z. B. vergessener Timer, der heute nichts mehr zählt
    total += m;
    const code = e.subject_id ? (subjects.get(e.subject_id) ?? "?") : "Ohne Fach";
    per.set(code, (per.get(code) ?? 0) + m);
  }
  return { total: Math.round(total), bySubject: [...per.entries()].map(([code, minutes]) => ({ code, minutes: Math.round(minutes) })).sort((a, b) => b.minutes - a.minutes) };
}

/** Insgesamt erfasste Minuten für Fächer (letztes Jahr), z. B. am Klausurtag. */
export function subjectMinutes(db: Db, subjectIds: number[], now: Date): number {
  const from = addDays(startOfDay(now), -365);
  let total = 0;
  for (const e of listEntries(db, from, now)) {
    if (!e.subject_id || !subjectIds.includes(e.subject_id)) continue;
    total += Math.max(0, (countedEnd(e, now).getTime() - Math.max(new Date(e.start_at).getTime(), from.getTime())) / 60_000);
  }
  return Math.round(total);
}

/* ------------------------------------------------------------------ Rückblick */

export interface Recap {
  /** morgens der Vortag, abends der Tag selbst */
  day: "gestern" | "heute";
  date: string;
  minutes: number;
  /** Ø pro Tag in den 7 Tagen davor */
  avgMinutes: number;
  blocks: { done: number; partial: number; open: number; total: number };
  streak: number;
  bestStreak: number;
  bySubject: { code: string; color: string; minutes: number }[];
}

export function recapFor(db: Db, kind: "morning" | "evening", now: Date): Recap {
  const today = startOfDay(now);
  const day = kind === "morning" ? addDays(today, -1) : today;
  const m = minutesOn(db, day, now);
  const avg = totalMinutes(db, addDays(day, -7), day, now) / 7;
  const colors = new Map(listSubjects(db, true).map((s) => [s.code, s.color]));
  const blocks = listBlocks(db, startOfDay(day), endOfDay(day)).filter((b) => b.status !== "skipped" && b.status !== "cancelled");
  return {
    day: kind === "morning" ? "gestern" : "heute",
    date: ymd(day),
    minutes: m.total,
    avgMinutes: Math.round(avg),
    blocks: {
      done: blocks.filter((b) => b.status === "done").length,
      partial: blocks.filter((b) => b.status === "partial").length,
      open: blocks.filter((b) => b.status === "planned").length,
      total: blocks.length,
    },
    streak: computeStreak(db, now),
    bestStreak: bestStreak(db, now),
    bySubject: m.bySubject.map((s) => ({ ...s, color: colors.get(s.code) ?? "#8E8E93" })),
  };
}

/* ------------------------------------------------------------------ Klausur-Fortschritt */

export interface ExamProgress {
  examId: number;
  subjectId: number;
  code: string;
  color: string;
  startsAt: string;
  daysLeft: number;
  /** Anteil des Stoffs (nach Aufwand), der durch ist */
  percent: number;
  totalMinutes: number;
  remainingMinutes: number;
  status: "fertig" | "im_plan" | "hinterher" | "ohne_themen";
  /** so viel passt laut letztem Plan nicht mehr vor die Klausur */
  behindMinutes?: number;
  /** bis dahin soll der Stoff durch sein (JJJJ-MM-TT) */
  learnDoneBy?: string;
}

export function examProgress(db: Db, now: Date, behind: { code: string; missingMinutes: number }[] = [], learnDoneDays = 0): ExamProgress[] {
  const topics = listTopics(db);
  const done = doneMinutesByTopic(db);
  const seen = new Set<number>();
  const out: ExamProgress[] = [];
  for (const e of upcomingExams(db, now)) {
    if (seen.has(e.subject_id)) continue;
    seen.add(e.subject_id);
    const factor = effortFactorFor(db, e.subject_id);
    const own = topics.filter((t) => t.subject_id === e.subject_id);
    let total = 0;
    let remaining = 0;
    if (own.length) {
      for (const t of own) {
        const full = t.est_minutes * factor;
        total += full;
        if (!t.done_at) remaining += Math.max(0, full - (done.get(`${t.subject_id}:${t.id}`) ?? 0));
      }
    } else if (e.effort_hours) {
      total = e.effort_hours * 60 * factor;
      remaining = Math.max(0, total - (done.get(`${e.subject_id}:x`) ?? 0));
    }
    const percent = total > 0 ? Math.max(0, Math.min(100, Math.round(100 * (1 - remaining / total)))) : 0;
    const late = behind.find((b) => b.code === e.code);
    const status: ExamProgress["status"] = total === 0 ? "ohne_themen" : remaining < 1 ? "fertig" : late ? "hinterher" : "im_plan";
    const starts = new Date(e.starts_at);
    out.push({
      examId: e.id,
      subjectId: e.subject_id,
      code: e.code,
      color: e.color,
      startsAt: e.starts_at,
      daysLeft: Math.max(0, Math.round((startOfDay(starts).getTime() - startOfDay(now).getTime()) / 86_400_000)),
      percent,
      totalMinutes: Math.round(total),
      remainingMinutes: Math.round(remaining),
      status,
      ...(late ? { behindMinutes: late.missingMinutes } : {}),
      ...(learnDoneDays > 0 ? { learnDoneBy: ymd(addDays(startOfDay(starts), -learnDoneDays)) } : {}),
    });
    if (out.length >= 6) break;
  }
  return out;
}

/* ------------------------------------------------------------------ Das Wichtigste */

export interface Focus {
  kind: "exam" | "task" | "milestone" | "practice" | "block" | "cards";
  text: string;
  /** Wohin ein Tipp darauf führt */
  url: string;
  color?: string;
}

export interface FocusInput {
  now: Date;
  exams: { code: string; startsAt: string; daysLeft: number; location?: string | null; color: string }[];
  tasks: { id: number; title: string; due_at: string | null; all_day: number; bucket: string; code?: string }[];
  milestones: { code: string; title: string; daysLeft: number; color: string }[];
  blocks: { id: number; title: string; start_at: string; end_at: string; status: string; kind: string; code: string; color: string; subject_id: number }[];
  cards?: { due: number; fresh: number };
  dayOff?: boolean;
}

const quote = (t: string) => `„${t}“`;

/** Das eine Ding, das heute zählt. Morgens; null, wenn nichts heraussticht. */
export function pickFocus(f: FocusInput): Focus | null {
  const exam = f.exams.find((e) => e.daysLeft <= 0);
  if (exam) return { kind: "exam", text: `${exam.code}-Klausur um ${hm(new Date(exam.startsAt))} Uhr${exam.location ? ` (${exam.location})` : ""}`, url: "/lernen", color: exam.color };
  const overdue = f.tasks.filter((t) => t.bucket === "ueberfaellig");
  const dueToday = f.tasks.filter((t) => t.bucket === "heute");
  if (dueToday.length) {
    const t = dueToday[0];
    const time = t.due_at && !t.all_day ? ` bis ${hm(new Date(t.due_at))} Uhr` : "";
    return { kind: "task", text: `${quote(t.title)}${time} erledigen`, url: "/aufgaben" };
  }
  const ms = f.milestones.find((m) => m.daysLeft <= 1);
  if (ms) return { kind: "milestone", text: milestonePhrase(ms), url: "/lernen", color: ms.color };
  if (overdue.length) return { kind: "task", text: `${quote(overdue[0].title)} nachholen, ist überfällig`, url: "/aufgaben" };
  if (f.dayOff) return null;
  const open = f.blocks.filter((b) => b.status === "planned" && new Date(b.end_at) > f.now);
  const practice = open.find((b) => b.kind === "exam_prep");
  if (practice) return { kind: "practice", text: `${practice.title} um ${hm(new Date(practice.start_at))} Uhr`, url: "/", color: practice.color };
  if (open.length) {
    const per = new Map<string, { minutes: number; first: (typeof open)[number] }>();
    for (const b of open) {
      const m = (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000;
      const cur = per.get(b.code);
      if (cur) cur.minutes += m;
      else per.set(b.code, { minutes: m, first: b });
    }
    const [code, top] = [...per.entries()].sort((a, b) => b[1].minutes - a[1].minutes)[0];
    const title = top.first.title.replace(new RegExp(`^${code}\\s*[:·-]\\s*`), "");
    return { kind: "block", text: `${formatDuration(top.minutes)} ${code}${title && title !== code ? `: ${title}` : ""}`, url: "/lernen", color: top.first.color };
  }
  if (f.cards && f.cards.due >= 20) return { kind: "cards", text: `${f.cards.due} Karteikarten wiederholen`, url: "/karten/lernen" };
  return null;
}

/* ------------------------------------------------------------------ Wecker-Tipp */

const deg = (t: number) => `${t < 0 ? "−" : ""}${Math.abs(t)} °C`;

/** Frost über Nacht: Abdeckung auf die Scheibe, ggf. eingerechnete Kratzzeit. */
export function frostSentence(t: number, scrapeMin?: number): string {
  const head = t <= 0 ? `Heute Nacht gibt es Frost (bis ${deg(t)}), leg die Abdeckung auf die Scheibe.` : `Heute Nacht wird es knapp (${deg(t)}), die Scheibe kann trotzdem zufrieren. Leg sicherheitshalber die Abdeckung drauf.`;
  return scrapeMin ? `${head} ${scrapeMin} Minuten zum Kratzen sind eingerechnet.` : head;
}

export interface WakeTip {
  /** Wecker (HH:MM), fehlt, wenn es erst mittags losgeht */
  wake?: string;
  /** Schlafenszeit für die gewünschte Schlafdauer (HH:MM) */
  bed?: string;
  /** Losgehen (HH:MM), nur wenn der erste Termin außer Haus ist */
  leave?: string;
  first: { title: string; at: string; out: boolean };
  /** erst ab 11 Uhr: ausschlafen */
  late: boolean;
  /** Kälteste Stunde der Nacht bis zur Abfahrt (°C), wenn die Scheibe zufrieren kann */
  frost?: number;
  /** eingerechnete Minuten zum Scheibenkratzen */
  scrapeMin?: number;
}


export function wakeTip(
  events: { title: string; start: string; allDay: boolean; location?: string }[],
  blocks: { title: string; start_at: string; status: string }[],
  prefs: BriefingPrefs,
  /** Bib-Tag: Lernblöcke liegen an der Uni, also braucht auch der erste Block den Weg */
  campus = false,
  /** Frost in der Nacht (°C): Abdeckung drauf, ggf. Zeit zum Scheibenkratzen (prefs.frostScrapeMin) */
  frost: number | null = null,
): WakeTip | null {
  const items = [
    ...events.filter((e) => !e.allDay).map((e) => ({ title: e.title, at: new Date(e.start), out: !ONLINE.test(`${e.location ?? ""} ${e.title}`) })),
    ...blocks.filter((b) => b.status === "planned").map((b) => ({ title: b.title, at: new Date(b.start_at), out: campus })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = items[0];
  if (!first) return null;
  const info = { title: first.title, at: first.at.toISOString(), out: first.out };
  if (first.at.getHours() >= 11) return { first: info, late: true };
  const scrape = frost !== null ? (prefs.frostScrapeMin ?? 0) : 0;
  const leave = first.out ? new Date(first.at.getTime() - (prefs.commuteMin + scrape) * 60_000) : null;
  const wakeRaw = new Date((leave ?? first.at).getTime() - prefs.readyMin * 60_000);
  // auf 5 Minuten abrunden: 6:47 → 6:45
  const wake = new Date(wakeRaw.getTime() - (wakeRaw.getMinutes() % 5) * 60_000);
  wake.setSeconds(0, 0);
  const bed = new Date(wake.getTime() - prefs.sleepHours * 3_600_000);
  return { wake: hm(wake), bed: hm(bed), ...(leave ? { leave: hm(leave) } : {}), ...(leave && frost !== null ? { frost, ...(scrape ? { scrapeMin: scrape } : {}) } : {}), first: info, late: false };
}

/**
 * Wann Max heute los muss: erster Termin außer Haus (mit Ort, nicht online) oder an Bib-Tagen der erste
 * Lernblock, minus Weg. Null, wenn heute nichts außer Haus ansteht.
 */
export function leaveInfo(
  events: { title: string; start: string; allDay: boolean; location?: string | null }[],
  blocks: { title: string; start_at: string; status: string }[],
  prefs: Pick<BriefingPrefs, "commuteMin">,
  campus = false,
  extraMin = 0,
): { leave: Date; title: string; at: Date; location: string | null } | null {
  const items = [
    ...events.filter((e) => needsTravel(e)).map((e) => ({ title: e.title, at: new Date(e.start), location: e.location?.trim() || null })),
    ...(campus ? blocks.filter((b) => b.status === "planned").map((b) => ({ title: b.title, at: new Date(b.start_at), location: "Bib" })) : []),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const first = items[0];
  if (!first) return null;
  return { ...first, leave: new Date(first.at.getTime() - (prefs.commuteMin + extraMin) * 60_000) };
}

/** „In 10 Minuten musst du los: „OS Vorlesung“ um 9:45 (Audimax).“ */
export function leaveText(l: { leave: Date; title: string; at: Date; location: string | null }, now: Date): string {
  const mins = Math.max(0, Math.round((l.leave.getTime() - now.getTime()) / 60_000));
  const when = mins <= 1 ? "Jetzt musst du los" : `In ${mins} Minuten musst du los`;
  return `${when}: „${l.title}“ um ${clk(l.at)}${l.location ? ` (${l.location})` : ""}.`;
}

/* ------------------------------------------------------------------ Wochenvorschau */

export interface WeekPreview {
  label: "Diese Woche" | "Nächste Woche";
  from: string;
  to: string;
  blocks: number;
  minutes: number;
  bySubject: { code: string; color: string; minutes: number }[];
  deadlines: { title: string; date: string; code?: string }[];
  exams: { code: string; color: string; startsAt: string }[];
  daysOff: number;
}

/** Montagmorgen die laufende Woche, Sonntagabend die kommende. Sonst null. */
export function weekPreview(db: Db, kind: "morning" | "evening", now: Date): WeekPreview | null {
  const dow = now.getDay();
  if (!(kind === "morning" && dow === 1) && !(kind === "evening" && dow === 0)) return null;
  const from = kind === "morning" ? startOfWeek(now) : startOfDay(addDays(now, 1));
  const to = endOfDay(addDays(from, 6));
  const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
  const blocks = listBlocks(db, from, to).filter((b) => b.status !== "skipped" && b.status !== "cancelled");
  const per = new Map<string, { code: string; color: string; minutes: number }>();
  let minutes = 0;
  for (const b of blocks) {
    const m = (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000;
    minutes += m;
    const s = subjects.get(b.subject_id);
    const key = s?.code ?? "?";
    const cur = per.get(key) ?? { code: key, color: s?.color ?? "#8E8E93", minutes: 0 };
    cur.minutes += m;
    per.set(key, cur);
  }
  const deadlines: WeekPreview["deadlines"] = [
    ...listTasks(db)
      .filter((t) => t.due_at && new Date(t.due_at) >= from && new Date(t.due_at) <= to)
      .map((t) => ({ title: t.title, date: ymd(new Date(t.due_at!)), ...(t.subject_id && subjects.get(t.subject_id) ? { code: subjects.get(t.subject_id)!.code } : {}) })),
    ...upcomingMilestones(db, now, 14)
      .filter((m) => m.due_date! >= ymd(from) && m.due_date! <= ymd(to))
      .map((m) => ({ title: m.title, date: m.due_date!, code: m.code })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const exams = upcomingExams(db, now)
    .filter((e) => new Date(e.starts_at) >= from && new Date(e.starts_at) <= to)
    .filter((e, i, all) => all.findIndex((x) => x.starts_at === e.starts_at) === i)
    .map((e) => ({ code: e.code, color: e.color, startsAt: e.starts_at }));
  const off = getDaysOff(db, now).filter((d) => d >= ymd(from) && d <= ymd(to)).length;
  return {
    label: kind === "morning" ? "Diese Woche" : "Nächste Woche",
    from: ymd(from),
    to: ymd(to),
    blocks: blocks.length,
    minutes: Math.round(minutes),
    bySubject: [...per.values()].map((s) => ({ ...s, minutes: Math.round(s.minutes) })).sort((a, b) => b.minutes - a.minutes),
    deadlines: deadlines.slice(0, 8),
    exams,
    daysOff: off,
  };
}

/* ------------------------------------------------------------------ Besondere Tage */

export interface Special {
  id: string;
  text: string;
  /** feierlich (Geburtstag, Feiertag) oder Meilenstein (Countdown, Serie) */
  tone: "party" | "milestone" | "info";
}

export interface SpecialInput {
  date: string; // JJJJ-MM-TT
  kind: "morning" | "evening";
  birthday?: string | null; // MM-TT
  lectureFree?: { from: string; to: string; label?: string } | null;
  /** Vorlesungsfreie Zeit, die morgen beginnt (für abends) */
  lectureFreeTomorrow?: { from: string; to: string; label?: string } | null;
  nextExam?: { code: string; daysLeft: number } | null;
  streak: number;
}

const COUNTDOWN = [100, 75, 50, 30];
const STREAKS = [7, 14, 21, 30, 50, 75, 100, 150, 200, 365];

function dm(s: string) {
  const d = parseYmd(s);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}

export function specialDays(i: SpecialInput): Special[] {
  const md = i.date.slice(5);
  const out: Special[] = [];
  const evening = i.kind === "evening";
  if (i.birthday && i.birthday === md) out.push({ id: "birthday", text: evening ? "Ich hoffe, du hattest einen schönen Geburtstag!" : "Alles Gute zum Geburtstag! Heute darf der Lernplan auch mal warten.", tone: "party" });
  if (md === "12-24") out.push({ id: "xmas-eve", text: evening ? "Frohe Weihnachten!" : "Heiligabend. Frohe Weihnachten!", tone: "party" });
  else if (md === "12-25" || md === "12-26") out.push({ id: "xmas", text: "Frohe Weihnachten! Gönn dir die Feiertage.", tone: "party" });
  else if (md === "12-31") out.push({ id: "nye", text: evening ? "Guten Rutsch ins neue Jahr!" : "Letzter Tag des Jahres. Heute Abend wird gefeiert.", tone: "party" });
  else if (md === "01-01") out.push({ id: "newyear", text: "Frohes neues Jahr! Auf ein gutes Semesterende.", tone: "party" });
  else if (md === "12-21" && !evening) out.push({ id: "solstice", text: "Kürzester Tag des Jahres. Ab morgen bleibt es wieder länger hell.", tone: "info" });
  if (i.lectureFree) {
    const name = i.lectureFree.label?.trim() || "die vorlesungsfreie Zeit";
    if (i.lectureFree.from === i.date && !evening) out.push({ id: "free-start", text: `Ab heute ${name} bis ${dm(i.lectureFree.to)} Die Uni hat Pause, der Lernplan nutzt die Zeit.`, tone: "info" });
    else if (i.lectureFree.to === i.date) out.push({ id: "free-end", text: evening ? "Morgen geht die Uni wieder los." : `Letzter Tag ${i.lectureFree.label ? `der ${i.lectureFree.label}` : "ohne Vorlesungen"}, morgen geht die Uni wieder los.`, tone: "info" });
  } else if (evening && i.lectureFreeTomorrow) {
    out.push({ id: "free-tomorrow", text: `Ab morgen ${i.lectureFreeTomorrow.label?.trim() || "vorlesungsfrei"} bis ${dm(i.lectureFreeTomorrow.to)}`, tone: "info" });
  }
  if (!evening && i.nextExam && COUNTDOWN.includes(i.nextExam.daysLeft)) {
    out.push({ id: `countdown-${i.nextExam.daysLeft}`, text: `Noch ${i.nextExam.daysLeft} Tage bis zur ${i.nextExam.code}-Klausur.`, tone: "milestone" });
  }
  // Serie: morgens zählt sie bis gestern, abends mit heute
  if (STREAKS.includes(i.streak)) out.push({ id: `streak-${i.streak}`, text: `${i.streak} Tage in Folge gelernt. Weiter so!`, tone: "milestone" });
  return out.slice(0, 2);
}

/* ------------------------------------------------------------------ Der Text */

export interface StoryInput {
  kind: "morning" | "evening";
  date: string;
  now: Date;
  weather: { temp: number; max: number; min: number; rain: { from: number; to: number }[] } | null;
  tomorrowWeather?: { max: number; min: number; rain: { from: number; to: number }[] } | null;
  events: { title: string; start: string; end: string; allDay: boolean }[];
  blocks: { title: string; start_at: string; end_at: string; status: string; code: string }[];
  tomorrow?: { events: { title: string; start: string; allDay: boolean }[]; blocks: { start_at: string; status: string }[] };
  recap?: Recap;
  progress?: ExamProgress[];
  focus?: Focus | null;
  wake?: WakeTip | null;
  week?: WeekPreview | null;
  specials?: Special[];
  hints?: Hint[];
  mensa?: { title: string; line: string; favorite: boolean } | null;
  mensaTomorrow?: { title: string; line: string; favorite: boolean } | null;
  exams: { code: string; startsAt: string; daysLeft: number; location?: string | null }[];
  dayOff?: boolean;
  dayOffReason?: string;
  missedYesterday?: number;
  /** am Klausurtag: so viel wurde insgesamt für das Fach gelernt */
  examMinutes?: number;
  /** Erste Bib-Buchung des Tages (morgens heute, abends morgen) */
  seat?: { start: string; end: string; status: "booked" | "partly" | "open" } | null;
  /** Morgens: Tag, der heute bei anny buchbar wird, mit den noch offenen Zeiten */
  seatToBook?: { date: string; ranges: { start: string; end: string }[] } | null;
}

const WD_LONG_STORY = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
function bookSentence(b: NonNullable<StoryInput["seatToBook"]>): string {
  const d = new Date(`${b.date}T12:00:00`);
  const times = andList(b.ranges.map((r) => `${clk(new Date(r.start))}–${clk(new Date(r.end))}`));
  return `Heute wird ${WD_LONG_STORY[d.getDay()]} bei anny buchbar. Für ${times} brauchst du einen Bib-Platz, buch ihn am besten gleich.`;
}

function seatSentence(seat: NonNullable<StoryInput["seat"]>, evening: boolean): string {
  const from = clk(new Date(seat.start));
  const to = clk(new Date(seat.end));
  const late = clk(new Date(new Date(seat.start).getTime() + 15 * 60_000));
  if (seat.status === "booked") return evening ? `Dein Bib-Platz morgen ab ${from} ist gebucht.` : `Dein Bib-Platz ab ${from} ist gebucht. Check-in am Terminal bis ${late}.`;
  return evening ? `Für morgen ${from}–${to} hast du noch keinen Bib-Platz. Schau morgen früh bei anny, ob noch einer frei ist.` : `Für heute ${from}–${to} hast du keinen Bib-Platz gebucht.`;
}

/** Uhrzeit im Fließtext ohne führende Null: „9:45“ statt „09:45“ */
const nz = (s: string) => s.replace(/^0(\d)/, "$1");
const clk = (d: Date) => nz(hm(d));

/** Fester Zufall pro Tag: gleiche Sätze beim Neuladen, morgen andere. */
function seeded(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

function pick<T>(seed: string, options: T[]): T {
  return options[seeded(seed) % options.length];
}

function fill(s: string, vars: Record<string, string | number>) {
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}

const round = (n: number) => Math.round(n);
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function codesOf(list: { code: string }[]): string {
  const u = [...new Set(list.map((x) => x.code).filter(Boolean))];
  return u.length > 1 ? `${u.slice(0, -1).join(", ")} und ${u[u.length - 1]}` : (u[0] ?? "");
}

function rainText(rain: { from: number; to: number }[]): string {
  return rain.map((r) => `${r.from} und ${r.to}`).join(" sowie ");
}

function weatherSentence(s: string, w: NonNullable<StoryInput["weather"]>): string {
  const start = pick(`${s}w`, ["Draußen hat es gerade {t} Grad", "Gerade {t} Grad draußen", "{t} Grad zum Start in den Tag"]);
  const head = fill(start, { t: round(w.temp) });
  const max = round(w.max) !== round(w.temp) ? `, später bis zu ${round(w.max)}` : "";
  const rain = w.rain.length ? `. Zwischen ${rainText(w.rain)} Uhr regnet es` : pick(`${s}d`, [", und es bleibt trocken", ", trocken den ganzen Tag", ", kein Regen in Sicht"]);
  const frost = w.min <= 0 ? ". Vorsicht, morgens kann es glatt sein" : "";
  return `${head}${max}${rain}${frost}.`;
}

export function writeStory(i: StoryInput): { sentences: string[]; hintIds: string[] } {
  const s = `${i.date}-${i.kind}`;
  const out: string[] = [];
  const used: string[] = [];
  for (const sp of i.specials ?? []) out.push(sp.text);
  // Wichtige Hinweise, davon höchstens ein Schirm im Text (weitere stehen darunter in der Liste)
  let umbrellas = 0;
  const hintsTop = (i.hints ?? []).filter((h) => h.prio >= 70).filter((h) => h.icon !== "umbrella" || ++umbrellas <= 1);

  if (i.kind === "morning") {
    const examToday = i.exams.find((e) => e.daysLeft <= 0);
    if (examToday) {
      out.push(`Heute ist die ${examToday.code}-Klausur um ${clk(new Date(examToday.startsAt))} Uhr${examToday.location ? ` (${examToday.location})` : ""}.`);
      if (i.examMinutes && i.examMinutes >= 60) out.push(`Du hast insgesamt ${formatDuration(i.examMinutes)} dafür gelernt. Du bist vorbereitet.`);
      const rain = hintsTop.find((h) => h.icon === "umbrella");
      if (rain) {
        out.push(rain.text);
        used.push(rain.id);
      }
      out.push(pick(`${s}x`, ["Ruhig frühstücken, rechtzeitig losgehen, und dann zeig, was du kannst. Viel Erfolg!", "Atme durch, lies jede Aufgabe genau. Viel Erfolg!", "Du schaffst das. Viel Erfolg!"]));
      return { sentences: out, hintIds: used };
    }
    if (i.weather) out.push(weatherSentence(s, i.weather));

    // Rückblick auf gestern
    const r = i.recap;
    if (r) {
      if (r.minutes >= 15) {
        let line = fill(pick(`${s}r`, ["Gestern hast du {d} gelernt", "Gestern kamen {d} Lernzeit zusammen", "{d} gelernt gestern"]), { d: formatDuration(r.minutes) });
        if (r.avgMinutes >= 30 && r.minutes >= r.avgMinutes * 1.3) line += pick(`${s}ra`, [", deutlich mehr als sonst", ", mehr als dein Schnitt"]);
        else if (r.avgMinutes >= 30 && r.minutes < r.avgMinutes * 0.6) line += ", etwas weniger als sonst";
        if (r.streak >= 3) {
          line += r.streak >= r.bestStreak && r.streak >= 5 ? `. Deine Serie steht bei ${r.streak} Tagen, so lang wie noch nie` : `. Deine Serie steht bei ${r.streak} Tagen`;
        }
        out.push(`${line}.`);
      } else if (i.missedYesterday) {
        out.push(`Gestern ist das Lernen liegen geblieben. Kein Drama, ich habe ${i.missedYesterday === 1 ? "den Block" : `die ${i.missedYesterday} Blöcke`} neu verteilt.`);
      }
    }

    // Wie der Tag aussieht
    const timed = i.events.filter((e) => !e.allDay && new Date(e.end) > i.now);
    const learn = i.blocks.filter((b) => b.status === "planned" && new Date(b.end_at) > i.now);
    const doneToday = i.blocks.filter((b) => b.status === "done" || b.status === "partial").length;
    const learnMin = learn.reduce((a, b) => a + (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000, 0);
    const first = [...timed.map((e) => ({ title: e.title, at: new Date(e.start) })), ...learn.map((b) => ({ title: b.title, at: new Date(b.start_at) }))].sort((a, b) => a.at.getTime() - b.at.getTime())[0];
    if (i.dayOff) {
      out.push(i.dayOffReason ? `Heute ist lernfrei für ${i.dayOffReason}.` : pick(`${s}o`, ["Heute hast du dir frei genommen. Genieß es.", "Freier Tag heute. Lad die Akkus auf."]));
    } else if (first) {
      const full = timed.length + learn.length >= 5;
      const startTxt = first.at > i.now ? `${full ? "Voller Tag: " : ""}Los geht's um ${clk(first.at)} mit ${quote(first.title)}.` : full ? "Voller Tag." : "";
      const learnTxt = learn.length
        ? `Insgesamt ${plural(learn.length, "Lernblock", "Lernblöcke")}${learnMin >= 60 ? ` mit zusammen ${formatDuration(learnMin)}` : ""} (${codesOf(learn)})${timed.length ? ` und ${plural(timed.length, "Termin", "Termine")}` : ""}.`
        : doneToday > 0
          ? `${timed.length ? `Heute noch ${plural(timed.length, "Termin", "Termine")}, ` : ""}${doneToday === 1 ? "dein Lernblock ist schon erledigt" : `alle ${doneToday} Lernblöcke sind schon erledigt`}.`.replace(/^./, (c) => c.toUpperCase())
          : timed.length > 1
            ? `Heute ${plural(timed.length, "Termin", "Termine")}, keine Lernblöcke.`
            : "";
      const line = `${startTxt} ${learnTxt}`.trim();
      if (line) out.push(line);
    } else if (doneToday > 0) {
      out.push(doneToday === 1 ? "Dein Lernblock für heute ist schon erledigt." : `Alle ${doneToday} Lernblöcke für heute sind schon erledigt. Stark.`);
    } else {
      const weekend = new Date(`${i.date}T12:00:00`).getDay() % 6 === 0;
      out.push(weekend ? pick(`${s}e`, ["Heute steht nichts an. Ein guter Tag zum Durchatmen.", "Nichts geplant heute, das Wochenende gehört dir."]) : "Heute ist nichts geplant.");
    }

    // Das Wichtigste (Lernblöcke stehen schon oben)
    if (i.focus && i.focus.kind !== "block" && i.focus.kind !== "exam") out.push(`Am wichtigsten heute: ${i.focus.text}.`);
    if (i.seat && !i.dayOff && i.seat.status === "booked") out.push(seatSentence(i.seat, false));
    if (i.seatToBook) out.push(bookSentence(i.seatToBook));

    // Wichtige Hinweise (Schirm, Fokuswoche …) wörtlich
    for (const h of hintsTop.slice(0, 2)) {
      out.push(h.text);
      used.push(h.id);
    }
    if (i.mensa && !used.includes("mensa-fav")) {
      out.push(
        i.mensa.favorite
          ? fill(pick(`${s}mf`, ["Gute Nachricht aus der Mensa: Es gibt {t} ({l}).", "Heute gibt's {t} in der Mensa ({l})."]), { t: i.mensa.title, l: i.mensa.line })
          : fill(pick(`${s}m`, ["Mittags empfehle ich {t} ({l}).", "Mensa-Tipp: {t} ({l}).", "In der Mensa würde ich {t} nehmen ({l})."]), { t: i.mensa.title, l: i.mensa.line }),
      );
    }

    // Nächste Klausur mit Stand
    const next = i.exams[0];
    const p = next ? i.progress?.find((x) => x.code === next.code) : undefined;
    if (next && next.daysLeft <= 60 && !(i.specials ?? []).some((x) => x.id.startsWith("countdown"))) {
      let line = `Noch ${next.daysLeft} Tage bis ${next.code}`;
      if (p && p.status === "fertig") line += ", der Stoff ist durch. Jetzt heißt es wiederholen";
      else if (p && p.status === "hinterher") line += `, ${p.percent} % vom Stoff sind durch, aber ${formatDuration(p.behindMinutes ?? 0)} passen nicht mehr in den Plan`;
      else if (p && p.status === "im_plan") line += `, ${p.percent} % vom Stoff sind durch` + pick(`${s}p`, [". Du liegst im Plan", ", das passt", ". Läuft"]);
      out.push(`${line}.`);
    }
    return { sentences: out, hintIds: used };
  }

  // Abends
  const examTomorrow = i.exams.find((e) => e.daysLeft === 1);
  const r = i.recap;
  if (examTomorrow) {
    out.push(`Morgen ist die ${examTomorrow.code}-Klausur um ${clk(new Date(examTomorrow.startsAt))} Uhr${examTomorrow.location ? ` (${examTomorrow.location})` : ""}.`);
    if (i.wake?.wake) out.push(`Stell dir den Wecker auf ${nz(i.wake.wake)}${i.wake.leave ? ` und geh spätestens um ${nz(i.wake.leave)} los` : ""}.`);
    out.push(pick(`${s}x`, ["Heute nichts Neues mehr lernen, lieber früh schlafen. Du bist vorbereitet.", "Leg die Unterlagen weg und schlaf gut. Du hast genug getan."]));
    return { sentences: out, hintIds: used };
  }
  if (r) {
    if (i.dayOff) out.push(r.minutes >= 15 ? `Eigentlich frei heute, und trotzdem ${formatDuration(r.minutes)} gelernt.` : "Freier Tag heute. Hoffentlich gut erholt.");
    else if (r.blocks.total > 0 && r.blocks.done === r.blocks.total) {
      out.push(fill(pick(`${s}a`, ["Alles geschafft: {n} von {n} Blöcken und {d} gelernt. Stark.", "{d} gelernt und alle {n} Blöcke erledigt. Sehr gut.", "Alle {n} Blöcke erledigt, {d} gelernt. So soll's sein."]), { n: r.blocks.total, d: formatDuration(r.minutes) }));
    } else if (r.blocks.total > 0) {
      const done = r.blocks.done + r.blocks.partial;
      if (done === 0 && r.blocks.open === r.blocks.total) {
        out.push(
          r.blocks.total === 1
            ? "Dein Lernblock von heute ist noch offen. Hak ihn im Abendcheck ab, dann plane ich richtig weiter."
            : `Deine ${r.blocks.total} Lernblöcke von heute sind noch offen. Hak sie im Abendcheck ab, dann plane ich richtig weiter.`,
        );
      } else {
        out.push(`Heute ${r.minutes >= 1 ? `${formatDuration(r.minutes)} gelernt und ` : ""}${done} von ${r.blocks.total} Blöcken erledigt.`);
        if (r.blocks.open) out.push(r.blocks.open === 1 ? "Ein Block ist noch offen. Hak ihn im Abendcheck ab, dann plane ich richtig weiter." : `${r.blocks.open} Blöcke sind noch offen. Hak sie im Abendcheck ab, dann plane ich richtig weiter.`);
      }
    } else if (r.minutes >= 15) out.push(`Heute ${formatDuration(r.minutes)} gelernt.`);
    if (r.minutes >= 15 && r.streak >= 3 && !STREAKS.includes(r.streak)) out.push(r.streak >= r.bestStreak && r.streak >= 5 ? `Tag ${r.streak} in Folge, neuer Rekord.` : `Tag ${r.streak} in Folge.`);
  }
  const w = i.wake;
  if (w?.late) out.push(`Morgen kannst du ausschlafen, los geht's erst um ${clk(new Date(w.first.at))} mit ${quote(w.first.title)}.`);
  else if (w?.wake) {
    const early = Number(w.wake.slice(0, 2)) < 7;
    out.push(
      `Morgen geht's um ${clk(new Date(w.first.at))} mit ${quote(w.first.title)} los. Stell dir den Wecker auf ${nz(w.wake)}${w.leave ? `, los musst du um ${nz(w.leave)}` : ""}.` +
        (w.frost !== undefined ? ` ${frostSentence(w.frost, w.scrapeMin)}` : "") +
        (early && w.bed ? ` Für genug Schlaf heißt das: um ${nz(w.bed)} ins Bett.` : ""),
    );
  } else if (i.tomorrow && !i.tomorrow.events.some((e) => !e.allDay) && !i.tomorrow.blocks.some((b) => b.status === "planned")) {
    out.push("Morgen ist nichts geplant.");
  }
  if (i.seat) out.push(seatSentence(i.seat, true));
  for (const h of hintsTop.filter((h) => !(h.id === "early" && w?.wake)).slice(0, 2)) {
    out.push(h.text);
    used.push(h.id);
  }
  if (i.tomorrowWeather && !hintsTop.some((h) => h.icon === "umbrella")) {
    const tw = i.tomorrowWeather;
    out.push(tw.rain.length ? `Morgen regnet es zwischen ${rainText(tw.rain)} Uhr, ${round(tw.min)} bis ${round(tw.max)} Grad.` : `Morgen bleibt es trocken, ${round(tw.min)} bis ${round(tw.max)} Grad.`);
  }
  if (i.mensaTomorrow) {
    out.push(i.mensaTomorrow.favorite ? `Und morgen gibt's ${i.mensaTomorrow.title} in der Mensa (${i.mensaTomorrow.line}).` : `Mensa morgen: ${i.mensaTomorrow.title} (${i.mensaTomorrow.line}).`);
  }
  if (i.week && i.week.blocks > 0) {
    const parts = [`${plural(i.week.blocks, "Lernblock", "Lernblöcke")} (${formatDuration(i.week.minutes)})`];
    if (i.week.deadlines.length) parts.push(plural(i.week.deadlines.length, "Abgabe", "Abgaben"));
    if (i.week.exams.length) parts.push(`die ${codesOf(i.week.exams)}-Klausur`);
    out.push(`${i.week.label}: ${parts.join(", ")}.`);
  }
  out.push(pick(`${s}n`, ["Schlaf gut.", "Gute Nacht.", "Bis morgen früh."]));
  return { sentences: out, hintIds: used };
}

