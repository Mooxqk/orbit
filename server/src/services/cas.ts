// Campus Management des KIT (https://campus.studium.kit.edu): Orbit liest nur, was das Portal selbst herausgibt.
//
//  1. Internetkalender (WebCal): ein geheimer Link, den der Nutzer im Portal selbst erzeugt und hier einfügt. Er braucht
//     weder Passwort noch Zwei-Faktor-Anmeldung. Daraus kommen Vorlesungs- und (falls im Kalender) Prüfungstermine.
//  2. Notenspiegel: der Nutzer kopiert den Text aus dem Portal und fügt ihn ein; Orbit zeigt eine Vorschau und übernimmt
//     nur, was bestätigt wird.
//
// Es gibt bewusst keine Anmeldung mit KIT-Konto, keine Sitzungscookies des Portals und keinen Browser (siehe docs/CAS.md).
// Der Kalender-Link liegt nur in der Datenbank des jeweiligen Kontos und wird nie zurückgegeben oder protokolliert.

import type { Db } from "../db.js";
import { HttpError } from "../lib/http.js";
import { hm, WEEKDAYS_SHORT } from "../lib/time.js";
import { inQuietHours, sendPush } from "./push.js";
import { parseIcs, type CasEvent } from "./cas-ics.js";
import { normTitle, parseTranscript, type CasRow } from "./cas-notes.js";
import { addModule, listModules, semesterOf, updateModule, type Module } from "./grades.js";
import { listExams, listSubjects, type Subject } from "./subjects.js";

export const CAS_HOST = "campus.studium.kit.edu";
const KEY_URL = "cas.webcal";
const KEY_ENABLED = "cas.enabled";
const KEY_STATE = "cas.state";
const KEY_PENDING = "cas.pending";
const KEY_DISMISSED = "cas.dismissed";
const CACHE_EVENTS = "cas.events";
/** Zwischen zwei Abrufen mindestens so lange warten (der Knopf „Jetzt abrufen“ soll das Portal nicht belasten) */
export const MIN_FETCH_GAP_MS = 60_000;
const MAX_FEED_BYTES = 3_000_000;

/** `invalid`: der Link taugt nicht (mehr), neu einrichten; `transient`: das Portal antwortet gerade nicht, später erneut */
export class CasError extends Error {
  constructor(
    message: string,
    public kind: "invalid" | "transient",
  ) {
    super(message);
  }
}

// ---------- Link prüfen ----------

/**
 * Nimmt die eingefügte Adresse des Internetkalenders. Erlaubt ist nur ein Link auf campus.studium.kit.edu,
 * damit der Server nie eine fremde Adresse abruft. Die Fehlertexte nennen die Adresse nicht.
 */
export function parseWebcalUrl(input: string): { url?: string; error?: string } {
  let s = input.trim().replace(/^["'<]+|["'>]+$/g, "").trim();
  if (!s) return { error: "Das Feld ist leer." };
  if (/\s/.test(s)) return { error: "Das sieht nicht nach einer Adresse aus (enthält Leerzeichen). Bitte nur den Link kopieren." };
  s = s.replace(/^webcals?:\/\//i, "https://").replace(/^http:\/\//i, "https://");
  if (!/^https:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { error: "Das ist keine gültige Adresse." };
  }
  if (u.hostname.toLowerCase() !== CAS_HOST) return { error: `Orbit liest nur Kalender-Links von ${CAS_HOST}. Bitte den Link aus dem Campus-Portal kopieren.` };
  if (u.username || u.password || (u.port && u.port !== "443")) return { error: "Die Adresse sieht ungewöhnlich aus. Bitte den Link unverändert aus dem Portal kopieren." };
  if (u.pathname.length <= 1 && !u.search) return { error: "Das ist nur die Startseite. Gemeint ist die Adresse, die unter Veranstaltungen › Internetkalender (WebCal) nach „Aktivieren“ angezeigt wird." };
  if (u.href.length > 800) return { error: "Die Adresse ist zu lang." };
  u.hash = "";
  return { url: u.href };
}

// ---------- Abruf ----------

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

async function fetchFeed(url: string, fetcher: Fetcher): Promise<string> {
  let res: Response;
  try {
    res = await fetcher(url, {
      redirect: "manual",
      headers: { accept: "text/calendar, text/plain;q=0.8, */*;q=0.1", "user-agent": "Orbit/1 (persoenlicher Kalenderabruf)" },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    // Der Fehlertext des Netzes bleibt weg: er könnte die Adresse enthalten
    throw new CasError("Das Campus-Portal ist gerade nicht erreichbar. Orbit versucht es später wieder.", "transient");
  }
  if (res.status >= 300 && res.status < 400) {
    throw new CasError("Das Portal leitet zur Anmeldung weiter. Der Kalender-Link gilt wohl nicht mehr. Bitte im Portal einen neuen erzeugen und hier einfügen.", "invalid");
  }
  if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410) {
    throw new CasError("Das Portal kennt diesen Kalender-Link nicht (mehr). Bitte im Portal neu aktivieren und den neuen Link hier einfügen.", "invalid");
  }
  if (!res.ok) throw new CasError(`Das Campus-Portal antwortet gerade mit einem Fehler (${res.status}). Orbit versucht es später wieder.`, "transient");
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > MAX_FEED_BYTES) throw new CasError("Der Kalender ist ungewöhnlich groß. Orbit liest ihn nicht.", "invalid");
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new CasError("Die Antwort des Campus-Portals ist abgebrochen. Orbit versucht es später wieder.", "transient");
  }
  if (text.length > MAX_FEED_BYTES) throw new CasError("Der Kalender ist ungewöhnlich groß. Orbit liest ihn nicht.", "invalid");
  if (!/^\s*BEGIN:VCALENDAR/i.test(text)) {
    throw new CasError("Unter diesem Link liegt kein Kalender (eher eine Webseite, etwa die Anmeldung). Bitte den Link aus „Internetkalender (WebCal)“ kopieren.", "invalid");
  }
  return text;
}

// ---------- Zustand ----------

interface State {
  lastTry: string | null;
  lastOk: string | null;
  error: string | null;
  /** Link taugt nicht mehr: Orbit ruft nicht weiter ab, bis ein neuer Link eingefügt ist */
  invalid: boolean;
  /** Bescheid zum ungültigen Link ist schon raus */
  invalidNotified: boolean;
}

const emptyState = (): State => ({ lastTry: null, lastOk: null, error: null, invalid: false, invalidNotified: false });
const getState = (db: Db): State => ({ ...emptyState(), ...db.getSetting<Partial<State>>(KEY_STATE, {}) });
const setState = (db: Db, patch: Partial<State>) => db.setSetting(KEY_STATE, { ...getState(db), ...patch });
const getUrl = (db: Db) => db.getSetting<{ url: string; savedAt: string } | null>(KEY_URL, null);

export const casConnected = (db: Db) => getUrl(db) !== null;
export const casEnabled = (db: Db) => casConnected(db) && db.getSetting<boolean>(KEY_ENABLED, true);

interface Snapshot {
  fetchedAt: string;
  events: CasEvent[];
}
const getSnapshot = (db: Db): Snapshot | null => {
  const c = db.getCache<Snapshot>(CACHE_EVENTS);
  return c ? c.value : null;
};

// ---------- Anzeige ----------

const pad2 = (n: number) => String(n).padStart(2, "0");

function fmtWhen(e: { start: string; allDay?: boolean }): string {
  const d = new Date(e.start);
  const day = `${WEEKDAYS_SHORT[d.getDay()]} ${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.`;
  return e.allDay ? day : `${day}, ${hm(d)} Uhr`;
}

export interface Suggestion {
  /** stabile Kennung aus Termin-UID und Beginn */
  key: string;
  kind: "abweichend" | "neu";
  title: string;
  start: string;
  end: string | null;
  location: string | null;
  subjectId: number;
  subjectCode: string;
  subjectName: string;
  examId: number | null;
  examStart: string | null;
  /** Die Klausur in Orbit ist (noch) nicht als „angemeldet“ markiert */
  unregistered: boolean;
  text: string;
}

export interface CasStatus {
  connected: boolean;
  enabled: boolean;
  host: string;
  linkSavedAt: string | null;
  lastOk: string | null;
  lastTry: string | null;
  error: string | null;
  /** Link muss neu eingefügt werden */
  needsRelink: boolean;
  events: number;
  exams: { title: string; start: string; end: string | null; location: string | null; allDay: boolean }[];
  upcoming: { title: string; start: string; end: string | null; location: string | null; allDay: boolean }[];
  suggestions: Suggestion[];
}

export function casStatus(db: Db, now = new Date()): CasStatus {
  const link = getUrl(db);
  const st = getState(db);
  const snap = link ? getSnapshot(db) : null;
  const events = snap?.events ?? [];
  const pick = (e: CasEvent) => ({ title: e.title, start: e.start, end: e.end, location: e.location, allDay: e.allDay });
  const horizon = now.getTime() + 14 * 86_400_000;
  const futureEnd = (e: CasEvent) => new Date(e.end ?? e.start).getTime();
  return {
    connected: link !== null,
    enabled: casEnabled(db),
    host: CAS_HOST,
    linkSavedAt: link?.savedAt ?? null,
    lastOk: st.lastOk,
    lastTry: st.lastTry,
    error: link ? st.error : null,
    needsRelink: link !== null && st.invalid,
    events: events.length,
    exams: events.filter((e) => e.kind === "pruefung" && futureEnd(e) >= now.getTime()).slice(0, 12).map(pick),
    upcoming: events
      .filter((e) => e.kind === "termin" && futureEnd(e) >= now.getTime() && new Date(e.start).getTime() <= horizon)
      .slice(0, 40)
      .map(pick),
    suggestions: link ? suggestions(db, events, now) : [],
  };
}

// ---------- Verbinden, Trennen, Abrufen ----------

export function disconnectCas(db: Db) {
  db.tx(() => {
    for (const k of [KEY_URL, KEY_ENABLED, KEY_STATE, KEY_PENDING, KEY_DISMISSED]) db.deleteSetting(k);
    db.run("DELETE FROM cache WHERE key = ?", CACHE_EVENTS);
  });
}

export function setCasEnabled(db: Db, on: boolean) {
  if (!casConnected(db)) throw new HttpError(400, "Es ist kein Campus-Kalender verbunden.");
  db.setSetting(KEY_ENABLED, on);
}

/** Prüft den Link durch einen Probeabruf und speichert ihn nur, wenn dort wirklich ein Kalender liegt. */
export async function connectCas(db: Db, input: string, opts: { fetcher?: Fetcher; now?: Date } = {}): Promise<CasStatus> {
  const now = opts.now ?? new Date();
  const p = parseWebcalUrl(input);
  if (!p.url) throw new HttpError(400, p.error ?? "Ungültige Adresse.");
  let text: string;
  try {
    text = await fetchFeed(p.url, opts.fetcher ?? fetch);
  } catch (e) {
    throw new HttpError(e instanceof CasError && e.kind === "transient" ? 502 : 400, (e as Error).message);
  }
  const events = parseIcs(text);
  db.tx(() => {
    db.setSetting(KEY_URL, { url: p.url, savedAt: now.toISOString() });
    db.setSetting(KEY_ENABLED, true);
    db.deleteSetting(KEY_PENDING);
    db.deleteSetting(KEY_DISMISSED);
    db.setSetting(KEY_STATE, { ...emptyState(), lastTry: now.toISOString(), lastOk: now.toISOString() });
    // Erster Stand: nichts als „neu“ melden
    db.setCache(CACHE_EVENTS, { fetchedAt: now.toISOString(), events: trim(events, now) } satisfies Snapshot, now);
  });
  return casStatus(db, now);
}

/** Ältere Termine braucht niemand; das hält den Zwischenspeicher klein. */
function trim(events: CasEvent[], now: Date): CasEvent[] {
  const from = now.getTime() - 14 * 86_400_000;
  return events.filter((e) => new Date(e.end ?? e.start).getTime() >= from).slice(0, 3000);
}

export interface SyncResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
  events?: number;
  changes?: string[];
}

/**
 * Kalender abrufen, mit dem letzten Stand vergleichen und bei neuen oder verschobenen Prüfungsterminen Bescheid geben.
 * `manual`: vom Knopf ausgelöst (läuft auch bei abgeschaltetem Abruf und höchstens einmal pro Minute).
 */
export async function syncCas(db: Db, opts: { fetcher?: Fetcher; now?: Date; manual?: boolean } = {}): Promise<SyncResult> {
  const now = opts.now ?? new Date();
  const link = getUrl(db);
  if (!link) return { ok: false, skipped: true, error: "Es ist kein Campus-Kalender verbunden." };
  const st = getState(db);
  if (!opts.manual && (!casEnabled(db) || st.invalid)) return { ok: false, skipped: true };
  if (opts.manual && st.lastTry && now.getTime() - new Date(st.lastTry).getTime() < MIN_FETCH_GAP_MS) {
    return { ok: false, skipped: true, error: "Bitte etwa eine Minute warten, bevor Orbit den Kalender noch einmal abruft." };
  }
  setState(db, { lastTry: now.toISOString() });
  let text: string;
  try {
    text = await fetchFeed(link.url, opts.fetcher ?? fetch);
  } catch (e) {
    const err = e as CasError;
    const invalid = err.kind === "invalid";
    setState(db, { error: err.message, invalid });
    if (invalid && !getState(db).invalidNotified) {
      setState(db, { invalidNotified: true });
      await sendPush(db, { title: "Campus-Kalender", body: "Der Kalender-Link ist nicht mehr gültig. Bitte im Campus-Portal einen neuen erzeugen und in Orbit einfügen.", url: "/mehr/campus", tag: "cas-link" });
    }
    return { ok: false, error: err.message };
  }
  const events = trim(parseIcs(text), now);
  const prev = getSnapshot(db);
  const changes = prev ? diffExams(prev.events, events, now) : [];
  db.tx(() => {
    db.setCache(CACHE_EVENTS, { fetchedAt: now.toISOString(), events } satisfies Snapshot, now);
    setState(db, { lastOk: now.toISOString(), error: null, invalid: false, invalidNotified: false });
    if (changes.length) db.setSetting(KEY_PENDING, [...db.getSetting<string[]>(KEY_PENDING, []), ...changes].slice(-20));
  });
  await flushPending(db, now);
  return { ok: true, events: events.length, changes };
}

/** Wartende Mitteilungen verschicken, außer in den Ruhezeiten (dann beim nächsten Abruf). */
async function flushPending(db: Db, now: Date) {
  const pending = db.getSetting<string[]>(KEY_PENDING, []);
  if (pending.length === 0 || inQuietHours(db, now)) return;
  db.deleteSetting(KEY_PENDING);
  const body = pending.slice(0, 3).join(" ") + (pending.length > 3 ? ` Und ${pending.length - 3} weitere.` : "");
  await sendPush(db, { title: pending.length === 1 ? "Campus: Prüfungstermin" : "Campus: Prüfungstermine", body, url: "/mehr/campus", tag: "cas-exams" });
}

/** Neue, verschobene oder entfallene Prüfungstermine (nur in der Zukunft) als Sätze. */
export function diffExams(prev: CasEvent[], cur: CasEvent[], now: Date): string[] {
  const future = (e: CasEvent) => e.kind === "pruefung" && new Date(e.start).getTime() > now.getTime();
  const prevExams = prev.filter((e) => e.kind === "pruefung");
  const byUid = new Map(prevExams.map((e) => [e.uid, e]));
  const curUids = new Set(cur.map((e) => e.uid));
  const out: string[] = [];
  const added: CasEvent[] = [];
  for (const c of cur.filter(future)) {
    const p = byUid.get(c.uid);
    if (!p) added.push(c);
    else if (p.start !== c.start) out.push(`„${c.title}“ ist verschoben: von ${fmtWhen(p)} auf ${fmtWhen(c)}.`);
    else if (c.location && c.location !== p.location) out.push(`„${c.title}“ (${fmtWhen(c)}): neuer Ort ${c.location}.`);
  }
  const removed = prevExams.filter((p) => future(p) && !curUids.has(p.uid));
  // Wechselt ein verschobener Termin die UID, sieht er wie „weg“ plus „neu“ aus: zusammenführen
  for (const a of [...added]) {
    const i = removed.findIndex((r) => normTitle(r.title) === normTitle(a.title));
    if (i >= 0) {
      out.push(`„${a.title}“ ist verschoben: von ${fmtWhen(removed[i])} auf ${fmtWhen(a)}.`);
      removed.splice(i, 1);
      added.splice(added.indexOf(a), 1);
    }
  }
  for (const a of added) out.push(`„${a.title}“ steht neu im Campus-Kalender: ${fmtWhen(a)}.`);
  for (const r of removed) out.push(`„${r.title}“ (${fmtWhen(r)}) steht nicht mehr im Campus-Kalender.`);
  return out;
}

/** Job: dreimal täglich, nur wenn verbunden und eingeschaltet. */
export async function casJob(db: Db, now = new Date()) {
  if (!casEnabled(db)) return;
  await syncCas(db, { now });
}

// ---------- Vorschläge: Prüfungstermine mit Orbit abgleichen ----------

function matchSubject(e: CasEvent, subjects: Subject[]): Subject | null {
  const text = ` ${normTitle(`${e.title} ${e.description ?? ""}`)} `;
  let best: { s: Subject; len: number } | null = null;
  for (const s of subjects) {
    const name = normTitle(s.name);
    const code = normTitle(s.code);
    const len = name.length >= 4 && text.includes(` ${name} `) ? name.length : code.length >= 3 && text.includes(` ${code} `) ? code.length : 0;
    if (len && (!best || len > best.len)) best = { s, len };
  }
  return best?.s ?? null;
}

const eventKey = (e: CasEvent) => `${e.uid}|${e.start}`;

export function suggestions(db: Db, events: CasEvent[], now: Date): Suggestion[] {
  const dismissed = new Set(db.getSetting<string[]>(KEY_DISMISSED, []));
  const subjects = listSubjects(db);
  const exams = listExams(db);
  const out: Suggestion[] = [];
  for (const e of events) {
    if (e.kind !== "pruefung" || new Date(e.start).getTime() <= now.getTime() || dismissed.has(eventKey(e))) continue;
    const s = matchSubject(e, subjects);
    if (!s) continue;
    const mine = exams.filter((x) => x.subject_id === s.id);
    if (mine.some((x) => new Date(x.starts_at).getTime() === new Date(e.start).getTime())) continue;
    const sameDay = mine.find((x) => new Date(x.starts_at).toDateString() === new Date(e.start).toDateString());
    const upcoming = mine.filter((x) => new Date(x.starts_at).getTime() > now.getTime());
    const target = sameDay ?? (upcoming.length === 1 ? upcoming[0] : null);
    const base = { key: eventKey(e), title: e.title, start: e.start, end: e.end, location: e.location, subjectId: s.id, subjectCode: s.code, subjectName: s.name };
    if (target) {
      out.push({ ...base, kind: "abweichend", examId: target.id, examStart: target.starts_at, unregistered: !target.registered, text: `Im Campus-Kalender steht ${s.code} am ${fmtWhen(e)}, in Orbit am ${fmtWhen({ start: target.starts_at })}.` });
    } else {
      out.push({ ...base, kind: "neu", examId: null, examStart: null, unregistered: true, text: `Im Campus-Kalender steht ${s.code} am ${fmtWhen(e)}, in Orbit gibt es dafür noch keine Klausur.` });
    }
  }
  return out.slice(0, 20);
}

export function applySuggestion(db: Db, key: string, opts: { markRegistered?: boolean } = {}, now = new Date()) {
  const snap = getSnapshot(db);
  const sug = suggestions(db, snap?.events ?? [], now).find((x) => x.key === key);
  const ev = snap?.events.find((e) => eventKey(e) === key);
  if (!sug || !ev) throw new HttpError(404, "Diesen Vorschlag gibt es nicht mehr (der Kalender hat sich geändert oder die Klausur stimmt schon).");
  const durationMin = ev.end ? Math.max(15, Math.round((new Date(ev.end).getTime() - new Date(ev.start).getTime()) / 60_000)) : null;
  db.tx(() => {
    if (sug.kind === "abweichend" && sug.examId) {
      db.run(
        "UPDATE exams SET starts_at = ?, duration_min = COALESCE(?, duration_min), location = COALESCE(?, location), registered = CASE WHEN ? THEN 1 ELSE registered END, reminders_sent = CASE WHEN ? THEN '' ELSE reminders_sent END WHERE id = ?",
        ev.start,
        durationMin,
        ev.location,
        opts.markRegistered ? 1 : 0,
        opts.markRegistered ? 1 : 0,
        sug.examId,
      );
    } else {
      db.run("INSERT INTO exams(subject_id, title, starts_at, duration_min, location, registered) VALUES(?, ?, ?, ?, ?, ?)", sug.subjectId, ev.title, ev.start, durationMin ?? 120, ev.location, opts.markRegistered ? 1 : 0);
    }
  });
  return casStatus(db, now);
}

export function dismissSuggestion(db: Db, key: string, now = new Date()) {
  const list = db.getSetting<string[]>(KEY_DISMISSED, []);
  if (!list.includes(key)) db.setSetting(KEY_DISMISSED, [...list, key].slice(-300));
  return casStatus(db, now);
}

// ---------- Noten und Module aus dem Notenspiegel ----------

export type ImportLevel = "auto" | "modul" | "teilleistung" | "alle";

export interface PreviewRow extends CasRow {
  action: "neu" | "aktualisieren" | "gleich";
  moduleId: number | null;
  moduleTitle: string | null;
  /** Was sich gegenüber dem Modul in Orbit ändert */
  changes: string[];
  /** Semester stand nicht im Text und ist geraten (aktuelles Semester oder die Vorgabe) */
  semesterGuessed: boolean;
  /** Vorauswahl in der Vorschau */
  selected: boolean;
  /** Warum die Zeile nicht übernommen werden kann */
  blocked: string | null;
}

export interface Preview {
  rows: PreviewRow[];
  ignored: number;
  headerFound: boolean;
  level: Exclude<ImportLevel, "auto">;
  /** Zeilen, die wegen der Ebene (Modul oder Teilleistung) weggelassen wurden, damit LP nicht doppelt zählen */
  droppedByLevel: number;
  counts: { neu: number; aktualisieren: number; gleich: number };
}

const gradeText = (g: number | null) => (g === null ? "keine" : g.toFixed(1).replace(".", ","));
const statusText: Record<string, string> = { passed: "bestanden", planned: "offen", failed: "nicht bestanden" };

function findModule(db: Db, row: CasRow, modules: Module[], linkedByOther: Set<number>): Module | undefined {
  if (row.code) {
    const link = db.get<{ module_id: number }>("SELECT module_id FROM cas_links WHERE code = ?", row.code);
    const m = link && modules.find((x) => x.id === link.module_id);
    if (m) return m;
  }
  const t = normTitle(row.title);
  const sameTitle = modules.filter((m) => normTitle(m.title) === t && !linkedByOther.has(m.id));
  if (sameTitle.length === 0) return undefined;
  return sameTitle.find((m) => row.semester && m.semester === row.semester) ?? sameTitle.find((m) => m.status === "planned") ?? sameTitle.find((m) => !row.semester) ?? undefined;
}

export function previewTranscript(db: Db, text: string, opts: { level?: ImportLevel; defaultSemester?: string } = {}, now = new Date()): Preview {
  const parsed = parseTranscript(text);
  let level: Exclude<ImportLevel, "auto"> = "alle";
  const want = opts.level ?? "auto";
  if (want === "auto") level = parsed.rows.some((r) => r.level === "modul") ? "modul" : "alle";
  else level = want;
  const kept = parsed.rows.filter((r) => level === "alle" || r.level === null || r.level === level);
  const modules = listModules(db);
  const codeOfModule = new Map(db.all<{ code: string; module_id: number }>("SELECT code, module_id FROM cas_links").map((l) => [l.code, l.module_id]));
  const fallbackSemester = opts.defaultSemester ?? semesterOf(now);
  const rows: PreviewRow[] = kept.map((r) => {
    // Module, die mit einer anderen Kennung verknüpft sind, kommen für den Titelabgleich nicht in Frage
    const other = new Set<number>();
    for (const [code, mid] of codeOfModule) if (code !== r.code) other.add(mid);
    const m = findModule(db, r, modules, other);
    const semesterGuessed = r.semester === null;
    const changes: string[] = [];
    let blocked: string | null = null;
    if (m) {
      if (r.ects !== null && r.ects !== m.ects) changes.push(`LP ${m.ects} → ${r.ects}`);
      if (r.grade !== null && r.grade !== m.grade) changes.push(`Note ${gradeText(m.grade)} → ${gradeText(r.grade)}`);
      // „offen“ im Auszug überschreibt nie ein Modul, das in Orbit schon bestanden oder nicht bestanden ist
      if (r.status !== "planned" && r.status !== m.status && !(r.status === "passed" && r.grade !== null && m.status === "passed")) changes.push(`Status ${statusText[m.status]} → ${statusText[r.status]}`);
      if (r.semester && r.semester !== m.semester) changes.push(`Semester ${m.semester} → ${r.semester}`);
    } else if (r.ects === null) {
      blocked = "Die LP fehlen. Ohne LP legt Orbit kein Modul an.";
    }
    const action: PreviewRow["action"] = m ? (changes.length ? "aktualisieren" : "gleich") : "neu";
    return {
      ...r,
      action,
      moduleId: m?.id ?? null,
      moduleTitle: m?.title ?? null,
      changes,
      semesterGuessed,
      selected: !blocked && action !== "gleich" && r.sure && !(action === "neu" && semesterGuessed),
      blocked,
    };
  });
  return {
    rows,
    ignored: parsed.ignored,
    headerFound: parsed.headerFound,
    level,
    droppedByLevel: parsed.rows.length - kept.length,
    counts: { neu: rows.filter((r) => r.action === "neu").length, aktualisieren: rows.filter((r) => r.action === "aktualisieren").length, gleich: rows.filter((r) => r.action === "gleich").length },
  };
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  /** Kurze Sätze zu neuen Noten, für die Anzeige */
  notes: string[];
}

/** Übernimmt die gewählten Zeilen. Der Text wird neu gelesen: Orbit vertraut keiner Vorschau vom Browser. */
export function applyTranscript(db: Db, text: string, opts: { level?: ImportLevel; defaultSemester?: string; keys?: string[] } = {}, now = new Date()): ImportResult {
  const preview = previewTranscript(db, text, opts, now);
  const chosen = opts.keys ? new Set(opts.keys) : null;
  const out: ImportResult = { created: 0, updated: 0, skipped: 0, notes: [] };
  db.tx(() => {
    for (const r of preview.rows) {
      const want = chosen ? chosen.has(r.key) : r.selected;
      if (!want || r.action === "gleich" || r.blocked) {
        if (want && r.action !== "gleich") out.skipped++;
        continue;
      }
      let moduleId = r.moduleId;
      if (r.action === "neu") {
        const m = addModule(
          db,
          { semester: r.semester ?? opts.defaultSemester ?? semesterOf(now), title: r.title, ects: r.ects!, grade: r.grade, status: r.status, note: [r.note, r.code ? `Campus: ${r.code}` : null].filter(Boolean).join(". ") || null },
          now,
        );
        moduleId = m.id;
        out.created++;
        if (r.grade !== null) out.notes.push(`${r.title}: Note ${gradeText(r.grade)}`);
      } else if (moduleId !== null) {
        const patch: Parameters<typeof updateModule>[2] = {};
        const cur = listModules(db).find((m) => m.id === moduleId)!;
        if (r.ects !== null && r.ects !== cur.ects) patch.ects = r.ects;
        if (r.grade !== null && r.grade !== cur.grade) patch.grade = r.grade;
        if (r.semester && r.semester !== cur.semester) patch.semester = r.semester;
        if (r.status !== "planned" && r.status !== cur.status && patch.grade === undefined) patch.status = r.status;
        updateModule(db, moduleId, patch);
        out.updated++;
        if (patch.grade !== undefined) out.notes.push(`${cur.title}: Note ${gradeText(cur.grade)} → ${gradeText(patch.grade)}`);
      }
      if (r.code && moduleId !== null) {
        db.run("INSERT INTO cas_links(code, module_id, updated_at) VALUES(?, ?, ?) ON CONFLICT(code) DO UPDATE SET module_id = excluded.module_id, updated_at = excluded.updated_at", r.code, moduleId, now.toISOString());
      }
    }
  });
  return out;
}
