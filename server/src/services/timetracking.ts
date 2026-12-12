import type { Db } from "../db.js";
import { addDays, DAY, HOUR, MINUTE, parseYmd, startOfDay, startOfWeek, ymd } from "../lib/time.js";
import { lastExamBySubject, listSubjects } from "./subjects.js";

export const ACTIVITIES = ["Lernen", "Vorlesung", "Übung", "Übungsblatt", "Programmieren", "Meeting", "Wiederholung", "Altklausur", "Sonstiges"] as const;

export interface TimeEntry {
  id: number;
  subject_id: number | null;
  activity: string;
  topic_id: number | null;
  task_id: number | null;
  block_id: number | null;
  start_at: string;
  end_at: string | null;
  note: string | null;
  source: string;
  pomodoro: number;
  nag_sent: number;
}

export function runningEntry(db: Db): TimeEntry | undefined {
  return db.get<TimeEntry>("SELECT * FROM time_entries WHERE end_at IS NULL ORDER BY start_at DESC LIMIT 1");
}

/** Länger am Stück ist kein echter Eintrag mehr (Timer über Nacht oder im Urlaub vergessen). */
export const IMPLAUSIBLE_MINUTES = 16 * 60;

/**
 * Stoppt den laufenden Timer. War er unglaubwürdig lange an, wird er auf RUNNING_CAP_MINUTES gekürzt
 * (so viel hat er auch vorher in der Statistik gezählt); ranMinutes sagt dann, wie lange er wirklich lief.
 */
export function stopRunning(db: Db, at = new Date()): (TimeEntry & { ranMinutes?: number }) | undefined {
  const r = runningEntry(db);
  if (!r) return undefined;
  const start = new Date(r.start_at);
  let end = at < start ? start : at;
  const ran = (end.getTime() - start.getTime()) / MINUTE;
  if (ran > IMPLAUSIBLE_MINUTES) end = new Date(start.getTime() + RUNNING_CAP_MINUTES * MINUTE);
  db.run("UPDATE time_entries SET end_at = ? WHERE id = ?", end.toISOString(), r.id);
  const e = db.get<TimeEntry>("SELECT * FROM time_entries WHERE id = ?", r.id)!;
  return ran > IMPLAUSIBLE_MINUTES ? { ...e, ranMinutes: Math.round(ran) } : e;
}

export interface StartInput {
  subject_id?: number | null;
  activity?: string;
  topic_id?: number | null;
  task_id?: number | null;
  block_id?: number | null;
  note?: string | null;
  pomodoro?: number;
}

export function startTimer(db: Db, input: StartInput, at = new Date()): TimeEntry {
  stopRunning(db, at);
  const id = db.run(
    "INSERT INTO time_entries(subject_id, activity, topic_id, task_id, block_id, start_at, note, source, pomodoro) VALUES(?, ?, ?, ?, ?, ?, ?, 'timer', ?)",
    input.subject_id ?? null,
    input.activity ?? "Lernen",
    input.topic_id ?? null,
    input.task_id ?? null,
    input.block_id ?? null,
    at.toISOString(),
    input.note ?? null,
    input.pomodoro ?? 0,
  ).lastInsertRowid;
  return db.get<TimeEntry>("SELECT * FROM time_entries WHERE id = ?", id)!;
}

export function addManualEntry(db: Db, e: StartInput & { start_at: string; end_at: string }): TimeEntry {
  if (new Date(e.end_at) <= new Date(e.start_at)) throw new Error("Ende muss nach dem Start liegen");
  const id = db.run(
    "INSERT INTO time_entries(subject_id, activity, topic_id, task_id, block_id, start_at, end_at, note, source) VALUES(?, ?, ?, ?, ?, ?, ?, ?, 'manuell')",
    e.subject_id ?? null,
    e.activity ?? "Lernen",
    e.topic_id ?? null,
    e.task_id ?? null,
    e.block_id ?? null,
    new Date(e.start_at).toISOString(),
    new Date(e.end_at).toISOString(),
    e.note ?? null,
  ).lastInsertRowid;
  return db.get<TimeEntry>("SELECT * FROM time_entries WHERE id = ?", id)!;
}

export function updateEntry(db: Db, id: number, patch: Partial<StartInput & { start_at: string; end_at: string | null }>): TimeEntry | undefined {
  const cur = db.get<TimeEntry>("SELECT * FROM time_entries WHERE id = ?", id);
  if (!cur) return undefined;
  const start = patch.start_at ? new Date(patch.start_at).toISOString() : cur.start_at;
  const end = patch.end_at !== undefined ? (patch.end_at ? new Date(patch.end_at).toISOString() : null) : cur.end_at;
  if (end && new Date(end) <= new Date(start)) throw new Error("Ende muss nach dem Start liegen");
  db.run(
    "UPDATE time_entries SET subject_id = ?, activity = ?, topic_id = ?, note = ?, start_at = ?, end_at = ? WHERE id = ?",
    patch.subject_id !== undefined ? patch.subject_id : cur.subject_id,
    patch.activity ?? cur.activity,
    patch.topic_id !== undefined ? patch.topic_id : cur.topic_id,
    patch.note !== undefined ? patch.note : cur.note,
    start,
    end,
    id,
  );
  return db.get<TimeEntry>("SELECT * FROM time_entries WHERE id = ?", id);
}

export function deleteEntry(db: Db, id: number) {
  db.run("DELETE FROM time_entries WHERE id = ?", id);
}

export function listEntries(db: Db, from: Date, to: Date): TimeEntry[] {
  return db.all<TimeEntry>(
    "SELECT * FROM time_entries WHERE start_at < ? AND (end_at IS NULL OR end_at > ?) ORDER BY start_at DESC",
    to.toISOString(),
    from.toISOString(),
  );
}

interface Piece {
  subjectId: number | null;
  activity: string;
  start: Date;
  end: Date;
  minutes: number;
}

/**
 * Ein laufender Timer zählt in Statistiken höchstens so lange. Länger ist er fast immer vergessen,
 * und beim Stoppen fragt die App nach, wann wirklich Schluss war.
 */
export const RUNNING_CAP_MINUTES = 240;

/** Ende eines Eintrags für Statistiken: gestoppt = echtes Ende, laufend = jetzt, höchstens 4 h nach Start. */
export function countedEnd(e: Pick<TimeEntry, "start_at" | "end_at">, now: Date): Date {
  if (e.end_at) return new Date(e.end_at);
  return new Date(Math.min(now.getTime(), new Date(e.start_at).getTime() + RUNNING_CAP_MINUTES * MINUTE));
}

/** Schneidet Einträge auf den Zeitraum zu; laufender Timer zählt bis jetzt (höchstens 4 h). */
function clip(entries: TimeEntry[], from: Date, to: Date, now: Date): Piece[] {
  return entries
    .map((e) => {
      const s = new Date(Math.max(new Date(e.start_at).getTime(), from.getTime()));
      const endRaw = countedEnd(e, now);
      const en = new Date(Math.min(endRaw.getTime(), to.getTime()));
      return { subjectId: e.subject_id, activity: e.activity, start: s, end: en, minutes: Math.max(0, (en.getTime() - s.getTime()) / MINUTE) };
    })
    .filter((p) => p.minutes > 0);
}

/** Verteilt ein Stück auf Kalendertage (lokal). */
function splitByDay(p: Piece): { day: string; minutes: number }[] {
  const out: { day: string; minutes: number }[] = [];
  let cur = p.start;
  while (cur < p.end) {
    const next = startOfDay(addDays(cur, 1));
    const end = next < p.end ? next : p.end;
    out.push({ day: ymd(cur), minutes: (end.getTime() - cur.getTime()) / MINUTE });
    cur = end;
  }
  return out;
}

export interface TimeStats {
  range: { from: string; to: string };
  totalMinutes: number;
  sessions: number;
  avgSessionMinutes: number;
  longestSessionMinutes: number;
  bySubject: { subjectId: number | null; code: string; color: string; minutes: number; ects: number | null; minutesPerEcts: number | null }[];
  byActivity: { activity: string; minutes: number; bySubject: Record<string, number> }[];
  byDay: { day: string; minutes: number; bySubject: Record<string, number> }[];
  byWeek: { week: string; minutes: number; bySubject: Record<string, number> }[];
  heatmap: number[][]; // [Wochentag 0=Mo][Stunde 0..23] Minuten
  planVsActual: { subjectId: number; code: string; plannedMinutes: number; actualMinutes: number }[];
  streakDays: number;
  semester: { start: string; bySubject: { code: string; minutes: number; ects: number | null; hoursPerEcts: number | null }[] };
  goals: { subjectId: number; code: string; goalMinutes: number; weekMinutes: number }[];
}

export function computeStats(db: Db, from: Date, to: Date, now = new Date()): TimeStats {
  const subjects = listSubjects(db, true);
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const codeOf = (id: number | null) => (id === null ? "Ohne Fach" : byId.get(id)?.code ?? "?");
  const pieces = clip(listEntries(db, from, to), from, to, now);
  const totalMinutes = pieces.reduce((s, p) => s + p.minutes, 0);

  const subjMap = new Map<number | null, number>();
  const actMap = new Map<string, { minutes: number; bySubject: Record<string, number> }>();
  const dayMap = new Map<string, { minutes: number; bySubject: Record<string, number> }>();
  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  for (const p of pieces) {
    const code = codeOf(p.subjectId);
    subjMap.set(p.subjectId, (subjMap.get(p.subjectId) ?? 0) + p.minutes);
    const a = actMap.get(p.activity) ?? { minutes: 0, bySubject: {} };
    a.minutes += p.minutes;
    a.bySubject[code] = (a.bySubject[code] ?? 0) + p.minutes;
    actMap.set(p.activity, a);
    for (const d of splitByDay(p)) {
      const e = dayMap.get(d.day) ?? { minutes: 0, bySubject: {} };
      e.minutes += d.minutes;
      e.bySubject[code] = (e.bySubject[code] ?? 0) + d.minutes;
      dayMap.set(d.day, e);
    }
    // Heatmap stundenweise
    let cur = p.start;
    while (cur < p.end) {
      const next = new Date(Math.min(new Date(cur).setMinutes(60, 0, 0), p.end.getTime()));
      const wd = (cur.getDay() + 6) % 7;
      heatmap[wd][cur.getHours()] += (next.getTime() - cur.getTime()) / MINUTE;
      cur = next;
    }
  }

  // Lückenlose Tagesreihe
  const byDay: TimeStats["byDay"] = [];
  for (let d = startOfDay(from); d < to; d = addDays(d, 1)) {
    const k = ymd(d);
    byDay.push({ day: k, ...(dayMap.get(k) ?? { minutes: 0, bySubject: {} }) });
  }
  // Wochenreihe (Montag als Schlüssel)
  const weekMap = new Map<string, { minutes: number; bySubject: Record<string, number> }>();
  for (const d of byDay) {
    const wk = ymd(startOfWeek(parseYmd(d.day)));
    const w = weekMap.get(wk) ?? { minutes: 0, bySubject: {} };
    w.minutes += d.minutes;
    for (const [c, m] of Object.entries(d.bySubject)) w.bySubject[c] = (w.bySubject[c] ?? 0) + m;
    weekMap.set(wk, w);
  }

  const sessions = pieces.length;
  const bySubject = [...subjMap.entries()]
    .map(([sid, minutes]) => {
      const s = sid === null ? undefined : byId.get(sid);
      return {
        subjectId: sid,
        code: codeOf(sid),
        color: s?.color ?? "#8E8E93",
        minutes,
        ects: s?.ects ?? null,
        minutesPerEcts: s?.ects ? minutes / s.ects : null,
      };
    })
    .sort((a, b) => b.minutes - a.minutes);

  // Plan gegen Ist: geplante Lernblöcke im Zeitraum
  const plannedRows = db.all<{ subject_id: number; minutes: number }>(
    `SELECT subject_id, SUM((julianday(MIN(end_at, ?)) - julianday(MAX(start_at, ?))) * 1440) AS minutes
     FROM study_blocks WHERE start_at < ? AND end_at > ? AND status != 'cancelled' GROUP BY subject_id`,
    to.toISOString(),
    from.toISOString(),
    to.toISOString(),
    from.toISOString(),
  );
  const planVsActual = subjects
    .filter((s) => !s.archived)
    .map((s) => ({
      subjectId: s.id,
      code: s.code,
      plannedMinutes: Math.round(plannedRows.find((r) => r.subject_id === s.id)?.minutes ?? 0),
      actualMinutes: Math.round(subjMap.get(s.id) ?? 0),
    }));

  // Serie: Tage in Folge (bis heute bzw. gestern) mit mindestens 15 Minuten
  const streakDays = computeStreak(db, now);

  // Semester: Stunden pro ECTS
  const semStart = parseYmd(db.getSetting<string>("semester.start", ymd(addDays(now, -90))));
  const semPieces = clip(listEntries(db, semStart, now), semStart, now, now);
  const semMap = new Map<number | null, number>();
  for (const p of semPieces) semMap.set(p.subjectId, (semMap.get(p.subjectId) ?? 0) + p.minutes);
  const semester = {
    start: ymd(semStart),
    bySubject: subjects
      .filter((s) => !s.archived)
      .map((s) => {
        const minutes = semMap.get(s.id) ?? 0;
        return { code: s.code, minutes: Math.round(minutes), ects: s.ects, hoursPerEcts: s.ects ? minutes / 60 / s.ects : null };
      }),
  };

  // Wochenziele
  const goalsSetting = db.getSetting<Record<string, number>>("time.weeklyGoals", {});
  const weekStart = startOfWeek(now);
  const weekPieces = clip(listEntries(db, weekStart, addDays(weekStart, 7)), weekStart, addDays(weekStart, 7), now);
  const lastExam = lastExamBySubject(db);
  const goals = subjects
    .filter((s) => !s.archived && goalsSetting[s.code])
    .map((s) => ({
      subjectId: s.id,
      code: s.code,
      goalMinutes: goalsSetting[s.code],
      weekMinutes: Math.round(weekPieces.filter((p) => p.subjectId === s.id).reduce((a, p) => a + p.minutes, 0)),
    }))
    // Nach der (letzten) Klausur zählt das Wochenziel nicht mehr, außer es wurde trotzdem gelernt
    .filter((g) => g.weekMinutes > 0 || !(lastExam.has(g.subjectId) && new Date(lastExam.get(g.subjectId)!) < now));

  const round = (x: number) => Math.round(x * 10) / 10;
  return {
    range: { from: from.toISOString(), to: to.toISOString() },
    totalMinutes: round(totalMinutes),
    sessions,
    avgSessionMinutes: sessions ? round(totalMinutes / sessions) : 0,
    longestSessionMinutes: round(Math.max(0, ...pieces.map((p) => p.minutes))),
    bySubject: bySubject.map((b) => ({ ...b, minutes: round(b.minutes), minutesPerEcts: b.minutesPerEcts === null ? null : round(b.minutesPerEcts) })),
    byActivity: [...actMap.entries()].map(([activity, v]) => ({ activity, minutes: round(v.minutes), bySubject: v.bySubject })).sort((a, b) => b.minutes - a.minutes),
    byDay: byDay.map((d) => ({ ...d, minutes: round(d.minutes) })),
    byWeek: [...weekMap.entries()].map(([week, v]) => ({ week, minutes: round(v.minutes), bySubject: v.bySubject })),
    heatmap: heatmap.map((row) => row.map(round)),
    planVsActual,
    streakDays,
    semester,
    goals,
  };
}

export function computeStreak(db: Db, now = new Date()): number {
  const from = addDays(startOfDay(now), -365);
  const pieces = clip(listEntries(db, from, now), from, now, now);
  const perDay = new Map<string, number>();
  for (const p of pieces) for (const d of splitByDay(p)) perDay.set(d.day, (perDay.get(d.day) ?? 0) + d.minutes);
  let day = startOfDay(now);
  if ((perDay.get(ymd(day)) ?? 0) < 15) day = addDays(day, -1); // heute zählt erst ab 15 Minuten, Serie bleibt bis dahin erhalten
  let streak = 0;
  while ((perDay.get(ymd(day)) ?? 0) >= 15) {
    streak++;
    day = addDays(day, -1);
  }
  return streak;
}

/** Längste Serie (Tage mit mindestens 15 Minuten) im letzten Jahr, die laufende eingeschlossen. */
export function bestStreak(db: Db, now = new Date()): number {
  const from = addDays(startOfDay(now), -365);
  const pieces = clip(listEntries(db, from, now), from, now, now);
  const perDay = new Map<string, number>();
  for (const p of pieces) for (const d of splitByDay(p)) perDay.set(d.day, (perDay.get(d.day) ?? 0) + d.minutes);
  let best = 0;
  let run = 0;
  for (let day = from; day <= now; day = addDays(day, 1)) {
    if ((perDay.get(ymd(day)) ?? 0) >= 15) best = Math.max(best, ++run);
    else if (ymd(day) !== ymd(now)) run = 0; // heute zählt erst ab 15 Minuten, unterbricht aber nichts
  }
  return best;
}

/** Durchschnittliche tägliche Lernzeit pro Fach in den letzten 14 Tagen (Minuten). */
/** Ø Minuten pro Tag für ein Fach in den letzten `days` Tagen, optional ohne bestimmte Tätigkeiten (z. B. Vorlesung). */
export function recentDailyAverage(db: Db, subjectId: number, now = new Date(), days = 14, exclude: string[] = []): number {
  const from = addDays(startOfDay(now), -days);
  const pieces = clip(listEntries(db, from, now), from, now, now).filter((p) => p.subjectId === subjectId && !exclude.includes(p.activity));
  return pieces.reduce((s, p) => s + p.minutes, 0) / days;
}

/** Minuten im Zeitraum, für den Vergleich mit der Vorwoche. */
export function totalMinutes(db: Db, from: Date, to: Date, now = new Date()): number {
  return clip(listEntries(db, from, to), from, to, now).reduce((s, p) => s + p.minutes, 0);
}

export function toCsv(db: Db, from: Date, to: Date): string {
  const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s.code]));
  const rows = listEntries(db, from, to).reverse();
  const esc = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = ["Start;Ende;Minuten;Fach;Tätigkeit;Notiz;Quelle"];
  for (const r of rows) {
    const end = r.end_at ? new Date(r.end_at) : new Date();
    const minutes = Math.round((end.getTime() - new Date(r.start_at).getTime()) / MINUTE);
    lines.push([r.start_at, r.end_at ?? "", minutes, r.subject_id ? subjects.get(r.subject_id) : "", r.activity, r.note ?? "", r.source].map(esc).join(";"));
  }
  return lines.join("\n") + "\n";
}

export const _test = { clip, splitByDay, HOUR, DAY };
