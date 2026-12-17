// Morgen- und Abendbriefing in abwechslungsreichen Worten, ab und zu mit einem trockenen Witz.
// Ein kurzer Aufruf pro Briefing (etwa 400 Tokens hinein, höchstens 260 heraus). Die Fakten liefert weiter
// Orbit: Die KI formuliert nur um, und jede Zahl und Uhrzeit aus dem Originaltext muss in der Antwort stehen,
// sonst bleibt der Originaltext. Ohne Schlüssel oder bei Fehlern ändert sich nichts.

import type { Db } from "../db.js";
import { askAi } from "./ai.js";
import type { Briefing } from "./briefing.js";

const MOODS = ["trocken", "motivierend", "gemütlich", "nerdig", "leicht sarkastisch", "warmherzig", "gelassen"];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** Stimmung und Witz richten sich nach Tag und Art, damit es abwechslungsreich ist und sich nicht mit jedem Neuladen ändert. */
export function flavor(date: string, kind: string): { mood: string; joke: boolean } {
  const h = hash(`${date}-${kind}`);
  return { mood: MOODS[h % MOODS.length], joke: (h >> 4) % 5 < 2 };
}

/** Zahlen und Uhrzeiten („9:45“, „12“, „3,5“), die im Originaltext stehen. */
export function numbersIn(s: string): string[] {
  return [...new Set(s.match(/\d+(?:[.,:]\d+)*/g) ?? [])];
}

/** Stimmen alle Zahlen des Originals mit der neuen Fassung überein? Datum „12.1.“ und „12.01.“ zählt als gleich. */
export function keepsFacts(original: string, rewritten: string): boolean {
  const norm = (n: string) => n.replace(/\b0(\d)/g, "$1");
  const have = new Set(numbersIn(rewritten).map(norm));
  return numbersIn(original).every((n) => have.has(norm(n)));
}

export function splitSentences(text: string): string[] {
  return text
    .replace(/\s*\n+\s*/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ„"])/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const KEY = (date: string, kind: string) => `ai.story.${date}.${kind}`;

interface Stored {
  sentences: string[];
  plain: string[];
}

/** Legt eine schon geschriebene KI-Fassung über das Briefing (ohne neuen Aufruf). */
export function overlayAiStory(db: Db, b: Briefing): void {
  const s = db.getSetting<Stored | null>(KEY(b.date, b.kind), null);
  if (!s) return;
  b.storyPlain = b.story ?? s.plain;
  b.story = s.sentences;
  b.storyAi = true;
}

/** Schreibt das Briefing neu, wenn noch keine KI-Fassung für diesen Tag existiert. Gibt true zurück, wenn eine entstanden ist. */
export async function writeAiStory(db: Db, b: Briefing, now = new Date()): Promise<boolean> {
  if (b.storyAi || !b.story?.length) return false;
  const plain = b.story;
  const f = flavor(b.date, b.kind);
  const openings = db.getSetting<string[]>("ai.openings", []);
  const user = [
    `Art: ${b.kind === "morning" ? "Morgenbriefing" : "Abendbriefing"} am ${b.dateLabel}`,
    `Stimmung: ${f.mood}`,
    `Witz: ${f.joke ? "ja, ein kurzer trockener Satz, passend zum Tag" : "nein"}`,
    openings.length ? `Nicht wieder so anfangen: ${openings.map((o) => `„${o}“`).join(", ")}` : "",
    "Fakten:",
    ...plain.map((s) => `- ${s}`),
  ]
    .filter(Boolean)
    .join("\n");
  const text = await askAi(db, {
    system:
      "Du schreibst Max, Informatik-Student am KIT, sein Briefing: 3 bis 6 kurze Sätze auf Deutsch, du-Form, wie ein aufmerksamer Mitbewohner. Nimm alle Fakten, Zahlen, Uhrzeiten, Namen und Orte genau so aus der Liste und erfinde nichts dazu. Du darfst umstellen und Unwichtiges weglassen, aber nie Klausuren, Fristen, Buchungen, Regen oder Frost. Kein Gruß am Anfang (steht schon darüber), keine Aufzählung, keine Emojis. Witze nie über Prüfungsangst oder Fristen.",
    user,
    maxTokens: 260,
    temperature: 0.9,
    now,
  });
  const sentences = splitSentences(text);
  if (sentences.length < 2 || !keepsFacts(plain.join(" "), sentences.join(" "))) return false;
  db.setSetting(KEY(b.date, b.kind), { sentences, plain } satisfies Stored);
  db.setSetting("ai.openings", [sentences[0].split(/\s+/).slice(0, 4).join(" "), ...openings].slice(0, 3));
  b.storyPlain = plain;
  b.story = sentences;
  b.storyAi = true;
  return true;
}
