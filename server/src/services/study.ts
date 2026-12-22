import { HttpError, netErrorText } from "../lib/http.js";
import type { Db } from "../db.js";
import { addDays, hm, Interval, MINUTE, parseYmd, startOfDay, ymd } from "../lib/time.js";
import { dropFreeLectures, isSeatBooking } from "./lectures.js";
import { campusDays, commuteMinutes, travelIntervals } from "./travel.js";
import { BlockPart, DEFAULT_RULES, planStudy, PlannedBlock, PlannerExam, PlannerInput, PlannerProject, PlannerReview, PlannerRules, PlannerTopic, PlanResult, REVIEW_ONLY_SHARE, spacedReviewDates } from "./planner.js";
import { listSubjects, listTopics, upcomingExams } from "./subjects.js";
import * as google from "./google.js";
import * as time from "./timetracking.js";
import { practiceFiles } from "./practice.js";
import { listMilestones, projectWeeklyMinutes } from "./projects.js";
import { meetupEvents } from "../social.js";
import { isWorkable, plannerSheets, sheetLabel } from "./sheet-plan.js";
import { listSheets, type Sheet } from "./sheets.js";

export interface StudyBlock {
  id: number;
  subject_id: number;
  topic_id: number | null;
  kind: string;
  title: string;
  start_at: string;
  end_at: string;
  status: "planned" | "done" | "partial" | "missed" | "skipped" | "cancelled";
  gcal_event_id: string | null;
  reminded: number;
  parts: string | null;
  /** Bei Blöcken der Art „sheet“: das Übungsblatt, an dem gearbeitet wird */
  sheet_id?: number | null;
  /** 1 = von Hand verschoben, bleibt beim Neuplanen liegen */
  pinned?: number;
  /** Bei „teilweise“: so viele Minuten wurden wirklich gelernt (Timer oder Angabe); leer = halbe Blocklänge */
  done_minutes?: number | null;
  created_at: string;
}

/** Angerechneter Anteil eines Blocks: erledigt ganz, teilweise nach gelernten Minuten (sonst die Hälfte). */
export function creditShare(status: string, blockMinutes: number, doneMinutes: number | null | undefined): number {
  if (status === "done") return 1;
  if (status !== "partial") return 0;
  if (doneMinutes == null || blockMinutes <= 0) return 0.5;
  return Math.min(1, Math.max(0, doneMinutes / blockMinutes));
}

/** Faktor auf die Zeitschätzungen (Lernregel „Zeitschätzung“) */
export function effortFactor(db: Db): number {
  const f = getRules(db).effortFactor;
  return Number.isFinite(f) && f > 0 ? f : 1;
}

/** Faktor für ein Fach: bei „Nur wiederholen“ nur ein Teil der Zeit, die man zum ersten Lernen braucht */
export function effortFactorFor(db: Db, subjectId: number): number {
  const rule = getRules(db).subjectRules?.[String(subjectId)];
  return effortFactor(db) * (rule?.reviewOnly ? REVIEW_ONLY_SHARE : 1);
}

export function getRules(db: Db): PlannerRules {
  return { ...DEFAULT_RULES, ...db.getSetting<Partial<PlannerRules>>("planner.rules", {}) };
}

export function listBlocks(db: Db, from: Date, to: Date): StudyBlock[] {
  return db.all<StudyBlock>("SELECT * FROM study_blocks WHERE start_at < ? AND end_at > ? AND status != 'cancelled' ORDER BY start_at", to.toISOString(), from.toISOString());
}

export function getBlock(db: Db, id: number): StudyBlock | undefined {
  return db.get<StudyBlock>("SELECT * FROM study_blocks WHERE id = ?", id);
}

/** Bereits geleistete Minuten je Thema (erledigte Blöcke voll, teilweise erledigte halb).
 * Blöcke über mehrere Themen werden nach ihrem geplanten Anteil aufgeteilt. */
export function doneMinutesByTopic(db: Db): Map<string, number> {
  const rows = db.all<{ subject_id: number; topic_id: number | null; status: string; parts: string | null; minutes: number; done_minutes: number | null }>(
    `SELECT subject_id, topic_id, status, parts, done_minutes, (julianday(end_at) - julianday(start_at)) * 1440 AS minutes
     FROM study_blocks WHERE kind = 'learn' AND status IN ('done', 'partial')`,
  );
  const m = new Map<string, number>();
  for (const r of rows) {
    const factor = creditShare(r.status, r.minutes, r.done_minutes);
    let parts = parseParts(r.parts);
    if (parts.length === 0) parts = [{ topicId: r.topic_id, minutes: r.minutes }];
    const sum = parts.reduce((s, p) => s + p.minutes, 0) || 1;
    for (const p of parts) {
      const key = `${r.subject_id}:${p.topicId ?? "x"}`;
      m.set(key, (m.get(key) ?? 0) + (p.minutes / sum) * r.minutes * factor);
    }
  }
  return m;
}

function pinnedMinutesByTopic(db: Db, now: Date): Map<string, number> {
  const m = new Map<string, number>();
  const rows = db.all<{ subject_id: number; topic_id: number | null; parts: string | null; minutes: number }>(
    `SELECT subject_id, topic_id, parts, (julianday(end_at) - julianday(start_at)) * 1440 AS minutes
     FROM study_blocks WHERE kind = 'learn' AND status = 'planned' AND pinned = 1 AND start_at > ?`,
    now.toISOString(),
  );
  for (const r of rows) {
    let parts = parseParts(r.parts);
    if (parts.length === 0) parts = [{ topicId: r.topic_id, minutes: r.minutes }];
    const sum = parts.reduce((s, p) => s + p.minutes, 0) || 1;
    for (const p of parts) {
      const key = `${r.subject_id}:${p.topicId ?? "x"}`;
      m.set(key, (m.get(key) ?? 0) + (p.minutes / sum) * r.minutes);
    }
  }
  return m;
}

export function parseParts(raw: string | null | undefined): BlockPart[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((p) => p && typeof p.minutes === "number" && p.minutes > 0) : [];
  } catch {
    return [];
  }
}

export async function calendarBusy(db: Db, from: Date, to: Date): Promise<{ busy: Interval[]; calendarError?: string; calendarMissing?: boolean }> {
  // Zugesagte Treffen mit Freunden hält der Plan frei, auch ohne Google
  const meetupList = meetupEvents(db, from, to);
  const meetups = meetupList.map((m) => ({ start: new Date(m.start), end: new Date(m.end) }));
  if (!google.googleStatus(db).connected) return { busy: meetups, calendarError: "Google Calendar ist nicht verbunden – der Plan berücksichtigt keine Termine.", calendarMissing: true };
  try {
    // Gebuchte Bib-Plätze sind Lernzeit, kein Termin
    const events = dropFreeLectures(db, await google.listEvents(db, from, to, { maxAgeMin: 5 })).filter((e) => !isSeatBooking(e));
    // Fahrzeit vor dem ersten und nach dem letzten Termin außer Haus zählt als belegt
    // (Treffen mit Ort zählen mit: Mensa mit Freunden heißt auch hinfahren)
    const travel = travelIntervals([...events, ...meetupList], commuteMinutes(db), getRules(db).bufferMinutes, campusDays(db));
    return { busy: [...events.filter((e) => !e.allDay).map((e) => ({ start: new Date(e.start), end: new Date(e.end) })), ...travel, ...meetups] };
  } catch (e) {
    return { busy: meetups, calendarError: `Google Calendar nicht erreichbar (${netErrorText(e)}) – der Plan berücksichtigt gerade keine Termine.` };
  }
}

/**
 * Reste teilweise erledigter Lernblöcke der letzten 14 Tage, je Thema in Minuten. Der Planer legt sie
 * auf die nächsten Tage (statt irgendwann), damit der angefangene Stoff nicht liegen bleibt.
 */
export function carryMinutesByTopic(db: Db, now: Date): Map<string, number> {
  const rows = db.all<{ subject_id: number; topic_id: number | null; parts: string | null; minutes: number; done_minutes: number | null; end_at: string }>(
    `SELECT subject_id, topic_id, parts, done_minutes, end_at, (julianday(end_at) - julianday(start_at)) * 1440 AS minutes
     FROM study_blocks WHERE kind = 'learn' AND status = 'partial' AND end_at <= ? AND end_at > ?`,
    now.toISOString(),
    addDays(now, -14).toISOString(),
  );
  const m = new Map<string, number>();
  const since = new Map<string, string>();
  for (const r of rows) {
    const rest = r.minutes * (1 - creditShare("partial", r.minutes, r.done_minutes));
    if (rest <= 0) continue;
    for (const [key, share] of topicShares(r)) {
      m.set(key, (m.get(key) ?? 0) + share * rest);
      if (!since.has(key) || r.end_at < since.get(key)!) since.set(key, r.end_at);
    }
  }
  if (m.size === 0) return m;
  // Was danach schon am Thema gelernt wurde, macht den Rest kleiner
  const later = db.all<{ subject_id: number; topic_id: number | null; parts: string | null; minutes: number; done_minutes: number | null; status: string; start_at: string; end_at: string }>(
    `SELECT subject_id, topic_id, parts, done_minutes, status, start_at, end_at, (julianday(end_at) - julianday(start_at)) * 1440 AS minutes
     FROM study_blocks WHERE kind = 'learn' AND status IN ('done', 'partial') AND start_at >= ?`,
    [...since.values()].sort()[0],
  );
  for (const r of later) {
    const credit = r.minutes * creditShare(r.status, r.minutes, r.done_minutes);
    for (const [key, share] of topicShares(r)) {
      const from = since.get(key);
      if (!from || r.start_at < from || !m.has(key)) continue;
      m.set(key, m.get(key)! - share * credit);
    }
  }
  for (const [k, v] of m) if (v <= 10) m.delete(k);
  return m;
}

/** Anteile eines Blocks je Thema (Schlüssel Fach:Thema), nach geplanten Minuten. */
function topicShares(r: { subject_id: number; topic_id: number | null; parts: string | null; minutes: number }): [string, number][] {
  let parts = parseParts(r.parts);
  if (parts.length === 0) parts = [{ topicId: r.topic_id, minutes: r.minutes }];
  const sum = parts.reduce((s, p) => s + p.minutes, 0) || 1;
  return parts.map((p) => [`${r.subject_id}:${p.topicId ?? "x"}`, p.minutes / sum]);
}

export function buildPlannerInput(db: Db, now: Date, busy: Interval[]): PlannerInput {
  const exams = upcomingExams(db, now);
  const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
  const plannerExams: PlannerExam[] = exams.map((e) => ({
    id: e.id,
    subjectId: e.subject_id,
    label: subjects.get(e.subject_id)?.code ?? e.title,
    startsAt: new Date(e.starts_at),
    durationMin: e.duration_min,
    reviewDays: e.review_days,
  }));
  const done = doneMinutesByTopic(db);
  const carry = carryMinutesByTopic(db, now);
  // Von Hand verschobene Lernblöcke bleiben liegen: ihr Stoff ist schon verplant
  for (const [k, v] of pinnedMinutesByTopic(db, now)) done.set(k, (done.get(k) ?? 0) + v);
  const factorOf = new Map<number, number>();
  const factor = (sid: number) => factorOf.get(sid) ?? factorOf.set(sid, effortFactorFor(db, sid)).get(sid)!;
  const topics: PlannerTopic[] = [];
  const allTopics = listTopics(db);
  for (const e of exams) {
    const own = allTopics.filter((t) => t.subject_id === e.subject_id);
    if (own.length === 0 && e.effort_hours) {
      const already = done.get(`${e.subject_id}:x`) ?? 0;
      const remaining = Math.max(0, Math.round(e.effort_hours * 60 * factor(e.subject_id) - already));
      const c = Math.round(Math.min(remaining, carry.get(`${e.subject_id}:x`) ?? 0));
      topics.push({ id: null, subjectId: e.subject_id, title: "Stoff durcharbeiten", remainingMinutes: remaining, position: 0, ...(c > 10 ? { carryMinutes: c } : {}) });
    }
  }
  for (const t of allTopics) {
    if (t.done_at) continue;
    const already = done.get(`${t.subject_id}:${t.id}`) ?? 0;
    const remaining = Math.max(0, Math.round(t.est_minutes * factor(t.subject_id) - already));
    const c = Math.round(Math.min(remaining, carry.get(`${t.subject_id}:${t.id}`) ?? 0));
    topics.push({ id: t.id, subjectId: t.subject_id, title: t.title, remainingMinutes: remaining, position: t.position, ...(c > 10 ? { carryMinutes: c } : {}) });
  }
  const reviews: PlannerReview[] = [];
  const cutoff = addDays(startOfDay(now), -2);
  for (const t of allTopics) {
    if (!t.done_at) continue;
    for (const d of spacedReviewDates(new Date(t.done_at))) {
      if (d < cutoff) continue;
      reviews.push({ topicId: t.id, subjectId: t.subject_id, title: t.title, notBefore: d < now ? now : d, minutes: 30 });
    }
  }
  // Erledigte Reviews nicht erneut einplanen
  const doneReviews = db.all<{ topic_id: number; c: number }>(
    "SELECT topic_id, COUNT(*) AS c FROM study_blocks WHERE kind = 'review' AND (status IN ('done','partial') OR (status = 'planned' AND pinned = 1 AND start_at > ?)) GROUP BY topic_id",
    now.toISOString(),
  );
  for (const r of doneReviews) {
    let n = r.c;
    for (let i = 0; i < reviews.length && n > 0; i++) {
      if (reviews[i].topicId === r.topic_id) {
        reviews.splice(i, 1);
        i--;
        n--;
      }
    }
  }
  // Blöcke, die schon laufen, erledigt oder von Hand verschoben sind, blockieren ihre Zeit
  const fixed = db
    .all<StudyBlock>(
      "SELECT * FROM study_blocks WHERE end_at > ? AND (status != 'planned' OR start_at <= ? OR pinned = 1) AND status NOT IN ('cancelled','skipped','missed')",
      now.toISOString(),
      now.toISOString(),
    )
    .map((b) => ({ start: new Date(b.start_at), end: new Date(b.end_at) }));
  // Was heute schon gelernt wurde (oder gerade läuft) und fixierte Blöcke zählen bei „Blöcke pro Tag“ mit
  const taken = db
    .all<StudyBlock>(
      "SELECT * FROM study_blocks WHERE start_at >= ? AND (status IN ('done','partial') OR (status = 'planned' AND (start_at <= ? OR pinned = 1)))",
      startOfDay(now).toISOString(),
      now.toISOString(),
    )
    .map((b) => ({ subjectId: b.subject_id, start: new Date(b.start_at) }));
  const previous = futurePlanned(db, now).map((b) => ({ start: new Date(b.start_at), subjectId: b.subject_id, kind: b.kind, sheetId: b.sheet_id ?? null }));
  return {
    now,
    rules: getRules(db),
    exams: plannerExams,
    topics,
    reviews,
    busy: [...busy, ...fixed],
    taken,
    previous,
    daysOff: getDaysOff(db, now),
    extraDays: getExtraDays(db, now),
    projects: plannerProjects(db, now),
    sheets: plannerSheets(db, now),
  };
}

/** Gibt es etwas zu planen? Eine kommende Klausur oder ein offenes Übungsblatt mit Abgabe. */
export function hasPlanWork(db: Db, now = new Date()): boolean {
  return upcomingExams(db, now).length > 0 || plannerSheets(db, now).length > 0;
}

/** Projektfächer (PSE) mit offenen, datierten Meilensteinen und ihrem Wochenziel */
export function plannerProjects(db: Db, now: Date): PlannerProject[] {
  const today = ymd(now);
  const weekStart = startOfDay(addDays(now, -((now.getDay() + 6) % 7)));
  const out: PlannerProject[] = [];
  for (const s of listSubjects(db).filter((x) => x.kind === "project")) {
    const milestones = listMilestones(db, s.id)
      .filter((m) => m.due_date && !m.done_at && m.due_date >= today)
      .map((m) => ({ title: m.title, due: parseYmd(m.due_date!) }));
    if (!milestones.length) continue;
    const weeklyMinutes = projectWeeklyMinutes(db, s.id, now);
    if (weeklyMinutes <= 0) continue;
    const done = time
      .listEntries(db, weekStart, now)
      .filter((e) => e.subject_id === s.id)
      .reduce((sum, e) => {
        const a = Math.max(new Date(e.start_at).getTime(), weekStart.getTime());
        const b = Math.min(e.end_at ? new Date(e.end_at).getTime() : now.getTime(), now.getTime());
        return sum + Math.max(0, (b - a) / MINUTE);
      }, 0);
    out.push({ subjectId: s.id, label: s.code, weeklyMinutes, doneThisWeekMinutes: Math.round(done), milestones });
  }
  return out;
}

export interface DiffBlock {
  subjectId: number;
  title: string;
  start: string;
  end: string;
}

/** Was sich gegenüber dem aktuellen Plan ändert: neue, entfallende und verschobene Blöcke. */
export interface PlanDiff {
  added: DiffBlock[];
  removed: DiffBlock[];
  moved: { subjectId: number; title: string; from: { start: string; end: string }; to: { start: string; end: string } }[];
  kept: number;
}

export function diffPlan(old: StudyBlock[], next: PlannedBlock[]): PlanDiff {
  const slot = (start: string, end: string) => `${start}|${end}`;
  const oldBySlot = new Map<string, StudyBlock>();
  for (const o of old) if (!oldBySlot.has(slot(o.start_at, o.end_at))) oldBySlot.set(slot(o.start_at, o.end_at), o);
  const used = new Set<number>();
  let kept = 0;
  const added: DiffBlock[] = [];
  for (const b of next) {
    const o = oldBySlot.get(slot(b.start.toISOString(), b.end.toISOString()));
    if (o && !used.has(o.id)) {
      used.add(o.id);
      kept++;
      continue;
    }
    added.push({ subjectId: b.subjectId, title: b.title, start: b.start.toISOString(), end: b.end.toISOString() });
  }
  const removedRaw = old.filter((o) => !used.has(o.id));
  // Gleicher Titel im selben Fach: als verschoben zeigen statt einmal weg und einmal neu
  const moved: PlanDiff["moved"] = [];
  const removed: DiffBlock[] = [];
  for (const o of removedRaw) {
    const i = added.findIndex((a) => a.subjectId === o.subject_id && a.title === o.title);
    if (i >= 0) {
      const a = added.splice(i, 1)[0];
      moved.push({ subjectId: o.subject_id, title: o.title, from: { start: o.start_at, end: o.end_at }, to: { start: a.start, end: a.end } });
    } else removed.push({ subjectId: o.subject_id, title: o.title, start: o.start_at, end: o.end_at });
  }
  const byStart = (x: { start: string }, y: { start: string }) => x.start.localeCompare(y.start);
  added.sort(byStart);
  removed.sort(byStart);
  moved.sort((x, y) => x.to.start.localeCompare(y.to.start));
  return { added, removed, moved, kept };
}

/**
 * Offene Blätter-Blöcke in der Zukunft, deren Blatt erledigt, gelöscht oder ohne Abgabe ist (auch angeheftete):
 * Wer das Blatt abgegeben hat, braucht die Arbeitsblöcke nicht mehr.
 */
function staleSheetBlocks(db: Db, now: Date): StudyBlock[] {
  const rows = db.all<StudyBlock>("SELECT * FROM study_blocks WHERE kind = 'sheet' AND status = 'planned' AND start_at > ?", now.toISOString());
  const sheets = new Map(listSheets(db).map((x) => [x.id, x]));
  return rows.filter((b) => {
    const sh = b.sheet_id ? sheets.get(b.sheet_id) : undefined;
    return !sh || !isWorkable(sh) || !sh.due_at;
  });
}

/**
 * Nach einer Änderung an einem Übungsblatt (neu, Abgabe verschoben, abgegeben, gelöscht): neu planen, wenn der
 * Lernplan schon läuft, sonst nur die Blöcke erledigter Blätter wegräumen. Läuft nacheinander mit allem
 * anderen (applyPlan und der Kalenderabgleich sind seriell), also keine doppelten Kalendereinträge.
 */
export async function replanAfterSheetChange(db: Db, now = new Date()): Promise<{ replanned: boolean; removed: number }> {
  if (db.getSetting("planner.lastApplied", null) && db.getSetting<boolean>("planner.autoReplan", true)) {
    const r = await applyPlan(db, now);
    return { replanned: true, removed: r.removed };
  }
  return serialized(async () => {
    const stale = staleSheetBlocks(db, now);
    for (const b of stale) db.run("DELETE FROM study_blocks WHERE id = ?", b.id);
    const ids = stale.map((b) => b.gcal_event_id).filter((x): x is string => Boolean(x));
    if (ids.length) await syncBlocksNow(db, ids, []);
    return { replanned: false, removed: stale.length };
  });
}

/** Zukünftige offene Blöcke, die der Planer neu verteilen darf (von Hand verschobene bleiben liegen). */
function futurePlanned(db: Db, now: Date): StudyBlock[] {
  return db.all<StudyBlock>("SELECT * FROM study_blocks WHERE start_at > ? AND status = 'planned' AND pinned = 0 ORDER BY start_at", now.toISOString());
}

/**
 * Block von Hand verschieben (Wochenplan). Er bleibt dann beim Neuplanen liegen. Überschneidungen
 * mit anderen Lernblöcken gehen nicht, mit Terminen schon (die werden als Hinweis zurückgegeben).
 */
export async function moveBlock(db: Db, id: number, start: Date, now = new Date()): Promise<{ block: StudyBlock; conflicts: string[] }> {
  const b = getBlock(db, id);
  if (!b) throw new HttpError(404, "Block nicht gefunden");
  if (b.status !== "planned") throw new HttpError(400, "Nur offene Blöcke lassen sich verschieben.");
  if (new Date(b.start_at) <= now) throw new HttpError(400, "Der Block hat schon angefangen.");
  if (start <= now) throw new HttpError(400, "Dahin geht es nicht mehr, die Zeit ist vorbei.");
  const end = new Date(start.getTime() + (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()));
  const clash = db.get<{ title: string }>(
    "SELECT title FROM study_blocks WHERE id != ? AND status IN ('planned','done','partial') AND start_at < ? AND end_at > ?",
    id,
    end.toISOString(),
    start.toISOString(),
  );
  if (clash) throw new HttpError(409, `Da liegt schon „${clash.title}“.`);
  let conflicts: string[] = [];
  if (google.googleStatus(db).connected) {
    try {
      const events = dropFreeLectures(db, await google.listEvents(db, startOfDay(start), addDays(startOfDay(start), 1), { maxAgeMin: 10 }));
      conflicts = events.filter((e) => !e.allDay && new Date(e.start) < end && new Date(e.end) > start).map((e) => e.title);
    } catch {
      // Kalender gerade nicht erreichbar: verschieben geht trotzdem
    }
  }
  db.run("UPDATE study_blocks SET start_at = ?, end_at = ?, pinned = 1, reminded = 0, gcal_event_id = NULL WHERE id = ?", start.toISOString(), end.toISOString(), id);
  // alten Kalendereintrag löschen, neuen anlegen (im Hintergrund)
  void syncBlocksToGoogle(db, b.gcal_event_id ? [b.gcal_event_id] : []);
  return { block: getBlock(db, id)!, conflicts };
}

export const MIN_MANUAL_BLOCK_MIN = 15;
export const MAX_MANUAL_BLOCK_MIN = 480;

/** Titel eines Lernblocks wie im Planer: „Fachkürzel: Thema“. */
function manualTitle(db: Db, subjectId: number, topicId: number | null): string {
  const code = db.get<{ code: string }>("SELECT code FROM subjects WHERE id = ?", subjectId)?.code ?? "";
  const topic = topicId ? db.get<{ title: string }>("SELECT title FROM topics WHERE id = ?", topicId) : undefined;
  return `${code}: ${topic?.title ?? "Lernen"}`;
}

/** Prüft Fach und Thema und gibt das Thema zurück (404 und 400 mit deutscher Meldung). */
function checkSubjectTopic(db: Db, subjectId: number, topicId: number | null): void {
  if (!db.get("SELECT id FROM subjects WHERE id = ?", subjectId)) throw new HttpError(404, "Fach nicht gefunden");
  if (topicId !== null) {
    const topic = db.get<{ subject_id: number }>("SELECT subject_id FROM topics WHERE id = ?", topicId);
    if (!topic) throw new HttpError(404, "Thema nicht gefunden");
    if (topic.subject_id !== subjectId) throw new HttpError(400, "Das Thema gehört zu einem anderen Fach.");
  }
}

function checkManualMinutes(minutes: number) {
  if (!Number.isInteger(minutes) || minutes < MIN_MANUAL_BLOCK_MIN || minutes > MAX_MANUAL_BLOCK_MIN) {
    throw new HttpError(400, `Ein Lernblock dauert zwischen ${MIN_MANUAL_BLOCK_MIN} Minuten und ${MAX_MANUAL_BLOCK_MIN / 60} Stunden.`);
  }
}

function clashingBlock(db: Db, ignoreId: number, start: Date, end: Date): string | undefined {
  return db.get<{ title: string }>(
    "SELECT title FROM study_blocks WHERE id != ? AND status IN ('planned','done','partial') AND start_at < ? AND end_at > ?",
    ignoreId,
    end.toISOString(),
    start.toISOString(),
  )?.title;
}

/** Termine aus dem Kalender, die sich mit dem Zeitraum überschneiden (nur als Hinweis, kein Hindernis). */
async function calendarConflicts(db: Db, start: Date, end: Date): Promise<string[]> {
  if (!google.googleStatus(db).connected) return [];
  try {
    const events = dropFreeLectures(db, await google.listEvents(db, startOfDay(start), addDays(startOfDay(start), 1), { maxAgeMin: 10 }));
    return events.filter((e) => !e.allDay && new Date(e.start) < end && new Date(e.end) > start).map((e) => e.title);
  } catch {
    return [];
  }
}

/**
 * Lernblock von Hand anlegen: Fach, optional Thema, Start und Dauer. Er ist von Anfang an fixiert,
 * bleibt also beim Neuplanen liegen, und sein Stoff zählt im Plan als schon verplant.
 */
export async function createBlock(
  db: Db,
  input: { subjectId: number; topicId?: number | null; start: Date; minutes: number; title?: string },
  now = new Date(),
): Promise<{ block: StudyBlock; conflicts: string[] }> {
  const topicId = input.topicId ?? null;
  checkSubjectTopic(db, input.subjectId, topicId);
  checkManualMinutes(input.minutes);
  if (input.start <= now) throw new HttpError(400, "Dahin geht es nicht mehr, die Zeit ist vorbei.");
  const end = new Date(input.start.getTime() + input.minutes * 60_000);
  const clash = clashingBlock(db, 0, input.start, end);
  if (clash) throw new HttpError(409, `Da liegt schon „${clash}“.`);
  const conflicts = await calendarConflicts(db, input.start, end);
  const title = input.title?.trim() || manualTitle(db, input.subjectId, topicId);
  const r = db.run(
    "INSERT INTO study_blocks(subject_id, topic_id, kind, title, start_at, end_at, status, pinned, created_at) VALUES(?, ?, 'learn', ?, ?, ?, 'planned', 1, ?)",
    input.subjectId,
    topicId,
    title,
    input.start.toISOString(),
    end.toISOString(),
    new Date().toISOString(),
  );
  void syncBlocksToGoogle(db);
  return { block: getBlock(db, Number(r.lastInsertRowid))!, conflicts };
}

/**
 * Thema, Titel oder Dauer eines offenen Lernblocks ändern. Der Block wird dabei fixiert,
 * damit der Planer die Änderung nicht beim Neuplanen überschreibt.
 */
export async function editBlock(
  db: Db,
  id: number,
  patch: { topicId?: number | null; minutes?: number; title?: string },
  now = new Date(),
): Promise<{ block: StudyBlock; conflicts: string[] }> {
  const b = getBlock(db, id);
  if (!b) throw new HttpError(404, "Block nicht gefunden");
  if (b.status !== "planned") throw new HttpError(400, "Nur offene Blöcke lassen sich ändern.");
  if (b.kind !== "learn") throw new HttpError(400, "Nur Lernblöcke lassen sich ändern. Wiederholungen und Klausurvorbereitung plant Orbit selbst.");
  if (new Date(b.start_at) <= now) throw new HttpError(400, "Der Block hat schon angefangen.");
  const topicId = patch.topicId !== undefined ? patch.topicId : b.topic_id;
  if (patch.topicId !== undefined) checkSubjectTopic(db, b.subject_id, topicId);
  const start = new Date(b.start_at);
  let end = new Date(b.end_at);
  let conflicts: string[] = [];
  if (patch.minutes !== undefined) {
    checkManualMinutes(patch.minutes);
    end = new Date(start.getTime() + patch.minutes * 60_000);
    const clash = clashingBlock(db, id, start, end);
    if (clash) throw new HttpError(409, `Dann überschneidet er sich mit „${clash}“.`);
    conflicts = await calendarConflicts(db, start, end);
  }
  // Mehrere Themen in einem Block (parts) werden durch die Wahl eines Themas ersetzt
  const topicChanged = patch.topicId !== undefined && (patch.topicId !== b.topic_id || b.parts !== null);
  const title = patch.title?.trim() || (topicChanged ? manualTitle(db, b.subject_id, topicId) : b.title);
  db.run(
    "UPDATE study_blocks SET topic_id = ?, parts = ?, title = ?, end_at = ?, pinned = 1, reminded = 0, gcal_event_id = NULL WHERE id = ?",
    topicId,
    topicChanged ? null : b.parts,
    title,
    end.toISOString(),
    id,
  );
  void syncBlocksToGoogle(db, b.gcal_event_id ? [b.gcal_event_id] : []);
  return { block: getBlock(db, id)!, conflicts };
}

/** Von Hand angelegten oder fixierten Block löschen. Was Orbit selbst plant, wird mit „Später“ verschoben. */
export function deleteBlock(db: Db, id: number, now = new Date()): void {
  const b = getBlock(db, id);
  if (!b) throw new HttpError(404, "Block nicht gefunden");
  if (b.status !== "planned") throw new HttpError(400, "Nur offene Blöcke lassen sich löschen.");
  if (!b.pinned) throw new HttpError(400, "Diesen Block plant Orbit selbst. Mit „Später“ verschiebst du ihn, oder verschieb ihn erst selbst, dann lässt er sich löschen.");
  if (new Date(b.start_at) <= now) throw new HttpError(400, "Der Block hat schon angefangen.");
  db.run("DELETE FROM study_blocks WHERE id = ?", id);
  if (b.gcal_event_id) void syncBlocksToGoogle(db, [b.gcal_event_id]);
}

/** Fixierung lösen: beim nächsten Neuplanen darf Orbit den Block wieder verschieben. */
export function setPinned(db: Db, id: number, pinned: boolean): StudyBlock | undefined {
  db.run("UPDATE study_blocks SET pinned = ? WHERE id = ?", pinned ? 1 : 0, id);
  return getBlock(db, id);
}

export async function previewPlan(db: Db, now = new Date()): Promise<PlanResult & { calendarError?: string; diff: PlanDiff; hasPlan: boolean }> {
  const { busyKeys: _keys, ...rest } = await previewWithBusy(db, now);
  return rest;
}

async function previewWithBusy(db: Db, now: Date): Promise<PlanResult & { calendarError?: string; diff: PlanDiff; hasPlan: boolean; busyKeys: string[] | null }> {
  const until = planHorizon(db, now);
  const { busy, calendarError, calendarMissing } = await calendarBusy(db, now, until);
  const result = planStudy(buildPlannerInput(db, now, busy));
  namePracticeBlocks(db, result.blocks);
  return {
    ...result,
    calendarError,
    diff: diffPlan(futurePlanned(db, now), result.blocks),
    hasPlan: Boolean(db.getSetting("planner.lastApplied", null)),
    // Ohne Google zählen nur Treffen; bei einer Störung lieber gar nichts vergleichen
    busyKeys: calendarError && !calendarMissing ? null : busyKeys(busy, now),
  };
}

function planHorizon(db: Db, now: Date): Date {
  const exams = upcomingExams(db, now);
  const last = exams.length ? new Date(exams[exams.length - 1].starts_at) : addDays(now, 1);
  // Projektarbeit (PSE) geht bis zum letzten Meilenstein, auch nach der letzten Klausur
  const ms = plannerProjects(db, now).flatMap((p) => p.milestones.map((m) => m.due.getTime()));
  // Übungsblätter bis zur letzten Abgabe
  const sheets = plannerSheets(db, now).map((x) => x.due.getTime() + (x.allDay ? 86_400_000 : 0));
  return new Date(Math.max(last.getTime(), ...ms, ...sheets));
}

/** Kommende Termine als „Beginn|Ende“, um Änderungen im Kalender zu bemerken */
export function busyKeys(busy: Interval[], now: Date): string[] {
  return [...new Set(busy.filter((b) => b.end > now).map((b) => `${b.start.toISOString()}|${b.end.toISOString()}`))].sort();
}

/** Was im Kalender seit dem letzten Plan dazugekommen oder weggefallen ist (nur noch kommende Termine). */
export function calendarChanges(stored: string[], current: string[], now: Date): { added: string[]; removed: string[] } {
  const future = (k: string) => new Date(k.split("|")[1]) > now;
  const a = new Set(stored.filter(future));
  const b = new Set(current.filter(future));
  return { added: [...b].filter((k) => !a.has(k)), removed: [...a].filter((k) => !b.has(k)) };
}

/**
 * Kalender geändert (Termin gelöscht, verschoben, neu)? Dann gleich neu planen statt erst nachts:
 * Frei gewordene Zeit wird genutzt, Blöcke unter neuen Terminen rücken weg. Gibt die Änderungen zurück.
 */
export async function replanIfCalendarChanged(db: Db, now = new Date()): Promise<{ changed: boolean; added: number; removed: number; result?: ApplyResult }> {
  const none = { changed: false, added: 0, removed: 0 };
  if (!db.getSetting("planner.lastApplied", null) || !db.getSetting<boolean>("planner.autoReplan", true)) return none;
  if (!hasPlanWork(db, now)) return none;
  const { busy, calendarError, calendarMissing } = await calendarBusy(db, now, planHorizon(db, now));
  if (calendarError && !calendarMissing) return none;
  const current = busyKeys(busy, now);
  const stored = db.getSetting<string[] | null>("planner.busyKeys", null);
  if (!stored) {
    db.setSetting("planner.busyKeys", current);
    return none;
  }
  const diff = calendarChanges(stored, current, now);
  if (diff.added.length === 0 && diff.removed.length === 0) return none;
  const result = await applyPlan(db, now);
  return { changed: true, added: diff.added.length, removed: diff.removed.length, result };
}

/**
 * Altklausur-Blöcke bekommen der Reihe nach die noch nicht gerechneten Altklausuren aus dem
 * ILIAS-Ordner (älteste zuerst): „OS: Klausur WS22-23 rechnen“ statt fünfmal „Altklausur rechnen“.
 * Sind alle gerechnet, bleibt der allgemeine Titel.
 */
export function namePracticeBlocks(db: Db, blocks: PlannedBlock[]) {
  const bySubject = new Map<number, PlannedBlock[]>();
  for (const b of blocks) {
    if (b.kind !== "exam_prep" || !b.title.endsWith(": Altklausur rechnen")) continue;
    bySubject.set(b.subjectId, [...(bySubject.get(b.subjectId) ?? []), b]);
  }
  for (const [subjectId, list] of bySubject) {
    const files = practiceFiles(db, subjectId);
    const open = files.filter((f) => !f.done);
    list.sort((a, b) => a.start.getTime() - b.start.getTime());
    list.forEach((b, i) => {
      const f = open[i];
      const label = b.title.slice(0, b.title.indexOf(": "));
      if (!f) {
        // Alle bekannten Altklausuren verplant: ehrlich sagen, was dann sinnvoll ist
        if (files.length) b.title = `${label}: Übungsblatt oder Altklausur nochmal rechnen`;
        return;
      }
      const name = f.title.replace(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s_-]*`, "i"), "") || f.title;
      b.title = `${label}: ${/klausur/i.test(name) ? name : `Altklausur ${name}`} rechnen`;
    });
  }
}

/**
 * Plan übernehmen und Kalender abgleichen laufen nacheinander. Sonst legen zwei gleichzeitige Läufe
 * (Regel geändert + Knopf, Nacht-Job + Abhaken) für denselben Block zwei Kalendereinträge an, und im
 * Kalender überlappen sich Lernblöcke.
 */
let queue: Promise<unknown> = Promise.resolve();
export function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

export interface ApplyResult {
  /** Blöcke im neuen Plan */
  created: number;
  removed: number;
  /** Davon unverändert übernommen bzw. nur umbenannt (behalten ihren Kalendereintrag) */
  kept: number;
  synced: boolean;
  syncError?: string;
  plan: PlanResult & { calendarError?: string; diff: PlanDiff; hasPlan: boolean };
}

/**
 * Ersetzt alle zukünftigen geplanten Blöcke durch einen neuen Plan und spiegelt ihn in Google Calendar.
 * Blöcke, die zur selben Zeit wieder vorkommen, behalten Zeile und Kalendereintrag (höchstens der Titel
 * ändert sich). So kostet ein „Verschieben“ nur wenige Kalender-Aufrufe statt alle Blöcke neu.
 */
export function applyPlan(db: Db, now = new Date()): Promise<ApplyResult> {
  return serialized(() => applyPlanNow(db, now));
}

async function applyPlanNow(db: Db, now: Date): Promise<ApplyResult> {
  const { busyKeys: keys, ...plan } = await previewWithBusy(db, now);
  if (keys) db.setSetting("planner.busyKeys", keys);
  // Blätter, die erledigt oder gelöscht sind: ihre offenen Blöcke fallen weg, auch angeheftete
  const stale = staleSheetBlocks(db, now);
  for (const b of stale) db.run("DELETE FROM study_blocks WHERE id = ?", b.id);
  const old = futurePlanned(db, now);
  const bySlot = new Map<string, StudyBlock>();
  for (const o of old) if (!bySlot.has(`${o.start_at}|${o.end_at}`)) bySlot.set(`${o.start_at}|${o.end_at}`, o);
  const keep = new Set<number>();
  const changed: number[] = [];
  db.tx(() => {
    const ts = new Date().toISOString();
    for (const b of plan.blocks) {
      const parts = b.parts?.length ? JSON.stringify(b.parts) : null;
      const o = bySlot.get(`${b.start.toISOString()}|${b.end.toISOString()}`);
      if (o && !keep.has(o.id)) {
        keep.add(o.id);
        if (o.subject_id !== b.subjectId || o.topic_id !== b.topicId || o.kind !== b.kind || o.title !== b.title || (o.parts ?? null) !== parts || (o.sheet_id ?? null) !== (b.sheetId ?? null)) {
          db.run("UPDATE study_blocks SET subject_id = ?, topic_id = ?, kind = ?, title = ?, parts = ?, sheet_id = ?, reminded = 0 WHERE id = ?", b.subjectId, b.topicId, b.kind, b.title, parts, b.sheetId ?? null, o.id);
          if (o.gcal_event_id) changed.push(o.id);
        }
        continue;
      }
      db.run(
        "INSERT INTO study_blocks(subject_id, topic_id, kind, title, start_at, end_at, status, parts, sheet_id, created_at) VALUES(?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?)",
        b.subjectId,
        b.topicId,
        b.kind,
        b.title,
        b.start.toISOString(),
        b.end.toISOString(),
        parts,
        b.sheetId ?? null,
        ts,
      );
    }
    for (const o of old) if (!keep.has(o.id)) db.run("DELETE FROM study_blocks WHERE id = ?", o.id);
  });
  const removed = [...old.filter((o) => !keep.has(o.id)), ...stale];
  db.setSetting("planner.lastApplied", { at: new Date().toISOString(), blocks: plan.blocks.length });
  db.setSetting("planner.lastReport", { at: new Date().toISOString(), exams: plan.exams, unplaced: plan.unplaced, calendarError: plan.calendarError });
  const sync = await syncBlocksNow(
    db,
    removed.map((o) => o.gcal_event_id).filter((x): x is string => Boolean(x)),
    changed,
  );
  return { created: plan.blocks.length, removed: removed.length, kept: keep.size, synced: sync.ok, syncError: sync.error, plan };
}

const dmy = (d: Date) => `${d.getDate()}.${d.getMonth() + 1}.`;

/** Beschreibung im Kalender: welches Blatt, wann die Abgabe ist */
function sheetBlockDescription(sheet: Sheet | undefined): string {
  const due = sheet?.due_at ? new Date(sheet.due_at) : null;
  return [
    sheet ? `Übungsblatt bearbeiten: ${sheetLabel(sheet)}.` : "Übungsblatt bearbeiten.",
    due ? `Abgabe: ${dmy(due)}${sheet!.due_all_day ? "" : ` um ${hm(due)} Uhr`}.` : "",
    "Geplant von Orbit. Abhaken oder verschieben in der App.",
  ]
    .filter(Boolean)
    .join("\n");
}

function blockDescription(b: StudyBlock, topics: Map<number, { title: string }>, sheets: Map<number, Sheet>): string {
  const topic = b.topic_id ? topics.get(b.topic_id) : undefined;
  const parts = parseParts(b.parts);
  const topicLine =
    parts.length > 1 ? `Themen: ${parts.map((p) => `${(p.topicId && topics.get(p.topicId)?.title) || "Stoff"} (${Math.round(p.minutes)} min)`).join(", ")}` : topic ? `Thema: ${topic.title}` : "";
  if (b.kind === "sheet") return sheetBlockDescription(b.sheet_id ? sheets.get(b.sheet_id) : undefined);
  return [
    b.kind === "exam_prep"
      ? b.title.endsWith(" rechnen")
        ? "Eine Altklausur unter Klausurbedingungen rechnen und danach korrigieren. Ergebnis in Orbit eintragen."
        : "Wiederholung, Altklausuren rechnen, offene Fragen klären."
      : b.kind === "review"
        ? "Kurzwiederholung (Spaced Repetition)."
        : topicLine,
    "Geplant von Orbit. Abhaken oder verschieben in der App.",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Löscht alte Kalendereinträge, aktualisiert geänderte und legt für alle zukünftigen Blöcke ohne
 * Eintrag einen an. Was beim Löschen wegen eines Fehlers liegen bleibt, wird beim nächsten Mal nachgeholt.
 */
export function syncBlocksToGoogle(db: Db, removeEventIds: string[] = [], changedBlockIds: number[] = []): Promise<{ ok: boolean; error?: string; created: number }> {
  return serialized(() => syncBlocksNow(db, removeEventIds, changedBlockIds));
}

async function syncBlocksNow(db: Db, removeEventIds: string[], changedBlockIds: number[]): Promise<{ ok: boolean; error?: string; created: number }> {
  const pendingDeletes = [...new Set([...db.getSetting<string[]>("google.pendingDeletes", []), ...removeEventIds])];
  if (!google.googleStatus(db).connected) return { ok: false, error: "Google Calendar ist nicht verbunden", created: 0 };
  if (google.isDemo()) return { ok: true, created: 0 };
  let created = 0;
  try {
    const calId = await google.ensureOrbitCalendar(db);
    while (pendingDeletes.length > 0) {
      await google.deleteOrbitEvent(db, calId, pendingDeletes[0]);
      pendingDeletes.shift();
    }
    const topics = new Map(listTopics(db).map((t) => [t.id, t]));
    const sheets = new Map(listSheets(db).map((x) => [x.id, x]));
    for (const id of changedBlockIds) {
      const b = getBlock(db, id);
      if (!b?.gcal_event_id || b.status !== "planned") continue;
      try {
        await google.patchOrbitEvent(db, calId, b.gcal_event_id, { title: b.title, description: blockDescription(b, topics, sheets) });
      } catch (e) {
        // Eintrag fehlt in Google (gelöscht): neu anlegen lassen
        const st = (e as { status?: number }).status;
        if (st === 404 || st === 410) db.run("UPDATE study_blocks SET gcal_event_id = NULL WHERE id = ?", id);
        else throw e;
      }
    }
    const pending = db.all<StudyBlock>("SELECT * FROM study_blocks WHERE end_at > ? AND status = 'planned' AND gcal_event_id IS NULL ORDER BY start_at", new Date().toISOString());
    for (const b of pending) {
      const eventId = await google.insertOrbitEvent(db, calId, { title: b.title, description: blockDescription(b, topics, sheets), start: new Date(b.start_at), end: new Date(b.end_at), blockId: b.id });
      db.run("UPDATE study_blocks SET gcal_event_id = ? WHERE id = ?", eventId, b.id);
      created++;
    }
    // Verwaiste Einträge (von früheren parallelen Läufen): Kalendereinträge ohne passenden Block löschen
    const known = new Set(db.all<{ gcal_event_id: string }>("SELECT gcal_event_id FROM study_blocks WHERE gcal_event_id IS NOT NULL").map((r) => r.gcal_event_id));
    let orphans = 0;
    for (const id of await google.listFutureOrbitEventIds(db, calId, new Date())) {
      if (known.has(id)) continue;
      await google.deleteOrbitEvent(db, calId, id);
      orphans++;
    }
    db.setSetting("google.lastSync", { at: new Date().toISOString(), created, updated: changedBlockIds.length, orphans });
    return { ok: true, created };
  } catch (e) {
    return { ok: false, error: (e as Error).message, created };
  } finally {
    db.setSetting("google.pendingDeletes", pendingDeletes);
  }
}

/**
 * Hakt Themen ab, deren geschätzter Aufwand mit diesem Block erreicht ist (bis auf 10 Minuten,
 * wie im Planer). Damit bekommen sie ihre Wiederholungen und zählen im Fortschritt mit.
 * Gibt die Titel der abgehakten Themen zurück.
 */
export function finishCoveredTopics(db: Db, block: StudyBlock, now = new Date()): string[] {
  if (block.kind !== "learn" || (block.status !== "done" && block.status !== "partial")) return [];
  const ids = new Set<number>();
  for (const p of parseParts(block.parts)) if (p.topicId) ids.add(p.topicId);
  if (block.topic_id) ids.add(block.topic_id);
  if (ids.size === 0) return [];
  const done = doneMinutesByTopic(db);
  const out: string[] = [];
  for (const tid of ids) {
    const t = db.get<{ id: number; subject_id: number; title: string; est_minutes: number; done_at: string | null }>("SELECT id, subject_id, title, est_minutes, done_at FROM topics WHERE id = ?", tid);
    if (!t || t.done_at) continue;
    const already = done.get(`${t.subject_id}:${t.id}`) ?? 0;
    if (t.est_minutes * effortFactorFor(db, t.subject_id) - already <= 10) {
      db.run("UPDATE topics SET done_at = ? WHERE id = ?", now.toISOString(), t.id);
      out.push(t.title);
    }
  }
  return out;
}

/**
 * Abgehakte Blöcke zählen auch ohne Timer in der Zeitstatistik: Sonst zeigt „Zeit“ 0 min, obwohl er
 * drei Blöcke gelernt hat, und die Prognose sagt „reicht nicht“. Lief schon ein Timer für den Block
 * (oder fürs Fach in der Blockzeit), kommt nichts dazu. „Teilweise“ zählt die halbe Blocklänge.
 * Wird der Haken zurückgenommen, verschwindet der Eintrag wieder.
 */
export function syncBlockTime(db: Db, b: StudyBlock, status: StudyBlock["status"], now = new Date()) {
  db.run("DELETE FROM time_entries WHERE block_id = ? AND source = 'plan'", b.id);
  if (status !== "done" && status !== "partial") return;
  const start = new Date(b.start_at);
  const end = new Date(b.end_at);
  const blockMin = (end.getTime() - start.getTime()) / MINUTE;
  const minutes = Math.round(blockMin * creditShare(status, blockMin, b.done_minutes));
  if (minutes <= 0) return;
  const tracked = db.get<{ c: number }>(
    "SELECT COUNT(*) AS c FROM time_entries WHERE block_id = ? OR (subject_id = ? AND start_at < ? AND COALESCE(end_at, ?) > ?)",
    b.id,
    b.subject_id,
    end.toISOString(),
    now.toISOString(),
    start.toISOString(),
  )!.c;
  if (tracked > 0) return;
  // Vorab abgehakt (früher gelernt als geplant): die Zeit endet jetzt statt in der Zukunft
  const from = start > now ? new Date(now.getTime() - minutes * MINUTE) : start;
  const activity =
    b.kind === "review" ? "Wiederholung" : b.kind === "exam_prep" ? (/ rechnen$/.test(b.title) ? "Altklausur" : "Wiederholung") : b.kind === "project" ? "Programmieren" : b.kind === "sheet" ? "Übungsblatt" : "Lernen";
  db.run(
    "INSERT INTO time_entries(subject_id, activity, topic_id, block_id, start_at, end_at, note, source) VALUES(?, ?, ?, ?, ?, ?, ?, 'plan')",
    b.subject_id,
    activity,
    b.topic_id,
    b.id,
    from.toISOString(),
    new Date(from.getTime() + minutes * MINUTE).toISOString(),
    status === "partial" ? "Lernblock teilweise abgehakt" : "Lernblock abgehakt",
  );
}

export async function setBlockStatus(
  db: Db,
  id: number,
  status: StudyBlock["status"],
  now = new Date(),
  opts: { minutes?: number | null } = {},
): Promise<(StudyBlock & { finishedTopics: string[] }) | undefined> {
  const old = getBlock(db, id);
  if (!old) return undefined;
  // Gelernte Minuten gibt es nur bei „teilweise“; ohne Angabe bleibt ein früherer Wert stehen
  const blockMin = (new Date(old.end_at).getTime() - new Date(old.start_at).getTime()) / MINUTE;
  let doneMinutes: number | null = null;
  if (status === "partial") {
    const given = opts.minutes !== undefined ? opts.minutes : old.status === "partial" ? (old.done_minutes ?? null) : null;
    doneMinutes = given == null ? null : Math.max(1, Math.min(Math.round(blockMin) - 1, Math.round(given)));
  }
  db.run("UPDATE study_blocks SET status = ?, done_minutes = ? WHERE id = ?", status, doneMinutes, id);
  const b = { ...old, done_minutes: doneMinutes };
  const changed = status !== old.status || doneMinutes !== (old.done_minutes ?? null);
  if (changed) syncBlockTime(db, b, status, now);
  const finishedTopics = changed ? finishCoveredTopics(db, { ...b, status }) : [];
  if (b.gcal_event_id && google.googleStatus(db).connected) {
    try {
      const calId = await google.ensureOrbitCalendar(db);
      if (status === "skipped" || status === "cancelled") {
        await google.deleteOrbitEvent(db, calId, b.gcal_event_id);
        db.run("UPDATE study_blocks SET gcal_event_id = NULL WHERE id = ?", id);
      } else {
        const prefix = status === "done" ? "✓ " : status === "partial" ? "◐ " : status === "missed" ? "✗ " : "";
        await google.patchOrbitEvent(db, calId, b.gcal_event_id, { title: prefix + b.title.replace(/^[✓◐✗] /, "") });
      }
    } catch (e) {
      console.warn("[study] Kalender-Update fehlgeschlagen:", (e as Error).message);
    }
  }
  const after = getBlock(db, id);
  return after ? { ...after, finishedTopics } : undefined;
}

/** Markiert vergangene, nicht abgehakte Blöcke als verpasst. */
/**
 * Status aus der App setzen. War der Block schon als verpasst gewertet und ist doch erledigt,
 * wird gleich neu geplant, damit das Thema nicht ein zweites Mal im Plan auftaucht.
 */
export async function updateBlockStatus(db: Db, id: number, status: StudyBlock["status"], now = new Date(), minutes?: number | null) {
  const prev = getBlock(db, id);
  const b = await setBlockStatus(db, id, status, now, minutes !== undefined ? { minutes } : {});
  if (!prev || !b) return undefined;
  let replanned = false;
  const recovered = prev.status === "missed" && (status === "done" || status === "partial");
  if (recovered && db.getSetting<boolean>("planner.autoReplan", true) && db.getSetting("planner.lastApplied", null) && hasPlanWork(db, now)) {
    await applyPlan(db, now);
    replanned = true;
  }
  return { ...b, replanned };
}

/** Freie Tage ab heute (vergangene fallen weg). */
export function getDaysOff(db: Db, now = new Date()): string[] {
  const today = ymd(now);
  return db.getSetting<string[]>("planner.daysOff", []).filter((d) => d >= today).sort();
}

/** Zusätzliche Lerntage ab heute (sonst freie Wochentage, die er für eine Klausur dazugenommen hat). */
export function getExtraDays(db: Db, now = new Date()): string[] {
  const today = ymd(now);
  return db.getSetting<string[]>("planner.extraDays", []).filter((d) => d >= today).sort();
}

export function setExtraDays(db: Db, dates: string[], on: boolean, now = new Date()) {
  const days = new Set(getExtraDays(db, now));
  for (const d of dates) on ? days.add(d) : days.delete(d);
  db.setSetting("planner.extraDays", [...days].sort());
  return getExtraDays(db, now);
}

/** Gründe zu freien Tagen (z. B. „PSE: Zwischenpräsentation“), nur für noch kommende freie Tage. */
export function getDaysOffReasons(db: Db, now = new Date()): Record<string, string> {
  const days = new Set(getDaysOff(db, now));
  const all = db.getSetting<Record<string, string>>("planner.daysOffReasons", {});
  return Object.fromEntries(Object.entries(all).filter(([d]) => days.has(d)));
}

/**
 * Einen Tag freinehmen oder zurückgeben. Beim Freinehmen werden die schon begonnenen oder
 * vergangenen offenen Blöcke des Tages als verschoben markiert (statt nachts als verpasst),
 * die späteren fallen beim Neuplanen weg und landen auf anderen Tagen.
 */
export async function setDayOff(db: Db, date: string, off: boolean, now = new Date()) {
  return setDaysOff(db, [date], off, undefined, now);
}

/**
 * Mehrere Tage auf einmal freinehmen oder zurückgeben, optional mit Grund (etwa vor einer
 * PSE-Frist). Geplant wird danach nur einmal neu.
 */
export async function setDaysOff(db: Db, dates: string[], off: boolean, reason: string | undefined, now = new Date()) {
  const days = new Set(getDaysOff(db, now));
  const reasons = getDaysOffReasons(db, now);
  for (const date of dates) {
    if (off) {
      days.add(date);
      if (reason) reasons[date] = reason;
    } else {
      days.delete(date);
      delete reasons[date];
    }
  }
  db.setSetting("planner.daysOff", [...days].sort());
  db.setSetting("planner.daysOffReasons", reasons);
  let skipped = 0;
  if (off) {
    for (const date of dates) {
      const from = parseYmd(date);
      const started = db.all<StudyBlock>(
        "SELECT * FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at < ? AND start_at <= ?",
        from.toISOString(),
        addDays(from, 1).toISOString(),
        now.toISOString(),
      );
      for (const b of started) {
        await setBlockStatus(db, b.id, "skipped");
        skipped++;
      }
    }
  }
  let replanned = false;
  let unplacedMinutes = 0;
  if (db.getSetting("planner.lastApplied", null) && hasPlanWork(db, now)) {
    const r = await applyPlan(db, now);
    replanned = true;
    unplacedMinutes = r.plan.unplaced.reduce((sum, u) => sum + u.minutes, 0);
  }
  return { daysOff: getDaysOff(db, now), reasons: getDaysOffReasons(db, now), skipped, replanned, unplacedMinutes };
}

/** Uhrzeit des Nachtlaufs: offene Blöcke gelten dann als verpasst und werden neu eingeplant. */
export const NIGHTLY_AT = "22:30";

export function markMissed(db: Db, now = new Date()): number {
  return db.run("UPDATE study_blocks SET status = 'missed' WHERE status = 'planned' AND end_at < ?", new Date(now.getTime() - 30 * MINUTE).toISOString()).changes;
}

export interface SettledBlock {
  id: number;
  title: string;
  status: "done" | "partial";
  /** insgesamt am Block gelernt (bei einem fortgesetzten Block alle Timer zusammen) */
  trackedMinutes: number;
  plannedMinutes: number;
}

/**
 * Bewertet einen gestoppten Timer gegen den zugehörigen Block. Ab 75 % gilt er als erledigt, ab 25 % als
 * teilweise (mit den echten Minuten, damit der Rest genau neu geplant wird). Wird ein teilweise erledigter
 * Block später weitergemacht, zählen beide Timer zusammen. Ist der Block teilweise, fragt die App nach,
 * ob der Stoff trotzdem durch ist („früher fertig“).
 */
export async function settleBlockFromTimer(db: Db, blockId: number, trackedMinutes: number): Promise<{ finishedTopics: string[]; settled?: SettledBlock }> {
  const b = getBlock(db, blockId);
  if (!b || (b.status !== "planned" && b.status !== "partial")) return { finishedTopics: [] };
  const planned = (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / MINUTE;
  const total = trackedMinutes + (b.status === "partial" ? (b.done_minutes ?? planned / 2) : 0);
  const info = (status: "done" | "partial"): SettledBlock => ({ id: b.id, title: b.title, status, trackedMinutes: Math.round(total), plannedMinutes: Math.round(planned) });
  if (total >= planned * 0.75) return { finishedTopics: (await setBlockStatus(db, blockId, "done"))?.finishedTopics ?? [], settled: info("done") };
  if (total >= planned * 0.25) return { finishedTopics: (await setBlockStatus(db, blockId, "partial", new Date(), { minutes: total }))?.finishedTopics ?? [], settled: info("partial") };
  return { finishedTopics: [] };
}

/** Ampel pro Klausur aus dem letzten Plan und dem aktuellen Stand. */
export function examStatus(db: Db) {
  const last = db.getSetting<{ exams: PlanResult["exams"]; unplaced: PlanResult["unplaced"]; at: string; calendarError?: string } | null>("planner.lastReport", null);
  return last;
}

export interface ExamForecast {
  examId: number;
  code: string;
  color: string;
  daysLeft: number;
  /** Ø pro Tag in den letzten 14 Tagen, ohne Vorlesungen */
  avgDailyMinutes: number;
  /** so viel kommt im jetzigen Tempo bis zur Klausur zusammen */
  projectedMinutes: number;
  /** offener Stoff laut Themenliste, erledigte Blöcke anteilig abgezogen (ohne Wiederholung und Altklausuren) */
  remainingMinutes: number;
  /** nötiger Schnitt pro Tag, damit der offene Stoff reicht */
  neededDailyMinutes: number;
  status: "ok" | "knapp" | "zu_wenig" | "fertig";
}

/** Prognose pro Klausur: reicht das Tempo der letzten zwei Wochen für den offenen Stoff? */
export function examForecast(db: Db, now = new Date()): ExamForecast[] {
  const input = buildPlannerInput(db, now, []);
  return upcomingExams(db, now).map((e) => {
    const avg = time.recentDailyAverage(db, e.subject_id, now, 14, ["Vorlesung"]);
    const days = Math.max(0, Math.floor((new Date(e.starts_at).getTime() - now.getTime()) / 86_400_000));
    const remaining = Math.round(input.topics.filter((t) => t.subjectId === e.subject_id && t.remainingMinutes > 10).reduce((a, t) => a + t.remainingMinutes, 0));
    const projected = Math.round(avg * days);
    const status: ExamForecast["status"] = remaining === 0 ? "fertig" : projected >= remaining * 1.25 ? "ok" : projected >= remaining ? "knapp" : "zu_wenig";
    return {
      examId: e.id,
      code: e.code,
      color: e.color,
      daysLeft: days,
      avgDailyMinutes: Math.round(avg),
      projectedMinutes: projected,
      remainingMinutes: remaining,
      neededDailyMinutes: days > 0 ? Math.ceil(remaining / days) : remaining,
      status,
    };
  });
}
