import { netErrorText } from "../lib/http.js";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { addDays, parseYmd, ymd } from "../lib/time.js";
import { getSubject, listSubjects, type Subject } from "./subjects.js";
import { matchSubject } from "./ilias.js";
import { createTask, getTask, updateTask, type Task } from "./tasks.js";

/** Bewusst festgelegt: ab 2026-03-11 liefert die Abfrage nur noch den Titel ohne filter_properties. */
export const NOTION_VERSION = "2025-09-03";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export class NotionError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function notionConfigured(): boolean {
  return Boolean(config.notion.token);
}

function germanError(status: number, code?: string, message?: string): string {
  switch (code) {
    case "unauthorized":
      return "Notion lehnt den Token ab. Prüfe NOTION_TOKEN in der .env auf dem Pi.";
    case "restricted_resource":
      return "Kein Zugriff. Teile die Seite oder Datenbank in Notion mit der Orbit-Integration (••• > Verbindungen).";
    case "object_not_found":
      return "In Notion nicht gefunden. Ist die Seite oder Datenbank mit der Orbit-Integration geteilt?";
    case "rate_limited":
      return "Notion bremst gerade, zu viele Anfragen. Bitte gleich nochmal versuchen.";
    case "validation_error":
      return `Notion: ${message ?? "ungültige Anfrage"}`;
    default:
      return `Notion-Fehler ${status}${message ? `: ${message}` : ""}`;
  }
}

export async function notion<T = Json>(method: string, path: string, body?: unknown, attempt = 0): Promise<T> {
  if (!config.notion.token) throw new NotionError(0, "Notion ist nicht verbunden: NOTION_TOKEN fehlt in der .env.");
  let res: Response;
  try {
    res = await fetch(`${config.notion.apiUrl}/v1${path}`, {
      method,
      headers: {
        authorization: `Bearer ${config.notion.token}`,
        "notion-version": NOTION_VERSION,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    if (attempt < 1) {
      await sleep(1000);
      return notion<T>(method, path, body, attempt + 1);
    }
    throw new NotionError(0, `Notion ist nicht erreichbar (${netErrorText(e)}).`);
  }
  if (res.status === 429 && attempt < 3) {
    const wait = Math.min(30, Number(res.headers.get("retry-after") ?? "1") || 1);
    await sleep(wait * 1000);
    return notion<T>(method, path, body, attempt + 1);
  }
  if (res.status >= 500 && attempt < 1) {
    await sleep(1500);
    return notion<T>(method, path, body, attempt + 1);
  }
  const text = await res.text();
  let json: Json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) throw new NotionError(res.status, germanError(res.status, json?.code, json?.message), json?.code);
  return json as T;
}

// ---------- Hilfsfunktionen ----------

export const plain = (rt: Json[] | undefined): string => (rt ?? []).map((r: Json) => r.plain_text ?? r.text?.content ?? "").join("");
const rt = (s: string) => (s ? [{ type: "text", text: { content: s.slice(0, 1900) } }] : []);

function dashed(hex: string): string {
  const h = hex.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Holt die Seiten-ID aus einem Notion-Link (oder nimmt eine ID direkt). */
export function parseNotionId(input: string): string | null {
  const s = input.trim();
  const uuid = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (uuid) return uuid[0].toLowerCase();
  const p = s.match(/[?&]p=([0-9a-f]{32})\b/i);
  if (p) return dashed(p[1]);
  const path = s.split(/[?#]/)[0].replace(/\/$/, "");
  const m = path.match(/([0-9a-f]{32})$/i);
  return m ? dashed(m[1]) : null;
}

export interface PropInfo {
  name: string;
  type: string;
  options?: string[];
  groups?: { name: string; options: string[] }[];
}

export interface SourceInfo {
  id: string;
  title: string;
  url?: string;
  properties: PropInfo[];
}

function propInfo(p: Json): PropInfo {
  const info: PropInfo = { name: p.name, type: p.type };
  const cfg = p[p.type];
  if (Array.isArray(cfg?.options)) info.options = cfg.options.map((o: Json) => o.name);
  if (p.type === "status" && Array.isArray(cfg?.groups)) {
    info.groups = cfg.groups.map((g: Json) => ({
      name: g.name,
      options: (cfg.options ?? []).filter((o: Json) => (g.option_ids ?? []).includes(o.id)).map((o: Json) => o.name),
    }));
  }
  return info;
}

function sourceInfo(ds: Json): SourceInfo {
  return {
    id: ds.id,
    title: plain(ds.title) || "(ohne Titel)",
    url: ds.url,
    properties: Object.values(ds.properties ?? {}).map(propInfo),
  };
}

export async function botInfo(): Promise<{ name: string; workspace: string | null }> {
  const me = await notion("GET", "/users/me");
  return { name: me.name ?? "Integration", workspace: me.bot?.workspace_name ?? null };
}

/** Alle Datenquellen (Datenbanken), die mit der Integration geteilt sind. */
export async function listSources(): Promise<SourceInfo[]> {
  const out: SourceInfo[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 5; i++) {
    const r = await notion("POST", "/search", { filter: { property: "object", value: "data_source" }, page_size: 100, start_cursor: cursor });
    out.push(...(r.results ?? []).filter((x: Json) => x.object === "data_source").map(sourceInfo));
    if (!r.has_more) break;
    cursor = r.next_cursor;
  }
  return out.sort((a, b) => a.title.localeCompare(b.title, "de"));
}

export async function getSource(id: string): Promise<SourceInfo> {
  return sourceInfo(await notion("GET", `/data_sources/${id}`));
}

export async function listTemplates(id: string): Promise<{ id: string; name: string; isDefault: boolean }[]> {
  try {
    const r = await notion("GET", `/data_sources/${id}/templates?page_size=100`);
    return (r.templates ?? []).map((t: Json) => ({ id: t.id, name: t.name || "(ohne Namen)", isDefault: Boolean(t.is_default) }));
  } catch {
    return [];
  }
}

async function queryAll(sourceId: string, body: { filter?: Json; sorts?: Json[] }, max = 1000): Promise<{ results: Json[]; complete: boolean }> {
  const results: Json[] = [];
  let cursor: string | undefined;
  while (results.length < max) {
    const r = await notion("POST", `/data_sources/${sourceId}/query`, { ...body, page_size: 100, start_cursor: cursor });
    results.push(...(r.results ?? []).filter((x: Json) => x.object === "page"));
    if (!r.has_more) return { results, complete: true };
    cursor = r.next_cursor;
  }
  return { results, complete: false };
}

function readTitle(page: Json, prop: string): string {
  const p = page.properties?.[prop];
  const t = p?.type === "title" ? plain(p.title) : Object.values(page.properties ?? {}).map((x: Json) => (x.type === "title" ? plain(x.title) : "")).join("");
  return t.trim() || "(ohne Titel)";
}

function readNames(p: Json): string[] {
  if (!p) return [];
  switch (p.type) {
    case "select":
      return p.select ? [p.select.name] : [];
    case "multi_select":
      return (p.multi_select ?? []).map((o: Json) => o.name);
    case "status":
      return p.status ? [p.status.name] : [];
    case "rich_text":
      return [plain(p.rich_text)].filter(Boolean);
    case "formula":
      return p.formula?.string ? [p.formula.string] : [];
    default:
      return [];
  }
}

function readDate(p: Json): { start: string; hasTime: boolean } | null {
  if (!p || p.type !== "date" || !p.date?.start) return null;
  return { start: p.date.start, hasTime: p.date.start.length > 10 };
}

/** Notion-Datum in Orbit-Form: ganztägig = lokale Mitternacht. */
function dateToOrbit(d: { start: string; hasTime: boolean } | null): { due_at: string | null; all_day: boolean } {
  if (!d) return { due_at: null, all_day: true };
  if (!d.hasTime) return { due_at: parseYmd(d.start.slice(0, 10)).toISOString(), all_day: true };
  const t = new Date(d.start);
  return isNaN(t.getTime()) ? { due_at: null, all_day: true } : { due_at: t.toISOString(), all_day: false };
}

function subjectFor(db: Db, names: string[]): number | null {
  const subjects = listSubjects(db);
  for (const n of names) {
    const exact = subjects.find((s) => s.code.toLowerCase() === n.trim().toLowerCase() || s.name.toLowerCase() === n.trim().toLowerCase());
    if (exact) return exact.id;
  }
  for (const n of names) {
    const id = matchSubject(db, n);
    if (id) return id;
  }
  return null;
}

/** Welche Auswahl-Option in Notion zu einem Fach passt (sonst das Kürzel, Notion legt die Option dann an). */
function optionForSubject(db: Db, s: Subject, options: string[] | undefined): string {
  for (const o of options ?? []) if (o.toLowerCase() === s.code.toLowerCase()) return o;
  for (const o of options ?? []) if (subjectFor(db, [o]) === s.id) return o;
  return s.code;
}

function selectValue(type: string | undefined, name: string | null): Json {
  if (type === "multi_select") return { multi_select: name ? [{ name }] : [] };
  if (type === "status") return { status: name ? { name } : null };
  if (type === "rich_text") return { rich_text: rt(name ?? "") };
  return { select: name ? { name } : null };
}

// ---------- Zuordnung (welche Eigenschaft ist was) ----------

export interface NotesMapping {
  sourceId: string;
  sourceName: string;
  title: string;
  subject: string | null;
  kind: string | null;
  date: string | null;
  /** Wert der Typ-Eigenschaft für neue Zusammenfassungen, z. B. "Zusammenfassung". */
  summaryKind: string | null;
  /** Notion-Vorlage für neue Zusammenfassungen; null = Orbit-Gliederung. */
  template: { id: string; name: string } | null;
  /** Feste Werte für weitere Auswahl-Eigenschaften, z. B. Bereich = Studium. */
  defaults: Record<string, string>;
  props: PropInfo[];
}

export interface TasksMapping {
  sourceId: string;
  sourceName: string;
  title: string;
  done: string;
  doneType: "checkbox" | "status";
  doneOptions: string[];
  doneOption: string | null;
  openOption: string | null;
  due: string | null;
  subject: string | null;
  /** In Orbit angelegte Aufgaben auch in Notion anlegen. */
  pushNew: boolean;
  props: PropInfo[];
}

const SELECTISH = ["select", "multi_select"];

function findSubjectProp(src: SourceInfo, codes: Set<string>): PropInfo | null {
  const cands = src.properties.filter((p) => SELECTISH.includes(p.type));
  return (
    cands.find((p) => /modul|fach|kurs|vorlesung|subject|course|lecture/i.test(p.name)) ??
    cands.find((p) => (p.options ?? []).some((o) => codes.has(o.toUpperCase()))) ??
    null
  );
}

export function suggestNotesMapping(src: SourceInfo, subjects: Subject[]): NotesMapping {
  const codes = new Set(subjects.map((s) => s.code.toUpperCase()));
  const title = src.properties.find((p) => p.type === "title")?.name ?? "Name";
  const subject = findSubjectProp(src, codes);
  const selects = src.properties.filter((p) => p.type === "select" && p.name !== subject?.name);
  const kind = selects.find((p) => /^(typ|type|art|kategorie|category)$/i.test(p.name)) ?? selects.find((p) => /typ|type|art\b/i.test(p.name)) ?? null;
  const dates = src.properties.filter((p) => p.type === "date");
  const date = dates.find((p) => /datum|date|tag|termin/i.test(p.name)) ?? dates[0] ?? null;
  const defaults: Record<string, string> = {};
  for (const p of selects) {
    if (p.name === kind?.name) continue;
    const o = (p.options ?? []).find((x) => /^(studium|uni|kit|study|university)$/i.test(x));
    if (o) defaults[p.name] = o;
  }
  return {
    sourceId: src.id,
    sourceName: src.title,
    title,
    subject: subject?.name ?? null,
    kind: kind?.name ?? null,
    date: date?.name ?? null,
    summaryKind: (kind?.options ?? []).find((o) => /zusammenfassung|summary|lernzettel/i.test(o)) ?? null,
    template: null,
    defaults,
    props: src.properties,
  };
}

function doneGroup(p: PropInfo): string[] {
  const groups = p.groups ?? [];
  const g = groups.find((x) => /complete|done|erledigt|abgeschlossen|fertig/i.test(x.name)) ?? groups[groups.length - 1];
  return g?.options ?? (p.options ?? []).filter((o) => /done|erledigt|fertig|abgeschlossen|complete/i.test(o));
}

export function suggestTasksMapping(src: SourceInfo, subjects: Subject[]): TasksMapping | null {
  const codes = new Set(subjects.map((s) => s.code.toUpperCase()));
  const title = src.properties.find((p) => p.type === "title")?.name ?? "Name";
  const checks = src.properties.filter((p) => p.type === "checkbox");
  const check = checks.find((p) => /erledigt|done|fertig|abgeschlossen|complete|check/i.test(p.name)) ?? checks[0];
  const status = src.properties.find((p) => p.type === "status");
  const dates = src.properties.filter((p) => p.type === "date");
  const due = dates.find((p) => /fällig|faellig|due|deadline|frist|abgabe|datum|date|bis/i.test(p.name)) ?? dates[0] ?? null;
  const subject = findSubjectProp(src, codes);
  if (!check && !status) return null;
  const base = { sourceId: src.id, sourceName: src.title, title, due: due?.name ?? null, subject: subject?.name ?? null, pushNew: false, props: src.properties };
  if (check) return { ...base, done: check.name, doneType: "checkbox", doneOptions: [], doneOption: null, openOption: null };
  const doneOptions = doneGroup(status!);
  const open = (status!.groups?.[0]?.options ?? status!.options ?? []).find((o) => !doneOptions.includes(o)) ?? null;
  return { ...base, done: status!.name, doneType: "status", doneOptions, doneOption: doneOptions[0] ?? null, openOption: open };
}

export function notesMapping(db: Db): NotesMapping | null {
  return db.getSetting<NotesMapping | null>("notion.notes", null);
}

export function tasksMapping(db: Db): TasksMapping | null {
  return db.getSetting<TasksMapping | null>("notion.tasks", null);
}

const propType = (m: { props: PropInfo[] }, name: string | null) => (name ? m.props.find((p) => p.name === name)?.type : undefined);
const propOptions = (m: { props: PropInfo[] }, name: string | null) => (name ? m.props.find((p) => p.name === name)?.options : undefined);

// ---------- Notizen ----------

export interface NotionNote {
  id: string;
  title: string;
  url: string;
  subject_id: number | null;
  kind: string | null;
  date: string | null;
  edited_at: string;
  created_at: string;
}

function upsertNote(db: Db, n: NotionNote) {
  db.run(
    `INSERT INTO notion_pages(id, title, url, subject_id, kind, date, edited_at, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, url = excluded.url, subject_id = excluded.subject_id, kind = excluded.kind, date = excluded.date, edited_at = excluded.edited_at`,
    n.id,
    n.title,
    n.url,
    n.subject_id,
    n.kind,
    n.date,
    n.edited_at,
    n.created_at,
  );
}

function noteFromPage(db: Db, m: NotesMapping, p: Json): NotionNote {
  return {
    id: p.id,
    title: readTitle(p, m.title),
    url: p.url ?? `https://www.notion.so/${String(p.id).replace(/-/g, "")}`,
    subject_id: m.subject ? subjectFor(db, readNames(p.properties?.[m.subject])) : null,
    kind: m.kind ? (readNames(p.properties?.[m.kind])[0] ?? null) : null,
    date: m.date ? (readDate(p.properties?.[m.date])?.start.slice(0, 10) ?? null) : null,
    edited_at: p.last_edited_time ?? new Date().toISOString(),
    created_at: p.created_time ?? new Date().toISOString(),
  };
}

/** Holt alle Seiten der Notizen-Datenbank in die lokale Tabelle. */
export async function syncNotes(db: Db): Promise<number> {
  const m = notesMapping(db);
  if (!m) return 0;
  const { results, complete } = await queryAll(m.sourceId, { sorts: [{ timestamp: "last_edited_time", direction: "descending" }] });
  const seen = new Set<string>();
  db.tx(() => {
    for (const p of results) {
      if (p.in_trash || p.archived) continue;
      seen.add(p.id);
      upsertNote(db, noteFromPage(db, m, p));
    }
    if (complete) {
      for (const r of db.all<{ id: string }>("SELECT id FROM notion_pages")) if (!seen.has(r.id)) db.run("DELETE FROM notion_pages WHERE id = ?", r.id);
    }
  });
  return seen.size;
}

export function listNotes(db: Db, opts: { subjectId?: number; limit?: number } = {}): NotionNote[] {
  const limit = Number(opts.limit ?? 200);
  if (opts.subjectId) return db.all<NotionNote>(`SELECT * FROM notion_pages WHERE subject_id = ? ORDER BY COALESCE(date, substr(edited_at, 1, 10)) DESC, title LIMIT ${limit}`, opts.subjectId);
  return db.all<NotionNote>(`SELECT * FROM notion_pages ORDER BY edited_at DESC LIMIT ${limit}`);
}

/** "03_Prozess-Scheduling" -> "Prozess-Scheduling", "Kapitel_01_Vom_Verstaendnis" -> "Vom Verstaendnis". */
export function cleanNoteTitle(t: string): string {
  const s = t
    .replace(/_+/g, " ")
    .replace(/^\s*(kapitel|kap\.?|vorlesung|vl|lecture|chapter|teil)?\s*\d+([.,]\d+)*\s*[-:.–)]?\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return s || t.trim();
}

/** Themenvorschläge aus den Notion-Notizen eines Fachs (Vorlesungen und Zusammenfassungen). */
export function notionTopicSuggestions(db: Db, subjectId: number): { title: string; url: string; source: "notion"; note: string }[] {
  const existing = new Set(db.all<{ title: string }>("SELECT title FROM topics WHERE subject_id = ?", subjectId).map((t) => t.title.toLowerCase()));
  const notes = db.all<NotionNote>("SELECT * FROM notion_pages WHERE subject_id = ? ORDER BY COALESCE(date, created_at), title", subjectId);
  const seen = new Set<string>();
  const out: { title: string; url: string; source: "notion"; note: string }[] = [];
  for (const n of notes) {
    if (n.kind && /meeting|übung|uebung|tutorium|exercise|sonstig/i.test(n.kind)) continue;
    const title = cleanNoteTitle(n.title);
    const key = title.toLowerCase();
    if (existing.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push({ title, url: n.url, source: "notion", note: n.title });
  }
  return out;
}

// ---------- Seite als Stoffliste lesen ----------

const OUTLINE_TYPES = ["heading_1", "heading_2", "heading_3", "bulleted_list_item", "numbered_list_item", "to_do", "toggle"];

async function blockChildren(id: string): Promise<Json[]> {
  const out: Json[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 10; i++) {
    const r = await notion("GET", `/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ""}`);
    out.push(...(r.results ?? []));
    if (!r.has_more) break;
    cursor = r.next_cursor;
  }
  return out;
}

export interface OutlineLine {
  text: string;
  depth: number;
  heading: boolean;
}

async function walk(id: string, depth: number, lines: OutlineLine[]) {
  for (const b of await blockChildren(id)) {
    if (lines.length >= 400) return;
    const text = plain(b[b.type]?.rich_text).replace(/\s+/g, " ").trim();
    if (OUTLINE_TYPES.includes(b.type) && text) lines.push({ text, depth, heading: b.type.startsWith("heading") });
    if (b.has_children && depth < 1 && OUTLINE_TYPES.includes(b.type)) await walk(b.id, depth + 1, lines);
  }
}

/** Liest eine Notion-Seite (Überschriften und Listenpunkte) oder eine Datenbank (Seitentitel). */
export async function pageOutline(link: string): Promise<{ title: string; lines: OutlineLine[] }> {
  const id = parseNotionId(link);
  if (!id) throw new NotionError(400, "Das sieht nicht nach einem Notion-Link aus. In Notion: ••• > Link kopieren.");
  let page: Json;
  try {
    page = await notion("GET", `/pages/${id}`);
  } catch (e) {
    if (!(e instanceof NotionError) || e.status !== 404) throw e;
    // vielleicht eine Datenbank: dann die Seitentitel als Themen
    const dbObj = await notion("GET", `/databases/${id}`);
    const ds = dbObj.data_sources?.[0]?.id;
    if (!ds) throw e;
    const { results } = await queryAll(ds, { sorts: [{ timestamp: "created_time", direction: "ascending" }] }, 300);
    return { title: plain(dbObj.title) || "Datenbank", lines: results.map((p) => ({ text: readTitle(p, ""), depth: 0, heading: false })) };
  }
  const lines: OutlineLine[] = [];
  await walk(id, 0, lines);
  return { title: readTitle(page, ""), lines };
}

// ---------- Zusammenfassung anlegen ----------

function summarySkeleton(source: string | null): Json[] {
  const blocks: Json[] = [];
  if (source) blocks.push({ object: "block", type: "callout", callout: { rich_text: rt(`Quelle: ${source}`), icon: { type: "emoji", emoji: "📄" } } });
  for (const [h, kind] of [
    ["Kernaussagen", "bulleted_list_item"],
    ["Definitionen und Sätze", "bulleted_list_item"],
    ["Beispiele", "paragraph"],
    ["Offene Fragen", "to_do"],
  ] as const) {
    blocks.push({ object: "block", type: "heading_2", heading_2: { rich_text: rt(h) } });
    blocks.push({ object: "block", type: kind, [kind]: kind === "to_do" ? { rich_text: [], checked: false } : { rich_text: [] } });
  }
  return blocks;
}

export async function createSummaryPage(
  db: Db,
  input: { title: string; subjectId: number | null; source?: string | null; iliasFileId?: number | null },
): Promise<{ id: string; url: string }> {
  const m = notesMapping(db);
  if (!m) throw new NotionError(400, "Wähle zuerst unter Mehr > Notion deine Notizen-Datenbank.");
  const props: Json = { [m.title]: { title: rt(input.title) } };
  const subject = input.subjectId ? getSubject(db, input.subjectId) : undefined;
  if (m.subject && subject) props[m.subject] = selectValue(propType(m, m.subject), optionForSubject(db, subject, propOptions(m, m.subject)));
  if (m.kind && m.summaryKind) props[m.kind] = selectValue(propType(m, m.kind), m.summaryKind);
  if (m.date) props[m.date] = { date: { start: ymd(new Date()) } };
  for (const [k, v] of Object.entries(m.defaults ?? {})) if (v && !props[k]) props[k] = selectValue(propType(m, k), v);
  const body: Json = { parent: { type: "data_source_id", data_source_id: m.sourceId }, properties: props };
  if (m.template) body.template = { type: "template_id", template_id: m.template.id };
  else body.children = summarySkeleton(input.source ?? null);
  const page = await notion("POST", "/pages", body);
  const note = noteFromPage(db, m, page);
  upsertNote(db, { ...note, title: note.title === "(ohne Titel)" ? input.title : note.title, subject_id: note.subject_id ?? input.subjectId ?? null });
  if (input.iliasFileId) db.run("UPDATE ilias_files SET notion_url = ? WHERE id = ?", note.url, input.iliasFileId);
  return { id: page.id, url: note.url };
}

// ---------- Aufgaben ----------

type NotionTask = Task & { notion_id: string | null; notion_edited_at: string | null };

function taskProps(db: Db, m: TasksMapping, t: Task): Json {
  const p: Json = { [m.title]: { title: rt(t.title) } };
  if (m.doneType === "checkbox") p[m.done] = { checkbox: Boolean(t.done_at) };
  else {
    const name = t.done_at ? m.doneOption : m.openOption;
    if (name) p[m.done] = { status: { name } };
  }
  if (m.due) p[m.due] = { date: t.due_at ? { start: t.all_day ? ymd(new Date(t.due_at)) : t.due_at } : null };
  const st = propType(m, m.subject);
  if (m.subject && st && SELECTISH.includes(st)) {
    const s = t.subject_id ? getSubject(db, t.subject_id) : undefined;
    p[m.subject] = selectValue(st, s ? optionForSubject(db, s, propOptions(m, m.subject)) : null);
  }
  return p;
}

/**
 * Überträgt eine Orbit-Aufgabe nach Notion. Verknüpfte Aufgaben werden aktualisiert,
 * neue nur, wenn "pushNew" an ist und create gesetzt ist.
 */
export async function pushTask(db: Db, taskId: number, opts: { create?: boolean } = {}): Promise<boolean> {
  const m = tasksMapping(db);
  if (!m || !notionConfigured()) return false;
  const t = getTask(db, taskId) as NotionTask | undefined;
  if (!t) return false;
  let page: Json;
  if (t.notion_id) page = await notion("PATCH", `/pages/${t.notion_id}`, { properties: taskProps(db, m, t) });
  else if (opts.create && m.pushNew) page = await notion("POST", "/pages", { parent: { type: "data_source_id", data_source_id: m.sourceId }, properties: taskProps(db, m, t) });
  else return false;
  db.run("UPDATE tasks SET notion_id = ?, notion_edited_at = ? WHERE id = ?", page.id, page.last_edited_time ?? new Date().toISOString(), t.id);
  return true;
}

/** Wie pushTask, aber Fehler landen nur im Status statt die Anfrage scheitern zu lassen. */
export async function pushTaskSafe(db: Db, taskId: number, opts: { create?: boolean } = {}): Promise<string | null> {
  try {
    await pushTask(db, taskId, opts);
    return null;
  } catch (e) {
    const msg = (e as Error).message;
    db.setSetting("notion.lastError", { at: new Date().toISOString(), message: msg });
    return msg;
  }
}

/** In Orbit gelöscht: in Notion bleibt die Seite, sie wird aber nicht wieder importiert. */
export function forgetTask(db: Db, task: Task) {
  const nid = (task as NotionTask).notion_id;
  if (nid) db.run("INSERT OR IGNORE INTO notion_ignored(page_id, at) VALUES(?, ?)", nid, new Date().toISOString());
}

export async function syncTasks(db: Db, now = new Date()): Promise<{ imported: number; updated: number; completed: number } | null> {
  const m = tasksMapping(db);
  if (!m) return null;
  const since = addDays(now, -14).toISOString();
  let notDone: Json | null = null;
  if (m.doneType === "checkbox") notDone = { property: m.done, checkbox: { equals: false } };
  else if (m.doneOptions.length) notDone = { and: m.doneOptions.map((o) => ({ property: m.done, status: { does_not_equal: o } })) };
  const filter = notDone ? { or: [notDone, { timestamp: "last_edited_time", last_edited_time: { on_or_after: since } }] } : undefined;
  const { results } = await queryAll(m.sourceId, { filter }, 1000);
  const ignored = new Set(db.all<{ page_id: string }>("SELECT page_id FROM notion_ignored").map((r) => r.page_id));
  let imported = 0;
  let updated = 0;
  let completed = 0;
  db.tx(() => {
    for (const p of results) {
      if (p.in_trash || p.archived || ignored.has(p.id)) continue;
      const doneProp = p.properties?.[m.done];
      const done = doneProp?.type === "checkbox" ? Boolean(doneProp.checkbox) : doneProp?.type === "status" ? Boolean(doneProp.status && m.doneOptions.includes(doneProp.status.name)) : false;
      const title = readTitle(p, m.title);
      const due = dateToOrbit(m.due ? readDate(p.properties?.[m.due]) : null);
      const subject = m.subject ? subjectFor(db, readNames(p.properties?.[m.subject])) : null;
      const edited: string = p.last_edited_time ?? now.toISOString();
      const cur = db.get<NotionTask>("SELECT * FROM tasks WHERE notion_id = ?", p.id);
      if (!cur) {
        if (done) continue;
        const t = createTask(db, { title, subject_id: subject, due_at: due.due_at, all_day: due.all_day });
        db.run("UPDATE tasks SET notion_id = ?, notion_edited_at = ? WHERE id = ?", p.id, edited, t.id);
        imported++;
        continue;
      }
      if (cur.notion_edited_at && edited <= cur.notion_edited_at) continue;
      updateTask(db, cur.id, { title, due_at: m.due ? due.due_at : undefined, all_day: m.due ? due.all_day : undefined, subject_id: subject ?? cur.subject_id });
      if (done && !cur.done_at) {
        db.run("UPDATE tasks SET done_at = ? WHERE id = ?", now.toISOString(), cur.id);
        completed++;
      } else if (!done && cur.done_at) db.run("UPDATE tasks SET done_at = NULL WHERE id = ?", cur.id);
      db.run("UPDATE tasks SET notion_edited_at = ? WHERE id = ?", edited, cur.id);
      updated++;
    }
  });
  return { imported, updated, completed };
}

// ---------- Gesamtabgleich ----------

export interface NotionSyncResult {
  at: string;
  notes: number;
  tasks: { imported: number; updated: number; completed: number } | null;
  error?: string;
}

export async function syncNotion(db: Db, now = new Date()): Promise<NotionSyncResult> {
  const result: NotionSyncResult = { at: now.toISOString(), notes: 0, tasks: null };
  if (!notionConfigured()) return { ...result, error: "NOTION_TOKEN fehlt" };
  try {
    result.notes = await syncNotes(db);
    result.tasks = await syncTasks(db, now);
  } catch (e) {
    result.error = (e as Error).message;
    db.setSetting("notion.lastError", { at: now.toISOString(), message: result.error });
  }
  db.setSetting("notion.lastSync", result);
  return result;
}

// ---------- Karteikarten aus einer Seite ----------

async function childText(id: string, depth: number): Promise<string[]> {
  const out: string[] = [];
  for (const b of await blockChildren(id)) {
    const t = plain(b[b.type]?.rich_text).trim();
    if (t) out.push(`${depth > 0 ? "  ".repeat(depth) : ""}${["bulleted_list_item", "numbered_list_item", "to_do"].includes(b.type) ? "• " : ""}${t}`);
    else if (b.type === "equation" && b.equation?.expression) out.push(b.equation.expression);
    if (b.has_children && depth < 1) out.push(...(await childText(b.id, depth + 1)));
  }
  return out;
}

/**
 * Liest Lernkarten aus einer Notion-Seite: aufklappbare Blöcke (Toggle) sind die Frage,
 * ihr Inhalt die Antwort. Zeilen wie "Begriff :: Erklärung" zählen auch.
 */
export async function pageCards(link: string): Promise<{ title: string; cards: { front: string; back: string }[] }> {
  const id = parseNotionId(link);
  if (!id) throw new NotionError(400, "Das sieht nicht nach einem Notion-Link aus. In Notion: ••• > Link kopieren.");
  const page = await notion("GET", `/pages/${id}`);
  const cards: { front: string; back: string }[] = [];
  const visit = async (blockId: string, depth: number) => {
    for (const b of await blockChildren(blockId)) {
      if (cards.length >= 500) return;
      const data = b[b.type] ?? {};
      const text = plain(data.rich_text).trim();
      const isToggle = b.type === "toggle" || (b.type.startsWith("heading_") && data.is_toggleable);
      if (isToggle && text && b.has_children) {
        const back = (await childText(b.id, 0)).join("\n").trim();
        if (back) cards.push({ front: text, back });
        continue;
      }
      if (text && /::|\s\|\s/.test(text)) {
        const m = text.match(/^(.+?)\s*(?:::|\s\|\s)\s*(.+)$/);
        if (m) cards.push({ front: m[1].trim(), back: m[2].trim() });
      }
      if (b.has_children && depth < 2 && ["bulleted_list_item", "numbered_list_item", "column_list", "column", "callout", "synced_block"].includes(b.type)) await visit(b.id, depth + 1);
    }
  };
  await visit(id, 0);
  return { title: readTitle(page, ""), cards };
}
