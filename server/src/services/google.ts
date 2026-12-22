import fs from "node:fs";
import type { Db } from "../db.js";
import { config } from "../config.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";
const SCOPES = ["https://www.googleapis.com/auth/calendar", "openid", "email"];

export const ORBIT_CALENDAR_NAME = "Orbit Lernen";

interface Tokens {
  access_token: string;
  refresh_token?: string;
  expires_at: number;
  email?: string;
}

export interface CalendarEvent {
  id: string;
  calendarId: string;
  calendarName?: string;
  title: string;
  start: string; // ISO
  end: string; // ISO
  allDay: boolean;
  location?: string;
  color?: string;
  orbit?: boolean;
}

export interface CalendarInfo {
  id: string;
  name: string;
  color?: string;
  primary: boolean;
  selected: boolean;
  accessRole: string;
}

export class GoogleNotConnected extends Error {
  constructor() {
    super("Google Calendar ist nicht verbunden");
  }
}

export function googleConfigured(): boolean {
  return Boolean(config.google.clientId && config.google.clientSecret);
}

export function redirectUri(): string {
  return `${config.publicUrl}/api/google/callback`;
}

export function authUrl(state: string): string {
  const p = new URLSearchParams({
    client_id: config.google.clientId ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  return `${AUTH_URL}?${p}`;
}

async function tokenRequest(body: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json()) as Record<string, unknown>;
  if (!res.ok) throw new Error(`Google-Token: ${json.error_description ?? json.error ?? res.status}`);
  return json;
}

function emailFromIdToken(idToken: unknown): string | undefined {
  if (typeof idToken !== "string") return undefined;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8"));
    return payload.email;
  } catch {
    return undefined;
  }
}

export async function exchangeCode(db: Db, code: string): Promise<void> {
  const j = await tokenRequest({
    code,
    client_id: config.google.clientId ?? "",
    client_secret: config.google.clientSecret ?? "",
    redirect_uri: redirectUri(),
    grant_type: "authorization_code",
  });
  const tokens: Tokens = {
    access_token: String(j.access_token),
    refresh_token: j.refresh_token ? String(j.refresh_token) : db.getSetting<Tokens | null>("google.tokens", null)?.refresh_token,
    expires_at: Date.now() + Number(j.expires_in ?? 3600) * 1000 - 60_000,
    email: emailFromIdToken(j.id_token),
  };
  db.setSetting("google.tokens", tokens);
  db.deleteSetting("google.lostAt");
}

/** Demo-Modus: Termine aus einer Datei (ORBIT_DEMO_EVENTS), kein Zugriff auf Google. */
function demoEvents(from: Date, to: Date): CalendarEvent[] | null {
  if (!config.demoEventsFile) return null;
  const all = JSON.parse(fs.readFileSync(config.demoEventsFile, "utf8")) as CalendarEvent[];
  return all.filter((e) => new Date(e.start) < to && new Date(e.end) > from);
}

export function isDemo() {
  return Boolean(config.demoEventsFile);
}

export function googleStatus(db: Db): { configured: boolean; connected: boolean; email?: string; redirectUri: string } {
  if (isDemo()) return { configured: true, connected: true, email: "Demo-Kalender", redirectUri: redirectUri() };
  const t = db.getSetting<Tokens | null>("google.tokens", null);
  return { configured: googleConfigured(), connected: Boolean(t?.refresh_token), email: t?.email, redirectUri: redirectUri() };
}

export function disconnectGoogle(db: Db) {
  db.deleteSetting("google.tokens");
  db.run("DELETE FROM cache WHERE key LIKE 'gcal:%'");
}

async function accessToken(db: Db): Promise<string> {
  const t = db.getSetting<Tokens | null>("google.tokens", null);
  if (!t?.refresh_token) throw new GoogleNotConnected();
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  let j: Record<string, unknown>;
  try {
    j = await tokenRequest({
      client_id: config.google.clientId ?? "",
      client_secret: config.google.clientSecret ?? "",
      refresh_token: t.refresh_token,
      grant_type: "refresh_token",
    });
  } catch (e) {
    // Zugriff widerrufen oder abgelaufen (z. B. Google-Projekt noch im Testmodus: 7 Tage): sauber trennen
    if (/invalid_grant|expired|revoked/i.test((e as Error).message)) {
      db.deleteSetting("google.tokens");
      db.setSetting("google.lostAt", new Date().toISOString());
      throw new Error("Google-Zugriff ist abgelaufen. Unter Einstellungen › Verbindungen neu verbinden.");
    }
    throw e;
  }
  const next: Tokens = { ...t, access_token: String(j.access_token), expires_at: Date.now() + Number(j.expires_in ?? 3600) * 1000 - 60_000 };
  db.setSetting("google.tokens", next);
  return next.access_token;
}

async function api<T>(db: Db, method: string, path: string, body?: unknown, query?: Record<string, string>): Promise<T> {
  const token = await accessToken(db);
  const url = `${API}${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
  const res = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!res.ok) {
    if (res.status === 410 || res.status === 404) {
      const err = new Error(`Google Calendar: nicht gefunden (${res.status})`);
      (err as Error & { status: number }).status = res.status;
      throw err;
    }
    throw new Error(`Google Calendar: HTTP ${res.status} ${text.slice(0, 200)}`);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

interface GCalendarListEntry {
  id: string;
  summary: string;
  summaryOverride?: string;
  backgroundColor?: string;
  primary?: boolean;
  selected?: boolean;
  accessRole: string;
}

export async function listCalendars(db: Db): Promise<CalendarInfo[]> {
  if (isDemo()) return [{ id: "demo", name: "Uni (Demo)", primary: true, selected: true, accessRole: "owner" }];
  const j = await api<{ items: GCalendarListEntry[] }>(db, "GET", "/users/me/calendarList", undefined, { maxResults: "250" });
  const chosen = db.getSetting<string[] | null>("google.readCalendars", null);
  return j.items.map((c) => ({
    id: c.id,
    name: c.summaryOverride ?? c.summary,
    color: c.backgroundColor,
    primary: Boolean(c.primary),
    selected: chosen ? chosen.includes(c.id) : Boolean(c.selected || c.primary),
    accessRole: c.accessRole,
  }));
}

interface GEvent {
  id: string;
  status?: string;
  summary?: string;
  location?: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  transparency?: string;
  extendedProperties?: { private?: Record<string, string> };
}

function normalizeEvent(e: GEvent, cal: { id: string; name?: string; color?: string }, orbitCalId?: string): CalendarEvent | null {
  if (e.status === "cancelled") return null;
  const allDay = Boolean(e.start.date && !e.start.dateTime);
  const start = allDay ? new Date(`${e.start.date}T00:00:00`) : new Date(e.start.dateTime!);
  const end = allDay ? new Date(`${e.end.date}T00:00:00`) : new Date(e.end.dateTime!);
  return {
    id: e.id,
    calendarId: cal.id,
    calendarName: cal.name,
    title: e.summary ?? "(ohne Titel)",
    start: start.toISOString(),
    end: end.toISOString(),
    allDay,
    location: e.location,
    color: cal.color,
    orbit: cal.id === orbitCalId || e.extendedProperties?.private?.orbit === "1",
  };
}

/** Termine aller gelesenen Kalender im Zeitraum. Ergebnisse werden 10 Minuten gecacht. */
export async function listEvents(db: Db, from: Date, to: Date, opts: { maxAgeMin?: number } = {}): Promise<CalendarEvent[]> {
  const demo = demoEvents(from, to);
  if (demo) return demo;
  const key = `gcal:${from.toISOString()}:${to.toISOString()}`;
  const cached = db.getCache<CalendarEvent[]>(key);
  if (cached && Date.now() - cached.fetchedAt.getTime() < (opts.maxAgeMin ?? 10) * 60_000) return cached.value;
  const cals = (await listCalendars(db)).filter((c) => c.selected);
  const orbitCalId = db.getSetting<string | null>("google.orbitCalendarId", null) ?? undefined;
  const out: CalendarEvent[] = [];
  for (const cal of cals) {
    if (cal.id === orbitCalId) continue; // Lernblöcke kommen aus der eigenen Datenbank
    let pageToken: string | undefined;
    do {
      const q: Record<string, string> = {
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        singleEvents: "true",
        orderBy: "startTime",
        maxResults: "250",
      };
      if (pageToken) q.pageToken = pageToken;
      const j = await api<{ items: GEvent[]; nextPageToken?: string }>(db, "GET", `/calendars/${encodeURIComponent(cal.id)}/events`, undefined, q);
      for (const e of j.items) {
        if (e.transparency === "transparent" && !e.start.date) continue; // "frei" markierte Termine blockieren nicht
        const n = normalizeEvent(e, { id: cal.id, name: cal.name, color: cal.color }, orbitCalId);
        if (n && !n.orbit) out.push(n);
      }
      pageToken = j.nextPageToken;
    } while (pageToken);
  }
  out.sort((a, b) => a.start.localeCompare(b.start));
  db.run("DELETE FROM cache WHERE key LIKE 'gcal:%' AND fetched_at < ?", new Date(Date.now() - 86_400_000).toISOString());
  db.setCache(key, out);
  return out;
}

/** Legt den Kalender "Orbit Lernen" an, falls er fehlt. */
export async function ensureOrbitCalendar(db: Db): Promise<string> {
  const existing = db.getSetting<string | null>("google.orbitCalendarId", null);
  if (existing) {
    try {
      await api(db, "GET", `/calendars/${encodeURIComponent(existing)}`);
      return existing;
    } catch (e) {
      if ((e as { status?: number }).status !== 404 && (e as { status?: number }).status !== 410) throw e;
    }
  }
  const cals = await listCalendars(db);
  const found = cals.find((c) => c.name === ORBIT_CALENDAR_NAME && c.accessRole === "owner");
  if (found) {
    db.setSetting("google.orbitCalendarId", found.id);
    return found.id;
  }
  const created = await api<{ id: string }>(db, "POST", "/calendars", {
    summary: ORBIT_CALENDAR_NAME,
    description: "Lernblöcke und Treffen mit Freunden, geplant von Orbit",
    timeZone: config.timezone,
  });
  db.setSetting("google.orbitCalendarId", created.id);
  return created.id;
}

export interface OrbitEventInput {
  title: string;
  description?: string;
  start: Date;
  end: Date;
  colorId?: string;
  location?: string;
  /** Lernblock (blockId) oder Treffen mit Freunden (meetupId); steuert die Markierung im Eintrag */
  blockId?: number;
  meetupId?: number;
}

export async function insertOrbitEvent(db: Db, calId: string, ev: OrbitEventInput): Promise<string> {
  const j = await api<{ id: string }>(db, "POST", `/calendars/${encodeURIComponent(calId)}/events`, {
    summary: ev.title,
    description: ev.description,
    ...(ev.location ? { location: ev.location } : {}),
    start: { dateTime: ev.start.toISOString(), timeZone: config.timezone },
    end: { dateTime: ev.end.toISOString(), timeZone: config.timezone },
    colorId: ev.colorId,
    reminders: { useDefault: false, overrides: [] },
    extendedProperties: { private: ev.meetupId !== undefined ? { orbit: "1", meetup: "1", meetupId: String(ev.meetupId) } : { orbit: "1", blockId: String(ev.blockId ?? "") } },
  });
  return j.id;
}

/**
 * IDs aller von Orbit angelegten Einträge im Orbit-Kalender ab jetzt (eigene Einträge von Max bleiben unberührt).
 * `kind` trennt Lernblöcke von Treffen mit Freunden, damit der Abgleich der einen nicht die anderen löscht.
 */
export async function listFutureOrbitEventIds(db: Db, calId: string, from: Date, kind: "block" | "meetup" = "block"): Promise<string[]> {
  if (isDemo()) return [];
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const q: Record<string, string> = { timeMin: from.toISOString(), singleEvents: "true", maxResults: "250", fields: "items(id,extendedProperties/private),nextPageToken" };
    if (pageToken) q.pageToken = pageToken;
    const j = await api<{ items: { id: string; extendedProperties?: { private?: Record<string, string> } }[]; nextPageToken?: string }>(db, "GET", `/calendars/${encodeURIComponent(calId)}/events`, undefined, q);
    for (const e of j.items ?? []) {
      const p = e.extendedProperties?.private;
      if (p?.orbit === "1" && (p.meetup === "1") === (kind === "meetup")) ids.push(e.id);
    }
    pageToken = j.nextPageToken;
  } while (pageToken);
  return ids;
}

export async function patchOrbitEvent(db: Db, calId: string, eventId: string, patch: Partial<OrbitEventInput>): Promise<void> {
  const body: Record<string, unknown> = {};
  if (patch.title) body.summary = patch.title;
  if (patch.description !== undefined) body.description = patch.description;
  if (patch.location !== undefined) body.location = patch.location || null;
  if (patch.start) body.start = { dateTime: patch.start.toISOString(), timeZone: config.timezone };
  if (patch.end) body.end = { dateTime: patch.end.toISOString(), timeZone: config.timezone };
  if (patch.colorId) body.colorId = patch.colorId;
  await api(db, "PATCH", `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(eventId)}`, body);
}

export async function deleteOrbitEvent(db: Db, calId: string, eventId: string): Promise<void> {
  try {
    await api(db, "DELETE", `/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(eventId)}`);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s !== 404 && s !== 410) throw e;
  }
}

export function invalidateEventCache(db: Db) {
  db.run("DELETE FROM cache WHERE key LIKE 'gcal:%'");
}
