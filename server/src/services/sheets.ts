// Übungsblätter und Übungsscheine: Punkte pro Blatt, Ziel pro Fach (Punkteziel oder Prozent),
// „wie viel brauche ich noch pro Blatt?“ und Abgaben im Kalender. Optional mit einer Notion-Datenbank
// verknüpft (z. B. Aufgaben mit Typ „Übungsblatt“, Erreicht, Maximal, Deadline und einer Schein-Datenbank).

import type { Db } from "../db.js";
import { addDays, ymd } from "../lib/time.js";
import { listSubjects, type Subject } from "./subjects.js";
import {
  dateToOrbit,
  findSubjectProp,
  getSource,
  listSources,
  notion,
  notionConfigured,
  optionForSubject,
  queryAll,
  readDate,
  readNames,
  readTitle,
  rt,
  selectValue,
  subjectFor,
  tasksMapping,
  type PropInfo,
  type SourceInfo,
} from "./notion.js";
import { getSubject } from "./subjects.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export type SheetStatus = "open" | "working" | "submitted" | "graded" | "skipped";
export const SHEET_STATUSES: SheetStatus[] = ["open", "working", "submitted", "graded", "skipped"];

export interface Sheet {
  id: number;
  subject_id: number | null;
  number: number | null;
  title: string;
  due_at: string | null;
  due_all_day: number;
  points: number | null;
  max_points: number | null;
  status: SheetStatus;
  notion_id: string | null;
  notion_url: string | null;
  notion_edited_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SheetGoal {
  subject_id: number;
  target_points: number | null;
  target_pct: number | null;
  expected_sheets: number | null;
  notion_id: string | null;
  updated_at: string;
}

export interface SheetInput {
  subject_id?: number | null;
  number?: number | null;
  title?: string | null;
  due_at?: string | null;
  due_all_day?: boolean;
  points?: number | null;
  max_points?: number | null;
  status?: SheetStatus;
}

/** Nummer aus „TGI - Übungsblatt 7“, „Blatt 07“, „Übung 3“ */
export function sheetNumber(title: string): number | null {
  const m = title.match(/(?:blatt|zettel|sheet|übung|uebung|nr\.?|#)\s*0*(\d{1,2})\b/i) ?? title.match(/\b0*(\d{1,2})\s*$/);
  return m ? Number(m[1]) : null;
}

export function listSheets(db: Db, subjectId?: number): Sheet[] {
  return subjectId
    ? db.all<Sheet>("SELECT * FROM sheets WHERE subject_id = ? ORDER BY due_at IS NULL, due_at, number, id", subjectId)
    : db.all<Sheet>("SELECT * FROM sheets ORDER BY due_at IS NULL, due_at, number, id");
}

export function getSheet(db: Db, id: number): Sheet | undefined {
  return db.get<Sheet>("SELECT * FROM sheets WHERE id = ?", id);
}

/** Punkte eingetragen heißt bewertet, sofern nichts anderes gesagt ist */
function impliedStatus(input: SheetInput, cur?: Sheet): SheetStatus | undefined {
  if (input.status) return input.status;
  if (input.points != null && (!cur || cur.status !== "graded")) return "graded";
  return undefined;
}

export function createSheet(db: Db, input: SheetInput, now = new Date()): Sheet {
  const number = input.number ?? (input.title ? sheetNumber(input.title) : null);
  const title = input.title?.trim() || (number ? `Blatt ${number}` : "Übungsblatt");
  const id = db.run(
    "INSERT INTO sheets (subject_id, number, title, due_at, due_all_day, points, max_points, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    input.subject_id ?? null,
    number,
    title.slice(0, 120),
    input.due_at ?? null,
    input.due_all_day ? 1 : 0,
    input.points ?? null,
    input.max_points ?? null,
    impliedStatus(input) ?? "open",
    now.toISOString(),
    now.toISOString(),
  ).lastInsertRowid;
  return getSheet(db, Number(id))!;
}

export function updateSheet(db: Db, id: number, patch: SheetInput, now = new Date()): Sheet | undefined {
  const cur = getSheet(db, id);
  if (!cur) return undefined;
  const status = impliedStatus(patch, cur);
  const next = {
    subject_id: patch.subject_id !== undefined ? patch.subject_id : cur.subject_id,
    number: patch.number !== undefined ? patch.number : cur.number,
    title: patch.title?.trim() ? patch.title.trim().slice(0, 120) : cur.title,
    due_at: patch.due_at !== undefined ? patch.due_at : cur.due_at,
    due_all_day: patch.due_all_day !== undefined ? (patch.due_all_day ? 1 : 0) : cur.due_all_day,
    points: patch.points !== undefined ? patch.points : cur.points,
    max_points: patch.max_points !== undefined ? patch.max_points : cur.max_points,
    status: status ?? cur.status,
  };
  db.run(
    "UPDATE sheets SET subject_id = ?, number = ?, title = ?, due_at = ?, due_all_day = ?, points = ?, max_points = ?, status = ?, updated_at = ? WHERE id = ?",
    next.subject_id,
    next.number,
    next.title,
    next.due_at,
    next.due_all_day,
    next.points,
    next.max_points,
    next.status,
    now.toISOString(),
    id,
  );
  return getSheet(db, id);
}

/** Gelöscht; ein verknüpftes Notion-Blatt wird beim Abgleich nicht wieder geholt */
export function deleteSheet(db: Db, id: number): boolean {
  const cur = getSheet(db, id);
  if (!cur) return false;
  if (cur.notion_id) db.run("INSERT OR IGNORE INTO notion_ignored(page_id, at) VALUES(?, ?)", cur.notion_id, new Date().toISOString());
  return db.run("DELETE FROM sheets WHERE id = ?", id).changes > 0;
}

/** Mehrere Blätter auf einmal: z. B. 12 Blätter, jede Woche Mittwoch 12:00 ab dem 22.10. */
export function createSeries(
  db: Db,
  s: { subject_id: number; first_due: string; count: number; interval_days?: number; max_points?: number | null; start_number?: number; all_day?: boolean },
  now = new Date(),
): Sheet[] {
  const first = new Date(s.first_due);
  const step = s.interval_days ?? 7;
  const start = s.start_number ?? 1;
  const out: Sheet[] = [];
  db.tx(() => {
    for (let i = 0; i < Math.min(30, s.count); i++) {
      const n = start + i;
      if (db.get("SELECT 1 FROM sheets WHERE subject_id = ? AND number = ?", s.subject_id, n)) continue;
      out.push(createSheet(db, { subject_id: s.subject_id, number: n, title: `Blatt ${n}`, due_at: addDays(first, i * step).toISOString(), due_all_day: s.all_day, max_points: s.max_points ?? null }, now));
    }
  });
  return out;
}

export function getGoal(db: Db, subjectId: number): SheetGoal | undefined {
  return db.get<SheetGoal>("SELECT * FROM sheet_goals WHERE subject_id = ?", subjectId);
}

export function setGoal(db: Db, subjectId: number, patch: { target_points?: number | null; target_pct?: number | null; expected_sheets?: number | null; notion_id?: string | null }, now = new Date()): SheetGoal {
  const cur = getGoal(db, subjectId);
  const next = {
    target_points: patch.target_points !== undefined ? patch.target_points : (cur?.target_points ?? null),
    target_pct: patch.target_pct !== undefined ? patch.target_pct : (cur?.target_pct ?? null),
    expected_sheets: patch.expected_sheets !== undefined ? patch.expected_sheets : (cur?.expected_sheets ?? null),
    notion_id: patch.notion_id !== undefined ? patch.notion_id : (cur?.notion_id ?? null),
  };
  db.run(
    "INSERT INTO sheet_goals (subject_id, target_points, target_pct, expected_sheets, notion_id, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(subject_id) DO UPDATE SET target_points = excluded.target_points, target_pct = excluded.target_pct, expected_sheets = excluded.expected_sheets, notion_id = excluded.notion_id, updated_at = excluded.updated_at",
    subjectId,
    next.target_points,
    next.target_pct,
    next.expected_sheets,
    next.notion_id,
    now.toISOString(),
  );
  return getGoal(db, subjectId)!;
}

/* ------------------------------------------------------------ Überblick pro Fach */

export interface SheetSummary {
  subjectId: number;
  code: string;
  name: string;
  color: string;
  sheets: number;
  graded: number;
  /** Blätter ohne Punkte, die noch kommen (bekannte plus erwartete) */
  open: number;
  collected: number;
  /** maximal mögliche Punkte der bewerteten Blätter */
  possibleSoFar: number;
  /** Quote bisher (0–1) */
  rate: number | null;
  /** Punkte pro Blatt im Schnitt (Maximal) */
  avgMax: number | null;
  totalPossible: number | null;
  target: number | null;
  targetPct: number | null;
  expected: number | null;
  needed: number | null;
  perSheet: number | null;
  perSheetPct: number | null;
  state: "safe" | "ok" | "tight" | "lost" | "unknown";
  next: { id: number; title: string; due_at: string } | null;
  notionGoal: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function summarize(db: Db, now = new Date()): SheetSummary[] {
  const sheets = listSheets(db);
  const ids = new Set(sheets.map((s) => s.subject_id).filter((x): x is number => x != null));
  for (const g of db.all<{ subject_id: number }>("SELECT subject_id FROM sheet_goals")) ids.add(g.subject_id);
  const subjects = listSubjects(db, true).filter((s) => ids.has(s.id));
  return subjects.map((sub) => summarizeSubject(sub, sheets.filter((s) => s.subject_id === sub.id), getGoal(db, sub.id), now));
}

export function summarizeSubject(sub: Pick<Subject, "id" | "code" | "name" | "color">, list: Sheet[], goal: SheetGoal | undefined, now = new Date()): SheetSummary {
  const graded = list.filter((s) => s.points != null);
  const skipped = list.filter((s) => s.points == null && s.status === "skipped");
  const pending = list.filter((s) => s.points == null && s.status !== "skipped");
  const collected = graded.reduce((a, s) => a + (s.points ?? 0), 0);
  const possibleSoFar = [...graded, ...skipped].reduce((a, s) => a + (s.max_points ?? 0), 0);
  const withMax = list.filter((s) => s.max_points != null && s.max_points > 0);
  const avgMax = withMax.length ? withMax.reduce((a, s) => a + s.max_points!, 0) / withMax.length : null;
  const expected = goal?.expected_sheets ?? null;
  const future = expected != null ? Math.max(0, expected - list.length) : 0;
  const totalPossible = avgMax != null ? withMax.reduce((a, s) => a + s.max_points!, 0) + (list.length - withMax.length + future) * avgMax : null;
  const target = goal?.target_points ?? (goal?.target_pct != null && totalPossible != null ? (goal.target_pct / 100) * totalPossible : null);
  const open = pending.length + future;
  const remainingPossible = avgMax != null ? pending.reduce((a, s) => a + (s.max_points ?? avgMax), 0) + future * avgMax : null;
  const needed = target != null ? Math.max(0, target - collected) : null;
  const perSheet = needed != null && open > 0 ? needed / open : null;
  const perSheetPct = perSheet != null && avgMax ? perSheet / avgMax : null;
  let state: SheetSummary["state"] = "unknown";
  if (needed != null) {
    if (needed <= 0) state = "safe";
    else if (remainingPossible != null && needed > remainingPossible + 1e-9) state = "lost";
    else if (open === 0) state = "lost";
    else if (perSheetPct != null && perSheetPct > 0.75) state = "tight";
    else state = "ok";
  }
  const next = pending.filter((s) => s.due_at && new Date(s.due_at) >= startOfToday(now)).sort((a, b) => a.due_at!.localeCompare(b.due_at!))[0];
  return {
    subjectId: sub.id,
    code: sub.code,
    name: sub.name,
    color: sub.color,
    sheets: list.length,
    graded: graded.length,
    open,
    collected: round1(collected),
    possibleSoFar: round1(possibleSoFar),
    rate: possibleSoFar > 0 ? collected / possibleSoFar : null,
    avgMax: avgMax != null ? round1(avgMax) : null,
    totalPossible: totalPossible != null ? round1(totalPossible) : null,
    target: target != null ? round1(target) : null,
    targetPct: goal?.target_pct ?? null,
    expected,
    needed: needed != null ? round1(needed) : null,
    perSheet: perSheet != null ? round1(perSheet) : null,
    perSheetPct,
    state,
    next: next ? { id: next.id, title: next.title, due_at: next.due_at! } : null,
    notionGoal: Boolean(goal?.notion_id),
  };
}

function startOfToday(now: Date) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d;
}

/* ------------------------------------------------------------ Notion */

export interface SheetsMapping {
  sourceId: string;
  sourceName: string;
  title: string;
  typeProp: string;
  typeType: string;
  typeValue: string;
  subject: string | null;
  due: string | null;
  points: string | null;
  max: string | null;
  status: string | null;
  statusType: string | null;
  statusOptions: Partial<Record<SheetStatus, string>>;
  relation: string | null;
  goals: { sourceId: string; sourceName: string; title: string; target: string | null } | null;
  /** In Orbit angelegte Blätter auch in Notion anlegen */
  pushNew: boolean;
  props: PropInfo[];
}

export function sheetsMapping(db: Db): SheetsMapping | null {
  return db.getSetting<SheetsMapping | null>("notion.sheets", null);
}

const SHEET_OPTION = /übungsblatt|uebungsblatt|übungszettel|übungsserie|exercise sheet|^blatt$|^übung$/i;

const STATUS_PATTERNS: [SheetStatus, RegExp][] = [
  ["open", /nicht begonnen|not started|offen|to.?do|neu/i],
  ["working", /bearbeitung|in arbeit|progress|dabei|angefangen/i],
  ["submitted", /abgegeben|submitted|eingereicht/i],
  ["graded", /bewertet|korrigiert|graded|zurück/i],
  ["skipped", /wasted|verpasst|ausgelassen|nicht abgegeben|skip|verfallen/i],
];

/** Notion-Status → Orbit; „Erledigt“ heißt bewertet, wenn Punkte da sind, sonst abgegeben */
export function statusFromNotion(name: string | null | undefined, hasPoints: boolean): SheetStatus {
  if (!name) return hasPoints ? "graded" : "open";
  for (const [s, re] of STATUS_PATTERNS) if (re.test(name)) return s;
  if (/erledigt|done|fertig|complete/i.test(name)) return hasPoints ? "graded" : "submitted";
  return hasPoints ? "graded" : "open";
}

function statusOptionsFor(options: string[]): Partial<Record<SheetStatus, string>> {
  const out: Partial<Record<SheetStatus, string>> = {};
  for (const [s, re] of STATUS_PATTERNS) {
    const hit = options.find((o) => re.test(o));
    if (hit) out[s] = hit;
  }
  const done = options.find((o) => /erledigt|done|fertig|complete/i.test(o));
  if (done) {
    out.graded ??= done;
    out.submitted ??= done;
  }
  return out;
}

export function suggestSheetsMapping(src: SourceInfo, subjects: Subject[]): Omit<SheetsMapping, "goals"> | null {
  const typeProp = src.properties.find((p) => ["select", "multi_select", "status"].includes(p.type) && (p.options ?? []).some((o) => SHEET_OPTION.test(o.trim())));
  if (!typeProp) return null;
  const typeValue = typeProp.options!.find((o) => SHEET_OPTION.test(o.trim()))!;
  const numbers = src.properties.filter((p) => p.type === "number");
  const max = numbers.find((p) => /maximal|^max|möglich|moeglich|gesamt|von|total|erreichbar/i.test(p.name)) ?? null;
  const points = numbers.find((p) => p !== max && /erreicht|punkte|points|score|bekommen/i.test(p.name)) ?? null;
  const dates = src.properties.filter((p) => p.type === "date");
  const due = dates.find((p) => /deadline|abgabe|fällig|faellig|due|frist|bis/i.test(p.name)) ?? dates[0] ?? null;
  const statusProp = src.properties.find((p) => p.type === "status") ?? src.properties.find((p) => p.type === "select" && /status|stand/i.test(p.name) && p !== typeProp) ?? null;
  const relation = src.properties.find((p) => p.type === "relation" && /schein|zulassung|bonus|fortschritt/i.test(p.name)) ?? null;
  const subject = findSubjectProp({ ...src, properties: src.properties.filter((p) => p !== typeProp) }, new Set(subjects.map((s) => s.code.toUpperCase())));
  return {
    sourceId: src.id,
    sourceName: src.title,
    title: src.properties.find((p) => p.type === "title")?.name ?? "Name",
    typeProp: typeProp.name,
    typeType: typeProp.type,
    typeValue,
    subject: subject?.name ?? null,
    due: due?.name ?? null,
    points: points?.name ?? null,
    max: max?.name ?? null,
    status: statusProp?.name ?? null,
    statusType: statusProp?.type ?? null,
    statusOptions: statusOptionsFor(statusProp?.options ?? []),
    relation: relation?.name ?? null,
    pushNew: true,
    props: src.properties,
  };
}

/** Ziel-Datenbank des Scheins: Titel = Fach, Zahl wie „Punkteziel“ */
function goalsMappingFor(src: SourceInfo): SheetsMapping["goals"] {
  const numbers = src.properties.filter((p) => p.type === "number");
  const target = numbers.find((p) => /ziel|benötigt|benoetigt|nötig|bestehen|required|mindest/i.test(p.name)) ?? null;
  return { sourceId: src.id, sourceName: src.title, title: src.properties.find((p) => p.type === "title")?.name ?? "Name", target: target?.name ?? null };
}

/** Sucht die Datenbank mit Übungsblättern (zuerst die Aufgaben-Datenbank aus den Notion-Einstellungen) */
export async function detectSheetsMapping(db: Db): Promise<SheetsMapping | null> {
  if (!notionConfigured()) return null;
  const subjects = listSubjects(db);
  const tasks = tasksMapping(db);
  const candidates: SourceInfo[] = [];
  if (tasks) {
    try {
      candidates.push(await getSource(tasks.sourceId));
    } catch {
      // Aufgaben-Datenbank nicht mehr erreichbar: weiter mit der Suche
    }
  }
  for (const s of await listSources()) if (!candidates.some((c) => c.id === s.id)) candidates.push(s);
  for (const src of candidates) {
    const m = suggestSheetsMapping(src, subjects);
    if (!m) continue;
    let goals: SheetsMapping["goals"] = null;
    const rel = m.relation ? src.properties.find((p) => p.name === m.relation) : null;
    if (rel?.target) {
      try {
        goals = goalsMappingFor(await getSource(rel.target));
      } catch {
        // Orbit hat keinen Zugriff auf die Schein-Datenbank: Ziele bleiben in Orbit
      }
    }
    return { ...m, goals };
  }
  return null;
}

function readNumber(p: Json): number | null {
  if (!p) return null;
  if (p.type === "number") return typeof p.number === "number" ? p.number : null;
  if (p.type === "formula" && typeof p.formula?.number === "number") return p.formula.number;
  if (p.type === "rollup" && typeof p.rollup?.number === "number") return p.rollup.number;
  return null;
}

export interface SheetsSyncResult {
  imported: number;
  updated: number;
  removed: number;
  goals: number;
}

export async function syncSheets(db: Db, now = new Date()): Promise<SheetsSyncResult | null> {
  const m = sheetsMapping(db);
  if (!m || !notionConfigured()) return null;
  const filter =
    m.typeType === "multi_select"
      ? { property: m.typeProp, multi_select: { contains: m.typeValue } }
      : m.typeType === "status"
        ? { property: m.typeProp, status: { equals: m.typeValue } }
        : { property: m.typeProp, select: { equals: m.typeValue } };
  const { results, complete } = await queryAll(m.sourceId, { filter }, 1000);
  const ignored = new Set(db.all<{ page_id: string }>("SELECT page_id FROM notion_ignored").map((r) => r.page_id));
  const relationSubject = new Map<string, number>();
  const seen = new Set<string>();
  const res: SheetsSyncResult = { imported: 0, updated: 0, removed: 0, goals: 0 };
  db.tx(() => {
    for (const p of results) {
      if (p.in_trash || p.archived || ignored.has(p.id)) continue;
      seen.add(p.id);
      const props = p.properties ?? {};
      const title = readTitle(p, m.title);
      const subject = m.subject ? subjectFor(db, readNames(props[m.subject])) : subjectFor(db, [title.split(/[\s:–-]/)[0]]);
      const due = dateToOrbit(m.due ? readDate(props[m.due]) : null);
      const points = m.points ? readNumber(props[m.points]) : null;
      const max = m.max ? readNumber(props[m.max]) : null;
      const status = statusFromNotion(m.status ? readNames(props[m.status])[0] : null, points != null);
      const edited: string = p.last_edited_time ?? now.toISOString();
      if (m.relation && subject) for (const r of props[m.relation]?.relation ?? []) relationSubject.set(r.id, subject);
      const cur = db.get<Sheet>("SELECT * FROM sheets WHERE notion_id = ?", p.id);
      const fields = { subject_id: subject ?? cur?.subject_id ?? null, number: sheetNumber(title), title, due_at: due.due_at, due_all_day: due.all_day, points, max_points: max, status };
      if (!cur) {
        const s = createSheet(db, fields, now);
        db.run("UPDATE sheets SET notion_id = ?, notion_url = ?, notion_edited_at = ? WHERE id = ?", p.id, p.url ?? null, edited, s.id);
        res.imported++;
        continue;
      }
      if (cur.notion_edited_at && edited <= cur.notion_edited_at) continue;
      updateSheet(db, cur.id, fields, now);
      db.run("UPDATE sheets SET notion_url = ?, notion_edited_at = ? WHERE id = ?", p.url ?? cur.notion_url, edited, cur.id);
      res.updated++;
    }
    // Titel ohne Nummer (z. B. immer „WT-Übungsblatt“): Hat kein Blatt des Fachs eine Nummer, nach Abgabe durchzählen
    const unnumbered = db.all<{ subject_id: number }>(
      "SELECT subject_id FROM sheets WHERE notion_id IS NOT NULL AND subject_id IS NOT NULL GROUP BY subject_id HAVING COUNT(number) = 0",
    );
    for (const { subject_id } of unnumbered) {
      const list = db.all<{ id: number }>("SELECT id FROM sheets WHERE subject_id = ? ORDER BY due_at IS NULL, due_at, created_at, id", subject_id);
      if (db.get("SELECT 1 FROM sheets WHERE subject_id = ? AND notion_id IS NULL", subject_id)) continue;
      list.forEach((x, i) => db.run("UPDATE sheets SET number = ? WHERE id = ?", i + 1, x.id));
    }
    // In Notion gelöscht oder kein Übungsblatt mehr: auch in Orbit weg (nur wenn die Liste vollständig ist)
    if (complete) {
      for (const s of db.all<{ id: number; notion_id: string }>("SELECT id, notion_id FROM sheets WHERE notion_id IS NOT NULL")) {
        if (!seen.has(s.notion_id) && !ignored.has(s.notion_id)) {
          db.run("DELETE FROM sheets WHERE id = ?", s.id);
          res.removed++;
        }
      }
    }
  });
  if (m.goals) {
    try {
      const { results: goals } = await queryAll(m.goals.sourceId, {}, 200);
      for (const g of goals) {
        if (g.in_trash || g.archived) continue;
        const subject = relationSubject.get(g.id) ?? subjectFor(db, [readTitle(g, m.goals.title)]);
        if (!subject) continue;
        const target = m.goals.target ? readNumber(g.properties?.[m.goals.target]) : null;
        setGoal(db, subject, { notion_id: g.id, ...(target != null ? { target_points: target } : {}) }, now);
        res.goals++;
      }
    } catch (e) {
      db.setSetting("notion.sheetsGoalsError", { at: now.toISOString(), message: (e as Error).message });
    }
  }
  db.setSetting("notion.sheetsLastSync", { at: now.toISOString(), ...res });
  return res;
}

function sheetProps(db: Db, m: SheetsMapping, s: Sheet, opts: { create?: boolean } = {}): Json {
  const p: Json = {};
  if (opts.create) {
    p[m.title] = { title: rt(s.title) };
    p[m.typeProp] = selectValue(m.typeType, m.typeValue);
    const st = m.props.find((x) => x.name === m.subject)?.type;
    if (m.subject && st && ["select", "multi_select"].includes(st)) {
      const sub = s.subject_id ? getSubject(db, s.subject_id) : undefined;
      p[m.subject] = selectValue(st, sub ? optionForSubject(db, sub, m.props.find((x) => x.name === m.subject)?.options) : null);
    }
    const goal = s.subject_id ? getGoal(db, s.subject_id) : undefined;
    if (m.relation && goal?.notion_id) p[m.relation] = { relation: [{ id: goal.notion_id }] };
  }
  if (m.points) p[m.points] = { number: s.points };
  if (m.max) p[m.max] = { number: s.max_points };
  if (m.due) p[m.due] = { date: s.due_at ? { start: s.due_all_day ? ymd(new Date(s.due_at)) : s.due_at } : null };
  if (m.status && m.statusType) {
    const name = m.statusOptions[s.status];
    if (name) p[m.status] = selectValue(m.statusType, name);
  }
  return p;
}

/** Änderung nach Notion schreiben (verknüpfte Blätter) oder neu anlegen (wenn pushNew und create) */
export async function pushSheet(db: Db, id: number, opts: { create?: boolean } = {}): Promise<boolean> {
  const m = sheetsMapping(db);
  const s = getSheet(db, id);
  if (!m || !s || !notionConfigured()) return false;
  let page: Json;
  if (s.notion_id) page = await notion("PATCH", `/pages/${s.notion_id}`, { properties: sheetProps(db, m, s) });
  else if (opts.create && m.pushNew) page = await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: m.sourceId }, properties: sheetProps(db, m, s, { create: true }) });
  else return false;
  db.run("UPDATE sheets SET notion_id = ?, notion_url = ?, notion_edited_at = ? WHERE id = ?", page.id, page.url ?? s.notion_url, page.last_edited_time ?? new Date().toISOString(), id);
  return true;
}

export async function pushGoal(db: Db, subjectId: number): Promise<boolean> {
  const m = sheetsMapping(db);
  const g = getGoal(db, subjectId);
  if (!m?.goals?.target || !g?.notion_id || !notionConfigured()) return false;
  await notion("PATCH", `/pages/${g.notion_id}`, { properties: { [m.goals.target]: { number: g.target_points } } });
  return true;
}

/** Wie push…, aber ein Notion-Fehler bricht die Änderung in Orbit nicht ab */
export async function pushSafe(db: Db, fn: () => Promise<boolean>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (e) {
    const msg = (e as Error).message;
    db.setSetting("notion.lastError", { at: new Date().toISOString(), message: msg });
    return msg;
  }
}

/** Abgaben der nächsten Tage (für Heute und Briefing) */
export function dueSheets(db: Db, from: Date, days: number): Sheet[] {
  const to = addDays(from, days);
  return db.all<Sheet>(
    "SELECT * FROM sheets WHERE due_at IS NOT NULL AND due_at >= ? AND due_at < ? AND points IS NULL AND status IN ('open','working') ORDER BY due_at",
    startOfToday(from).toISOString(),
    to.toISOString(),
  );
}

