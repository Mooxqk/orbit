// Lernplatz in der Bibliothek (KIT-BIB über anny): Orbit sagt, wann für welche Lernblöcke ein Platz
// gebraucht wird, erinnert, sobald die Tage buchbar sind (Einzelplätze bis 3 Tage vorher), merkt sich,
// was gebucht ist, und erinnert an den Check-in (sonst verfällt der Platz 15 Minuten nach Beginn).
// Gebucht wird bei anny selbst: dort meldet man sich mit dem KIT-Konto an, das bleibt außerhalb von Orbit.

import type { Db } from "../db.js";
import { addDays, andList, atMinutes, daysBetween, endOfDay, hm, parseHm, startOfDay, ymd } from "../lib/time.js";
import { listBlocks } from "./study.js";
import { listSubjects } from "./subjects.js";
import { isSeatBooking } from "./lectures.js";

export { isSeatBooking };

export interface LibraryPrefs {
  enabled: boolean;
  /** Wochentage, an denen in der Bib gelernt wird (0 = Sonntag) */
  days: number[];
  /** Wo gebucht wird (anny-Seite der KIT-Bibliothek oder eine eigene Lieblingsseite) */
  url: string;
  /** So viele Tage vorher lassen sich Einzelplätze buchen */
  daysAhead: number;
  /** Uhrzeit der Buchungs-Erinnerung (HH:MM), null = aus */
  remindAt: string | null;
  /** Minuten vor Beginn für die Check-in-Erinnerung, null = aus */
  checkinMin: number | null;
  /** Lücken bis zu so vielen Minuten (z. B. Mittag) bleiben in einer Buchung */
  mergeGapMin: number;
  /** Ein Buchungsskript (scripts/bib-buchen) darf die offenen Zeiten für dich buchen */
  autoBook: boolean;
  /** Wunschplätze in Reihenfolge der Beliebtheit, so wie anny sie anzeigt (z. B. „A2.186“); leer = erster freier */
  seats: string[];
  /**
   * Feste Wochenzeiten für den Bib-Platz, unabhängig von den Lernblöcken (zum Beispiel Montag 9:45–14:00).
   * Sobald es welche gibt, richten sich Anzeige, Erinnerung und Buchungsskript nur noch danach.
   */
  slots: SeatSlot[];
  /** Buchungsseite des Lesesaals bei anny (…/book/<name>), für das Buchen in Orbit selbst */
  annyRoom: string;
}

export interface SeatSlot {
  /** Wochentag, 0 = Sonntag */
  day: number;
  /** HH:MM */
  from: string;
  to: string;
}

/** KIT-Anmeldung bei anny (Link von der Reservierungsseite der KIT-Bibliothek) */
export const KIT_ANNY_URL = "https://auth.anny.eu/start-session?entityId=https://idp.scc.kit.edu/idp/shibboleth";
/** Einzelplätze: höchstens 5 Stunden pro Buchung */
export const MAX_BOOKING_MIN = 300;

const WD = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Prüft die festen Wochenzeiten: gültige Uhrzeiten, Ende nach Beginn, höchstens 5 Stunden, keine Überschneidung am selben Tag. Gibt den Fehlertext zurück oder null. */
export function slotsProblem(slots: SeatSlot[]): string | null {
  const label = (s: SeatSlot) => `${WD[s.day]} ${s.from}–${s.to}`;
  for (const s of slots) {
    if (!HM_RE.test(s.from) || !HM_RE.test(s.to)) return `Ungültige Uhrzeit bei ${label(s)}.`;
    const len = parseHm(s.to) - parseHm(s.from);
    if (len <= 0) return `${label(s)}: Das Ende muss nach dem Beginn liegen.`;
    if (len > MAX_BOOKING_MIN) return `${label(s)}: Ein Einzelplatz lässt sich höchstens 5 Stunden buchen. Lege dafür zwei Zeiten an.`;
  }
  for (const a of slots)
    for (const b of slots)
      if (a !== b && a.day === b.day && parseHm(a.from) < parseHm(b.to) && parseHm(b.from) < parseHm(a.to)) return `${label(a)} und ${label(b)} überschneiden sich.`;
  return null;
}

export const DEFAULT_LIBRARY_PREFS: LibraryPrefs = { enabled: false, days: [1, 2, 3, 4, 5], url: KIT_ANNY_URL, daysAhead: 3, remindAt: "08:30", checkinMin: 15, mergeGapMin: 105, autoBook: false, seats: [], slots: [], annyRoom: "" };

export function getLibraryPrefs(db: Db): LibraryPrefs {
  return { ...DEFAULT_LIBRARY_PREFS, ...db.getSetting<Partial<LibraryPrefs>>("library.prefs", {}) };
}

export function setLibraryPrefs(db: Db, patch: Partial<LibraryPrefs>): LibraryPrefs {
  const next = { ...getLibraryPrefs(db), ...patch };
  db.setSetting("library.prefs", next);
  return next;
}

export interface Booking {
  /** ISO-Zeiten */
  start: string;
  end: string;
  /** von Hand markiert oder im Kalender gefunden */
  source: "manual" | "calendar";
}

export function manualBookings(db: Db, now = new Date()): Booking[] {
  const keep = startOfDay(addDays(now, -1)).toISOString();
  return db.getSetting<Booking[]>("library.bookings", []).filter((b) => b.end > keep);
}

export function setBooked(db: Db, start: Date, end: Date, booked: boolean, now = new Date()): Booking[] {
  const list = manualBookings(db, now).filter((b) => !(new Date(b.start) < end && new Date(b.end) > start));
  if (booked) list.push({ start: start.toISOString(), end: end.toISOString(), source: "manual" });
  list.sort((a, b) => a.start.localeCompare(b.start));
  db.setSetting("library.bookings", list);
  // Gebuchte Zeit bleibt Lernzeit: die Blöcke darin werden angeheftet, damit Neuplanen sie nicht wegschiebt
  db.run(
    "UPDATE study_blocks SET pinned = ? WHERE status = 'planned' AND start_at >= ? AND end_at <= ?",
    booked ? 1 : 0,
    start.toISOString(),
    end.toISOString(),
  );
  return list;
}

export type BookDecision = "yes" | "no";

/** Antworten auf „Wird automatisch gebucht“ je Tag (YYYY-MM-DD). Ohne Antwort bucht das Skript wie bisher. */
export function bookDecisions(db: Db, now = new Date()): Record<string, BookDecision> {
  const keep = ymd(addDays(now, -1));
  return Object.fromEntries(Object.entries(db.getSetting<Record<string, BookDecision>>("library.decisions", {})).filter(([date]) => date >= keep));
}

export function setBookDecision(db: Db, date: string, decision: BookDecision | null, now = new Date()): Record<string, BookDecision> {
  const all = bookDecisions(db, now);
  if (decision) all[date] = decision;
  else delete all[date];
  db.setSetting("library.decisions", all);
  return all;
}

export interface SeatRange {
  start: string;
  end: string;
  /** Fächer der Blöcke darin */
  codes: string[];
  blocks: number;
  status: "booked" | "partly" | "open";
}

export interface SeatDay {
  date: string;
  /** schon buchbar (innerhalb von daysAhead) */
  bookable: boolean;
  /** wird heute buchbar (genau daysAhead Tage vorher): heute buchen, sonst sind die Plätze weg */
  opensToday: boolean;
  /** Antwort auf „Wird automatisch gebucht“: yes = bestätigt, no = abgelehnt, null = noch keine */
  decision: BookDecision | null;
  ranges: SeatRange[];
}

/**
 * Fasst die Lernblöcke eines Tages zu Buchungen zusammen: Blöcke mit kurzer Lücke (Mittag) gehören
 * zu einer Buchung, solange kein Termin dazwischen liegt (dann ist man ohnehin weg). Höchstens 5 Stunden je Buchung.
 */
export function seatRanges(
  blocks: { start: Date; end: Date; code: string }[],
  busy: { start: Date; end: Date }[],
  mergeGapMin: number,
): { start: Date; end: Date; codes: string[]; blocks: number }[] {
  const sorted = [...blocks].sort((a, b) => a.start.getTime() - b.start.getTime());
  const out: { start: Date; end: Date; codes: string[]; blocks: number }[] = [];
  for (const b of sorted) {
    const last = out[out.length - 1];
    const gap = last ? (b.start.getTime() - last.end.getTime()) / 60_000 : Infinity;
    const awayBetween = last ? busy.some((x) => x.start < b.start && x.end > last.end) : false;
    const tooLong = last ? (b.end.getTime() - last.start.getTime()) / 60_000 > MAX_BOOKING_MIN : false;
    if (last && gap <= mergeGapMin && !awayBetween && !tooLong) {
      last.end = b.end;
      if (!last.codes.includes(b.code)) last.codes.push(b.code);
      last.blocks++;
    } else out.push({ start: b.start, end: b.end, codes: [b.code], blocks: 1 });
  }
  return out;
}

function statusOf(r: { start: Date; end: Date }, bookings: Booking[]): SeatRange["status"] {
  const over = bookings.filter((b) => new Date(b.start) < r.end && new Date(b.end) > r.start);
  if (over.some((b) => new Date(b.start) <= r.start && new Date(b.end) >= r.end)) return "booked";
  // mehrere Buchungen hintereinander, die zusammen alles abdecken
  let cursor = r.start.getTime();
  for (const b of over.sort((x, y) => x.start.localeCompare(y.start))) {
    if (new Date(b.start).getTime() > cursor + 60_000) break;
    cursor = Math.max(cursor, new Date(b.end).getTime());
  }
  if (cursor >= r.end.getTime()) return "booked";
  return over.length ? "partly" : "open";
}

/** Platzbedarf für heute und die nächsten Tage (bis eine Woche), mit Buchungsstand. */
export function seatDays(
  db: Db,
  now: Date,
  events: { title: string; start: string; end: string; allDay: boolean; location?: string }[],
  days = 7,
): SeatDay[] {
  const prefs = getLibraryPrefs(db);
  if (!prefs.enabled) return [];
  const codes = new Map(listSubjects(db, true).map((s) => [s.id, s.code]));
  const fromCalendar: Booking[] = events.filter((e) => !e.allDay && isSeatBooking(e)).map((e) => ({ start: e.start, end: e.end, source: "calendar" as const }));
  const bookings = [...manualBookings(db, now), ...fromCalendar];
  const busy = events.filter((e) => !e.allDay && !isSeatBooking(e)).map((e) => ({ start: new Date(e.start), end: new Date(e.end) }));
  const decisions = bookDecisions(db, now);
  const out: SeatDay[] = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(startOfDay(now), i);
    if (prefs.slots.length) {
      // Feste Wochenzeiten statt Lernblöcke: nur, was noch nicht vorbei ist
      const ranges = prefs.slots
        .filter((s) => s.day === day.getDay())
        .sort((a, b) => parseHm(a.from) - parseHm(b.from))
        .map((s) => ({ start: atMinutes(day, parseHm(s.from)), end: atMinutes(day, parseHm(s.to)) }))
        .filter((r) => r.end > now)
        .map((r) => ({ start: r.start.toISOString(), end: r.end.toISOString(), codes: [] as string[], blocks: 0, status: statusOf(r, bookings) }));
      if (ranges.length) out.push({ date: ymd(day), bookable: i <= prefs.daysAhead, opensToday: i === prefs.daysAhead, decision: decisions[ymd(day)] ?? null, ranges });
      continue;
    }
    if (!prefs.days.includes(day.getDay())) continue;
    const blocks = listBlocks(db, day, endOfDay(day))
      .filter((b) => b.status === "planned" && new Date(b.end_at) > now)
      .map((b) => ({ start: new Date(b.start_at), end: new Date(b.end_at), code: codes.get(b.subject_id) ?? "" }));
    if (!blocks.length) continue;
    const ranges = seatRanges(blocks, busy, prefs.mergeGapMin).map((r) => ({
      start: r.start.toISOString(),
      end: r.end.toISOString(),
      codes: r.codes,
      blocks: r.blocks,
      status: statusOf(r, bookings),
    }));
    out.push({ date: ymd(day), bookable: i <= prefs.daysAhead, opensToday: i === prefs.daysAhead, decision: decisions[ymd(day)] ?? null, ranges });
  }
  return out;
}

/** „Mi 9:45–15:30“ */
export function rangeLabel(r: { start: string; end: string }, now: Date): string {
  const s = new Date(r.start);
  const d = ymd(s) === ymd(now) ? "heute" : ymd(s) === ymd(addDays(now, 1)) ? "morgen" : ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][s.getDay()];
  const t = (x: Date) => hm(x).replace(/^0/, "");
  return `${d} ${t(s)}–${t(new Date(r.end))}`;
}

const WD_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

/** „Dienstag, 15.12.“ */
export function dayLabel(date: string): string {
  const d = new Date(`${date}T12:00:00`);
  return `${WD_LONG[d.getDay()]}, ${d.getDate()}.${d.getMonth() + 1}.`;
}

export interface BookingJob {
  date: string;
  start: string;
  end: string;
  codes: string[];
  /** Der Tag wird genau heute buchbar: jetzt buchen, sonst sind die Plätze weg */
  opensToday: boolean;
  /** Teilweise gebucht: das Skript überspringt solche Zeiträume, damit nichts doppelt gebucht wird */
  partly: boolean;
}

/**
 * Was das Buchungsskript buchen soll: alle noch offenen Zeiträume der schon buchbaren Tage.
 * Ohne eingeschaltetes „Automatisch buchen“ ist die Liste leer.
 */
export function bookingJobs(prefs: LibraryPrefs, days: SeatDay[], now: Date): { autoBook: boolean; seats: string[]; jobs: BookingJob[] } {
  const base = { autoBook: prefs.autoBook, seats: prefs.seats };
  if (!prefs.enabled || !prefs.autoBook) return { ...base, jobs: [] };
  const jobs: BookingJob[] = [];
  for (const d of days) {
    // Abgelehnte Tage bucht das Skript nie
    if (!d.bookable || d.decision === "no") continue;
    for (const r of d.ranges) {
      if (r.status === "booked" || new Date(r.start) <= now) continue;
      jobs.push({ date: d.date, start: r.start, end: r.end, codes: r.codes, opensToday: d.opensToday, partly: r.status === "partly" });
    }
  }
  return { ...base, jobs };
}

/** Offene Buchungen des Tages, der heute buchbar wird. */
export function toBookToday(days: SeatDay[]): { day: SeatDay; ranges: SeatRange[] } | null {
  const d = days.find((x) => x.opensToday);
  const ranges = d?.ranges.filter((r) => r.status !== "booked") ?? [];
  return d && ranges.length ? { day: d, ranges } : null;
}

/**
 * Text der täglichen Buchungs-Erinnerung, null wenn nichts zu tun ist. Einzelplätze sind schnell weg,
 * deshalb geht es um den Tag, der heute buchbar wird. Offene frühere Tage kommen als Nachsatz.
 */
export function bookingReminderText(days: SeatDay[], now: Date, autoBook = false): string | null {
  const due = toBookToday(days);
  const t = (x: string) => hm(new Date(x)).replace(/^0/, "");
  const earlier = days
    .filter((d) => d.bookable && !d.opensToday)
    .flatMap((d) => d.ranges.filter((r) => r.status !== "booked" && new Date(r.start) > now));
  const list = andList(earlier.slice(0, 2).map((r) => rangeLabel(r, now)));
  if (due) {
    const times = andList(due.ranges.map((r) => `${t(r.start)}–${t(r.end)}`));
    // Automatik an und Tag nicht abgelehnt: nichts von Hand buchen, nur bestätigen oder ablehnen
    if (autoBook && due.day.decision !== "no") {
      if (due.day.decision === "yes") return list ? `Für ${list} fehlt noch ein Bib-Platz.` : null;
      return `Für ${dayLabel(due.day.date)}, ${times} wird automatisch gebucht, sobald der Platz verfügbar ist. Bestätige das oder lehne es ab.${list ? ` Für ${list} fehlt noch einer.` : ""}`;
    }
    return `Ab heute buchbar: ${dayLabel(due.day.date)}, ${times}. Am besten gleich bei anny buchen, bevor die Plätze weg sind.${list ? ` Für ${list} fehlt auch noch einer.` : ""}`;
  }
  return list ? `Noch kein Bib-Platz für ${list}. Vielleicht ist bei anny noch einer frei.` : null;
}

/** Gebuchte Zeiten, deren Beginn in den nächsten `minutes` Minuten liegt (für die Check-in-Erinnerung). */
export function checkinsDue(db: Db, now: Date, events: { title: string; start: string; end: string; allDay: boolean; location?: string }[], minutes: number): Booking[] {
  const soon = now.getTime() + minutes * 60_000;
  const all = [...manualBookings(db, now), ...events.filter((e) => !e.allDay && isSeatBooking(e)).map((e) => ({ start: e.start, end: e.end, source: "calendar" as const }))];
  // direkt aneinander gebuchte Zeiten brauchen nur einen Check-in
  const starts = all.filter((b) => !all.some((o) => o !== b && o.end === b.start));
  return starts.filter((b) => new Date(b.start).getTime() > now.getTime() && new Date(b.start).getTime() <= soon);
}

/** Bis so viele Minuten nach Beginn muss man am Terminal einchecken, sonst verfällt der Platz (Regel der KIT-Bibliothek, anny liefert den Zeitraum nicht). */
export const CHECKIN_GRACE_MIN = 15;

/** Spätester Zeitpunkt für den Check-in (ISO) */
export function checkinUntil(start: string): string {
  return new Date(Date.parse(start) + CHECKIN_GRACE_MIN * 60_000).toISOString();
}

/** Eine Buchung, die Orbit selbst bei anny gemacht hat (nicht das Skript, nicht von Hand): damit lässt sich „von Orbit gebucht“ anzeigen. */
export interface OrbitBooking {
  id: number | string | null;
  number: string | null;
  start: string;
  end: string;
  seat: string;
  /** Zeitpunkt der Buchung (ISO) */
  at: string;
}

export function orbitBookings(db: Db, now = new Date()): OrbitBooking[] {
  const keep = startOfDay(addDays(now, -60)).toISOString();
  return db.getSetting<OrbitBooking[]>("library.orbitBooked", []).filter((b) => b.end > keep);
}

export function recordOrbitBooking(db: Db, b: Omit<OrbitBooking, "at">, now = new Date()): void {
  const rest = orbitBookings(db, now).filter((x) => !(x.number && x.number === b.number) && !(x.id != null && x.id === b.id));
  db.setSetting("library.orbitBooked", [...rest, { ...b, at: now.toISOString() }].slice(-100));
}

/** Hat Orbit diese Buchung gemacht? Vergleicht Buchungsnummer oder Kennung, sonst Platz und Zeit. */
export function isOrbitBooking(list: OrbitBooking[], b: { id: number | string; number: string | null; start: string; end: string; seat: string }): boolean {
  return list.some((o) => (o.number && b.number ? o.number === b.number : o.id != null && String(o.id) === String(b.id)) || (o.seat === b.seat && Date.parse(o.start) === Date.parse(b.start) && Date.parse(o.end) === Date.parse(b.end)));
}

/** Was das Buchungsskript nach einem Lauf meldet (scripts/bib-buchen). */
export interface ScriptStatus {
  /** Zeitpunkt der Meldung (ISO) */
  at: string;
  booked: number;
  /** noch nicht von anny freigeschaltet */
  waiting: number;
  /** teilweise gebucht oder abgelehnt, bitte von Hand prüfen */
  skipped: number;
  errors: number;
  /** Bis wann die Anmeldung bei anny gilt (ISO), null = unbekannt */
  sessionUntil: string | null;
  /** Gebucht hat Orbit selbst (nicht das Skript auf dem Server) */
  inApp?: boolean;
}

export function getScriptStatus(db: Db): ScriptStatus | null {
  return db.getSetting<ScriptStatus | null>("library.script", null);
}

export function setScriptStatus(db: Db, s: Omit<ScriptStatus, "at">, now = new Date()): ScriptStatus {
  const full = { ...s, at: now.toISOString() };
  db.setSetting("library.script", full);
  return full;
}

/** Nach so vielen Stunden ohne Meldung gilt das Skript als „läuft nicht“ (es läuft täglich, mindestens morgens). */
export const SCRIPT_STALE_HOURS = 36;
/** So viele Tage vor Ablauf der Anmeldung warnt Orbit. */
export const SESSION_WARN_DAYS = 2;

export interface ScriptView {
  lastRun: string;
  session: string | null;
  warnings: string[];
}

const SD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function daysText(n: number): string {
  return n <= 0 ? "heute" : n === 1 ? "morgen" : `in ${n} Tagen`;
}

/** Anzeige für die Bib-Seite: „Zuletzt gelaufen heute 20:01, 1 gebucht“ und was auffällt. Null, wenn sich das Skript noch nie gemeldet hat. */
export function scriptView(st: ScriptStatus | null, now: Date): ScriptView | null {
  if (!st) return null;
  const at = new Date(st.at);
  const diff = daysBetween(at, now);
  const when = diff <= 0 ? "heute" : diff === 1 ? "gestern" : `${SD[at.getDay()]} ${at.getDate()}.${at.getMonth() + 1}.`;
  const parts: string[] = [];
  if (st.booked) parts.push(st.booked === 1 ? "1 gebucht" : `${st.booked} gebucht`);
  if (st.waiting) parts.push(st.waiting === 1 ? "1 noch nicht freigeschaltet" : `${st.waiting} noch nicht freigeschaltet`);
  if (st.skipped) parts.push(st.skipped === 1 ? "1 übersprungen" : `${st.skipped} übersprungen`);
  if (st.errors) parts.push(st.errors === 1 ? "1 Fehler" : `${st.errors} Fehler`);
  const lastRun = `Zuletzt gelaufen ${when} ${hm(at).replace(/^0/, "")} Uhr${parts.length ? `: ${parts.join(", ")}` : ": nichts zu buchen"}`;
  const warnings: string[] = [];
  if (now.getTime() - at.getTime() > SCRIPT_STALE_HOURS * 3_600_000) warnings.push(st.inApp ? "Orbit hat seit mehr als einem Tag nicht nachgesehen. Läuft der Server noch?" : "Das Skript hat sich seit mehr als einem Tag nicht gemeldet. Läuft der Zeitplan auf dem Server noch?");
  if (st.errors) warnings.push(st.inApp ? "Beim letzten Lauf gab es ein Problem. Tippe auf „Jetzt nachsehen“, dann steht der Grund dort." : "Beim letzten Lauf gab es ein Problem. Die Einzelheiten stehen im Protokoll (lauf.log) auf dem Server.");
  const renew = st.inApp ? "Melde dich neu an (unten bei „Anmeldung bei anny“)." : "Am Rechner `node bib-buchen.mjs --anmelden` ausführen und sitzung.json neu auf den Server legen.";
  let session: string | null = null;
  if (st.sessionUntil) {
    const until = new Date(st.sessionUntil);
    const days = daysBetween(now, until);
    if (until <= now) {
      session = "Die Anmeldung bei anny ist abgelaufen.";
      warnings.push(`Die Anmeldung bei anny ist abgelaufen. ${renew}`);
    } else {
      session = `Anmeldung bei anny gilt noch ${days <= 0 ? "bis heute" : days === 1 ? "bis morgen" : `${days} Tage`}`;
      if (days <= SESSION_WARN_DAYS) warnings.push(`Die Anmeldung bei anny läuft ${daysText(days)} ab. ${renew}`);
    }
  }
  return { lastRun, session, warnings };
}
