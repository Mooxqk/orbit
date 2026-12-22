// Lernplan-Generator: verteilt Themen auf freie Zeitfenster bis zu den Klausuren.
// Reine Funktion ohne Datenbank, damit sie gut testbar ist.

import { addDays, addMinutes, atMinutes, Interval, mergeIntervals, MINUTE, parseHm, startOfDay, subtractIntervals, ymd } from "../lib/time.js";

export interface PlannerRules {
  dayStart: string; // "08:00"
  dayEnd: string; // "21:00"
  /** Samstags und sonntags frühestens ab (später als dayStart, sonst gilt dayStart) */
  weekendStart: string;
  blockMinutes: number;
  minBlockMinutes: number;
  breakMinutes: number;
  maxBlocksPerDay: number;
  maxSameSubjectPerDay: number;
  freeWeekdays: number[]; // 0 = Sonntag
  bufferMinutes: number; // Abstand zu Terminen
  reviewBlocksPerDay: number; // Blöcke pro Tag in der Wiederholungsphase
  spacedReview: boolean;
  /** Klausurphase: so viele Tage vor der ersten Klausur beginnt sie (0 = aus) */
  examPhaseDays: number;
  /** Blöcke pro Tag in der Klausurphase (gilt, wenn größer als maxBlocksPerDay) */
  examPhaseMaxBlocksPerDay: number;
  /** Am Klausurtag nichts anderes einplanen */
  restOnExamDay: boolean;
  /** Ist der Stoff eines Fachs durch, freie Zeit vor dessen Klausur mit Altklausuren füllen (Tage vorher, 0 = aus) */
  practiceDays: number;
  /**
   * Stoff gleichmäßig bis eine Woche vor der Wiederholungsphase strecken (true) oder so früh wie möglich
   * lernen (false). Gleichmäßig passt besser zum laufenden Semester und lässt Luft für Verpasstes.
   */
  spread: boolean;
  /** Mittags 45 Minuten zwischen 11:30 und 14 Uhr freihalten (Mensa), wenn der Tag es hergibt */
  lunchBreak: boolean;
  /** Neuer Stoff ist so viele Tage vor der Klausur durch; danach nur noch Wiederholung und Altklausuren */
  learnDoneDays: number;
  /** In den letzten so vielen Tagen vor einer Klausur nur dieses Fach, sofern kein anderes im Rückstand ist (0 = aus) */
  focusDays: number;
  /** Faktor auf alle Zeitschätzungen der Themen (1,5 = 50 % mehr Zeit) */
  effortFactor: number;
  /**
   * Zeitregeln pro Fach (Schlüssel = Fach-ID): nur an bestimmten Tagen planen (only), bestimmte Tage
   * sperren (skip), oder Stoff nur wiederholen (reviewOnly: kennt man schon, braucht nur einen Teil der Zeit).
   */
  subjectRules: Record<string, SubjectRule>;
}

export interface DayRange {
  from: string; // JJJJ-MM-TT
  to: string;
}

/** Anteil der Zeitschätzung, wenn ein Fach nur wiederholt wird (Stoff schon einmal gelernt) */
export const REVIEW_ONLY_SHARE = 0.5;

export interface SubjectRule {
  only: DayRange[];
  skip: DayRange[];
  reviewOnly: boolean;
}

/** Fenster und Länge der Mittagspause (Minuten seit Mitternacht) */
export const LUNCH = { from: 11 * 60 + 30, to: 14 * 60, minutes: 45, preferred: 12 * 60 };

/** Bei gleichmäßiger Verteilung soll der Stoff so viele Tage vor der Wiederholungsphase durch sein. */
export const SPREAD_BUFFER_DAYS = 3;
/** Ab dieser Auslastung (Rest / freie Kapazität) wird nicht mehr gestreckt, sondern jede Lücke genutzt. */
const SPREAD_MAX_LOAD = 0.6;

export const DEFAULT_RULES: PlannerRules = {
  dayStart: "08:00",
  dayEnd: "21:00",
  weekendStart: "10:00",
  blockMinutes: 90,
  minBlockMinutes: 45,
  breakMinutes: 15,
  maxBlocksPerDay: 3,
  maxSameSubjectPerDay: 2,
  freeWeekdays: [0],
  bufferMinutes: 15,
  reviewBlocksPerDay: 2,
  spacedReview: true,
  examPhaseDays: 21,
  examPhaseMaxBlocksPerDay: 4,
  restOnExamDay: true,
  practiceDays: 14,
  spread: true,
  lunchBreak: true,
  learnDoneDays: 14,
  focusDays: 7,
  effortFactor: 1.5,
  subjectRules: {},
};

export interface PlannerExam {
  id: number;
  subjectId: number;
  label: string; // z. B. "WT"
  startsAt: Date;
  durationMin: number;
  reviewDays: number;
}

export interface PlannerTopic {
  id: number | null; // null = Pauschal-Aufwand ohne Themenliste
  subjectId: number;
  title: string;
  remainingMinutes: number;
  position: number;
  /** Rest aus einem teilweise erledigten Block: kommt in den nächsten Tagen zuerst dran */
  carryMinutes?: number;
}

export interface PlannerReview {
  topicId: number;
  subjectId: number;
  title: string;
  notBefore: Date;
  minutes: number;
}

export interface PlannerInput {
  now: Date;
  rules: PlannerRules;
  exams: PlannerExam[];
  topics: PlannerTopic[];
  reviews?: PlannerReview[];
  /** Belegte Zeiten: Kalendertermine, erledigte oder fixierte Lernblöcke. */
  busy: Interval[];
  /** Freie Tage (JJJJ-MM-TT): krank, Familie, Umzug. Dort plant Orbit nichts. */
  daysOff?: string[];
  /** Zusätzliche Lerntage (JJJJ-MM-TT), an denen trotz freiem Wochentag geplant wird, etwa ein Sonntag vor der Klausur */
  extraDays?: string[];
  /** Lernblöcke, die schon feststehen (heute erledigt, laufend), zählen bei den Tagesgrenzen mit */
  taken?: { subjectId: number; start: Date }[];
  /** Bisheriger Plan (offene, nicht angeheftete Blöcke): Fächer bleiben möglichst auf ihrem Platz */
  previous?: { start: Date; subjectId: number; kind: string; sheetId?: number | null }[];
  /** Projektfächer (PSE): Arbeitsblöcke nach Wochenziel bis zum letzten Meilenstein */
  projects?: PlannerProject[];
  /** Offene Übungsblätter mit Abgabe: Arbeitsblöcke rechtzeitig davor */
  sheets?: PlannerSheet[];
}

export interface PlannerSheet {
  id: number;
  subjectId: number;
  /** Fachkürzel für den Titel, z. B. "ALG" */
  code: string;
  /** „Blatt 7“ */
  label: string;
  /** Abgabe; bei ganztägigen Abgaben der Tag (Mitternacht) */
  due: Date;
  allDay: boolean;
  /** Noch nötige Arbeit in Minuten (Schätzung abzüglich Erledigtem) */
  minutes: number;
  /** Schon angefangen („in Arbeit“): dann ohne Vorlauf planen */
  started: boolean;
}

/** So viele Tage vor der Abgabe erscheint ein Blatt im Plan (Blätter kommen meist eine Woche vorher raus) */
export const SHEET_LEAD_DAYS = 7;
/** Bei Abgaben mit Uhrzeit endet die Arbeit so viele Minuten vorher */
export const SHEET_SUBMIT_BUFFER_MIN = 30;

/** Bis wann Arbeit am Blatt möglich ist (hart) und bis wann sie gern fertig wäre (am Vortag). */
export function sheetDeadlines(s: Pick<PlannerSheet, "due" | "allDay">): { hard: Date; soft: Date } {
  const day = startOfDay(s.due);
  return { hard: s.allDay ? addDays(day, 1) : addMinutes(s.due, -SHEET_SUBMIT_BUFFER_MIN), soft: day };
}

export interface PlannerProject {
  subjectId: number;
  label: string;
  /** Wochenziel für Arbeitsblöcke in Minuten */
  weeklyMinutes: number;
  /** In dieser Woche schon erfasste Projektzeit (Timer, abgehakte Blöcke) */
  doneThisWeekMinutes: number;
  /** Meilensteine mit Datum, noch offen */
  milestones: { title: string; due: Date }[];
}

/** Vor einem Meilenstein (Präsentation) so viele Tage mehr Projektzeit */
export const PROJECT_PUSH_DAYS = 7;
/** In der Klausurphase nur dieser Anteil des Wochenziels, damit die Klausuren vorgehen */
export const PROJECT_EXAM_PHASE_SHARE = 0.5;

export type BlockKind = "learn" | "review" | "exam_prep" | "project" | "sheet";

export interface BlockPart {
  topicId: number | null;
  minutes: number;
}

export interface PlannedBlock {
  subjectId: number;
  topicId: number | null;
  kind: BlockKind;
  title: string;
  start: Date;
  end: Date;
  /** Bei Übungsblatt-Blöcken: welches Blatt */
  sheetId?: number;
  /** Bei Blöcken über mehrere Themen: wie viele Minuten auf welches Thema entfallen */
  parts?: BlockPart[];
}

export interface ExamReport {
  examId: number;
  subjectId: number;
  label: string;
  neededMinutes: number;
  plannedMinutes: number;
  prepMinutes: number;
  status: "ok" | "knapp" | "rueckstand";
  learnDeadline: string; // YYYY-MM-DD, bis dahin soll der Stoff durch sein
}

export interface PlanResult {
  blocks: PlannedBlock[];
  exams: ExamReport[];
  unplaced: { topicId: number | null; subjectId: number; title: string; minutes: number; sheetId?: number }[];
  capacityMinutes: number;
}

interface Slot {
  start: Date;
  end: Date;
  day: string;
}

function roundUpTo(d: Date, minutes: number): Date {
  const ms = minutes * MINUTE;
  return new Date(Math.ceil(d.getTime() / ms) * ms);
}

function minutesOf(i: Interval): number {
  return Math.round((i.end.getTime() - i.start.getTime()) / MINUTE);
}

/** Zerlegt freie Zeit in Lernfenster. */
/**
 * Mittagspause in den freien Zeiten eines Tages, zwischen 11:30 und 14 Uhr. Gewählt wird die Lage, bei der
 * die meisten vollen Lernblöcke übrig bleiben (eine Pause genau um 12 kann ein 90-Minuten-Fenster sonst in
 * zwei zu kurze Stücke teilen), bei Gleichstand möglichst nah an 12 Uhr. Liegt der ganze Mittag in
 * Vorlesungen, gibt es keine (dann ist ohnehin kein Block da).
 */
function findLunch(day: Date, free: Interval[], rules: Pick<PlannerRules, "blockMinutes" | "minBlockMinutes" | "breakMinutes">): Interval | null {
  let best: { iv: Interval; full: number; total: number; dist: number } | null = null;
  for (let m = LUNCH.from; m + LUNCH.minutes <= LUNCH.to; m += 15) {
    const iv = { start: atMinutes(day, m), end: atMinutes(day, m + LUNCH.minutes) };
    if (!free.some((f) => f.start <= iv.start && f.end >= iv.end)) continue;
    const { full, total } = slotYield(free.flatMap((f) => subtractIntervals(f, [iv])), rules);
    const dist = Math.abs(m - LUNCH.preferred);
    if (!best || full > best.full || (full === best.full && (total > best.total || (total === best.total && dist < best.dist)))) best = { iv, full, total, dist };
  }
  return best?.iv ?? null;
}

/** Wie viele volle Blöcke und Minuten die freien Zeiten ergeben, zerlegt wie in buildSlots. */
function slotYield(free: Interval[], rules: Pick<PlannerRules, "blockMinutes" | "minBlockMinutes" | "breakMinutes">) {
  let full = 0;
  let total = 0;
  for (const f of free) {
    let cursor = f.start;
    while (minutesOf({ start: cursor, end: f.end }) >= rules.minBlockMinutes) {
      const len = Math.min(rules.blockMinutes, minutesOf({ start: cursor, end: f.end }));
      total += len;
      if (len >= rules.blockMinutes) full++;
      cursor = addMinutes(cursor, len + rules.breakMinutes);
    }
  }
  return { full, total };
}

export function buildSlots(input: PlannerInput, until: Date): Slot[] {
  const { rules, now } = input;
  const startMin = parseHm(rules.dayStart);
  const endMin = parseHm(rules.dayEnd);
  const weekendMin = parseHm(rules.weekendStart ?? rules.dayStart);
  const busy: Interval[] = input.busy.map((b) => ({
    start: addMinutes(b.start, -rules.bufferMinutes),
    end: addMinutes(b.end, rules.bufferMinutes),
  }));
  for (const e of input.exams) {
    // Klausurtag frei (Standard) oder zumindest rund um die Klausur nichts
    if (rules.restOnExamDay) busy.push({ start: startOfDay(e.startsAt), end: addDays(startOfDay(e.startsAt), 1) });
    else busy.push({ start: addMinutes(e.startsAt, -90), end: addMinutes(e.startsAt, e.durationMin + 60) });
  }
  const merged = mergeIntervals(busy);
  const slots: Slot[] = [];
  const earliest = roundUpTo(now, 15);
  for (let day = startOfDay(now); day < until; day = addDays(day, 1)) {
    if (rules.freeWeekdays.includes(day.getDay()) && !input.extraDays?.includes(ymd(day))) continue;
    if (input.daysOff?.includes(ymd(day))) continue;
    const weekend = day.getDay() === 0 || day.getDay() === 6;
    let winStart = atMinutes(day, weekend ? Math.max(startMin, weekendMin) : startMin);
    const winEnd = atMinutes(day, endMin);
    if (winEnd <= earliest) continue;
    if (winStart < earliest) winStart = earliest;
    let free = subtractIntervals({ start: winStart, end: winEnd > until ? until : winEnd }, merged);
    if (rules.lunchBreak) {
      const lunch = findLunch(day, free, rules);
      if (lunch) free = free.flatMap((f) => subtractIntervals(f, [lunch]));
    }
    const daySlots: Slot[] = [];
    for (const f of free) {
      let cursor = f.start;
      while (minutesOf({ start: cursor, end: f.end }) >= rules.minBlockMinutes) {
        const end = new Date(Math.min(addMinutes(cursor, rules.blockMinutes).getTime(), f.end.getTime()));
        daySlots.push({ start: cursor, end, day: ymd(day) });
        cursor = addMinutes(end, rules.breakMinutes);
      }
    }
    slots.push(...daySlots);
  }
  return slots;
}

interface WorkItem {
  topicId: number | null;
  subjectId: number;
  title: string;
  minutes: number;
  /** so viele Minuten davon sind Rest eines angefangenen Blocks */
  carry: number;
}

/** So viel dringender ist ein Fach, solange es Rest aus einem angefangenen Block hat */
export const CARRY_BOOST = 0.6;

/** Erstellt den Plan. */
export function planStudy(input: PlannerInput): PlanResult {
  const { rules } = input;
  const exams = [...input.exams].filter((e) => e.startsAt > input.now).sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const sheetsIn = (input.sheets ?? []).filter((s) => s.minutes > 10 && sheetDeadlines(s).hard > input.now);
  if (exams.length === 0 && sheetsIn.length === 0) return { blocks: [], exams: [], unplaced: [], capacityMinutes: 0 };

  const lastExamMs = exams.length ? exams[exams.length - 1].startsAt.getTime() : 0;
  // Projektarbeit kann über die letzte Klausur hinausgehen (PSE-Abschlusspräsentation Ende März)
  const lastMilestone = Math.max(0, ...(input.projects ?? []).flatMap((p) => p.milestones.map((m) => startOfDay(m.due).getTime())));
  // Übungsblätter können nach der letzten Klausur fällig sein (oder es gibt gar keine Klausur mehr)
  const lastSheet = Math.max(0, ...sheetsIn.map((s) => sheetDeadlines(s).hard.getTime()));
  const slots = buildSlots(input, new Date(Math.max(lastExamMs, lastMilestone, lastSheet)));
  const capacityMinutes = slots.reduce((s, x) => s + minutesOf(x), 0);

  // Pro Fach: nächste Klausur, Lern-Deadline (Beginn der Wiederholungsphase) und Arbeitsvorrat
  const examBySubject = new Map<number, PlannerExam>();
  for (const e of exams) if (!examBySubject.has(e.subjectId)) examBySubject.set(e.subjectId, e);
  const learnDeadline = new Map<number, Date>();
  const prepDays = new Map<string, number[]>(); // Tag → Fächer in Wiederholungsphase
  for (const [sid, e] of examBySubject) {
    const examDay = startOfDay(e.startsAt);
    const deadline = addDays(examDay, -Math.max(0, e.reviewDays, rules.learnDoneDays ?? 0));
    learnDeadline.set(sid, deadline);
    for (let d = deadline; d < examDay; d = addDays(d, 1)) {
      const k = ymd(d);
      prepDays.set(k, [...(prepDays.get(k) ?? []), sid]);
    }
    // Klausurtag selbst: vor der Klausur noch ein kurzer Wiederholungsblock möglich, nicht eingeplant
  }

  // Fokuswoche: in den letzten focusDays vor einer Klausur gehört der Tag diesem Fach.
  // Liegen zwei Fokuswochen übereinander, gewinnt die frühere Klausur. Klausuren am selben Tag
  // (z. B. TI = Rechnerorganisation + Digitaltechnik) teilen sich die Fokuswoche.
  const focusOf = new Map<string, Set<number>>();
  const focusExamDay = new Map<string, string>();
  if ((rules.focusDays ?? 0) > 0) {
    for (const e of [...exams].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())) {
      const examDay = startOfDay(e.startsAt);
      for (let d = addDays(examDay, -rules.focusDays); d < examDay; d = addDays(d, 1)) {
        const k = ymd(d);
        if (!focusOf.has(k)) {
          focusOf.set(k, new Set([e.subjectId]));
          focusExamDay.set(k, ymd(examDay));
        } else if (focusExamDay.get(k) === ymd(examDay)) focusOf.get(k)!.add(e.subjectId);
      }
    }
  }
  /** Tag ist Fokustag eines anderen Fachs */
  const focusedElsewhere = (sid: number, day: string) => focusOf.has(day) && !focusOf.get(day)!.has(sid);
  /** Darf das Fach an diesem Tag geplant werden (Zeitregeln pro Fach) */
  const allowed = (sid: number, day: string) => {
    const r = rules.subjectRules?.[String(sid)];
    if (!r) return true;
    const inRange = (list: DayRange[]) => list.some((x) => day >= x.from && day <= x.to);
    if ((r.skip ?? []).length && inRange(r.skip)) return false;
    if ((r.only ?? []).length && !inRange(r.only)) return false;
    return true;
  };
  const reviewOnly = (sid: number) => Boolean(rules.subjectRules?.[String(sid)]?.reviewOnly);

  const queues = new Map<number, WorkItem[]>();
  // Reste bis 10 Minuten gelten als erledigt (Schätzungen sind nie so genau)
  // „Nur wiederholen“: die Themen bleiben im Plan, die kürzere Zeit rechnet buildPlannerInput schon ein
  // Angefangene Themen (Rest eines teilweise erledigten Blocks) zuerst, sonst in der Reihenfolge der Themenliste
  const sortedTopics = [...input.topics]
    .filter((t) => t.remainingMinutes > 10 && examBySubject.has(t.subjectId))
    .sort((a, b) => Number((b.carryMinutes ?? 0) > 0) - Number((a.carryMinutes ?? 0) > 0) || a.position - b.position);
  const carryLeft = new Map<number, number>();
  for (const t of sortedTopics) {
    const q = queues.get(t.subjectId) ?? [];
    const carry = Math.min(t.remainingMinutes, t.carryMinutes ?? 0);
    q.push({ topicId: t.id, subjectId: t.subjectId, title: t.title, minutes: t.remainingMinutes, carry });
    queues.set(t.subjectId, q);
    if (carry > 0) carryLeft.set(t.subjectId, (carryLeft.get(t.subjectId) ?? 0) + carry);
  }
  const needed = new Map<number, number>();
  for (const [sid, q] of queues)
    needed.set(
      sid,
      q.reduce((s, w) => s + w.minutes, 0),
    );

  // Wiederholungen nur für Fächer, deren Klausur noch kommt (nach der Klausur wäre das verschenkte Zeit)
  const reviews = rules.spacedReview
    ? [...(input.reviews ?? [])].filter((r) => examBySubject.has(r.subjectId)).sort((a, b) => a.notBefore.getTime() - b.notBefore.getTime())
    : [];

  // Klausurphase: ab examPhaseDays vor der ersten Klausur sind mehr Blöcke pro Tag erlaubt
  const phaseStart = rules.examPhaseDays > 0 && exams.length > 0 ? ymd(addDays(startOfDay(exams[0].startsAt), -rules.examPhaseDays)) : null;
  const inPhase = (day: string) => phaseStart !== null && day >= phaseStart;
  const dayCap = (day: string) => (inPhase(day) ? Math.max(rules.maxBlocksPerDay, rules.examPhaseMaxBlocksPerDay) : rules.maxBlocksPerDay);
  const sameCap = (day: string) => (inPhase(day) ? Math.max(rules.maxSameSubjectPerDay, Math.ceil(dayCap(day) / 2)) : rules.maxSameSubjectPerDay);

  // Restkapazität eines Fachs bis zu seiner Deadline. Zählt pro Tag nur, was die Tagesregeln
  // diesem Fach noch erlauben, sonst wirkt ein Fach mit knapper Deadline zu entspannt.
  const remainingCapacity = (sid: number, fromIdx: number): number => {
    const dl = learnDeadline.get(sid)!;
    const byDay = new Map<string, number>();
    for (let i = fromIdx; i < queueSlots.length; i++) {
      const s = queueSlots[i];
      if (s.end > dl) break;
      if (focusedElsewhere(sid, s.day) || !allowed(sid, s.day)) continue;
      byDay.set(s.day, (byDay.get(s.day) ?? 0) + minutesOf(s));
    }
    let sum = 0;
    for (const [day, minutes] of byDay) {
      const info = perDay.get(day);
      // Wiederholungsblöcke anderer Fächer an diesem Tag gehen vor
      const prepOthers = (prepDays.get(day) ?? []).filter((x) => x !== sid).length * rules.reviewBlocksPerDay;
      const blocksLeft = Math.max(0, Math.min(dayCap(day) - (info?.total ?? 0) - prepOthers, sameCap(day) - (info?.bySubject.get(sid) ?? 0)));
      sum += Math.min(minutes, blocksLeft * rules.blockMinutes);
    }
    return sum;
  };

  const blocks: PlannedBlock[] = [];
  const planned = new Map<number, number>();
  const prepPlanned = new Map<number, number>();
  const perDay = new Map<string, { total: number; bySubject: Map<number, number>; prep: Map<number, number>; practice: Map<number, number>; last?: number }>();
  const dayInfo = (day: string) => {
    let d = perDay.get(day);
    if (!d) {
      d = { total: 0, bySubject: new Map(), prep: new Map(), practice: new Map() };
      perDay.set(day, d);
    }
    return d;
  };

  for (const t of input.taken ?? []) {
    const d = dayInfo(ymd(t.start));
    d.total++;
    d.bySubject.set(t.subjectId, (d.bySubject.get(t.subjectId) ?? 0) + 1);
  }

  const queueSlots: Slot[] = [...slots];
  // Stabil bleiben: Welches Fach stand im alten Plan zu dieser Startzeit? Dann bleibt es dort, solange es
  // nicht zu weit vorarbeitet und kein anderes Fach dringender ist. Sonst springt der Plan jede Nacht herum.
  const previousAt = new Map<number, number>();
  for (const p of input.previous ?? []) if (p.kind === "learn") previousAt.set(p.start.getTime(), p.subjectId);
  const previousSheetAt = new Map<number, number>();
  for (const p of input.previous ?? []) if (p.kind === "sheet" && p.sheetId) previousSheetAt.set(p.start.getTime(), p.sheetId);

  // Gleichmäßig verteilen: pro Fach die Lerntage bis zum Ziel (eine Woche vor der Wiederholungsphase).
  // Ein Fach bekommt erst wieder einen Block, wenn sein Soll bis heute die Mitte des nächsten Blocks erreicht.
  const paceIndex = new Map<number, Map<string, number>>();
  if (rules.spread) {
    const firstDay = slots[0]?.day;
    for (const sid of queues.keys()) {
      const dl = learnDeadline.get(sid)!;
      let goal = addDays(dl, -SPREAD_BUFFER_DAYS);
      if (!firstDay || ymd(goal) <= firstDay) goal = dl;
      const days = [...new Set(slots.filter((x) => x.end <= goal && !focusedElsewhere(sid, x.day) && allowed(sid, x.day)).map((x) => x.day))];
      paceIndex.set(sid, new Map(days.map((d, i) => [d, (i + 1) / days.length])));
    }
  }
  const paceTarget = (sid: number, day: string) => {
    const idx = paceIndex.get(sid);
    if (!idx || idx.size === 0) return Infinity;
    const share = idx.get(day) ?? (day > [...idx.keys()].pop()! ? 1 : 0);
    return (needed.get(sid) ?? 0) * share;
  };
  // Projektfächer: Wochenziel gleichmäßig über die Woche, vor Präsentationen mehr, in der Klausurphase weniger,
  // nicht in Fokuswochen (außer kurz vor einem Meilenstein) und nicht nach dem letzten Meilenstein.
  const projects = input.projects ?? [];
  const projPlanned = new Map<string, number>();
  const weekKey = (day: string) => {
    const d = new Date(`${day}T12:00:00`);
    return ymd(addDays(d, -((d.getDay() + 6) % 7)));
  };
  const projectCandidate = (day: string, info: { bySubject: Map<number, number> }) => {
    let best: { subjectId: number; title: string; urgency: number; key: string } | null = null;
    for (const p of projects) {
      const upcoming = p.milestones.filter((m) => ymd(m.due) >= day).sort((a, b) => a.due.getTime() - b.due.getTime());
      if (!upcoming.length) continue;
      const next = upcoming[0];
      const daysTo = Math.round((startOfDay(next.due).getTime() - new Date(`${day}T00:00:00`).getTime()) / 86_400_000);
      if (daysTo <= 0) continue; // am Präsentationstag selbst nichts
      const push = daysTo <= PROJECT_PUSH_DAYS;
      if (focusOf.has(day) && !push) continue;
      if (!allowed(p.subjectId, day)) continue;
      const today = info.bySubject.get(p.subjectId) ?? 0;
      if (today >= (push ? 2 : 1)) continue;
      const weekly = p.weeklyMinutes * (push ? 1.5 : 1) * (inPhase(day) && !push ? PROJECT_EXAM_PHASE_SHARE : 1);
      const key = `${p.subjectId}:${weekKey(day)}`;
      const thisWeek = weekKey(day) === weekKey(ymd(input.now));
      const done = (projPlanned.get(key) ?? 0) + (thisWeek ? p.doneThisWeekMinutes : 0);
      const dayIdx = (new Date(`${day}T12:00:00`).getDay() + 6) % 7;
      const soFar = (weekly * (dayIdx + 1)) / 7;
      const deficit = soFar - done;
      if (deficit < rules.minBlockMinutes / 2) continue;
      const urgency = 0.3 + deficit / Math.max(60, weekly);
      const title = push ? `${p.label}: ${next.title} vorbereiten` : `${p.label}: Projektarbeit`;
      if (!best || urgency > best.urgency) best = { subjectId: p.subjectId, title, urgency, key };
    }
    return best;
  };

  // Übungsblätter: Abgabe ist hart. Ab SHEET_LEAD_DAYS vor der Abgabe (oder sofort, wenn schon angefangen)
  // gleichmäßig bis zum Vortag verteilen, danach nur noch Reste. Sonst wie Projektarbeit: der Block konkurriert
  // mit dem Lernstoff nach Dringlichkeit (Rest / Zeit bis zur Abgabe).
  const sheetRest = new Map(sheetsIn.map((s) => [s.id, s.minutes]));
  const sheetPlanned = new Map<number, number>();
  const sheetPace = new Map<number, Map<string, number>>();
  const sheetWindowStart = (s: PlannerSheet) => (s.started ? startOfDay(input.now) : addDays(sheetDeadlines(s).soft, -SHEET_LEAD_DAYS));
  for (const s of sheetsIn) {
    const { soft } = sheetDeadlines(s);
    const from = sheetWindowStart(s);
    const days = [...new Set(slots.filter((x) => x.start >= from && x.end <= soft && allowed(s.subjectId, x.day)).map((x) => x.day))];
    sheetPace.set(s.id, new Map(days.map((d, i) => [d, (i + 1) / days.length])));
  }
  const sheetCandidate = (slot: Slot, info: { bySubject: Map<number, number>; last?: number }, idx: number) => {
    let best: { sheet: PlannerSheet; urgency: number } | null = null;
    for (const s of sheetsIn) {
      const rest = sheetRest.get(s.id) ?? 0;
      if (rest <= 10 || !allowed(s.subjectId, slot.day)) continue;
      const { hard, soft } = sheetDeadlines(s);
      if (slot.end > hard || slot.start < sheetWindowStart(s)) continue;
      // Zeit, die bis zur Abgabe noch bleibt (alle späteren Fenster, ohne Tagesregeln)
      let cap = 0;
      for (let j = idx; j < queueSlots.length && queueSlots[j].end <= hard; j++) if (allowed(s.subjectId, queueSlots[j].day)) cap += minutesOf(queueSlots[j]);
      const load = rest / Math.max(1, cap);
      if (focusedElsewhere(s.subjectId, slot.day) && load <= SPREAD_MAX_LOAD) continue;
      const sticky = previousSheetAt.get(slot.start.getTime()) === s.id;
      const idxDays = sheetPace.get(s.id);
      // Gleichmäßig: nicht vorarbeiten, solange es nicht knapp wird. Am Abgabetag selbst (nach dem Vortag) gilt kein Soll mehr.
      if (rules.spread && slot.start < soft && idxDays && idxDays.size > 0 && load <= SPREAD_MAX_LOAD) {
        const share = idxDays.get(slot.day) ?? 0;
        const ahead = (sheetPlanned.get(s.id) ?? 0) - s.minutes * share;
        if (ahead >= (sticky ? rules.blockMinutes : 0)) continue;
      }
      let urgency = 0.5 + load + (sticky ? 0.15 : 0);
      const today = info.bySubject.get(s.subjectId) ?? 0;
      if (today >= sameCap(slot.day) && load <= 1) continue;
      if (info.last === s.subjectId) urgency -= 0.05;
      if (!best || urgency > best.urgency || (urgency === best.urgency && sheetDeadlines(s).hard < sheetDeadlines(best.sheet).hard)) best = { sheet: s, urgency };
    }
    return best;
  };

  // Kapazität vor dem Verteilen, für die Ampel in den Berichten
  const initialCapacity = new Map<number, number>();
  for (const sid of examBySubject.keys()) initialCapacity.set(sid, remainingCapacity(sid, 0));

  for (let i = 0; i < queueSlots.length; i++) {
    const slot = queueSlots[i];
    const info = dayInfo(slot.day);
    if (info.total >= dayCap(slot.day)) continue;
    const slotMin = minutesOf(slot);

    const place = (b: Omit<PlannedBlock, "start" | "end">, minutes: number) => {
      const minLen = b.kind === "review" ? 30 : rules.minBlockMinutes;
      const length = Math.min(slotMin, Math.max(minLen, Math.ceil(minutes / 15) * 15));
      const end = addMinutes(slot.start, length);
      blocks.push({ ...b, start: slot.start, end });
      info.total++;
      info.bySubject.set(b.subjectId, (info.bySubject.get(b.subjectId) ?? 0) + 1);
      info.last = b.subjectId;
      // Rest des Fensters wieder verfügbar machen
      const restStart = addMinutes(end, rules.breakMinutes);
      if (minutesOf({ start: restStart, end: slot.end }) >= rules.minBlockMinutes) {
        queueSlots.splice(i + 1, 0, { start: restStart, end: slot.end, day: slot.day });
      }
      return length;
    };

    // 1) Wiederholungsphase vor einer Klausur hat Vorrang
    // In der Fokuswoche nur das Fokusfach, dafür so viele Blöcke, wie der Tag hergibt
    const focus = focusOf.get(slot.day);
    // Wird ein anderes Fach sonst nicht mehr fertig, bekommt das Fokusfach nur die üblichen Wiederholungsblöcke
    const othersBehind = () =>
      [...queues.entries()].some(([sid, q]) => !focus?.has(sid) && q.length > 0 && slot.end <= learnDeadline.get(sid)! && q.reduce((x, w) => x + w.minutes, 0) / Math.max(1, remainingCapacity(sid, i)) > 1);
    const prepCap = (sid: number) => (focus?.has(sid) && !othersBehind() ? Math.max(rules.reviewBlocksPerDay, dayCap(slot.day)) : rules.reviewBlocksPerDay);
    const prepSubjects = (prepDays.get(slot.day) ?? []).filter((sid) => !focusedElsewhere(sid, slot.day) && allowed(sid, slot.day) && (info.prep.get(sid) ?? 0) < prepCap(sid));
    if (prepSubjects.length > 0) {
      // Frühere Klausur zuerst; bei gleicher Zeit abwechselnd (wer weniger Wiederholung hat, ist dran)
      prepSubjects.sort(
        (a, b) =>
          examBySubject.get(a)!.startsAt.getTime() - examBySubject.get(b)!.startsAt.getTime() || (prepPlanned.get(a) ?? 0) - (prepPlanned.get(b) ?? 0),
      );
      const sid = prepSubjects[0];
      const e = examBySubject.get(sid)!;
      const len = place({ subjectId: sid, topicId: null, kind: "exam_prep", title: `${e.label}: Wiederholung und Altklausuren` }, slotMin);
      info.prep.set(sid, (info.prep.get(sid) ?? 0) + 1);
      prepPlanned.set(sid, (prepPlanned.get(sid) ?? 0) + len);
      continue;
    }

    // 2) Fällige Kurzwiederholungen (Spaced Repetition), höchstens eine pro Fenster
    const dueReviewIdx = reviews.findIndex((r) => r.notBefore <= slot.start && learnDeadline.get(r.subjectId)! >= slot.end && !focusedElsewhere(r.subjectId, slot.day) && allowed(r.subjectId, slot.day));
    if (dueReviewIdx >= 0) {
      const r = reviews.splice(dueReviewIdx, 1)[0];
      const e = examBySubject.get(r.subjectId);
      place({ subjectId: r.subjectId, topicId: r.topicId, kind: "review", title: `${e?.label ?? ""} Wiederholen: ${r.title}`.trim() }, r.minutes);
      continue;
    }

    // 4) Stoff eines Fachs durch: freie Zeit in den letzten Wochen vor seiner Klausur mit Altklausuren füllen
    const tryPractice = () => {
      const practice = [...examBySubject.values()]
        .filter((e) => {
          const sid = e.subjectId;
          if ((queues.get(sid)?.length ?? 0) > 0 || rules.practiceDays <= 0 || focusedElsewhere(sid, slot.day) || !allowed(sid, slot.day)) return false;
          if (slot.end > learnDeadline.get(sid)! || slot.start < addDays(startOfDay(e.startsAt), -rules.practiceDays)) return false;
          // für die nächste Klausur bis zu reviewBlocksPerDay am Tag, für spätere höchstens einer
          const next = exams.find((x) => x.startsAt > slot.start);
          const cap = next?.subjectId === sid ? Math.max(1, rules.reviewBlocksPerDay) : 1;
          return (info.practice.get(sid) ?? 0) < cap;
        })
        .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
      if (!practice) return;
      const len = place({ subjectId: practice.subjectId, topicId: null, kind: "exam_prep", title: `${practice.label}: Altklausur rechnen` }, rules.blockMinutes);
      info.practice.set(practice.subjectId, (info.practice.get(practice.subjectId) ?? 0) + 1);
      prepPlanned.set(practice.subjectId, (prepPlanned.get(practice.subjectId) ?? 0) + len);
    };

    // 3) Lernstoff nach Dringlichkeit, Projektarbeit (PSE) nach Wochenziel
    const projPick = projectCandidate(slot.day, info);
    const sheetPick = sheetCandidate(slot, info, i);
    // Projektarbeit oder Übungsblatt: was dringender ist
    const proj = projPick && (!sheetPick || projPick.urgency >= sheetPick.urgency) ? projPick : null;
    const sheet = !proj ? sheetPick : null;
    const extra = proj ?? sheet;
    const placeExtra = () => {
      if (sheet) {
        const s = sheet.sheet;
        const rest = sheetRest.get(s.id) ?? 0;
        const len = place({ subjectId: s.subjectId, topicId: null, kind: "sheet", sheetId: s.id, title: `${s.code}: ${s.label} bearbeiten` }, Math.min(rest, rules.blockMinutes));
        sheetRest.set(s.id, rest - len);
        sheetPlanned.set(s.id, (sheetPlanned.get(s.id) ?? 0) + len);
        return;
      }
      const p = proj!;
      const len = place({ subjectId: p.subjectId, topicId: null, kind: "project", title: p.title }, rules.blockMinutes);
      projPlanned.set(p.key, (projPlanned.get(p.key) ?? 0) + len);
    };
    const candidates = [...queues.entries()].filter(([sid, q]) => q.length > 0 && slot.end <= learnDeadline.get(sid)! && allowed(sid, slot.day));
    if (candidates.length === 0) {
      if (extra) placeExtra();
      else tryPractice();
      continue;
    }
    const scored = candidates.flatMap(([sid, q]) => {
      const rest = q.reduce((s, w) => s + w.minutes, 0);
      const cap = Math.max(1, remainingCapacity(sid, i));
      let urgency = rest / cap;
      // Fokuswoche eines anderen Fachs: nur, wenn dieses Fach sonst nicht mehr fertig wird
      if (focusedElsewhere(sid, slot.day) && urgency <= 1) return [];
      // Gestreckt: vorgearbeitet genug, solange das Fach nicht knapp wird. Am ersten Plantag ist jedes Fach
      // dran (Soll > 0), damit häufiges Neuplanen nach verpassten Blöcken nichts immer weiter nach hinten schiebt.
      const sticky = previousAt.get(slot.start.getTime()) === sid;
      const carrying = (carryLeft.get(sid) ?? 0) > 10;
      const ahead = (planned.get(sid) ?? 0) - paceTarget(sid, slot.day);
      if (rules.spread && !carrying && urgency <= SPREAD_MAX_LOAD && ahead >= (sticky ? rules.blockMinutes : 0)) return [];
      if (sticky) urgency += 0.15;
      // Rest eines angefangenen Blocks gleich in den nächsten Tagen fertig machen
      if (carrying) urgency += CARRY_BOOST;
      const today = info.bySubject.get(sid) ?? 0;
      // Abwechslung, außer ein Fach liegt in der Klausurphase im Rückstand: dann geht es vor
      if (today >= sameCap(slot.day) && !(inPhase(slot.day) && urgency > 1)) urgency -= 10;
      if (info.last === sid) urgency -= 0.05;
      return [{ sid, urgency }];
    });
    if (scored.length === 0) {
      // Alle Fächer liegen im Soll: Lücke bleibt für Projektarbeit, Übungsblätter oder Altklausuren eines fertigen Fachs
      if (extra) placeExtra();
      else tryPractice();
      continue;
    }
    scored.sort((a, b) => b.urgency - a.urgency || examBySubject.get(a.sid)!.startsAt.getTime() - examBySubject.get(b.sid)!.startsAt.getTime());
    const chosen = scored[0];
    if (extra && extra.urgency > chosen.urgency) {
      placeExtra();
      continue;
    }
    if (chosen.urgency < -5 && scored.every((s) => s.urgency < -5)) continue; // alle Fächer heute schon ausgereizt
    const q = queues.get(chosen.sid)!;
    const e = examBySubject.get(chosen.sid)!;
    // Blöcke voll nutzen und angrenzende Themen zusammenfassen (90 min = 60 min Thema A + 30 min Thema B).
    // Bleibt vom Fach nur wenig mehr als ein Block übrig, lieber zwei gleich lange Blöcke als Block plus Stummel.
    const total = q.reduce((s, w) => s + w.minutes, 0);
    let target = Math.ceil(total / 15) * 15;
    if (total > slotMin && total < slotMin + rules.minBlockMinutes) target = Math.ceil(total / 2 / 15) * 15;
    const len = Math.min(slotMin, Math.max(rules.minBlockMinutes, target));
    const parts: (BlockPart & { title: string })[] = [];
    let left = len;
    let isRest = false;
    while (left >= 15 && q.length > 0) {
      const item = q[0];
      const take = Math.min(item.minutes, left);
      if (item.carry > 0) {
        const used = Math.min(item.carry, take);
        item.carry -= used;
        carryLeft.set(chosen.sid, Math.max(0, (carryLeft.get(chosen.sid) ?? 0) - used));
        if (parts.length === 0) isRest = true;
      }
      const last = parts[parts.length - 1];
      if (last && last.topicId === item.topicId) last.minutes += take;
      else parts.push({ topicId: item.topicId, minutes: take, title: item.title });
      item.minutes -= take;
      left -= take;
      if (item.minutes <= 10) q.shift();
    }
    const first = isRest ? `${parts[0].title} (Rest)` : parts[0].title;
    const title = parts.length === 1 ? first : parts.length === 2 ? `${first} + ${parts[1].title}` : `${first} + ${parts.length - 1} weitere`;
    place(
      {
        subjectId: chosen.sid,
        topicId: parts[0]?.topicId ?? null,
        kind: "learn",
        title: reviewOnly(chosen.sid) ? `${e.label} wiederholen: ${title}` : `${e.label}: ${title}`,
        ...(parts.length > 1 ? { parts: parts.map(({ topicId, minutes }) => ({ topicId, minutes })) } : {}),
      },
      len,
    );
    planned.set(chosen.sid, (planned.get(chosen.sid) ?? 0) + len);
  }

  const unplaced: PlanResult["unplaced"] = [];
  for (const q of queues.values()) for (const w of q) if (w.minutes > 10) unplaced.push({ topicId: w.topicId, subjectId: w.subjectId, title: w.title, minutes: w.minutes });
  for (const s of sheetsIn) {
    const rest = sheetRest.get(s.id) ?? 0;
    if (rest > 10) unplaced.push({ topicId: null, subjectId: s.subjectId, title: `${s.code}: ${s.label}`, minutes: rest, sheetId: s.id });
  }

  const reports: ExamReport[] = [...examBySubject.values()].map((e) => {
    const need = needed.get(e.subjectId) ?? 0;
    const got = planned.get(e.subjectId) ?? 0;
    const missing = unplaced.filter((u) => u.subjectId === e.subjectId && !u.sheetId).reduce((s, u) => s + u.minutes, 0);
    let status: ExamReport["status"] = "ok";
    if (missing > 0) status = "rueckstand";
    else if (need > 0) {
      const cap = initialCapacity.get(e.subjectId) ?? 0;
      if (cap > 0 && need / cap > 0.6) status = "knapp";
    }
    return {
      examId: e.id,
      subjectId: e.subjectId,
      label: e.label,
      neededMinutes: need,
      plannedMinutes: got,
      prepMinutes: prepPlanned.get(e.subjectId) ?? 0,
      status,
      learnDeadline: ymd(learnDeadline.get(e.subjectId)!),
    };
  });

  blocks.sort((a, b) => a.start.getTime() - b.start.getTime());
  return { blocks, exams: reports, unplaced, capacityMinutes };
}

/** Termine für Kurzwiederholungen nach dem Abhaken eines Themas: +3, +7, +14 Tage. */
export function spacedReviewDates(doneAt: Date): Date[] {
  return [3, 7, 14].map((d) => {
    const r = addDays(startOfDay(doneAt), d);
    r.setHours(8, 0, 0, 0);
    return r;
  });
}
