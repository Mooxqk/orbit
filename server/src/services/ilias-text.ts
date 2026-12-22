// Text der PDFs aus dem PFERD-Ordner: für die Suche im Inhalt und um den Abgabetermin eines Übungsblatts zu lesen.
// Läuft in kleinen Häppchen im Hintergrund (ein paar Dateien pro Durchgang), damit der kleine Server nicht ins Schwitzen kommt.

import fs from "node:fs";
import { extractText, getDocumentProxy } from "unpdf";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { norm } from "../lib/norm.js";
import { iliasFilePath, type IliasFile } from "./ilias.js";

/** Größere PDFs (meist eingescannte Bücher) lesen wir nicht, die Suche über den Dateinamen reicht */
export const MAX_INDEX_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 400;
/** höchstens so viele Zeichen je Datei in der Datenbank */
const MAX_TEXT_CHARS = 150_000;
/** Seiten, in denen nach Abgabetermin und Aufgaben gesucht wird */
const HEAD_PAGES = 2;

export interface PdfText {
  pages: string[];
}

/** Text je Seite, ohne Leerzeichen-Wust. Wirft bei kaputten oder geschützten Dateien. */
export async function readPdfText(file: string): Promise<PdfText> {
  const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
  const { text } = await extractText(pdf, { mergePages: false });
  return { pages: text.slice(0, MAX_PAGES).map((t) => t.replace(/\s+/g, " ").trim()) };
}

export function canIndex(f: Pick<IliasFile, "name" | "size">): boolean {
  return /\.pdf$/i.test(f.name) && f.size <= MAX_INDEX_BYTES;
}

/** Normalisierter Text für die Suche (klein, ohne Akzente), begrenzt */
export function searchableText(pages: string[]): string {
  return norm(pages.join(" ")).replace(/\s+/g, " ").trim().slice(0, MAX_TEXT_CHARS);
}

/** Erste Seiten im Original, z. B. für „Abgabe: 12.11.2026, 12:00 Uhr“ */
export function headText(pages: string[]): string {
  return pages.slice(0, HEAD_PAGES).join(" ");
}

export function storeText(db: Db, fileId: number, pages: string[], now = new Date()) {
  db.run(
    "INSERT INTO ilias_text(file_id, text, pages, indexed_at) VALUES(?, ?, ?, ?) ON CONFLICT(file_id) DO UPDATE SET text = excluded.text, pages = excluded.pages, indexed_at = excluded.indexed_at",
    fileId,
    searchableText(pages),
    pages.length,
    now.toISOString(),
  );
}

/** PDFs, die noch keinen Text haben, neue Übungsblätter zuerst, dann die neuesten */
export function unindexedFiles(db: Db, limit: number): IliasFile[] {
  return db.all<IliasFile>(
    `SELECT f.* FROM ilias_files f LEFT JOIN ilias_text t ON t.file_id = f.id
     WHERE t.file_id IS NULL AND lower(f.name) LIKE '%.pdf' AND f.size <= ?
     ORDER BY (f.auto_sheet = 'pending') DESC, f.first_seen DESC, f.id DESC LIMIT ?`,
    MAX_INDEX_BYTES,
    limit,
  );
}

export function indexBacklog(db: Db): number {
  return db.get<{ c: number }>(
    "SELECT COUNT(*) AS c FROM ilias_files f LEFT JOIN ilias_text t ON t.file_id = f.id WHERE t.file_id IS NULL AND lower(f.name) LIKE '%.pdf' AND f.size <= ?",
    MAX_INDEX_BYTES,
  )?.c ?? 0;
}

/**
 * Liest den Text einer Datei und legt ihn ab. Ist die Datei nicht lesbar (kaputt, nur Bilder, verschlüsselt),
 * bleibt ein leerer Eintrag, damit Orbit es nicht bei jedem Durchgang neu versucht.
 */
export async function indexFile(db: Db, f: IliasFile, now = new Date()): Promise<{ pages: string[] | null }> {
  const full = iliasFilePath(db, f.id);
  if (!full) {
    storeText(db, f.id, [], now);
    return { pages: null };
  }
  try {
    const { pages } = await readPdfText(full);
    storeText(db, f.id, pages, now);
    return { pages };
  } catch {
    storeText(db, f.id, [], now);
    return { pages: null };
  }
}

export interface TextHit {
  id: number;
  name: string;
  rel_path: string;
  subject_id: number | null;
  snippet: string;
}

/** Dateien, in deren Text alle Suchwörter (schon normalisiert) vorkommen, mit einem Ausschnitt um das erste Wort */
export function searchIliasText(db: Db, words: string[], limit = 5): TextHit[] {
  const ws = words.filter((w) => w.length >= 2).slice(0, 5);
  if (!ws.length || !config.iliasDir) return [];
  const rows = db.all<{ id: number; name: string; rel_path: string; subject_id: number | null; text: string }>(
    `SELECT f.id, f.name, f.rel_path, f.subject_id, t.text FROM ilias_text t JOIN ilias_files f ON f.id = t.file_id
     WHERE ${ws.map(() => "instr(t.text, ?) > 0").join(" AND ")} ORDER BY f.first_seen DESC LIMIT ?`,
    ...ws,
    limit,
  );
  return rows.map((r) => ({ id: r.id, name: r.name, rel_path: r.rel_path, subject_id: r.subject_id, snippet: snippetAround(r.text, ws[0]) }));
}

export function snippetAround(text: string, word: string, before = 40, after = 70): string {
  const i = text.indexOf(word);
  if (i < 0) return "";
  let a = Math.max(0, i - before);
  let b = Math.min(text.length, i + word.length + after);
  // an Wortgrenzen beschneiden
  if (a > 0) {
    const sp = text.indexOf(" ", a);
    if (sp >= 0 && sp < i) a = sp + 1;
  }
  if (b < text.length) {
    const sp = text.lastIndexOf(" ", b);
    if (sp > i + word.length) b = sp;
  }
  return `${a > 0 ? "…" : ""}${text.slice(a, b)}${b < text.length ? "…" : ""}`;
}
