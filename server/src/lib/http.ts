import { z } from "zod";

/**
 * Adresse des Aufrufers für die Login-Bremse. Orbit läuft hinter Caddy (ohne Cloudflare), und Caddy setzt X-Forwarded-For
 * selbst. Ein vom Aufrufer mitgeschickter Kopf wie cf-connecting-ip darf nicht zählen, sonst ließe sich die Bremse
 * mit einer neuen Adresse pro Versuch umgehen. Bei mehreren Einträgen gilt der letzte, den der nächste Proxy angehängt hat.
 */
export function clientIp(headers: { get(name: string): string | null | undefined }): string {
  const fwd = headers.get("x-forwarded-for");
  const last = fwd?.split(",").pop()?.trim();
  return last || "local";
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function body<T extends z.ZodTypeAny>(c: { req: { json: () => Promise<unknown> } }, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    raw = {};
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new HttpError(400, r.error.issues.map(issueText).join(" "));
  return r.data;
}

const FIELD: Record<string, string> = {
  title: "Titel",
  text: "Text",
  name: "Name",
  code: "Kürzel",
  password: "Passwort",
  subject_id: "Fach",
  subjectId: "Fach",
  due_at: "Fälligkeit",
  starts_at: "Beginn",
  start_at: "Beginn",
  end_at: "Ende",
  est_minutes: "Aufwand",
  minutes: "Minuten",
  duration_min: "Dauer",
  status: "Status",
  rating: "Bewertung",
  url: "Link",
  front: "Frage",
  back: "Antwort",
  ects: "ECTS",
  dayStart: "Frühester Beginn",
  weekendStart: "Am Wochenende ab",
  dayEnd: "Spätestes Ende",
  blockMinutes: "Blocklänge",
  minBlockMinutes: "Kürzester Block",
  breakMinutes: "Pause",
  maxBlocksPerDay: "Blöcke pro Tag",
  maxSameSubjectPerDay: "Gleiches Fach pro Tag",
  bufferMinutes: "Abstand zu Terminen",
  reviewBlocksPerDay: "Wiederholungsblöcke pro Tag",
  examPhaseDays: "Beginn der Klausurphase",
  examPhaseMaxBlocksPerDay: "Blöcke pro Tag in der Klausurphase",
  practiceDays: "Altklausuren ab",
  points: "Punkte",
  max_points: "Maximalpunkte",
  due_date: "Datum",
  note: "Notiz",
  start: "Projektbeginn",
  priorHours: "Stunden vor Orbit",
  kind: "Art des Fachs",
};

/** Validierungsfehler als verständlicher deutscher Satz. */
export function issueText(i: z.ZodIssue): string {
  const key = String(i.path[i.path.length - 1] ?? "");
  const f = FIELD[key] ?? (key ? `„${key}“` : "Eingabe");
  switch (i.code) {
    case "invalid_type":
      return i.received === "undefined" ? `${f} fehlt.` : `${f} hat das falsche Format.`;
    case "too_small":
      return i.type === "string" ? (i.minimum === 1 ? `${f} darf nicht leer sein.` : `${f} ist zu kurz.`) : i.type === "array" ? `${f}: zu wenige Einträge.` : `${f} ist zu klein.`;
    case "too_big":
      return i.type === "string" ? `${f} ist zu lang.` : i.type === "array" ? `${f}: zu viele Einträge.` : `${f} ist zu groß.`;
    case "invalid_enum_value":
      return `${f}: unbekannter Wert.`;
    case "invalid_string":
      // eigene Meldung (z. B. „Datum im Format JJJJ-MM-TT“) geht vor
      return i.message && !/^Invalid/.test(i.message) ? `${f}: ${i.message}.` : `${f} hat ein ungültiges Format.`;
    case "invalid_date":
      return `${f} ist kein gültiges Datum.`;
    default:
      return `${f}: ${i.message}`;
  }
}

/**
 * Zeitpunkt der Aktion. Offline gemerkte Aktionen schickt die App später mit dem Header
 * X-Orbit-Sent-At, damit z. B. ein Timer zur richtigen Zeit beginnt. Nur plausible Werte zählen
 * (höchstens 7 Tage alt, nicht in der Zukunft).
 */
export function actionTime(c: { req: { header: (name: string) => string | undefined } }, now = new Date()): Date {
  const h = c.req.header("x-orbit-sent-at");
  if (!h) return now;
  const t = new Date(h);
  const ms = t.getTime();
  if (Number.isNaN(ms) || ms > now.getTime() + 2 * 60_000 || ms < now.getTime() - 7 * 86_400_000) return now;
  return ms > now.getTime() ? now : t;
}

type Saved = { status: number; body: string; type: string; at: number };
const MAX_SAVED = 500;

/**
 * Schreibende Anfragen mit X-Orbit-Request-Id nur einmal ausführen. Kommt dieselbe Anfrage noch
 * einmal (die App hat nach einem Netzabbruch die Antwort nicht bekommen und sendet erneut),
 * gibt es die gespeicherte Antwort zurück.
 */
export function once() {
  const saved = new Map<string, Saved>();
  return async (c: import("hono").Context, next: () => Promise<void>) => {
    const rid = c.req.header("x-orbit-request-id");
    if (!rid || c.req.method === "GET" || rid.length > 80) return next();
    const hit = saved.get(rid);
    if (hit) return new Response(hit.body, { status: hit.status, headers: { "content-type": hit.type, "x-orbit-replayed": "1" } });
    await next();
    if (c.res.status >= 500) return;
    const body = await c.res.clone().text();
    saved.set(rid, { status: c.res.status, body, type: c.res.headers.get("content-type") ?? "application/json", at: Date.now() });
    if (saved.size > MAX_SAVED) saved.delete(saved.keys().next().value!);
  };
}

/** Wartet höchstens ms auf p, sonst gilt der alte Wert (p läuft weiter, Fehler werden geschluckt). */
export function orStale<T>(p: Promise<T>, stale: T, ms: number): Promise<T> {
  p.catch(() => undefined);
  return Promise.race([p, new Promise<T>((resolve) => setTimeout(() => resolve(stale), ms).unref?.())]);
}

/** Text für unerwartete Fehler: verständlich, mit dem Technischen in Klammern. */
export function unexpectedErrorText(err: unknown): string {
  const msg = (err as Error)?.message ?? "";
  return `Da ist in Orbit etwas schiefgegangen${msg ? ` (${msg.slice(0, 120)})` : ""}. Bitte noch einmal versuchen. Bleibt es, steht mehr im Log auf dem Server.`;
}

/**
 * Netzwerkfehler (Mensa, Wetter, Google, Notion) als kurzer deutscher Grund statt „fetch failed“.
 * Ergebnis passt in Klammern: „Mensa nicht erreichbar (keine Verbindung)“.
 */
export function netErrorText(e: unknown): string {
  const err = e as (Error & { cause?: { code?: string }; code?: string }) | undefined;
  const code = err?.cause?.code ?? err?.code ?? "";
  const msg = String(err?.message ?? e ?? "").replace(/^(Mensa|Wetter|Google Calendar|Google-Token): /, "");
  if (err?.name === "TimeoutError" || err?.name === "AbortError" || code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || /timeout|timed out|aborted/i.test(msg)) return "antwortet nicht rechtzeitig";
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "Adresse nicht gefunden, hat der Server Internet?";
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EHOSTUNREACH" || code === "ENETUNREACH" || msg === "fetch failed") return "keine Verbindung";
  const http = /^HTTP (\d{3})/.exec(msg);
  if (http) return Number(http[1]) >= 500 ? `Störung beim Anbieter, Fehler ${http[1]}` : `Fehler ${http[1]}`;
  return msg || "unbekannter Fehler";
}
