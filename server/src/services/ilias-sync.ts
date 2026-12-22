// Alles, was nach einem PFERD-Lauf passiert: Ordner einlesen, Mitteilung „Neues Übungsblatt in OS“, PDF-Text für die
// Suche lesen und aus neuen Übungsblättern ein Blatt in Orbit anlegen (mit Abgabetermin, wenn er im Blatt steht).

import path from "node:path";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { andList } from "../lib/time.js";
import { HttpError } from "../lib/http.js";
import { scanIlias, iliasFilePath, BULK_FILES, type FreshFile, type IliasFile } from "./ilias.js";
import { findDueDate, sheetNumberFromName, sheetTitleFromName, type IliasKind } from "./ilias-kind.js";
import { canIndex, headText, indexFile, indexBacklog, readPdfText, storeText, unindexedFiles } from "./ilias-text.js";
import { inQuietHours, sendPush, type PushPayload } from "./push.js";
import { pferdStatus } from "./pferd-status.js";
import { createSheet, listSheets, pushSheet, updateSheet, type Sheet } from "./sheets.js";

/* ------------------------------------------------ Mitteilung */

const WORDS: Partial<Record<IliasKind, { one: string; many: string; news: string; changed: string }>> = {
  sheet: { one: "Übungsblatt", many: "Übungsblätter", news: "Neues Übungsblatt", changed: "Übungsblatt aktualisiert" },
  sheet_solution: { one: "Lösung", many: "Lösungen", news: "Neue Lösung", changed: "Lösung aktualisiert" },
  slides: { one: "Foliensatz", many: "Foliensätze", news: "Neue Folien", changed: "Folien aktualisiert" },
  script: { one: "Skript", many: "Skripte", news: "Neues Skript", changed: "Skript aktualisiert" },
  exam: { one: "Klausur", many: "Klausuren", news: "Neue Klausur", changed: "Klausur aktualisiert" },
  exam_solution: { one: "Klausurlösung", many: "Klausurlösungen", news: "Neue Klausurlösung", changed: "Klausurlösung aktualisiert" },
  tutorial: { one: "Tutoriumsmaterial", many: "Tutoriumsmaterial", news: "Neues Tutoriumsmaterial", changed: "Tutoriumsmaterial aktualisiert" },
};

/** Text der Mitteilung zu neuen und geänderten Dateien, null wenn nichts Wichtiges dabei ist. `codeOf` liefert das Fachkürzel. */
export function newsPush(fresh: FreshFile[], codeOf: (subjectId: number) => string | undefined): PushPayload | null {
  if (fresh.length > BULK_FILES) return null;
  const items = fresh.filter((f) => f.subject_id && WORDS[f.kind]);
  if (!items.length) return null;
  const url = "/mehr/ilias";
  const code = (f: FreshFile) => codeOf(f.subject_id!) ?? f.course;
  if (items.length === 1) {
    const f = items[0];
    const w = WORDS[f.kind]!;
    return { title: `${f.changed ? w.changed : w.news} in ${code(f)}`, body: f.name.replace(/\.[^.]+$/, "").replace(/_+/g, " ").trim(), url, tag: "ilias-news" };
  }
  const bySubject = new Map<string, Map<IliasKind, number>>();
  for (const f of items) {
    const m = bySubject.get(code(f)) ?? new Map<IliasKind, number>();
    m.set(f.kind, (m.get(f.kind) ?? 0) + 1);
    bySubject.set(code(f), m);
  }
  const body = [...bySubject.entries()]
    .map(([c, kinds]) => `${c}: ${andList([...kinds.entries()].map(([k, n]) => `${n} ${n === 1 ? WORDS[k]!.one : WORDS[k]!.many}`))}`)
    .join(" · ");
  return { title: bySubject.size === 1 ? `Neu in ${[...bySubject.keys()][0]}` : "Neu in ILIAS", body: body.slice(0, 240), url, tag: "ilias-news" };
}

export async function notifyFresh(db: Db, fresh: FreshFile[]): Promise<boolean> {
  const codes = new Map(db.all<{ id: number; code: string }>("SELECT id, code FROM subjects").map((s) => [s.id, s.code]));
  const payload = newsPush(fresh, (id) => codes.get(id));
  if (!payload) return false;
  const r = await sendPush(db, payload).catch(() => ({ sent: 0, failed: 0 }));
  return r.sent > 0;
}

/* ------------------------------------------------ Blatt aus der Datei */

/** Aus einer Übungsblatt-Datei ein Orbit-Blatt machen. Gibt es das Blatt (gleiche Nummer im Fach) schon, bleibt es, nur ein fehlender Termin wird ergänzt. */
export async function createSheetFromFile(db: Db, f: IliasFile, text: string | null, now = new Date()): Promise<{ sheet: Sheet; created: boolean } | null> {
  const subject = f.subject_id ? db.get<{ id: number; archived: number }>("SELECT id, archived FROM subjects WHERE id = ?", f.subject_id) : undefined;
  if (!f.subject_id || !subject || subject.archived) {
    db.run("UPDATE ilias_files SET auto_sheet = 'done' WHERE id = ?", f.id);
    return null;
  }
  const folder = path.basename(path.dirname(f.rel_path));
  const number = sheetNumberFromName(f.name) ?? sheetNumberFromName(folder);
  const title = number ? `Blatt ${number}` : sheetTitleFromName(f.name);
  let due = text ? findDueDate(text, now) : null;
  // ein Termin, der lange vorbei ist, stammt vermutlich aus einem anderen Datum im Text
  if (due && new Date(due.due_at).getTime() < now.getTime() - 45 * 86_400_000) due = null;

  const existing = listSheets(db, f.subject_id).find((s) => (number !== null ? s.number === number : s.title.trim().toLowerCase() === title.toLowerCase()));
  db.run("UPDATE ilias_files SET auto_sheet = 'done' WHERE id = ?", f.id);
  if (existing) {
    if (!existing.due_at && due) {
      const s = updateSheet(db, existing.id, { due_at: due.due_at, due_all_day: due.all_day }, now);
      if (s) await pushSafe(db, s.id);
      return { sheet: s ?? existing, created: false };
    }
    return { sheet: existing, created: false };
  }
  const note = `Aus ILIAS: ${f.rel_path}${due ? `. Abgabe aus dem Blatt gelesen („${due.source}“), bitte prüfen.` : ""}`;
  const sheet = createSheet(db, { subject_id: f.subject_id, number, title, due_at: due?.due_at ?? null, due_all_day: due?.all_day ?? false, note }, now);
  await pushSafe(db, sheet.id, true);
  return { sheet, created: true };
}

async function pushSafe(db: Db, id: number, create = false) {
  try {
    await pushSheet(db, id, create ? { create: true } : {});
  } catch (e) {
    console.warn("[ilias] Notion-Abgleich des Blatts:", (e as Error).message);
  }
}

/** Auf Knopfdruck: Blatt aus einer beliebigen ILIAS-Datei anlegen (liest den Text gleich selbst). */
export async function createSheetNow(db: Db, fileId: number, now = new Date()): Promise<{ sheet: Sheet; created: boolean } | null> {
  const f = db.get<IliasFile>("SELECT * FROM ilias_files WHERE id = ?", fileId);
  if (!f) return null;
  if (f.kind && f.kind !== "sheet" && f.kind !== "other") throw new HttpError(400, "Aus Folien, Klausuren und Lösungen legt Orbit kein Übungsblatt an.");
  let text: string | null = null;
  const full = canIndex(f) ? iliasFilePath(db, f.id) : null;
  if (full) {
    try {
      const { pages } = await readPdfText(full);
      storeText(db, f.id, pages, now);
      text = headText(pages);
    } catch {
      text = null;
    }
  }
  return createSheetFromFile(db, f, text, now);
}

/* ------------------------------------------------ Hintergrundarbeit */

/** Liest den Text von ein paar PDFs und legt dabei Blätter für neue Übungsblätter an. */
export async function processIlias(db: Db, now = new Date(), limit = 4): Promise<{ indexed: number; sheets: number; remaining: number }> {
  let sheets = 0;
  const make = async (f: IliasFile, text: string | null) => {
    try {
      if ((await createSheetFromFile(db, f, text, now))?.created) sheets++;
    } catch (e) {
      console.warn("[ilias] Blatt anlegen:", (e as Error).message);
    }
  };
  // Blätter, die sich nicht lesen lassen (kein PDF, zu groß), ohne Termin anlegen
  for (const f of db.all<IliasFile>("SELECT * FROM ilias_files WHERE auto_sheet = 'pending'")) {
    if (!canIndex(f)) await make(f, null);
  }
  let indexed = 0;
  for (const f of unindexedFiles(db, limit)) {
    const { pages } = await indexFile(db, f, now);
    indexed++;
    if (f.auto_sheet === "pending") await make(f, pages ? headText(pages) : null);
  }
  return { indexed, sheets, remaining: indexBacklog(db) };
}

const running = new WeakMap<Db, Promise<unknown>>();

/** Ordner einlesen, Mitteilung schicken, Texte lesen und Blätter anlegen. Läuft pro Datenbank nur einmal gleichzeitig. */
export async function syncIlias(db: Db, now = new Date()): Promise<{ scanned: number; added: number; error?: string; sheets: number }> {
  const prev = running.get(db);
  if (prev) await prev.catch(() => undefined);
  const job = (async () => {
    const scan = scanIlias(db, config.iliasDir, now);
    if (scan.error) return { scanned: scan.scanned, added: 0, error: scan.error, sheets: 0 };
    await notifyFresh(db, scan.fresh);
    const p = await processIlias(db, now);
    return { scanned: scan.scanned, added: scan.added, sheets: p.sheets };
  })();
  running.set(db, job);
  try {
    return await job;
  } finally {
    if (running.get(db) === job) running.delete(db);
  }
}

/**
 * Läuft jede Minute: Hat PFERD einen Lauf beendet, gleich einlesen (statt bis zum nächsten Viertelstunden-Takt zu warten).
 * Und bei einem neuen Problem (abgelaufenes Passwort …) eine Mitteilung schicken, einmal pro Problem.
 */
export async function watchPferd(db: Db, now = new Date()): Promise<void> {
  const st = pferdStatus(now);
  if (!st.available) return;
  const seen = db.getSetting<{ finishedAt: string | null; problem: string | null }>("pferd.seen", { finishedAt: null, problem: null });
  if (st.finishedAt && st.finishedAt !== seen.finishedAt) await syncIlias(db, now);
  // „netz“ ist meist nur eine kurze Störung bei ILIAS, „stumm“ und „ohne-config“ kommen bei der Einrichtung vor
  const code = st.problem && !["netz", "stumm", "ohne-config"].includes(st.problem.code) ? st.problem.code : null;
  let problem = seen.problem;
  if (code !== seen.problem) {
    if (code && !inQuietHours(db, now)) {
      await sendPush(db, { title: `ILIAS-Abgleich: ${st.problem!.title}`, body: st.problem!.hint.slice(0, 220), url: "/mehr/ilias", tag: "pferd-problem" }).catch(() => undefined);
      problem = code;
    } else if (!code) problem = null;
  }
  db.setSetting("pferd.seen", { finishedAt: st.finishedAt, problem });
}
