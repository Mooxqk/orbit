#!/usr/bin/env node
// Bucht die offenen Bib-Zeiten aus Orbit bei anny und meldet jede Buchung an Orbit zurück.
// Aufruf:  node bib-buchen.mjs [--trockenlauf] [--anmelden] [--config pfad/zur/config.json]
// --anmelden öffnet einen Browser für die KIT-Anmeldung und speichert die Sitzung in einer Datei (sitzung.json), die der nächtliche Lauf liest.
// Einrichtung und Zeitplan: siehe README.md in diesem Ordner.

import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bucheZeitraum, NichtEingerichtet } from "./anny.mjs";

const hier = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const configPfad = resolve(args.includes("--config") ? args[args.indexOf("--config") + 1] : resolve(hier, "config.json"));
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

async function ladePlaywright() {
  try {
    return await import("playwright-core");
  } catch {
    throw new Error("playwright-core fehlt. Einmal im Ordner scripts/bib-buchen ausführen: npm install");
  }
}

/** Startet den Browser. `browserKanal` (z. B. "chrome") ist optional, ohne ihn nimmt Playwright sein eigenes Chromium (npx playwright-core install chromium). */
async function starteBrowser(c, sichtbar) {
  const { chromium } = await ladePlaywright();
  return chromium.launch({ headless: !sichtbar, ...(c.browserKanal ? { channel: c.browserKanal } : {}) });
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
function sperren() {
  if (existsSync(sperre) && Date.now() - Number(readFileSync(sperre, "utf8")) < 30 * 60_000) throw new Error("Es läuft schon ein Buchungslauf (.lauf.lock, jünger als 30 Minuten).");
  writeFileSync(sperre, String(Date.now()));
}
const entsperren = () => existsSync(sperre) && unlinkSync(sperre);

async function main() {
  const c = ladeConfig();

  if (flag("--anmelden")) {
    if (!c.annyUrl) throw new Error("In der Konfiguration fehlt annyUrl (Link zur Buchungsseite).");
    log("Ein Browser öffnet sich. Melde dich dort mit deinem KIT-Konto an (auch Zwei-Faktor) und warte, bis die Buchungsseite mit dem Buchungsfeld zu sehen ist.");
    const browser = await starteBrowser(c, true);
    const ctx = await browser.newContext(existsSync(c.sitzungsDatei) ? { storageState: c.sitzungsDatei } : {});
    const seite = await ctx.newPage();
    await seite.goto(c.annyUrl);
    const eingabe = createInterface({ input: process.stdin, output: process.stdout });
    await eingabe.question("Wenn du eingeloggt bist und die Buchungsseite siehst, drücke hier Enter … ");
    eingabe.close();
    await ctx.storageState({ path: c.sitzungsDatei, indexedDB: true });
    await browser.close();
    log(`Sitzung gespeichert: ${c.sitzungsDatei}. Die Datei ist wie ein Passwort zu behandeln (steht nicht im Repo).`);
    return;
  }

  const antwort = await orbit(c, "/library/jobs");
  if (!antwort.autoBook) return log("„Automatisch buchen“ ist in Orbit aus (Bib-Platz → Einstellungen). Nichts zu tun.");
  const offen = antwort.jobs.filter((j) => !j.partly);
  for (const j of antwort.jobs.filter((x) => x.partly)) log(`Übersprungen (teilweise gebucht, bitte von Hand prüfen): ${j.date} ${zeit(j.start)}–${zeit(j.end)}`);
  if (!offen.length) return log("Nichts zu buchen.");
  const plaetze = antwort.seats;
  for (const j of offen) log(`Zu buchen: ${j.date} ${zeit(j.start)}–${zeit(j.end)}${j.codes.length ? ` (${j.codes.join(", ")})` : ""}${j.opensToday ? " – wird heute buchbar" : ""}`);
  if (flag("--trockenlauf")) return log(`Trockenlauf: gebucht wird nichts. Wunschplätze: ${plaetze.join(", ") || "erster freier"}.`);

  if (!existsSync(c.sitzungsDatei)) throw new Error(`Keine Sitzung gefunden (${c.sitzungsDatei}). Zuerst \`node bib-buchen.mjs --anmelden\` ausführen.`);
  sperren();
  const browser = await starteBrowser(c, false);
  const ctx = await browser.newContext({ storageState: c.sitzungsDatei, locale: "en-GB", timezoneId: "Europe/Berlin" });
  let fehler = 0;
  const probleme = [];
  try {
    const seite = await ctx.newPage();
    for (const j of offen) {
      try {
        const ergebnis = await bucheZeitraum(seite, j, plaetze, c);
        // Erst melden, wenn anny bestätigt hat. Scheitert die Meldung, steht die Buchung trotzdem, darum nicht als Buchungsfehler zählen.
        await orbit(c, "/library/booked", { method: "POST", body: JSON.stringify({ start: j.start, end: j.end, booked: true }) }).catch((e) => log(`Gebucht, aber Orbit nicht erreicht (${e.message}). Der Tag bleibt dort offen.`));
        log(`Gebucht: ${j.date}, Platz ${ergebnis.platz}${ergebnis.nummer ? ` (${ergebnis.nummer})` : ""}.`);
      } catch (e) {
        fehler++;
        log(`FEHLER bei ${j.date}: ${e.message}`);
        probleme.push(`${j.date}: ${e.message}`);
        if (e instanceof NichtEingerichtet) break;
      }
    }
    // Frische Cookies und Tokens behalten, damit die Sitzung länger hält
    if (!fehler) await ctx.storageState({ path: c.sitzungsDatei, indexedDB: true });
  } finally {
    await browser.close();
    entsperren();
  }
  if (probleme.length) await meldeProblem(c, probleme[0].slice(0, 280));
  if (fehler) process.exitCode = 1;
}

main().catch((e) => {
  entsperren();
  console.error(new Date().toLocaleString("de-DE"), "FEHLER:", e.message);
  process.exit(1);
});
