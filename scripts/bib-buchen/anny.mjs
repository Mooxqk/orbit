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

const NICHT_AKTIV = ["canceled", "cancelled", "expired", "rejected", "declined"];

/** Deine kommenden, nicht stornierten Buchungen bei anny */
export async function eigeneBuchungen(sitzung) {
  const alle = [];
  for (let seite = 1; seite <= 5; seite++) {
    const l = liste(await api(sitzung, "GET", "/bookings", { query: { "filter[upcoming_only]": "1", include: "resource", "page[size]": "50", "page[number]": String(seite) } }));
    alle.push(...l);
    if (l.length < 50) break;
  }
  return alle
    .filter((b) => !NICHT_AKTIV.includes(b.status))
    .map((b) => ({ id: b.id, nummer: b.number, start: b.start_date, end: b.end_date, platz: platzCode(b.resource?.name ?? "") }));
}
export const ueberschneidet = (b, job) => Date.parse(b.start) < Date.parse(job.end) && Date.parse(b.end) > Date.parse(job.start);
export const deckt = (b, job) => Date.parse(b.start) <= Date.parse(job.start) && Date.parse(b.end) >= Date.parse(job.end);

/** Hinweise in der Ablehnung von anny, dass kein anderer Platz hilft (Limit, Regel) */
const REGEL_HINWEIS = /booking_rule|rule_type|max_bookings|limit|maximum|quota/i;

/**
 * Bucht den Zeitraum job.start bis job.end. Gibt zurück:
 *  - { platz, nummer, id }                 neu gebucht
 *  - { bereits: true, platz, nummer, id }  der Zeitraum war schon von dir gebucht (nichts getan)
 *  - { uebersprungen: true, grund }        überschneidet sich mit einer anderen Buchung von dir (nichts getan)
 * oder wirft einen Fehler mit deutscher Meldung. NochNichtOffen heißt: anny hat den Zeitraum noch nicht freigeschaltet.
 * Bei unklarem Ausgang (Zeitüberschreitung, Serverfehler) wird erst bei anny nachgesehen und nie blind ein zweiter Platz gebucht.
 */
export async function bucheZeitraum(sitzung, job, plaetze, config, saal) {
  const vorher = (await eigeneBuchungen(sitzung)).filter((b) => ueberschneidet(b, job));
  const voll = vorher.find((b) => deckt(b, job));
  if (voll) return { bereits: true, platz: voll.platz, nummer: voll.nummer, id: voll.id };
  if (vorher.length) return { uebersprungen: true, grund: `überschneidet sich mit deiner Buchung ${vorher[0].nummer ?? ""} (${hm(vorher[0].start)}–${hm(vorher[0].end)})` };

  const kandidaten = reihenfolge(saal.plaetze, plaetze, config.nurWunschplaetze === true);
  if (!kandidaten.length) throw new Error(`Von deinen Wunschplätzen (${plaetze.join(", ")}) gibt es keinen im Saal.`);
  const wunschCodes = plaetze.map((p) => p.trim().toUpperCase());
  const gruende = new Set();
  let letzte = "";
  let gleich = 0;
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
      if (!b.id && !b.number && !b.booking_number) {
        // Antwort ohne Buchungskennung: bei anny nachsehen, statt blind als gebucht zu melden
        const da = (await eigeneBuchungen(sitzung).catch(() => [])).find((x) => deckt(x, job));
        if (da) return { platz: da.platz || platz.code, nummer: da.nummer, id: da.id, nachgeprueft: true };
        throw new Error(`Unklar, ob ${platz.code} am ${job.date} gebucht wurde (Antwort ohne Buchungsnummer). Es wird nicht weiter versucht, bitte bei anny nachsehen.`);
      }
      if (wunschCodes.length && !wunschCodes.includes(platz.code)) console.log(`  Kein Wunschplatz frei, genommen wird ${platz.code}.`);
      return { platz: platz.code, nummer: b.number ?? b.booking_number ?? null, id: b.id ?? null, roh: antwort };
    } catch (e) {
      if (e instanceof SitzungAbgelaufen) throw e;
      if (e instanceof AnnyFehler && [400, 409, 422].includes(e.status)) {
        // anny hat klar abgelehnt: zwischendurch vergeben (nächster Platz) oder eine Regel greift (dann hilft kein anderer Platz)
        if (REGEL_HINWEIS.test(JSON.stringify(e.body ?? ""))) throw new Error(`anny lehnt die Buchung ab: ${e.message}`);
        gleich = e.message === letzte ? gleich + 1 : 1;
        letzte = e.message;
        if (gleich >= 2) throw new Error(`anny lehnt die Buchung wiederholt ab: ${e.message}`);
        gruende.add(e.message);
        await pause(PAUSE_MS);
        continue;
      }
      // Unklar, ob gebucht wurde (Zeitüberschreitung, Netz, Serverfehler): bei anny nachsehen, nie blind weitermachen
      const jetzt = (await eigeneBuchungen(sitzung).catch(() => [])).find((b) => deckt(b, job));
      if (jetzt) return { platz: jetzt.platz || platz.code, nummer: jetzt.nummer, id: jetzt.id, nachgeprueft: true };
      throw new Error(`Unklar, ob ${platz.code} am ${job.date} gebucht wurde (${e.message}). Es wird nicht weiter versucht, bitte bei anny nachsehen.`);
    }
  }
  const zusatz = gruende.size ? ` (${[...gruende].join("; ")})` : "";
  throw new Error(`Für ${job.date} ${hm(job.start)}–${hm(job.end)} ist kein Platz mehr frei${zusatz}.`);
}

/** Storniert eine Buchung (nur für den Testlauf und zum Aufräumen) */
export async function storniere(sitzung, bookingId) {
  await api(sitzung, "GET", `/bookings/${bookingId}/cancel`);
}
