// Der anny-spezifische Teil: wie auf der Buchungsseite ein Platz für einen Zeitraum gebucht wird.
// Alles andere (Aufträge holen, Rückmeldung an Orbit, Sperre) steht in bib-buchen.mjs.
//
// Ablauf der Seite (Stand Dezember 2026, einmal von Hand durchgegangen):
//  1. Die Buchungsseite nimmt Start und Ende als Adressparameter (?start=…&end=…, UTC) und ist dann schon auf den Zeitraum eingestellt.
//  2. Die Schaltfläche „Desks“ öffnet eine Liste mit allen freien Plätzen (role=option, Text „A2.186 (Empore)“, id „list-item-<Nummer>“).
//  3. „Book now“ im Buchungsfeld bucht SOFORT, es gibt keine zweite Bestätigung. Erfolg: „Thank you for your booking“ und die Nummer „#BB…“.

export class NichtEingerichtet extends Error {}
export class SitzungAbgelaufen extends NichtEingerichtet {}

const WARTE = 20_000;

/** Adresse der Buchungsseite für einen Zeitraum (ohne alte Parameter) */
export function buchungsAdresse(basis, job) {
  const u = new URL(basis);
  u.search = "";
  u.searchParams.set("start", new Date(job.start).toISOString().replace(".000Z", "+00:00"));
  u.searchParams.set("end", new Date(job.end).toISOString().replace(".000Z", "+00:00"));
  return u.toString();
}

/** „A2.186 (Empore)“ → „A2.186“ */
export const platzCode = (text) => text.trim().split(/\s+/)[0].toUpperCase();

/** Reihenfolge der Wunschplätze: welcher der freien Plätze wird genommen? Gibt den Eintrag aus `frei` zurück oder null. */
export function waehlePlatz(frei, wunsch, nurWunsch = false) {
  for (const w of wunsch) {
    const treffer = frei.find((f) => f.code === w.trim().toUpperCase());
    if (treffer) return treffer;
  }
  if (nurWunsch && wunsch.length) return null;
  return frei[0] ?? null;
}

const hm = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });

/**
 * Bucht den Zeitraum job.start bis job.end, bevorzugt den ersten freien Platz aus `plaetze`
 * (Reihenfolge = Beliebtheit), ohne Wunschplätze den ersten freien. Gibt { platz, nummer } zurück oder wirft einen Fehler mit deutscher Meldung.
 * Eine Buchung gilt nur als gelungen, wenn anny sie bestätigt hat.
 */
export async function bucheZeitraum(seite, job, plaetze, config) {
  if (!config.annyUrl) throw new NichtEingerichtet("In der Konfiguration fehlt annyUrl (Link zur Buchungsseite des Lesesaals).");
  await seite.goto(buchungsAdresse(config.annyUrl, job), { waitUntil: "domcontentloaded", timeout: WARTE });

  const feld = seite.getByRole("region", { name: "Booking panel" });
  const platzKnopf = feld.getByRole("button", { name: /Desks/ });
  try {
    await platzKnopf.waitFor({ timeout: WARTE });
  } catch {
    // Kein Buchungsfeld: entweder nicht angemeldet oder die Seite hat sich geändert
    if (/auth\.anny\.eu|login|start-session|kit\.edu|shibboleth/i.test(seite.url()) || (await seite.getByRole("button", { name: /log ?in|anmelden|sign in/i }).count()) > 0) {
      throw new SitzungAbgelaufen("Die Anmeldung bei anny ist abgelaufen. Auf dem Rechner `node bib-buchen.mjs --anmelden` ausführen und die Sitzungsdatei neu auf den Server legen.");
    }
    throw new Error(`Das Buchungsfeld ist nicht erschienen (${seite.url()}). Hat anny die Seite geändert, oder ist der Tag noch nicht buchbar?`);
  }

  // Der Zeitraum muss so eingestellt bleiben, wie er angefragt wurde (sonst hat anny ihn verworfen)
  const aktuell = new URL(seite.url());
  const nimm = (s) => new Date(s).getTime();
  if (!aktuell.searchParams.get("start") || nimm(aktuell.searchParams.get("start")) !== nimm(job.start) || nimm(aktuell.searchParams.get("end")) !== nimm(job.end)) {
    throw new Error(`anny hat den Zeitraum ${hm(job.start)}–${hm(job.end)} nicht übernommen (noch nicht buchbar oder außerhalb der Öffnungszeiten).`);
  }

  // Liste der freien Plätze lesen
  await platzKnopf.click();
  const optionen = seite.getByRole("dialog").getByRole("option");
  await optionen.first().waitFor({ timeout: WARTE });
  const frei = await optionen.evaluateAll((els) => els.map((e) => ({ id: e.id, text: e.innerText.trim() })));
  const freiePlaetze = frei.map((f) => ({ ...f, code: platzCode(f.text) }));
  if (!freiePlaetze.length) throw new Error(`Für ${job.date} ${hm(job.start)}–${hm(job.end)} ist kein Platz mehr frei.`);

  const wahl = waehlePlatz(freiePlaetze, plaetze, config.nurWunschplaetze === true);
  if (!wahl) throw new Error(`Von deinen Wunschplätzen (${plaetze.join(", ")}) ist für ${job.date} ${hm(job.start)}–${hm(job.end)} keiner frei.`);
  if (plaetze.length && !plaetze.some((p) => p.trim().toUpperCase() === wahl.code)) console.log(`  Kein Wunschplatz frei, genommen wird ${wahl.code}.`);

  await seite.locator(`[id="${wahl.id}"]`).click();
  // Die Liste schließt sich, der gewählte Platz steht dann am Knopf
  await seite.keyboard.press("Escape").catch(() => {});
  await feld.getByRole("button", { name: /Desks/ }).filter({ hasText: wahl.code }).waitFor({ timeout: 5000 }).catch(() => {
    throw new Error(`Der Platz ${wahl.code} ließ sich nicht auswählen. Es wurde nichts gebucht.`);
  });

  // Ab hier gibt es kein Zurück: „Book now“ bucht sofort
  await feld.getByRole("button", { name: "Book now", exact: true }).click();
  try {
    await seite.getByText("Thank you for your booking").first().waitFor({ timeout: WARTE });
  } catch {
    // Unklar, ob gebucht wurde: in der Buchungsliste nachsehen, bevor ein Fehler gemeldet wird (sonst droht eine Doppelbuchung)
    if (await istGebucht(seite, job, wahl.code)) return { platz: wahl.code, nummer: null };
    throw new Error(`Unklar, ob ${wahl.code} am ${job.date} gebucht wurde: anny hat nichts bestätigt und die Buchung steht auch nicht in der Liste. Bitte bei anny nachsehen.`);
  }
  const text = await seite.locator("main").innerText();
  return { platz: wahl.code, nummer: text.match(/#(BB\d+)/)?.[1] ?? null };
}

/** Steht in „Meine Buchungen“ schon eine Buchung dieses Platzes zu diesem Zeitraum? */
async function istGebucht(seite, job, code) {
  const base = new URL(seite.url());
  await seite.goto(`${base.origin}/en/bookings`, { waitUntil: "domcontentloaded", timeout: WARTE });
  await seite.waitForTimeout(4000);
  const text = await seite.locator("main").innerText();
  const von = hm(job.start);
  const bis = hm(job.end);
  const tag = new Date(job.start).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Europe/Berlin" }).replace(/,/g, "");
  return text.split(/\n(?=.*•)/).some((block) => block.includes(code) && block.replace(/,/g, "").includes(tag) && block.includes(`${von} – ${bis}`));
}
