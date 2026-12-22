// Notenspiegel aus dem Campus-Management-Portal: eingefügten Text (aus der Seite kopiert oder als Tabelle) in Module übersetzen.
// Reiner Parser. Wie der echte Notenspiegel des KIT aussieht, ist nicht bestätigt (er steht nur hinter der Anmeldung).
// Darum erkennt der Parser Spalten an einer Kopfzeile, wenn es eine gibt, und sonst am Inhalt. Was er nicht sicher
// erkennt, kennzeichnet er (`sure: false`); Orbit zeigt alles vor dem Übernehmen als Vorschau.

import { normalizeSemester } from "./grades.js";

export interface CasRow {
  /** Modul-/Teilleistungskennung (M-INFO-100833 oder T-INFO-101265), sonst Titel und Semester */
  key: string;
  code: string | null;
  level: "modul" | "teilleistung" | null;
  title: string;
  semester: string | null;
  ects: number | null;
  grade: number | null;
  status: "passed" | "planned" | "failed";
  /** Note stand in Klammern: vorläufig, zählt noch nicht */
  preliminary: boolean;
  /** LP, Note und Status eindeutig erkannt */
  sure: boolean;
  note: string | null;
  /** Die Zeile, wie eingefügt (gekürzt), für die Vorschau */
  raw: string;
}

export interface ParseResult {
  rows: CasRow[];
  /** Zeilen ohne erkennbares Modul (Überschriften, Summen, Seitenzahlen) und doppelte Zeilen */
  ignored: number;
  headerFound: boolean;
}

/** Vergleichsform von Titeln: klein, ohne Umlaute und Satzzeichen. */
export function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const CODE = /\b([MT])-([A-ZÄÖÜ]{2,10})-(\d{4,7})\b/;
const SEMESTER = /\b(?:WS|SS|WiSe|SoSe)\s?\d{2}(?:\d{2})?(?:\s?\/\s?\d{2}(?:\d{2})?)?\b|\b(?:Winter|Sommer)semester\s+\d{4}(?:\s?\/\s?\d{2,4})?\b/i;
const VALID_GRADES = new Set([1.0, 1.3, 1.7, 2.0, 2.3, 2.7, 3.0, 3.3, 3.7, 4.0, 5.0]);
const SKIP = /^(seite|page)\s*\d+|durchschnitt|gesamtnote|summe|gesamt\b|gewichtet|notenspiegel|matrikel|erstellt am|studiengang\s*:|^leistungspunkte\s*:/i;
const FAILED = /nicht\s+bestanden|n\.\s?b\.|durchgefallen/i;
const PASSED = /\bbestanden\b|\bpassed\b|\bbest\.(?=\s|$)/i;
const OPEN = /angemeldet|gestartet|begonnen|\boffen\b|in\s+bearbeitung|geplant|nicht\s+begonnen/i;

const num = (s: string) => Number(s.replace(",", "."));

function gradeOf(token: string): number | null {
  const v = Math.round(num(token) * 10) / 10;
  return VALID_GRADES.has(v) ? v : null;
}

interface Header {
  title?: number;
  code?: number;
  ects?: number;
  grade?: number;
  status?: number;
  semester?: number;
  cells: number;
}

function splitCells(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  if ((line.match(/;/g) ?? []).length >= 2) return line.split(";").map((c) => c.trim().replace(/^"|"$/g, ""));
  return line.split(/\s{2,}/).map((c) => c.trim()).filter(Boolean);
}

function headerOf(cells: string[]): Header | null {
  const h: Header = { cells: cells.length };
  cells.forEach((c, i) => {
    const t = c.toLowerCase().replace(/[.:]/g, "").trim();
    if (/^(modul|bezeichnung|titel|teilleistung|prüfung|pruefung|veranstaltung|name|leistung)(sname|sbezeichnung)?$/.test(t) && h.title === undefined) h.title = i;
    else if (/^(kennung|nummer|nr|id|code|modulnummer|modulkennung|prüfungsnummer|pruefungsnummer)$/.test(t)) h.code = i;
    else if (/^(lp|cp|ects|leistungspunkte|credits|ects-punkte)$/.test(t)) h.ects = i;
    else if (/^(note|ergebnis|bewertung|endnote)$/.test(t)) h.grade = i;
    else if (/^(status|stand)$/.test(t)) h.status = i;
    else if (/^(semester|sem|studiensemester)$/.test(t)) h.semester = i;
  });
  const known = [h.title, h.code, h.ects, h.grade, h.status].filter((x) => x !== undefined).length;
  return (h.title !== undefined || h.code !== undefined) && known >= 3 ? h : null;
}

interface Fields {
  code: string | null;
  semester: string | null;
  ects: number | null;
  grade: number | null;
  preliminary: boolean;
  status: "passed" | "planned" | "failed" | null;
  title: string;
  unsure: boolean;
}

function cleanTitle(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|:;,.]+|[\s\-–—|:;,.]+$/g, "")
    .trim();
}

/** Ohne Kopfzeile: alles aus dem Text der Zeile herauslesen. */
function fromText(text: string): Fields {
  let rest = text;
  const code = rest.match(CODE)?.[0] ?? null;
  if (code) rest = rest.replace(code, " ");
  const sem = rest.match(SEMESTER)?.[0] ?? null;
  if (sem) rest = rest.replace(sem, " ");
  let unsure = false;

  let status: Fields["status"] = null;
  if (FAILED.test(rest)) {
    status = "failed";
    rest = rest.replace(FAILED, " ");
  } else if (PASSED.test(rest)) {
    status = "passed";
    rest = rest.replace(PASSED, " ");
  } else if (OPEN.test(rest)) {
    status = "planned";
    rest = rest.replace(OPEN, " ");
  }

  let preliminary = false;
  let grade: number | null = null;
  const br = rest.match(/\(\s*(\d[,.]\d)\s*\)/);
  if (br) {
    preliminary = true;
    grade = gradeOf(br[1]);
    rest = rest.replace(br[0], " ");
  }

  let ects: number | null = null;
  const lp = rest.match(/(\d{1,2}(?:[,.]\d)?)\s*(?:LP|CP|ECTS|Leistungspunkte?)\b/i);
  if (lp) {
    ects = num(lp[1]);
    rest = rest.replace(lp[0], " ");
  }

  // übrige Zahlen: Notenwerte und ganze Zahlen (LP). Titel können Ziffern enthalten („Algorithmen II“, „Analysis 1“), darum nur frei stehende Zahlen
  const tokens = [...rest.matchAll(/(?<![\w,.\-/])(\d{1,2}(?:[,.]\d)?)(?![\w,.\-/])/g)].map((m) => ({ text: m[1], at: m.index! }));
  const used: string[] = [];
  if (grade === null && !preliminary) {
    const g = tokens.filter((t) => /[,.]/.test(t.text) && gradeOf(t.text) !== null);
    if (ects !== null) {
      if (g.length >= 1) {
        grade = gradeOf(g[g.length - 1].text);
        used.push(g[g.length - 1].text);
        if (g.length > 1) unsure = true;
      }
    } else if (g.length >= 2) {
      // zwei Zahlen in Notenform: meist LP (z. B. „3,0“) und Note; Reihenfolge nicht sicher
      ects = num(g[0].text);
      grade = gradeOf(g[1].text);
      used.push(g[0].text, g[1].text);
      unsure = true;
    } else if (g.length === 1) {
      grade = gradeOf(g[0].text);
      used.push(g[0].text);
    }
  }
  if (ects === null) {
    const ints = tokens.filter((t) => !used.includes(t.text) && num(t.text) > 0 && num(t.text) <= 30 && (!/[,.]/.test(t.text) || /[,.]5$/.test(t.text) || /[,.]0$/.test(t.text)));
    if (ints.length >= 1) {
      // Layout meist „Titel … LP … Note“: die letzte freie Zahl gehört zu den LP, Ziffern im Titel („Analysis 1“) stehen weiter vorn
      const last = ints[ints.length - 1];
      ects = num(last.text);
      used.push(last.text);
      if (ints.length > 1) unsure = true;
    }
  }
  for (const u of used) rest = rest.replace(new RegExp(`(?<![\\w,.\\-/])${u.replace(/[,.]/g, "[,.]")}(?![\\w,.\\-/])`), " ");

  return { code, semester: sem ? normalizeSemester(sem.trim()) : null, ects, grade, preliminary, status, title: cleanTitle(rest.replace(/[|;]/g, " ")), unsure };
}

/** Mit Kopfzeile: jede Zelle gehört zu einer Spalte. */
function fromCells(cells: string[], h: Header): Fields {
  const at = (i: number | undefined) => (i === undefined ? "" : (cells[i] ?? "").trim());
  const joined = cells.join(" ");
  const codeCell = at(h.code);
  const code = codeCell.match(CODE)?.[0] ?? joined.match(CODE)?.[0] ?? null;
  let preliminary = false;
  let grade: number | null = null;
  const g = at(h.grade);
  const gb = g.match(/^\(\s*(\d[,.]\d)\s*\)$/);
  if (gb) {
    preliminary = true;
    grade = gradeOf(gb[1]);
  } else if (/^\d[,.]\d$/.test(g)) grade = gradeOf(g);
  const st = [at(h.status), g].join(" ");
  let status: Fields["status"] = null;
  if (FAILED.test(st)) status = "failed";
  else if (PASSED.test(st) || /^b$/i.test(at(h.status)) || /^b$/i.test(g)) status = "passed";
  else if (OPEN.test(st)) status = "planned";
  const ectsCell = at(h.ects).replace(/\s*(LP|CP|ECTS)$/i, "");
  const ects = /^\d{1,2}(?:[,.]\d)?$/.test(ectsCell) ? num(ectsCell) : null;
  const semCell = at(h.semester);
  const sem = semCell.match(SEMESTER)?.[0] ?? null;
  const title = cleanTitle(at(h.title).replace(CODE, " "));
  return { code, semester: sem ? normalizeSemester(sem) : null, ects, grade, preliminary, status, title: title || (code ?? ""), unsure: false };
}

export function parseTranscript(text: string): ParseResult {
  const rows: CasRow[] = [];
  const seen = new Set<string>();
  let ignored = 0;
  let header: Header | null = null;
  let headerFound = false;
  for (const rawLine of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const cells = splitCells(line);
    const hd = cells.length >= 3 ? headerOf(cells) : null;
    if (hd) {
      header = hd;
      headerFound = true;
      continue;
    }
    if (SKIP.test(line) && !CODE.test(line)) {
      ignored++;
      continue;
    }
    const f = header && cells.length === header.cells ? fromCells(cells, header) : fromText(line);
    // Brauchbar nur mit Kennung oder (Titel und mindestens LP, Note oder Status)
    const hasInfo = f.ects !== null || f.grade !== null || f.status !== null;
    if (!f.title || f.title.length < 2 || (!f.code && !hasInfo)) {
      ignored++;
      continue;
    }
    let status: CasRow["status"];
    if (f.grade !== null && f.grade > 4) status = "failed";
    else if (f.status) status = f.status;
    else if (f.grade !== null && !f.preliminary) status = "passed";
    else status = "planned";
    if (f.preliminary && status === "passed") status = "planned";
    const sure = f.ects !== null && !f.unsure && (f.grade !== null || f.status !== null) && !!f.title;
    const key = f.code ?? `${normTitle(f.title)}|${f.semester ?? ""}`;
    if (seen.has(key)) {
      ignored++;
      continue;
    }
    seen.add(key);
    rows.push({
      key,
      code: f.code,
      level: f.code ? (f.code.startsWith("M-") ? "modul" : "teilleistung") : null,
      title: f.title.slice(0, 120),
      semester: f.semester,
      ects: f.ects,
      grade: f.preliminary ? null : f.grade,
      status,
      preliminary: f.preliminary,
      sure,
      note: f.preliminary && f.grade !== null ? `vorläufige Note ${String(f.grade).replace(".", ",")} (in Klammern, zählt noch nicht)` : null,
      raw: line.slice(0, 200),
    });
  }
  return { rows, ignored, headerFound };
}
