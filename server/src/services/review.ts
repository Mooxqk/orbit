import type { Db } from "../db.js";
import { percent } from "./practice.js";
import { addDays, parseYmd, startOfDay, startOfWeek, ymd } from "../lib/time.js";
import { computeStats, computeStreak } from "./timetracking.js";
import { listSubjects, upcomingExams } from "./subjects.js";
import { upcomingMilestones } from "./projects.js";

export interface WeekReview {
  weekStart: string;
  weekEnd: string;
  isCurrent: boolean;
  totalMinutes: number;
  prevTotalMinutes: number;
  avg4WeeksMinutes: number;
  sessions: number;
  longestSessionMinutes: number;
  streakDays: number;
  bySubject: { subjectId: number | null; code: string; color: string; minutes: number; prevMinutes: number; goalMinutes: number | null }[];
  byDay: { day: string; minutes: number; bySubject: Record<string, number> }[];
  bestDay: { day: string; minutes: number } | null;
  blocks: { total: number; done: number; partial: number; skipped: number; missed: number; open: number };
  tasksDone: { title: string; code: string | null }[];
  topicsDone: { title: string; code: string }[];
  cards: { reviews: number; cards: number; newCards: number; again: number };
  practice: { title: string; code: string; pct: number | null }[];
  goals: { met: number; total: number };
  next: {
    exams: { code: string; title: string; starts_at: string; daysLeft: number }[];
    /** Projekt-Fristen in den nächsten 14 Tagen (fehlt in älteren Rückblicken) */
    milestones?: { code: string; title: string; date: string; daysLeft: number }[];
    plannedMinutes: number;
    plannedBySubject: { code: string; minutes: number }[];
    tasksDue: number;
  };
  headline: string;
}

/** Standard: sonntags die laufende Woche, sonst die letzte abgeschlossene. */
export function defaultReviewWeek(now = new Date()): Date {
  const mon = startOfWeek(now);
  return now.getDay() === 0 ? mon : addDays(mon, -7);
}

const h = (m: number) => {
  const v = Math.round((m / 60) * 10) / 10;
  return `${v.toLocaleString("de-DE")} h`;
};

export function buildWeekReview(db: Db, weekStart: Date, now = new Date()): WeekReview {
  const from = startOfWeek(weekStart);
  const to = addDays(from, 7);
  const stats = computeStats(db, from, to, now);
  const prev = computeStats(db, addDays(from, -7), from, now);
  const four = computeStats(db, addDays(from, -28), from, now);
  const subjects = listSubjects(db);
  const goals = db.getSetting<Record<string, number>>("time.weeklyGoals", {});

  const codes = new Set<string>([...stats.bySubject.map((s) => s.code), ...Object.keys(goals).filter((k) => goals[k] > 0)]);
  const bySubject = [...codes]
    .map((code) => {
      const cur = stats.bySubject.find((s) => s.code === code);
      const subj = subjects.find((s) => s.code === code);
      return {
        subjectId: cur?.subjectId ?? subj?.id ?? null,
        code,
        color: cur?.color ?? subj?.color ?? "#8E8E93",
        minutes: Math.round(cur?.minutes ?? 0),
        prevMinutes: Math.round(prev.bySubject.find((s) => s.code === code)?.minutes ?? 0),
        goalMinutes: goals[code] ? goals[code] : null,
      };
    })
    .sort((a, b) => b.minutes - a.minutes || a.code.localeCompare(b.code));

  const best = [...stats.byDay].sort((a, b) => b.minutes - a.minutes)[0];
  const blockRows = db.all<{ status: string; c: number }>(
    "SELECT status, COUNT(*) AS c FROM study_blocks WHERE start_at >= ? AND start_at < ? AND status != 'cancelled' GROUP BY status",
    from.toISOString(),
    to.toISOString(),
  );
  const count = (s: string) => blockRows.find((r) => r.status === s)?.c ?? 0;
  const blocks = { total: blockRows.reduce((s, r) => s + r.c, 0), done: count("done"), partial: count("partial"), skipped: count("skipped"), missed: count("missed"), open: count("planned") };

  const tasksDone = db.all<{ title: string; code: string | null }>(
    "SELECT t.title, s.code FROM tasks t LEFT JOIN subjects s ON s.id = t.subject_id WHERE t.done_at >= ? AND t.done_at < ? ORDER BY t.done_at",
    from.toISOString(),
    to.toISOString(),
  );
  const topicsDone = db.all<{ title: string; code: string }>(
    "SELECT t.title, s.code FROM topics t JOIN subjects s ON s.id = t.subject_id WHERE t.done_at >= ? AND t.done_at < ? ORDER BY t.done_at",
    from.toISOString(),
    to.toISOString(),
  );
  const cardRow = db.get<{ reviews: number; cards: number; newCards: number; again: number }>(
    "SELECT COUNT(*) AS reviews, COUNT(DISTINCT card_id) AS cards, COALESCE(SUM(was_new), 0) AS newCards, COALESCE(SUM(CASE WHEN rating = 1 THEN 1 ELSE 0 END), 0) AS again FROM card_reviews WHERE at >= ? AND at < ?",
    from.toISOString(),
    to.toISOString(),
  ) ?? { reviews: 0, cards: 0, newCards: 0, again: 0 };
  const practice = db
    .all<{
      title: string;
      code: string;
      points: number | null;
      max_points: number | null;
    }>("SELECT p.title, s.code, p.points, p.max_points FROM practice_exams p JOIN subjects s ON s.id = p.subject_id WHERE p.done_at >= ? AND p.done_at < ? ORDER BY p.done_at", from.toISOString(), to.toISOString())
    .map((p) => ({ title: p.title, code: p.code, pct: percent(p) }));
  const goalList = bySubject.filter((s) => s.goalMinutes);
  const met = goalList.filter((s) => s.minutes >= (s.goalMinutes ?? 0)).length;

  // Ausblick auf die Woche danach
  const nextFrom = to > now ? startOfDay(now) : to;
  const nextTo = addDays(to, 7);
  const planned = db.all<{ code: string; minutes: number }>(
    `SELECT s.code, SUM((julianday(b.end_at) - julianday(b.start_at)) * 1440) AS minutes FROM study_blocks b JOIN subjects s ON s.id = b.subject_id
     WHERE b.start_at >= ? AND b.start_at < ? AND b.status = 'planned' GROUP BY s.code ORDER BY minutes DESC`,
    nextFrom.toISOString(),
    nextTo.toISOString(),
  );
  const exams = upcomingExams(db, now)
    .filter((e, i) => i === 0 || new Date(e.starts_at) < addDays(now, 28))
    .map((e) => ({
      code: subjects.find((s) => s.id === e.subject_id)?.code ?? "?",
      title: e.title,
      starts_at: e.starts_at,
      daysLeft: Math.round((startOfDay(new Date(e.starts_at)).getTime() - startOfDay(now).getTime()) / 86_400_000),
    }));
  const tasksDue = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM tasks WHERE done_at IS NULL AND due_at >= ? AND due_at < ?", to.toISOString(), nextTo.toISOString())?.c ?? 0;

  const total = Math.round(stats.totalMinutes);
  const prevTotal = Math.round(prev.totalMinutes);
  const diff = total - prevTotal;
  const parts: string[] = [];
  if (total === 0) parts.push(prevTotal > 0 ? `Keine Lernzeit erfasst (Vorwoche ${h(prevTotal)})` : "Keine Lernzeit erfasst");
  else {
    parts.push(`${h(total)} gelernt`);
    parts.push(diff === 0 ? "genauso viel wie in der Vorwoche" : `${diff > 0 ? "+" : "−"}${h(Math.abs(diff))} zur Vorwoche`);
  }
  if (goalList.length) parts.push(`${met} von ${goalList.length} Wochenzielen erreicht`);
  if (practice.length) parts.push(practice.length === 1 ? "eine Altklausur gerechnet" : `${practice.length} Altklausuren gerechnet`);

  return {
    weekStart: ymd(from),
    weekEnd: ymd(addDays(to, -1)),
    isCurrent: now >= from && now < to,
    totalMinutes: total,
    prevTotalMinutes: prevTotal,
    avg4WeeksMinutes: Math.round(four.totalMinutes / 4),
    sessions: stats.sessions,
    longestSessionMinutes: Math.round(stats.longestSessionMinutes),
    streakDays: computeStreak(db, now),
    bySubject,
    byDay: stats.byDay.map((d) => ({ day: d.day, minutes: Math.round(d.minutes), bySubject: Object.fromEntries(Object.entries(d.bySubject).map(([k, v]) => [k, Math.round(v)])) })),
    bestDay: best && best.minutes > 0 ? { day: best.day, minutes: Math.round(best.minutes) } : null,
    blocks,
    tasksDone,
    topicsDone,
    cards: cardRow,
    practice,
    goals: { met, total: goalList.length },
    next: { exams, milestones: upcomingMilestones(db, now, 14).map((m) => ({ code: m.code, title: m.title, date: m.due_date!, daysLeft: m.daysLeft })), plannedMinutes: Math.round(planned.reduce((s, p) => s + p.minutes, 0)), plannedBySubject: planned.map((p) => ({ code: p.code, minutes: Math.round(p.minutes) })), tasksDue },
    headline: `${parts.join(", ")}.`,
  };
}

export function reviewPushText(r: WeekReview): { title: string; body: string } {
  const top = r.bySubject
    .filter((s) => s.minutes > 0)
    .slice(0, 2)
    .map((s) => `${s.code} ${h(s.minutes)}`);
  const exam = r.next.exams[0];
  return {
    title: "Wochenrückblick",
    body: `${r.headline}${top.length ? ` Am meisten: ${top.join(", ")}.` : ""}${exam ? ` ${exam.code}-Klausur ${exam.daysLeft <= 0 ? "heute" : exam.daysLeft === 1 ? "morgen" : `in ${exam.daysLeft} Tagen`}.` : ""}`,
  };
}

export function parseWeekParam(s: string | undefined, now = new Date()): Date {
  if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) return startOfWeek(parseYmd(s));
  return defaultReviewWeek(now);
}
