// KI auf Wunsch, mit kleinem Verbrauch: Jedes Konto trägt seinen eigenen Anthropic-Schlüssel ein (Datenbank des Kontos).
// Der Schlüssel wird nie zurückgegeben (nur „gesetzt“ oder „nicht gesetzt“), nie ins Log geschrieben und nicht in die
// Sicherung zum Herunterladen übernommen. Ohne Schlüssel bleibt jede KI-Funktion unsichtbar, alles andere läuft wie bisher.
// Jeder Aufruf ist kurz (wenig Text hinein, wenig heraus) und wird gezählt, damit der Verbrauch sichtbar bleibt.

import type { Db } from "../db.js";
import { HttpError } from "../lib/http.js";
import { ymd } from "../lib/time.js";

export interface AiSettings {
  /** Modell für alle Funktionen; das kleine ist für diese Aufgaben schnell und billig genug */
  model: string;
  /** Aufgabe in Schritte teilen */
  steps: boolean;
  /** Karten aus Folien */
  cards: boolean;
  /** Morgen- und Abendbriefing in abwechslungsreichen Worten */
  briefing: boolean;
}

export const DEFAULT_AI: AiSettings = { model: "claude-haiku-5-5", steps: true, cards: true, briefing: true };

/** Schutz vor Schleifen und Versehen: so viele Aufrufe pro Tag und Konto höchstens */
export const MAX_CALLS_PER_DAY = 60;

const API_URL = "https://api.anthropic.com/v1/messages";
const KEY_RE = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

/** Ein HttpError, damit die Routen den deutschen Text samt Status unverändert ausgeben. */
export class AiError extends HttpError {
  constructor(message: string, status = 502) {
    super(status, message);
  }
}

export interface AiUsage {
  month: string;
  calls: number;
  inputTokens: number;
  outputTokens: number;
}

function key(db: Db): string | null {
  return db.getSetting<string | null>("ai.key", null);
}

export function aiConfigured(db: Db): boolean {
  return !!key(db);
}

export function aiSettings(db: Db): AiSettings {
  return { ...DEFAULT_AI, ...db.getSetting<Partial<AiSettings>>("ai.settings", {}) };
}

/** Ist die Funktion an und ein Schlüssel eingetragen? */
export function aiEnabled(db: Db, feature: "steps" | "cards" | "briefing"): boolean {
  return aiConfigured(db) && aiSettings(db)[feature];
}

export function aiUsage(db: Db, now = new Date()): AiUsage {
  const month = ymd(now).slice(0, 7);
  const u = db.getSetting<AiUsage | null>("ai.usage", null);
  return u && u.month === month ? u : { month, calls: 0, inputTokens: 0, outputTokens: 0 };
}

/** Für die Oberfläche: nie der Schlüssel selbst. */
export function aiStatus(db: Db, now = new Date()) {
  return { configured: aiConfigured(db), ...aiSettings(db), usage: aiUsage(db, now), maxCallsPerDay: MAX_CALLS_PER_DAY };
}

export function setAi(db: Db, patch: { key?: string | null } & Partial<AiSettings>): void {
  if (patch.key !== undefined) {
    if (patch.key === null || patch.key === "") db.deleteSetting("ai.key");
    else {
      const k = patch.key.trim();
      if (!KEY_RE.test(k)) throw new AiError("Das sieht nicht nach einem Anthropic-Schlüssel aus (er beginnt mit „sk-ant-“).", 400);
      db.setSetting("ai.key", k);
    }
  }
  const { key: _key, ...rest } = patch;
  const clean = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
  if (Object.keys(clean).length) db.setSetting("ai.settings", { ...db.getSetting<Partial<AiSettings>>("ai.settings", {}), ...clean });
}

function countCall(db: Db, now: Date, input: number, output: number) {
  const u = aiUsage(db, now);
  db.setSetting("ai.usage", { ...u, calls: u.calls + 1, inputTokens: u.inputTokens + input, outputTokens: u.outputTokens + output });
}

function dayCalls(db: Db, now: Date): number {
  const d = db.getSetting<{ date: string; calls: number } | null>("ai.day", null);
  return d && d.date === ymd(now) ? d.calls : 0;
}

export interface AskOptions {
  system: string;
  user: string;
  /** Obergrenze für die Antwort, bewusst knapp halten */
  maxTokens: number;
  temperature?: number;
  now?: Date;
}

/** Ein kurzer Aufruf. Wirft AiError mit deutschem Text, der weder Schlüssel noch Antwortinhalt enthält. */
export async function askAi(db: Db, o: AskOptions): Promise<string> {
  const k = key(db);
  if (!k) throw new AiError("Die KI ist nicht eingerichtet (Mehr → KI).", 400);
  const now = o.now ?? new Date();
  const calls = dayCalls(db, now);
  if (calls >= MAX_CALLS_PER_DAY) throw new AiError(`Heute sind schon ${MAX_CALLS_PER_DAY} KI-Aufrufe zusammengekommen. Morgen geht es weiter.`, 429);
  db.setSetting("ai.day", { date: ymd(now), calls: calls + 1 });
  let res: Response;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: { "x-api-key": k, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: aiSettings(db).model,
        max_tokens: o.maxTokens,
        temperature: o.temperature ?? 0.7,
        system: o.system,
        messages: [{ role: "user", content: o.user }],
      }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new AiError("Die KI ist gerade nicht erreichbar.");
  }
  if (res.status === 401 || res.status === 403) throw new AiError("Anthropic lehnt den Schlüssel ab. Prüfe ihn unter Mehr → KI.", 400);
  if (res.status === 429) throw new AiError("Zu viele Anfragen oder das Guthaben bei Anthropic ist aufgebraucht.", 429);
  if (!res.ok) throw new AiError(`Die KI antwortet mit einem Fehler (HTTP ${res.status}).`);
  const j = (await res.json().catch(() => null)) as { content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } } | null;
  const text = (j?.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("").trim();
  countCall(db, now, j?.usage?.input_tokens ?? 0, j?.usage?.output_tokens ?? 0);
  if (!text) throw new AiError("Die KI hat nichts geantwortet.");
  return text;
}

/** Holt das erste JSON-Array oder -Objekt aus einer Antwort (auch wenn Text oder Codezäune drumherum stehen). */
export function extractJson<T = unknown>(text: string): T | null {
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const open = text[start];
  const close = open === "[" ? "]" : "}";
  const end = text.lastIndexOf(close);
  if (end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1)) as T;
  } catch {
    return null;
  }
}
