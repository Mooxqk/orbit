#!/usr/bin/env node
// Bucht die offenen Bib-Zeiten aus Orbit bei anny und meldet jede Buchung an Orbit zurück.
// Aufruf:  node bib-buchen.mjs [--trockenlauf] [--anmelden] [--pruefen] [--testbuchung <Start>] [--config pfad/zur/config.json]
//   (ohne Option)       bucht, was Orbit als offen meldet
//   --trockenlauf       zeigt nur, was gebucht würde
//   --pruefen           prüft die gespeicherte Sitzung und fragt deine Buchungen ab (bucht nichts)
//   --testbuchung <ISO> bucht EINEN Zeitraum von 30 Minuten (z. B. 2026-12-19T23:00:00+01:00) und storniert ihn sofort wieder
//   --anmelden          öffnet einen Browser für die KIT-Anmeldung und speichert die Sitzung (sitzung.json), nur dafür wird ein Browser gebraucht
// Einrichtung und Zeitplan: siehe README.md in diesem Ordner.

import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bucheZeitraum, ladeSaal, istFrei, storniere, NichtEingerichtet, NochNichtOffen, SitzungAbgelaufen } from "./anny.mjs";
import { Sitzung, api } from "./anny-api.mjs";

const hier = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const wert = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const configPfad = resolve(wert("--config") ?? resolve(hier, "config.json"));
const zeit = (iso) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" });
const log = (...a) => console.log(new Date().toLocaleString("de-DE"), ...a);

function ladeConfig() {
  if (!existsSync(configPfad)) throw new Error(`Keine Konfiguration gefunden: ${configPfad}. Kopiere config.example.json nach config.json und trage deine Werte ein.`);
  const c = JSON.parse(readFileSync(configPfad, "utf8"));
  c.orbitToken = process.env.ORBIT_TOKEN || c.orbitToken;
  if (!c.orbitUrl || !c.orbitToken) throw new Error("In der Konfiguration fehlen orbitUrl und orbitToken (oder die Umgebungsvariable ORBIT_TOKEN).");
  c.orbitUrl = c.orbitUrl.replace(/\/+$/, "");
  c.sitzungsDatei = resolve(hier, c.sitzungsDatei || "sitzung.json");
  return c;
}

async function orbit(c, pfad, opts = {}) {
  const r = await fetch(`${c.orbitUrl}/api${pfad}`, {
    ...opts,
    headers: { authorization: `Bearer ${c.orbitToken}`, "content-type": "application/json" },
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`Orbit antwortet mit ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

/** Nur für `--anmelden`: ein sichtbarer Browser für die KIT-Anmeldung. `browserKanal` (z. B. "msedge", "chrome") ist optional. */
async function anmelden(c) {
  if (!c.annyUrl) throw new Error("In der Konfiguration fehlt annyUrl (Link zur Buchungsseite).");
  let chromium;
  try {
    ({ chromium } = await import("playwright-core"));
  } catch {
    throw new Error("playwright-core fehlt. Einmal im Ordner scripts/bib-buchen ausführen: npm install");
  }
  log("Ein Browser öffnet sich. Melde dich dort mit deinem KIT-Konto an (auch Zwei-Faktor) und warte, bis die Buchungsseite mit dem Buchungsfeld zu sehen ist.");
  const browser = await chromium.launch({ headless: false, ...(c.browserKanal ? { channel: c.browserKanal } : {}) });
  const ctx = await browser.newContext(existsSync(c.sitzungsDatei) ? { storageState: c.sitzungsDatei } : {});
  const seite = await ctx.newPage();
  await seite.goto(c.annyUrl);
  const eingabe = createInterface({ input: process.stdin, output: process.stdout });
  await eingabe.question("Wenn du eingeloggt bist und die Buchungsseite siehst, drücke hier Enter … ");
  eingabe.close();
  await ctx.storageState({ path: c.sitzungsDatei, indexedDB: true });
  await browser.close();
  log(`Sitzung gespeichert: ${c.sitzungsDatei}. Die Datei ist wie ein Passwort zu behandeln (steht nicht im Repo).`);
}

async function meldeProblem(c, text) {
  try {
    await orbit(c, "/library/problem", { method: "POST", body: JSON.stringify({ text }) });
  } catch (e) {
    log(`Konnte das Problem nicht an Orbit melden: ${e.message}`);
  }
}

// Nie zwei Läufe gleichzeitig (sonst doppelte Buchungen)
const sperre = resolve(hier, ".lauf.lock");
let gesperrt = false;
function sperren() {
  if (existsSync(sperre) && Date.now() - Number(readFileSync(sperre, "utf8")) < 30 * 60_000) throw new Error("Es läuft schon ein Buchungslauf (.lauf.lock, jünger als 30 Minuten).");
  writeFileSync(sperre, String(Date.now()));
  gesperrt = true;
}
const entsperren = () => {
  if (gesperrt && existsSync(sperre)) unlinkSync(sperre);
  gesperrt = false;
};

async function pruefen(c) {
  const sitzung = new Sitzung(c.sitzungsDatei);
  await sitzung.token({ erzwingen: flag("--erneuern") });
  const b = await api(sitzung, "GET", "/bookings", { query: { "page[size]": "50" } });
  const n = (Array.isArray(b) ? b : (b?.data ?? [])).length;
  const bis = sitzung.erneuernBis ? new Date(sitzung.erneuernBis).toLocaleDateString("de-DE") : "unbekannt";
  log(`Sitzung ist gültig. Zugriff auf deine Buchungen geht (${n} Einträge gelesen). Erneuerung gilt bis ${bis}, wird bei jedem Lauf verlängert. Gebucht wurde nichts.`);
  const saal = await ladeSaal(c.annyUrl);
  log(`Saal: ${saal.name}, ${saal.plaetze.length} Plätze.`);
  // Bis zu welchem Tag schaltet anny gerade frei? (Platz 1, 10:00–10:30, nur lesend)
  const erster = saal.plaetze[0];
  for (let tage = 2; tage <= 5; tage++) {
    const start = new Date(Date.now() + tage * 86_400_000);
    const berlin = start.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });
    const von = new Date(`${berlin}T09:00:00Z`);
    const f = await istFrei(saal, erster, { start: von, end: new Date(von.getTime() + 30 * 60_000) });
    log(`  ${berlin} (in ${tage} Tagen): ${f.frei || /booked_out/.test(f.art) ? "von anny freigeschaltet" : `noch nicht freigeschaltet (${f.art || f.grund})`}`);
  }
}

/** Bucht EINEN Zeitraum zum Ausprobieren und storniert ihn gleich wieder. Meldet nichts an Orbit. */
async function testbuchung(c, startIso) {
  if (!startIso || Number.isNaN(Date.parse(startIso))) throw new Error("Bitte einen Start angeben, z. B. --testbuchung 2026-12-19T23:00:00+01:00");
  const start = new Date(startIso);
  const job = { date: start.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" }), start: start.toISOString(), end: new Date(start.getTime() + 30 * 60_000).toISOString() };
  const sitzung = new Sitzung(c.sitzungsDatei);
  const saal = await ladeSaal(c.annyUrl);
  sperren();
  try {
    log(`Testbuchung: ${job.date} ${zeit(job.start)}–${zeit(job.end)}`);
    const r = await bucheZeitraum(sitzung, job, c.testPlaetze ?? [], c, saal);
    log(`Gebucht: Platz ${r.platz}, Nummer ${r.nummer ?? "?"}, Kennung ${r.id ?? "?"}. Antwort-Felder: ${Object.keys(r.roh?.data ?? r.roh ?? {}).slice(0, 12).join(", ")}`);
    if (!r.id) throw new Error("anny hat keine Kennung der Buchung geliefert, stornieren geht so nicht. Bitte bei anny von Hand stornieren: " + (r.nummer ?? "?"));
    await storniere(sitzung, r.id);
    log("Storniert.");
    const platz = saal.plaetze.find((p) => p.code === r.platz);
    const danach = await istFrei(saal, platz, job);
    log(danach.frei ? "Kontrolle: der Platz ist wieder frei, die Stornierung hat geklappt." : `ACHTUNG: der Platz erscheint noch als belegt (${danach.grund}). Bitte bei anny nachsehen: ${r.nummer ?? r.id}`);
  } finally {
    entsperren();
  }
}

async function main() {
  const c = ladeConfig();
  if (flag("--anmelden")) return anmelden(c);
  if (flag("--pruefen")) return pruefen(c);
  if (flag("--testbuchung")) return testbuchung(c, wert("--testbuchung"));

  const antwort = await orbit(c, "/library/jobs");
  if (!antwort.autoBook) return log("„Automatisch buchen“ ist in Orbit aus (Bib-Platz → Einstellungen). Nichts zu tun.");
  const offen = antwort.jobs.filter((j) => !j.partly);
  for (const j of antwort.jobs.filter((x) => x.partly)) log(`Übersprungen (teilweise gebucht, bitte von Hand prüfen): ${j.date} ${zeit(j.start)}–${zeit(j.end)}`);
  if (!offen.length) return log("Nichts zu buchen.");
  const plaetze = antwort.seats;
  for (const j of offen) log(`Zu buchen: ${j.date} ${zeit(j.start)}–${zeit(j.end)}${j.codes.length ? ` (${j.codes.join(", ")})` : ""}${j.opensToday ? " – wird heute buchbar" : ""}`);
  if (flag("--trockenlauf")) return log(`Trockenlauf: gebucht wird nichts. Wunschplätze: ${plaetze.join(", ") || "erster freier"}.`);

  const sitzung = new Sitzung(c.sitzungsDatei);
  const saal = await ladeSaal(c.annyUrl);
  sperren();
  let fehler = 0;
  let nochNichtOffen = 0;
  const probleme = [];
  try {
    for (const j of offen) {
      try {
        const ergebnis = await bucheZeitraum(sitzung, j, plaetze, c, saal);
        // Erst melden, wenn anny bestätigt hat. Scheitert die Meldung, steht die Buchung trotzdem, darum nicht als Buchungsfehler zählen.
        await orbit(c, "/library/booked", { method: "POST", body: JSON.stringify({ start: j.start, end: j.end, booked: true }) }).catch((e) => log(`Gebucht, aber Orbit nicht erreicht (${e.message}). Der Tag bleibt dort offen.`));
        log(`Gebucht: ${j.date} ${zeit(j.start)}–${zeit(j.end)}, Platz ${ergebnis.platz}${ergebnis.nummer ? ` (${ergebnis.nummer})` : ""}.`);
      } catch (e) {
        if (e instanceof NochNichtOffen) {
          nochNichtOffen++;
          log(e.message);
          continue;
        }
        fehler++;
        log(`FEHLER bei ${j.date}: ${e.message}`);
        probleme.push(`${j.date}: ${e.message}`);
        if (e instanceof NichtEingerichtet || e instanceof SitzungAbgelaufen) break;
      }
    }
  } finally {
    entsperren();
  }
  if (nochNichtOffen) log(`${nochNichtOffen} Zeitraum/Zeiträume noch nicht freigeschaltet. Der nächste Lauf versucht es wieder.`);
  if (probleme.length) await meldeProblem(c, probleme[0].slice(0, 280));
  if (fehler) process.exitCode = 1;
}

main().catch(async (e) => {
  entsperren();
  console.error(new Date().toLocaleString("de-DE"), "FEHLER:", e.message);
  // Ohne gültige Anmeldung hilft nur ein Hinweis aufs Handy (bei Trockenlauf, Prüfung und Testbuchung nicht)
  if (e instanceof SitzungAbgelaufen && !flag("--trockenlauf") && !flag("--pruefen") && !flag("--testbuchung")) {
    try {
      await meldeProblem(ladeConfig(), e.message.slice(0, 280));
    } catch {}
  }
  process.exit(1);
});
