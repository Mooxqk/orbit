// Automatisch buchen in Orbit selbst: pro Konto mit der eigenen anny-Anmeldung (siehe anny.ts), ohne Skript und ohne Cron.
// Der Server prüft zu festen Zeiten (RUN_TIMES) die offenen Bib-Zeiten des Kontos und bucht sie. Abgelehnte Tage
// (library.decisions) bucht er nie. Gebucht ist, was anny in der Antwort bestätigt hat; erst dann merkt sich Orbit den Platz.

import type { Db } from "../db.js";
import { HttpError } from "../lib/http.js";
import { addDays, hm, parseHm, ymd } from "../lib/time.js";
import { AnnyError, NotConfigured, NotYetOpen, Session, SESSION_KEY, SessionExpired, bookRange, cancelBooking, loadRoom, ownBookings, parseRefreshToken, parseSessionFile, pastBookings, upcomingBookings, withLock, type OwnBooking } from "./anny.js";
import { eventsFor } from "./briefing.js";
import { bookingJobs, checkinUntil, getLibraryPrefs, isOrbitBooking, manualBookings, orbitBookings, rangeLabel, recordOrbitBooking, seatDays, setBookDecision, setBooked, setScriptStatus, type SeatDay } from "./library.js";
import { sendPush } from "./push.js";

/** Wann der Server nach offenen Zeiten sieht: morgens (hält die Anmeldung am Leben, fängt verspätet freie Tage ab) und rund um 20 Uhr, wenn anny freischaltet. */
export const RUN_TIMES = ["06:02", "20:01", "20:06", "20:21", "20:36"];
/** So lange nach dem Zeitpunkt wird ein verpasster Lauf (Server war kurz aus) noch nachgeholt */
const RUN_WINDOW_MIN = 30;
/** Ab dieser Uhrzeit gilt „noch nicht freigeschaltet“ als Warnung statt als Warten */
const WARN_AFTER = "20:30";

export const annyConfigured = (db: Db): boolean => !!db.getSetting(SESSION_KEY, null);

/** Für die Oberfläche: nie die Sitzung selbst, nur ob sie da ist und wie lange sie gilt. */
export function annyStatus(db: Db) {
  const prefs = getLibraryPrefs(db);
  let until: string | null = null;
  if (annyConfigured(db)) {
    const u = new Session(db, db.file).refreshUntil;
    until = u ? new Date(u).toISOString() : null;
  }
  return { configured: annyConfigured(db), until, room: prefs.annyRoom };
}

/** Ist jetzt ein Zeitpunkt zum Nachsehen, der heute noch nicht dran war? `done` merkt sich, welche schon gelaufen sind. */
export function dueRunTime(time: string, done: (t: string) => boolean): string | null {
  for (const t of RUN_TIMES) {
    const late = parseHm(time) - parseHm(t);
    if (late >= 0 && late < RUN_WINDOW_MIN && !done(t)) return t;
  }
  return null;
}

/** Speichert die hochgeladene Sitzungsdatei, erst nachdem anny sie angenommen hat (Erneuerung und Abfrage der Buchungen). */
export async function saveAnnySession(db: Db, fileText: string): Promise<{ bookings: number }> {
  // entweder der Inhalt der Datei sitzung.json oder nur der Wert des Cookies „anny_shop_refresh_token“
  const parsed = fileText.trim().startsWith("{") ? parseSessionFile(fileText) : parseRefreshToken(fileText);
  if (!parsed.data) throw new HttpError(400, parsed.error!);
  const old = db.getSetting(SESSION_KEY, null);
  db.setSetting(SESSION_KEY, parsed.data);
  try {
    const session = new Session(db, db.file);
    // gleich erneuern: dabei zeigt sich, ob anny die Anmeldung annimmt, und der Erneuerungsschlüssel aus der Datei ist danach nicht mehr im Umlauf
    await session.token(true);
    // ab hier hat anny die Datei angenommen und ihren Erneuerungsschlüssel verbraucht: die neue Sitzung bleibt, auch wenn die Abfrage hakt
    const bookings = await ownBookings(session).then((b) => b.length, () => -1);
    return { bookings };
  } catch (e) {
    if (old) db.setSetting(SESSION_KEY, old);
    else db.deleteSetting(SESSION_KEY);
    if (e instanceof SessionExpired) throw new HttpError(400, `anny nimmt die Anmeldung nicht an: ${e.message}`);
    throw new HttpError(502, `anny ist gerade nicht erreichbar oder lehnt ab: ${(e as Error).message}`);
  }
}

export function removeAnnySession(db: Db) {
  db.deleteSetting(SESSION_KEY);
}

export interface RunResult {
  lines: string[];
  booked: number;
  waiting: number;
  skipped: number;
  errors: number;
}

/** Offene Zeiten der nächsten Tage (wie die Bib-Seite sie zeigt). */
export async function openDays(db: Db, now: Date): Promise<SeatDay[]> {
  const events = (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => eventsFor(db, addDays(now, i), [])))).flat();
  return seatDays(db, now, events, 7);
}

/** Bucht alle offenen, schon buchbaren Zeiten des Kontos. Läuft nie doppelt gleichzeitig. */
export async function autoBook(db: Db, days: SeatDay[], now = new Date(), { push = true }: { push?: boolean } = {}): Promise<RunResult> {
  return withLock(`run:${db.file}`, () => run(db, days, now, push));
}

async function run(db: Db, days: SeatDay[], now: Date, push: boolean): Promise<RunResult> {
  const prefs = getLibraryPrefs(db);
  const res: RunResult = { lines: [], booked: 0, waiting: 0, skipped: 0, errors: 0 };
  const log = (s: string) => res.lines.push(s);
  if (!prefs.enabled || !prefs.autoBook) {
    log("„Automatisch buchen“ ist aus. Nichts zu tun.");
    return res;
  }
  if (!annyConfigured(db)) {
    log("Die Anmeldung bei anny ist nicht eingerichtet.");
    return res;
  }
  const { jobs } = bookingJobs(prefs, days, now);
  const open = jobs.filter((j) => !j.partly);
  for (const j of jobs.filter((x) => x.partly)) {
    res.skipped++;
    log(`Übersprungen (teilweise gebucht, bitte von Hand prüfen): ${rangeLabel(j, now)}`);
  }
  const problems: string[] = [];
  let expired = false;
  try {
    const session = new Session(db, db.file);
    if (open.length) {
      const room = await loadRoom(prefs.annyRoom);
      for (const j of open) {
        const label = rangeLabel(j, now);
        try {
          const r = await bookRange(session, j, prefs.seats, room);
          if (r.kind === "skipped") {
            res.skipped++;
            log(`Übersprungen: ${label} ${r.reason}. Bitte von Hand prüfen.`);
            continue;
          }
          setBooked(db, new Date(j.start), new Date(j.end), true, now);
          if (r.kind === "booked") {
            recordOrbitBooking(db, { id: r.id, number: r.number, start: j.start, end: j.end, seat: r.seat }, now);
            res.booked++;
            log(`Gebucht: ${label}, Platz ${r.seat}${r.number ? ` (${r.number})` : ""}${r.wish ? "" : ", kein Wunschplatz frei"}.`);
            if (push) await sendPush(db, { title: "Bib-Platz gebucht", body: `${label}, Platz ${r.seat}${r.number ? ` (${r.number})` : ""}. Check-in am Terminal nicht vergessen.`, url: "/bib", tag: `library-booked-${j.date}` }).catch(() => undefined);
          } else log(`War schon gebucht: ${label}, Platz ${r.seat}.`);
        } catch (e) {
          if (e instanceof NotYetOpen) {
            res.waiting++;
            log(e.message);
            continue;
          }
          if (e instanceof SessionExpired || e instanceof NotConfigured) throw e;
          res.errors++;
          log(`FEHLER bei ${j.date}: ${(e as Error).message}`);
          problems.push(`${j.date}: ${(e as Error).message}`);
        }
      }
      if (res.waiting) {
        log(`${res.waiting} Zeitraum/Zeiträume noch nicht freigeschaltet. Der nächste Lauf versucht es wieder.`);
        if (hm(now) >= WARN_AFTER) problems.push(`anny hat ${res.waiting} Tag(e) um ${hm(now)} Uhr noch nicht freigeschaltet. Stimmt „Tage vorher“ in den Bib-Einstellungen (${prefs.daysAhead + 1})?`);
      }
    } else log("Nichts zu buchen.");
    // hält die Anmeldung am Leben: der Zugangsschlüssel wird bei Bedarf erneuert, auch an Tagen ohne Buchung
    await session.token();
  } catch (e) {
    res.errors++;
    if (e instanceof SessionExpired) expired = true;
    const msg = (e as Error).message;
    log(`FEHLER: ${msg}`);
    problems.push(msg);
  }
  let until: string | null = null;
  try {
    const u = new Session(db, db.file).refreshUntil;
    until = u ? new Date(u).toISOString() : null;
  } catch {
    /* Sitzung weg */
  }
  setScriptStatus(db, { booked: res.booked, waiting: res.waiting, skipped: res.skipped, errors: res.errors, sessionUntil: until, inApp: true }, now);
  // abgelaufene Anmeldung: nur einmal am Tag klingeln, nicht bei jedem der Nachversuche
  const today = ymd(now);
  const quiet = expired && db.getSetting<string | null>("jobs.anny-expired-push", null) === today;
  if (problems.length && push && !quiet) {
    if (expired) db.setSetting("jobs.anny-expired-push", today);
    await sendPush(db, { title: "Bib-Platz nicht gebucht", body: problems[0].slice(0, 280), url: "/bib", tag: "library-problem" }, { force: true }).catch(() => undefined);
  }
  return res;
}

/** Der Minutentakt ruft das für jedes Konto auf. */
export async function autoBookNow(db: Db, now = new Date(), opts: { push?: boolean } = {}): Promise<RunResult> {
  return autoBook(db, await openDays(db, now), now, opts);
}

/** Eine Buchung bei anny für die Oberfläche, ergänzt um Orbits Sicht darauf. */
export interface AnnyBookingView extends OwnBooking {
  /** Von Orbit selbst gebucht, oder bei anny (von Hand oder per Skript) */
  origin: "orbit" | "anny";
  /** Orbit hat diese Zeit als gebucht vermerkt (Lernblöcke bleiben beim Neuplanen liegen) */
  inOrbit: boolean;
  /** Spätester Zeitpunkt zum Einchecken am Terminal (ISO) */
  checkinUntil: string;
  /** Lässt sich noch stornieren: aktiv, nicht vorbei, nicht eingecheckt */
  canCancel: boolean;
}

export interface AnnyBookingsResult {
  configured: boolean;
  bookings: AnnyBookingView[];
  past: AnnyBookingView[];
  /** Fehler beim Laden der kommenden Buchungen (Anmeldung abgelaufen, anny nicht erreichbar) */
  error: string | null;
  /** die Anmeldung gilt nicht mehr: neu anmelden */
  expired: boolean;
  /** Fehler nur beim Laden der vergangenen Buchungen */
  pastError: string | null;
  /** Wann Orbit bei anny nachgesehen hat (ISO) */
  fetchedAt: string | null;
  /** Buchungsseite des Lesesaals bei anny: die Buchungen stehen dort unter „Buchungen“ */
  link: string;
}

// kurz zwischengespeichert, damit das Neuladen anny nicht belastet
const viewCache = new Map<string, { at: number; upcoming: OwnBooking[]; past: OwnBooking[] | null; pastError: string | null }>();
const VIEW_TTL_MS = 60_000;
const ACTIVE_STATUS = ["reserved", "requested", "accepted", ""];

function present(db: Db, list: OwnBooking[], now: Date): AnnyBookingView[] {
  const manual = manualBookings(db, now);
  const mine = orbitBookings(db, now);
  return list.map((b) => ({
    ...b,
    origin: isOrbitBooking(mine, b) ? "orbit" : "anny",
    inOrbit: manual.some((m) => Date.parse(m.start) <= Date.parse(b.start) && Date.parse(m.end) >= Date.parse(b.end)),
    checkinUntil: checkinUntil(b.start),
    canCancel: ACTIVE_STATUS.includes(b.status) && !b.checkedIn && Date.parse(b.end) > now.getTime() && b.id != null,
  }));
}

const expiredText = (e: unknown) => (e instanceof SessionExpired ? `Die Anmeldung bei anny gilt nicht mehr: ${e.message}` : `anny ist gerade nicht erreichbar: ${(e as Error).message}`);

/** Deine Buchungen bei anny (kommende und vergangene) mit Platz, Zeit, Status und Check-in-Code. Nur lesend. */
export async function annyBookingsView(db: Db, now = new Date()): Promise<AnnyBookingsResult> {
  const link = getLibraryPrefs(db).annyRoom;
  const base = { link, past: [] as AnnyBookingView[], pastError: null as string | null, fetchedAt: null as string | null, expired: false };
  if (!annyConfigured(db)) return { ...base, configured: false, bookings: [], error: null };
  const hit = viewCache.get(db.file);
  if (hit && now.getTime() - hit.at < VIEW_TTL_MS && db.file !== ":memory:") {
    return { ...base, configured: true, bookings: present(db, hit.upcoming, now), past: present(db, hit.past ?? [], now), pastError: hit.pastError, fetchedAt: new Date(hit.at).toISOString(), error: null };
  }
  let session: Session;
  try {
    session = new Session(db, db.file);
    const upcoming = (await upcomingBookings(session)).filter((b) => Date.parse(b.end) > now.getTime()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    let past: OwnBooking[] | null = null;
    let pastError: string | null = null;
    try {
      past = await pastBookings(session, now);
    } catch (e) {
      pastError = e instanceof SessionExpired ? expiredText(e) : `Die vergangenen Buchungen lassen sich gerade nicht laden: ${(e as Error).message}`;
    }
    viewCache.set(db.file, { at: now.getTime(), upcoming, past, pastError });
    return { ...base, configured: true, bookings: present(db, upcoming, now), past: present(db, past ?? [], now), pastError, fetchedAt: now.toISOString(), error: null };
  } catch (e) {
    return {
      ...base,
      configured: true,
      bookings: present(db, hit?.upcoming ?? [], now),
      past: present(db, hit?.past ?? [], now),
      fetchedAt: hit ? new Date(hit.at).toISOString() : null,
      expired: e instanceof SessionExpired,
      error: expiredText(e),
    };
  }
}

export interface CancelResult {
  /** Beschriftung der stornierten Buchung, zum Beispiel für die Meldung */
  seat: string;
  number: string | null;
  start: string;
  end: string;
  /** Tag (YYYY-MM-DD), den Orbit jetzt als „abgelehnt“ führt, damit er nicht gleich wieder bucht */
  date: string;
}

/**
 * Storniert eine eigene, kommende Buchung bei anny. Vorher sieht Orbit bei anny nach, dass es genau diese Buchung noch gibt
 * (Kennung und Beginn stimmen mit dem überein, was die Oberfläche zeigte). Danach wird der Tag in Orbit wieder offen und
 * als „abgelehnt“ markiert, sonst würde der nächste Lauf ihn sofort neu buchen. Läuft nie gleichzeitig mit dem Buchen.
 */
export async function cancelAnnyBooking(db: Db, id: string, expectedStart: string, now = new Date()): Promise<CancelResult> {
  if (!annyConfigured(db)) throw new HttpError(400, "Die Anmeldung bei anny ist nicht eingerichtet.");
  return withLock(`run:${db.file}`, async () => {
    let session: Session;
    let found: OwnBooking | undefined;
    try {
      session = new Session(db, db.file);
      found = (await upcomingBookings(session)).find((b) => String(b.id) === id);
    } catch (e) {
      throw new HttpError(e instanceof SessionExpired ? 400 : 502, expiredText(e));
    }
    if (!found) throw new HttpError(404, "Diese Buchung gibt es bei anny nicht mehr (schon storniert oder vorbei). Lade die Seite neu.");
    if (Date.parse(found.start) !== Date.parse(expectedStart)) throw new HttpError(409, "Die Buchung hat sich bei anny geändert. Lade die Seite neu und prüfe sie noch einmal.");
    if (found.checkedIn) throw new HttpError(409, "Du bist schon eingecheckt. Diese Buchung lässt sich nicht mehr stornieren.");
    if (Date.parse(found.end) <= now.getTime()) throw new HttpError(409, "Diese Buchung ist schon vorbei.");
    let after: string | null = null;
    try {
      after = (await cancelBooking(session, found.id)).status;
    } catch (e) {
      if (e instanceof SessionExpired) throw new HttpError(400, expiredText(e));
      if (e instanceof AnnyError && e.status && [400, 403, 404, 409, 422].includes(e.status)) {
        throw new HttpError(409, `anny lässt das Stornieren nicht zu: ${e.message}`);
      }
      // unklar, ob storniert wurde (Zeitüberschreitung, Serverfehler): bei anny nachsehen, nie blind weitermachen
      const still = await upcomingBookings(session).then((l) => l.some((b) => String(b.id) === id), () => true);
      if (still) throw new HttpError(502, `Unklar, ob die Buchung storniert wurde (${(e as Error).message}). Sieh bitte bei anny nach.`);
    }
    // anny nennt in der Antwort den neuen Stand: alles außer „storniert“ ist nicht geglückt
    if (after && !/^cancel+ed$/.test(after)) throw new HttpError(409, `anny meldet nach dem Stornieren den Stand „${after}“. Sieh bitte bei anny nach.`);
    // gelungen: Orbit führt den Tag wieder als offen, bucht ihn aber nicht neu
    const start = new Date(found.start);
    const date = ymd(start);
    setBooked(db, start, new Date(found.end), false, now);
    setBookDecision(db, date, "no", now);
    viewCache.delete(db.file);
    return { seat: found.seat, number: found.number, start: found.start, end: found.end, date };
  });
}
