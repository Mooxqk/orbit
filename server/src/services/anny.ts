// Zugang zu anny (KIT-Bibliothek, https://docs.anny.co/developers/api-reference/customer), ohne Browser und ohne Passwort.
// Die Anmeldung kommt einmal aus `node bib-buchen.mjs --anmelden` auf dem eigenen Rechner (Datei sitzung.json, KIT-Login mit
// Zwei-Faktor). Orbit nutzt daraus den Zugangsschlüssel und erneuert ihn selbst mit dem Erneuerungsschlüssel (OAuth „refresh_token“).
// Die Sitzung liegt pro Konto in dessen Datenbank, wird nie zurückgegeben und steht nicht in der Sicherung zum Herunterladen.
// Alle Aufrufe laufen nacheinander mit kurzer Pause, nie parallel.

import type { Db } from "../db.js";

export const API = "https://b.anny.eu/api/v1";
export const TOKEN_URL = "https://auth.anny.eu/oauth/token";
/** Öffentliche Client-ID der anny-Webseite (steht im JWT als „aud“) */
const CLIENT_ID_STANDARD = "9ecadc4d-1091-4203-8312-88cce205908f";
const ACCESS_COOKIE = "anny_shop_jwt";
const REFRESH_COOKIE = "anny_shop_refresh_token";
const REFRESH_DAYS = 7;
const TIMEOUT = 20_000;
const PAUSE_MS = 250;
export const SESSION_KEY = "library.anny.session";

export class AnnyError extends Error {
  constructor(
    message: string,
    public status?: number,
    public body?: unknown,
  ) {
    super(message);
  }
}
/** Die Anmeldung ist abgelaufen oder wurde abgelehnt: neu einrichten */
export class SessionExpired extends Error {}
/** Nicht (richtig) eingerichtet; weitere Zeiträume zu versuchen hat keinen Sinn */
export class NotConfigured extends Error {}
/** anny hat den Zeitraum noch nicht freigeschaltet: kein Fehler, später erneut versuchen */
export class NotYetOpen extends Error {}

export const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Cookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  [k: string]: unknown;
}
export interface SessionData {
  cookies: Cookie[];
  [k: string]: unknown;
}

function safeDecode(v: string): string {
  try {
    return decodeURIComponent(v);
  } catch {
    return v;
  }
}

function jwtClaims(jwt: string): { exp?: number; aud?: string } {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
  } catch {
    return {};
  }
}

/** Prüft eine hochgeladene Sitzungsdatei (Playwright storageState) und gibt die Daten zurück, sonst einen Fehlertext. */
export function parseSessionFile(text: string): { data?: SessionData; error?: string } {
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch {
    return { error: "Das ist keine gültige Sitzungsdatei (kein JSON). Gemeint ist die Datei sitzung.json aus dem Anmelde-Skript." };
  }
  const cookies = (j as { cookies?: unknown })?.cookies;
  if (!Array.isArray(cookies)) return { error: "In der Datei stehen keine Cookies. Gemeint ist die Datei sitzung.json aus dem Anmelde-Skript." };
  const isAnny = (c: Cookie, name: string) => c?.name === name && /(^|\.)anny\.eu$/.test(String(c.domain)) && !String(c.domain).includes("auth.");
  const refresh = (cookies as Cookie[]).find((c) => isAnny(c, REFRESH_COOKIE));
  if (!refresh?.value) return { error: "In der Datei fehlt die anny-Anmeldung. Bitte das Anmelde-Skript bis zur Buchungsseite durchlaufen lassen." };
  if (refresh.expires > 0 && refresh.expires * 1000 < Date.now()) return { error: "Die Anmeldung in der Datei ist abgelaufen. Bitte neu anmelden." };
  // nur was gebraucht wird: die beiden Schlüssel der Buchungsseite. Nichts von auth.anny.eu (dort liegt ein Jahr lang gültiges „angemeldet bleiben“) und nichts von anderen Seiten
  return { data: { cookies: (cookies as Cookie[]).filter(isShopCookie) } };
}

const isShopCookie = (c: Cookie) => (c?.name === ACCESS_COOKIE || c?.name === REFRESH_COOKIE) && /(^|\.)anny\.eu$/.test(String(c.domain)) && !String(c.domain).includes("auth.");

/**
 * Nur der Wert des Cookies „anny_shop_refresh_token“ (aus den Entwicklerwerkzeugen des Browsers), ohne Skript und ohne Datei.
 * Gilt als Sitzung, die Orbit sofort erneuert; der Zugangsschlüssel kommt dann von anny.
 */
export function parseRefreshToken(text: string): { data?: SessionData; error?: string } {
  const v = text.trim().replace(/^anny_shop_refresh_token\s*[=\t]\s*/i, "").replace(/^["\x27]|["\x27;]+$/g, "").trim();
  if (!v) return { error: "Das Feld ist leer." };
  if (/\s/.test(v) || v.startsWith("{") || v.length < 20 || v.length > 4000 || !/^[A-Za-z0-9._~+/=%-]+$/.test(v)) {
    return { error: "Das sieht nicht nach dem Wert des Cookies „anny_shop_refresh_token“ aus. Es ist eine lange Zeichenfolge ohne Leerzeichen. Alternativ geht die Datei sitzung.json." };
  }
  const expires = Math.floor((Date.now() + REFRESH_DAYS * 86_400_000) / 1000);
  return { data: { cookies: [{ name: REFRESH_COOKIE, value: v, domain: "anny.eu", path: "/", expires, httpOnly: true, secure: true, sameSite: "Lax" }] } };
}

/** In-Prozess-Sperre pro Schlüssel: anny entwertet bei jeder Erneuerung den alten Erneuerungsschlüssel, es darf also nur einer erneuern. */
const locks = new Map<string, Promise<unknown>>();
export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(key, run);
  try {
    return await run;
  } finally {
    if (locks.get(key) === run) locks.delete(key);
  }
}

export class Session {
  data: SessionData;
  constructor(
    private db: Db,
    private lockKey: string,
  ) {
    const d = db.getSetting<SessionData | null>(SESSION_KEY, null);
    if (!d) throw new SessionExpired("Die Anmeldung bei anny ist nicht eingerichtet.");
    this.data = d;
  }

  private cookie(name: string) {
    return this.data.cookies.find((c) => c.name === name && /(^|\.)anny\.eu$/.test(c.domain) && !c.domain.includes("auth."));
  }
  private get access(): string | null {
    const c = this.cookie(ACCESS_COOKIE);
    return c ? safeDecode(c.value) : null;
  }
  private get refresh(): string | null {
    const c = this.cookie(REFRESH_COOKIE);
    return c ? safeDecode(c.value) : null;
  }
  /** Bis wann gilt der Erneuerungsschlüssel (ms), 0 = unbekannt */
  get refreshUntil(): number {
    const c = this.cookie(REFRESH_COOKIE);
    return c && c.expires > 0 ? c.expires * 1000 : 0;
  }
  private accessValid(now = Date.now()) {
    return !!this.access && (jwtClaims(this.access).exp ?? 0) * 1000 - now > 120_000;
  }

  private setCookie(name: string, value: string, expiresSec: number) {
    let c = this.cookie(name);
    if (!c) {
      c = { name, value: "", domain: "anny.eu", path: "/", expires: -1, httpOnly: false, secure: true, sameSite: "Lax" };
      this.data.cookies.push(c);
    }
    c.value = encodeURIComponent(value);
    c.expires = expiresSec;
  }

  /** Gültiger Zugangsschlüssel; erneuert ihn bei Bedarf (läuft in weniger als 2 Minuten ab, oder `force`). */
  async token(force = false): Promise<string> {
    if (!force && this.accessValid()) return this.access!;
    return withLock(this.lockKey, async () => {
      const fresh = this.db.getSetting<SessionData | null>(SESSION_KEY, null);
      if (!fresh) throw new SessionExpired("Die Anmeldung bei anny ist nicht eingerichtet.");
      this.data = fresh; // vielleicht hat ein anderer Lauf gerade erneuert
      if (!force && this.accessValid()) return this.access!;
      return this.renew();
    });
  }

  private async renew(): Promise<string> {
    const now = Date.now();
    const rt = this.refresh;
    if (!rt) throw new SessionExpired("In der Sitzung fehlt der Erneuerungsschlüssel. Bitte bei anny neu anmelden.");
    if (this.refreshUntil && this.refreshUntil < now) throw new SessionExpired("Die Anmeldung bei anny ist abgelaufen. Bitte neu anmelden.");
    const clientId = (this.access && jwtClaims(this.access).aud) || CLIENT_ID_STANDARD;
    const r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", client_id: clientId, refresh_token: rt, scope: "" }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (r.status === 400 || r.status === 401) throw new SessionExpired("anny hat die Erneuerung der Anmeldung abgelehnt. Bitte neu anmelden.");
    if (!r.ok) throw new AnnyError(`Erneuerung der Anmeldung fehlgeschlagen (HTTP ${r.status})`, r.status);
    const j = (await r.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!j.access_token) throw new AnnyError("Erneuerung der Anmeldung ohne Zugangsschlüssel beantwortet", r.status);
    this.setCookie(ACCESS_COOKIE, j.access_token, Math.floor((now + (j.expires_in ?? 3600) * 1000) / 1000));
    if (j.refresh_token) this.setCookie(REFRESH_COOKIE, j.refresh_token, Math.floor((now + REFRESH_DAYS * 86_400_000) / 1000));
    // aufräumen: ältere Uploads enthielten mehr Cookies als nötig
    this.data.cookies = this.data.cookies.filter(isShopCookie);
    // sofort festhalten: der alte Erneuerungsschlüssel ist jetzt ungültig
    this.db.setSetting(SESSION_KEY, this.data);
    return this.access!;
  }
}

/** Ruft die Schnittstelle auf. `session` = null: ohne Anmeldung (Verfügbarkeit und Plätze sind öffentlich). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function api<T = any>(session: Session | null, method: string, path: string, o: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> {
  const url = new URL(`${API}${path}`);
  for (const [k, v] of Object.entries(o.query ?? {})) url.searchParams.set(k, v);
  const headers: Record<string, string> = { accept: "application/json", "user-agent": "orbit-bib-buchen (persönliche Buchung)" };
  if (session) headers.authorization = `Bearer ${await session.token()}`;
  if (o.body) headers["content-type"] = "application/json";
  const r = await fetch(url, { method, headers, body: o.body ? JSON.stringify(o.body) : undefined, signal: AbortSignal.timeout(TIMEOUT) });
  const text = await r.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* kein JSON */
  }
  if (r.status === 401 && session) throw new SessionExpired("anny hat den Zugangsschlüssel abgelehnt. Bitte neu anmelden.");
  if (!r.ok) throw new AnnyError(`anny antwortet auf ${method} ${path} mit ${r.status}: ${(json?.detail || json?.message || text).toString().slice(0, 200)}`, r.status, json ?? text);
  return json as T;
}

// ---------- Buchen ----------

export interface Seat {
  id: number;
  name: string;
  code: string;
}
export interface Room {
  slug: string;
  name: string;
  serviceId: number;
  seats: Seat[];
}
export interface Job {
  date: string;
  start: string;
  end: string;
}
export interface OwnBooking {
  /** anny nennt die Kennung eine UUID, ältere Antworten hatten Zahlen: beides geht */
  id: number | string;
  number: string | null;
  start: string;
  end: string;
  seat: string;
  /** voller Name des Platzes bei anny, z. B. „A2.141 Einzelarbeitsplatz“ */
  seatName: string;
  /** Buchungscode für den Check-in am Terminal (der Inhalt des QR-Codes), falls anny ihn liefert */
  code: string | null;
  checkedIn: boolean;
  /** reserved, requested, accepted, rejected, canceled oder expired (verfallen: nicht rechtzeitig eingecheckt) */
  status: string;
  /** Raum oder Bereich über dem Platz („Lesesaal Naturwissenschaften“), wenn anny ihn mitliefert */
  room: string | null;
  /** gebuchter Dienst, wenn anny ihn mitliefert */
  service: string | null;
  /** Dauer in Minuten (bei anny abgerechnete Dauer, sonst Ende minus Beginn) */
  durationMin: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  createdAt: string | null;
  canceledAt: string | null;
  /** deine eigene Notiz zur Buchung */
  note: string | null;
}
export type BookResult =
  | { kind: "booked"; seat: string; number: string | null; id: number | string | null; wish: boolean }
  | { kind: "already"; seat: string; number: string | null; id: number | string | null }
  | { kind: "skipped"; reason: string };

/** „A2.186 (Empore)“ → „A2.186“ */
export const seatCode = (text: string) => String(text).trim().split(/\s+/)[0].toUpperCase();

/** Reihenfolge der Plätze: erst die Wunschplätze (in deiner Reihenfolge), dann der Rest. */
export function seatOrder(seats: Seat[], wish: string[]): Seat[] {
  const ordered: Seat[] = [];
  for (const w of wish) {
    const hit = seats.find((p) => p.code === w.trim().toUpperCase());
    if (hit && !ordered.includes(hit)) ordered.push(hit);
  }
  return [...ordered, ...seats.filter((p) => !ordered.includes(p))];
}

/** Zeit im Format, das anny annimmt: ohne Millisekunden, mit +00:00 (mit „.000Z“ antwortet anny mit einem Serverfehler) */
export const annyTime = (v: string | number | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, "+00:00");
const hm = (iso: string) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const list = (j: any): any[] => (Array.isArray(j) ? j : (j?.data ?? []));

/** Lädt Saal, Plätze und Dienst. `roomUrl` ist die Buchungsseite des Saals (…/book/<name>). */
export async function loadRoom(roomUrl: string): Promise<Room> {
  let slug = "";
  try {
    slug = new URL(roomUrl).pathname.split("/").filter(Boolean).pop() ?? "";
  } catch {
    /* leer */
  }
  if (!slug) throw new NotConfigured("Es fehlt der Link zur Buchungsseite des Lesesaals (Bib-Seite → Automatisch buchen).");
  const room = await api(null, "GET", `/resources/${slug}`);
  const services = list(await api(null, "GET", `/resources/${slug}/services`));
  const service = services.find((d) => d.meta?.supports_instant_booking);
  if (!service) throw new NotConfigured("Für diesen Saal gibt es keinen Dienst, den man sofort buchen kann. Hat anny die Buchung umgestellt?");
  const children = list(await api(null, "GET", `/resources/${slug}/children`, { query: { "page[size]": "100" } }));
  const seats = children.map((k) => ({ id: k.id, name: k.name, code: seatCode(k.name) }));
  if (!seats.length) throw new NotConfigured("anny meldet keine Plätze für diesen Saal.");
  return { slug, name: room.name, serviceId: service.id, seats };
}

/** Ist der Platz im Zeitraum frei? */
export async function isFree(room: Room, seat: Seat, job: Job) {
  const a = await api(null, "GET", "/intervals/availability", {
    query: { resource_id: String(seat.id), service_id: String(room.serviceId), start_date: annyTime(job.start), end_date: annyTime(job.end) },
  });
  return { free: a.available === true, reason: (a.reason ?? "") as string, kind: (a.unavailability_type ?? "") as string };
}

const INACTIVE = ["canceled", "cancelled", "expired", "rejected", "declined"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const nameOf = (x: any): string => String(x?.name ?? x?.attributes?.name ?? "").trim();
const isoOrNull = (v: unknown): string | null => (typeof v === "string" && v && !Number.isNaN(Date.parse(v)) ? v : null);

/** Eine Buchung aus der Antwort von anny. Liest die flache Form (wie anny sie liefert) und tolerant auch die mit „attributes“. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mapBooking(raw: any): OwnBooking {
  const b = raw?.attributes && typeof raw.attributes === "object" ? { ...raw.attributes, ...raw } : raw;
  const start = String(b.start_date ?? "");
  const end = String(b.end_date ?? "");
  const minutes = Number(b.charged_duration);
  const span = Math.round((Date.parse(end) - Date.parse(start)) / 60_000);
  const seatName = nameOf(b.resource);
  return {
    id: b.id,
    number: b.number ?? null,
    start,
    end,
    seat: seatCode(seatName),
    seatName,
    code: typeof b.code === "string" && b.code ? b.code : null,
    checkedIn: !!b.check_in_date,
    status: String(b.status ?? ""),
    room: nameOf(b.resource?.parent) || null,
    service: nameOf(b.service) || null,
    durationMin: Number.isFinite(minutes) && minutes > 0 ? minutes : Number.isFinite(span) && span > 0 ? span : 0,
    checkedInAt: isoOrNull(b.check_in_date),
    checkedOutAt: isoOrNull(b.check_out_date),
    createdAt: isoOrNull(b.created_at),
    canceledAt: isoOrNull(b.canceled_at),
    note: typeof b.customer_note === "string" && b.customer_note.trim() ? b.customer_note.trim() : null,
  };
}

/** Deine kommenden, nicht stornierten Buchungen bei anny (so schlank wie möglich: das Buchen verlässt sich darauf) */
export async function ownBookings(session: Session): Promise<OwnBooking[]> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all: any[] = [];
  for (let page = 1; page <= 5; page++) {
    const l = list(await api(session, "GET", "/bookings", { query: { "filter[upcoming_only]": "1", include: "resource", "page[size]": "50", "page[number]": String(page) } }));
    all.push(...l);
    if (l.length < 50) break;
  }
  return all.filter((b) => !INACTIVE.includes(b.status)).map(mapBooking);
}

/**
 * Holt Buchungen für die Übersicht (nur lesend). Fragt erst mit Raum und Dienst an; lehnt anny das ab oder fehlen dann die Plätze,
 * folgt die schlanke Abfrage. So bleibt die Liste auch dann da, wenn anny die zusätzlichen Angaben nicht liefert.
 */
async function fetchBookings(session: Session, query: Record<string, string>, maxPages: number, stop?: (page: OwnBooking[]) => boolean): Promise<OwnBooking[]> {
  const run = async (include: string) => {
    const out: OwnBooking[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const l = list(await api(session, "GET", "/bookings", { query: { ...query, include, "page[size]": "50", "page[number]": String(page) } })).map(mapBooking);
      out.push(...l);
      if (l.length < 50 || stop?.(l)) break;
    }
    return out;
  };
  try {
    const rich = await run("resource,resource.parent,service");
    if (!rich.length || rich.some((b) => b.seat)) return rich;
  } catch (e) {
    if (!(e instanceof AnnyError) || ![400, 422].includes(e.status ?? 0)) throw e;
  }
  return run("resource");
}

/** Kommende, nicht stornierte Buchungen mit allem, was anny dazu liefert */
export async function upcomingBookings(session: Session): Promise<OwnBooking[]> {
  const l = await fetchBookings(session, { "filter[upcoming_only]": "1" }, 5);
  return l.filter((b) => !INACTIVE.includes(b.status));
}

/** Vergangene Buchungen der letzten Tage (auch stornierte und verfallene), die neuesten zuerst */
export async function pastBookings(session: Session, now = new Date(), days = 60, max = 40): Promise<OwnBooking[]> {
  const since = now.getTime() - days * 86_400_000;
  // neueste zuerst; lehnt anny die Sortierung ab, bleibt die Sortierung von Orbit
  const l = await fetchBookings(session, { sort: "-start_date" }, 3, (page) => page.length > 0 && page.every((b) => Date.parse(b.start) < since));
  return l
    .filter((b) => Date.parse(b.end) <= now.getTime() && Date.parse(b.end) >= since)
    .sort((a, b) => Date.parse(b.start) - Date.parse(a.start))
    .slice(0, max);
}

/**
 * Storniert eine Buchung (dokumentiert: GET /bookings/{id}/cancel mit der Anmeldung des Kunden). Gibt den Status aus der Antwort zurück.
 * Wirft bei Ablehnung einen AnnyError; bei unklarem Ausgang (Zeitüberschreitung) sieht der Aufrufer bei anny nach.
 */
export async function cancelBooking(session: Session, id: number | string): Promise<{ status: string | null }> {
  const j = await api(session, "GET", `/bookings/${encodeURIComponent(String(id))}/cancel`);
  const b = j?.data ?? j ?? {};
  const status = b.status ?? b.attributes?.status;
  return { status: typeof status === "string" ? status : null };
}
const overlaps = (b: { start: string; end: string }, job: Job) => Date.parse(b.start) < Date.parse(job.end) && Date.parse(b.end) > Date.parse(job.start);
const covers = (b: { start: string; end: string }, job: Job) => Date.parse(b.start) <= Date.parse(job.start) && Date.parse(b.end) >= Date.parse(job.end);

/** Hinweise in der Ablehnung von anny, dass kein anderer Platz hilft (Limit, Regel) */
const RULE_HINT = /booking_rule|rule_type|max_bookings|limit|maximum|quota/i;

/**
 * Bucht den Zeitraum job.start bis job.end. Wirft NotYetOpen, wenn anny ihn noch nicht freigeschaltet hat, sonst einen Fehler mit
 * deutscher Meldung. Bei unklarem Ausgang (Zeitüberschreitung, Serverfehler) wird erst bei anny nachgesehen und nie blind ein
 * zweiter Platz gebucht.
 */
export async function bookRange(session: Session, job: Job, wish: string[], room: Room): Promise<BookResult> {
  const before = (await ownBookings(session)).filter((b) => overlaps(b, job));
  const full = before.find((b) => covers(b, job));
  if (full) return { kind: "already", seat: full.seat, number: full.number, id: full.id };
  if (before.length) return { kind: "skipped", reason: `überschneidet sich mit deiner Buchung ${before[0].number ?? ""} (${hm(before[0].start)}–${hm(before[0].end)})` };

  const candidates = seatOrder(room.seats, wish);
  const wishCodes = wish.map((p) => p.trim().toUpperCase());
  const reasons = new Set<string>();
  let last = "";
  let same = 0;
  for (const seat of candidates) {
    const f = await isFree(room, seat, job);
    await pause(PAUSE_MS);
    if (!f.free) {
      if (/advance/i.test(f.kind) || /advance booking period/i.test(f.reason)) throw new NotYetOpen(`anny hat ${job.date} ${hm(job.start)}–${hm(job.end)} noch nicht freigeschaltet (${f.reason}).`);
      if (!/booked_out/i.test(f.kind)) reasons.add(f.reason || f.kind);
      continue;
    }
    try {
      const answer = await api(session, "POST", "/bookings/instant", { body: { start_date: annyTime(job.start), end_date: annyTime(job.end), resource_id: seat.id, service_id: room.serviceId } });
      const b = answer?.data ?? answer ?? {};
      if (!b.id && !b.number && !b.booking_number) {
        const there = (await ownBookings(session).catch(() => [] as OwnBooking[])).find((x) => covers(x, job));
        if (there) return { kind: "booked", seat: there.seat || seat.code, number: there.number, id: there.id, wish: wishCodes.includes(seat.code) };
        throw new Unclear(`Unklar, ob ${seat.code} am ${job.date} gebucht wurde (Antwort ohne Buchungsnummer). Es wird nicht weiter versucht, bitte bei anny nachsehen.`);
      }
      return { kind: "booked", seat: seat.code, number: b.number ?? b.booking_number ?? null, id: b.id ?? null, wish: !wishCodes.length || wishCodes.includes(seat.code) };
    } catch (e) {
      if (e instanceof SessionExpired || e instanceof Unclear) throw e;
      if (e instanceof AnnyError && e.status && [400, 409, 422].includes(e.status)) {
        // klar abgelehnt: zwischendurch vergeben (nächster Platz) oder eine Regel greift (dann hilft kein anderer Platz)
        if (RULE_HINT.test(JSON.stringify(e.body ?? ""))) throw new Error(`anny lehnt die Buchung ab: ${e.message}`);
        same = e.message === last ? same + 1 : 1;
        last = e.message;
        if (same >= 2) throw new Error(`anny lehnt die Buchung wiederholt ab: ${e.message}`);
        reasons.add(e.message);
        await pause(PAUSE_MS);
        continue;
      }
      // Unklar, ob gebucht wurde (Zeitüberschreitung, Netz, Serverfehler): bei anny nachsehen, nie blind weitermachen
      const now = (await ownBookings(session).catch(() => [] as OwnBooking[])).find((b) => covers(b, job));
      if (now) return { kind: "booked", seat: now.seat || seat.code, number: now.number, id: now.id, wish: wishCodes.includes(seat.code) };
      throw new Unclear(`Unklar, ob ${seat.code} am ${job.date} gebucht wurde (${(e as Error).message}). Es wird nicht weiter versucht, bitte bei anny nachsehen.`);
    }
  }
  const extra = reasons.size ? ` (${[...reasons].join("; ")})` : "";
  throw new Error(`Für ${job.date} ${hm(job.start)}–${hm(job.end)} ist kein Platz mehr frei${extra}.`);
}

/** Ausgang einer Buchung unklar: nichts mehr versuchen */
class Unclear extends Error {}
