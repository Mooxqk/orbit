// Der anny-spezifische Teil: wie für einen Zeitraum ein Platz gebucht wird, über die dokumentierte Kunden-Schnittstelle
// (https://docs.anny.co/developers/api-reference/customer). Kein Browser. Alles andere (Aufträge holen, Rückmeldung an Orbit,
// Sperre) steht in bib-buchen.mjs, die Anmeldung in anny-api.mjs.
//
// Ablauf:
//  1. Saal, Plätze und Dienst werden öffentlich geladen (GET /resources/{slug}, …/children, …/services).
//  2. Pro Platz in der Reihenfolge deiner Wünsche: Verfügbarkeit prüfen (GET /intervals/availability), den ersten freien buchen
//     (POST /bookings/instant). Immer nacheinander, mit kurzer Pause, nie parallel.
//  3. Eine Buchung gilt nur als gelungen, wenn anny sie in der Antwort bestätigt hat.

import { api, pause, AnnyFehler, SitzungAbgelaufen } from "./anny-api.mjs";

export { SitzungAbgelaufen };
/** Das Skript ist nicht (richtig) eingerichtet; weitere Zeiträume zu versuchen hat keinen Sinn */
export class NichtEingerichtet extends Error {}
/** anny hat den Zeitraum noch nicht freigeschaltet: kein Fehler, später erneut versuchen */
export class NochNichtOffen extends Error {}

const PAUSE_MS = 250;

/** „A2.186 (Empore)“ → „A2.186“ */
export const platzCode = (text) => String(text).trim().split(/\s+/)[0].toUpperCase();

/** Reihenfolge der Plätze, die probiert werden: erst die Wunschplätze (in deiner Reihenfolge), dann der Rest, außer `nurWunsch`. */
export function reihenfolge(plaetze, wunsch, nurWunsch = false) {
  const geordnet = [];
  for (const w of wunsch) {
    const treffer = plaetze.find((p) => p.code === w.trim().toUpperCase());
    if (treffer && !geordnet.includes(treffer)) geordnet.push(treffer);
  }
  if (nurWunsch && wunsch.length) return geordnet;
  return [...geordnet, ...plaetze.filter((p) => !geordnet.includes(p))];
}

/** Zeit im Format, das anny annimmt: ohne Millisekunden, mit +00:00 (mit „.000Z“ antwortet anny mit einem Serverfehler) */
export const annyZeit = (wert) => new Date(wert).toISOString().replace(/\.\d{3}Z$/, "+00:00");

const hm = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
const liste = (j) => (Array.isArray(j) ? j : (j?.data ?? []));

/** Lädt Saal, Plätze und Dienst. `annyUrl` ist die Buchungsseite des Saals (…/book/<name>). */
export async function ladeSaal(annyUrl) {
  const slug = new URL(annyUrl).pathname.split("/").filter(Boolean).pop();
  if (!slug) throw new NichtEingerichtet("In der Konfiguration fehlt annyUrl (Link zur Buchungsseite des Lesesaals).");
  const saal = await api(null, "GET", `/resources/${slug}`);
  const dienste = liste(await api(null, "GET", `/resources/${slug}/services`));
  const dienst = dienste.find((d) => d.meta?.supports_instant_booking) ?? null;
  if (!dienst) throw new NichtEingerichtet("Für diesen Saal gibt es keinen Dienst, den man sofort buchen kann. Hat anny die Buchung umgestellt?");
  const kinder = liste(await api(null, "GET", `/resources/${slug}/children`, { query: { "page[size]": "100" } }));
  const plaetze = kinder.map((k) => ({ id: k.id, name: k.name, code: platzCode(k.name) }));
  if (!plaetze.length) throw new NichtEingerichtet("anny meldet keine Plätze für diesen Saal.");
  return { slug, name: saal.name, dienstId: dienst.id, plaetze };
}

/** Ist der Platz im Zeitraum frei? Gibt { frei, grund, art } zurück. */
export async function istFrei(saal, platz, job) {
  const a = await api(null, "GET", "/intervals/availability", {
    query: { resource_id: String(platz.id), service_id: String(saal.dienstId), start_date: annyZeit(job.start), end_date: annyZeit(job.end) },
  });
  return { frei: a.available === true, grund: a.reason ?? "", art: a.unavailability_type ?? "" };
}

/**
 * Bucht den Zeitraum job.start bis job.end. Gibt { platz, nummer, id } zurück oder wirft einen Fehler mit deutscher Meldung.
 * NochNichtOffen heißt: anny hat den Zeitraum noch nicht freigeschaltet (später erneut versuchen).
 */
export async function bucheZeitraum(sitzung, job, plaetze, config, saal) {
  const kandidaten = reihenfolge(saal.plaetze, plaetze, config.nurWunschplaetze === true);
  if (!kandidaten.length) throw new Error(`Von deinen Wunschplätzen (${plaetze.join(", ")}) gibt es keinen im Saal.`);
  const wunschCodes = plaetze.map((p) => p.trim().toUpperCase());
  const gruende = new Set();
  for (const platz of kandidaten) {
    const f = await istFrei(saal, platz, job);
    await pause(PAUSE_MS);
    if (!f.frei) {
      if (/advance/i.test(f.art) || /advance booking period/i.test(f.grund)) throw new NochNichtOffen(`anny hat ${job.date} ${hm(job.start)}–${hm(job.end)} noch nicht freigeschaltet (${f.grund}).`);
      if (!/booked_out/i.test(f.art)) gruende.add(f.grund || f.art);
      continue;
    }
    try {
      const antwort = await api(sitzung, "POST", "/bookings/instant", {
        body: { start_date: annyZeit(job.start), end_date: annyZeit(job.end), resource_id: platz.id, service_id: saal.dienstId },
      });
      const b = antwort?.data ?? antwort ?? {};
      if (wunschCodes.length && !wunschCodes.includes(platz.code)) console.log(`  Kein Wunschplatz frei, genommen wird ${platz.code}.`);
      return { platz: platz.code, nummer: b.number ?? b.booking_number ?? null, id: b.id ?? null, roh: antwort };
    } catch (e) {
      // Zwischendurch von jemand anderem gebucht, oder eine Regel von anny greift: nächster Platz
      if (e instanceof AnnyFehler && [400, 409, 422].includes(e.status)) {
        gruende.add(e.message);
        if (/booking_rule|rule/i.test(JSON.stringify(e.body ?? ""))) throw new Error(`anny lehnt die Buchung wegen einer Regel ab: ${e.message}`);
        await pause(PAUSE_MS);
        continue;
      }
      throw e;
    }
  }
  const zusatz = gruende.size ? ` (${[...gruende].join("; ")})` : "";
  throw new Error(`Für ${job.date} ${hm(job.start)}–${hm(job.end)} ist kein Platz mehr frei${zusatz}.`);
}

/** Storniert eine Buchung (nur für den Testlauf und zum Aufräumen) */
export async function storniere(sitzung, bookingId) {
  await api(sitzung, "GET", `/bookings/${bookingId}/cancel`);
}
