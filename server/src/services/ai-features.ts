// KI-Funktionen mit kleinem Verbrauch: Aufgabe in Schritte teilen und Karteikarten aus Folien (PDF aus dem PFERD-Ordner).
// Jede Antwort wird geprüft und zurechtgestutzt; gespeichert wird erst, wenn du es in Orbit bestätigst.

import fs from "node:fs";
import path from "node:path";
import { extractText, getDocumentProxy } from "unpdf";
import type { Db } from "../db.js";
import { HttpError } from "../lib/http.js";
import { askAi, extractJson } from "./ai.js";
import { iliasFilePath, scanIlias, type IliasFile } from "./ilias.js";
import { getTask } from "./tasks.js";

const clean = (s: unknown, max: number): string => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

// ---------- Aufgabe in Schritte teilen ----------

export const MAX_STEPS = 6;

/** Prüft die Antwort der KI: Liste kurzer Texte, höchstens 6, ohne Doppelte und Nummerierung. */
export function parseSteps(text: string): string[] {
  const raw = extractJson<unknown[]>(text);
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw) {
    const s = clean(typeof r === "string" ? r : (r as { step?: unknown; title?: unknown })?.step ?? (r as { title?: unknown })?.title, 80).replace(/^\s*(\d+[.)]|[-*•])\s*/, "");
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out.slice(0, MAX_STEPS);
}

export async function suggestSteps(db: Db, taskId: number): Promise<string[]> {
  const t = getTask(db, taskId);
  if (!t) throw new HttpError(404, "Aufgabe nicht gefunden");
  const subject = t.subject_id ? db.get<{ name: string }>("SELECT name FROM subjects WHERE id = ?", t.subject_id)?.name : null;
  const user = [`Aufgabe: ${clean(t.title, 200)}`, subject ? `Fach: ${subject}` : "", t.notes ? `Notizen: ${clean(t.notes, 400)}` : ""].filter(Boolean).join("\n");
  const text = await askAi(db, {
    system:
      "Du hilfst einem Informatik-Studenten, eine Aufgabe anzufangen. Teile sie in 3 bis 6 kleine, konkrete Schritte, jeder höchstens 70 Zeichen, auf Deutsch, im Imperativ, der erste Schritt klein genug für fünf Minuten. Erfinde keine Fakten. Antworte nur mit einem JSON-Array aus Texten.",
    user,
    maxTokens: 250,
    temperature: 0.4,
  });
  const steps = parseSteps(text);
  if (!steps.length) throw new HttpError(502, "Die KI hat keine brauchbaren Schritte geliefert. Versuche es noch einmal.");
  return steps;
}

// ---------- Karteikarten aus Folien ----------

/** So viele Seiten und Zeichen gehen höchstens in einen Aufruf (etwa 3000 Wörter, damit der Verbrauch klein bleibt). */
export const MAX_SLIDE_PAGES = 15;
export const MAX_SLIDE_CHARS = 9000;
const MAX_PDF_BYTES = 40 * 1024 * 1024;

export interface SlideFile {
  id: number;
  name: string;
  course: string;
  path: string;
  modified: string;
  isNew: boolean;
}

/** PDFs eines Fachs aus dem PFERD-Ordner, die zuletzt geänderten zuerst. Scannt vorher kurz nach, damit die aktuellen Folien da sind. */
export function slideFiles(db: Db, subjectId: number, now = new Date()): SlideFile[] {
  const last = db.getSetting<{ at: string } | null>("ilias.lastScan", null);
  if (!last || now.getTime() - new Date(last.at).getTime() > 5 * 60_000) scanIlias(db, undefined, now);
  return db
    .all<IliasFile>("SELECT * FROM ilias_files WHERE subject_id = ? AND lower(name) LIKE '%.pdf' ORDER BY mtime DESC, rel_path LIMIT 80", subjectId)
    .map((f) => ({ id: f.id, name: f.name, course: f.course, path: f.rel_path, modified: f.mtime, isNew: f.read_at === null }));
}

/** Text je Seite, ohne Leerzeichen-Wust. Seiten ohne Text (nur Bilder) bleiben leer. */
export async function pdfPages(file: string): Promise<string[]> {
  if (fs.statSync(file).size > MAX_PDF_BYTES) throw new HttpError(400, "Die Datei ist zu groß (mehr als 40 MB).");
  const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
  const { text } = await extractText(pdf, { mergePages: false });
  return text.map((t) => t.replace(/\s+/g, " ").trim());
}

/** Wählt die Seiten (1-basiert, von–bis) und baut den Text für die KI. */
export function slideText(pages: string[], from?: number, to?: number): { text: string; from: number; to: number; truncated: boolean } {
  const a = Math.max(1, from ?? 1);
  const b = Math.min(pages.length, to ?? a + MAX_SLIDE_PAGES - 1, a + MAX_SLIDE_PAGES - 1);
  let text = "";
  let last = a - 1;
  let truncated = (to ?? 0) > b;
  for (let p = a; p <= b; p++) {
    const part = pages[p - 1];
    if (!part) {
      last = p;
      continue;
    }
    const piece = `[Folie ${p}] ${part}\n`;
    if (text.length + piece.length > MAX_SLIDE_CHARS) {
      truncated = true;
      break;
    }
    text += piece;
    last = p;
  }
  return { text: text.trim(), from: a, to: last, truncated };
}

export interface AiCard {
  front: string;
  back: string;
}

/** Prüft die Antwort der KI: Frage und Antwort als Text, gekürzt, ohne Doppelte, höchstens 15. */
export function parseCards(text: string): AiCard[] {
  const raw = extractJson<unknown[]>(text);
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AiCard[] = [];
  for (const r of raw) {
    const o = r as { front?: unknown; back?: unknown };
    const front = clean(o?.front, 200);
    const back = clean(o?.back, 500);
    if (front && back && !seen.has(front.toLowerCase())) {
      seen.add(front.toLowerCase());
      out.push({ front, back });
    }
  }
  return out.slice(0, 15);
}

const CARD_SYSTEM =
  "Du erstellst Karteikarten aus Vorlesungsfolien für ein Informatik-Studium. Regeln: 4 bis 12 Karten, nur Inhalte, die im Text stehen, nichts dazuerfinden. Frage kurz und eindeutig, Antwort höchstens zwei Sätze. Keine Karten zu Organisatorischem (Termine, Übungsbetrieb, Literatur). Sprache der Folien beibehalten. Antworte nur mit einem JSON-Array aus Objekten mit \"front\" und \"back\".";

async function cardsFor(db: Db, text: string) {
  const answer = await askAi(db, { system: CARD_SYSTEM, user: text, maxTokens: 1400, temperature: 0.3 });
  const cards = parseCards(answer);
  if (!cards.length) throw new HttpError(502, "Die KI hat keine brauchbaren Karten geliefert. Versuche es mit anderen Seiten.");
  return cards;
}

/** Karten aus einer PDF-Datei im ILIAS-Ordner (Seiten von–bis, höchstens 15 Seiten pro Aufruf). */
export async function cardsFromSlides(db: Db, fileId: number, from?: number, to?: number) {
  const file = iliasFilePath(db, fileId);
  if (!file) throw new HttpError(404, "Die Datei gibt es nicht mehr. Läuft die ILIAS-Synchronisation?");
  if (!/\.pdf$/i.test(file)) throw new HttpError(400, "Nur PDF-Folien kann Orbit lesen.");
  const pages = await pdfPages(file).catch((e) => {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, "Die PDF-Datei lässt sich nicht lesen.");
  });
  if (from && from > pages.length) throw new HttpError(400, `Die Datei hat nur ${pages.length} Seiten.`);
  const sel = slideText(pages, from, to);
  if (sel.text.length < 40) throw new HttpError(400, "Auf diesen Seiten steht kaum Text (vielleicht nur Bilder).");
  return { file: path.basename(file), pages: { from: sel.from, to: sel.to, of: pages.length }, truncated: sel.truncated, cards: await cardsFor(db, sel.text) };
}

/** Karten aus eingefügtem Text (für Konten ohne ILIAS-Ordner, oder wenn die Folien woanders liegen). */
export async function cardsFromText(db: Db, text: string) {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length < 40) throw new HttpError(400, "Der Text ist zu kurz für Karten.");
  return { file: null, pages: null, truncated: t.length > MAX_SLIDE_CHARS, cards: await cardsFor(db, t.slice(0, MAX_SLIDE_CHARS)) };
}
