// Lokaler Buchungsstand (gebucht.json): was das Skript schon bei anny gebucht hat. Wird nach jeder bestätigten Buchung
// sofort geschrieben, noch vor der Meldung an Orbit. Scheitert die Meldung (Orbit nicht erreichbar, Absturz), wird nicht
// noch einmal gebucht, sondern die Meldung beim nächsten Lauf nachgeholt.

import { readFileSync, writeFileSync, renameSync } from "node:fs";

const TAG_MS = 86_400_000;
const iso = (w) => new Date(w).toISOString();

export class Gebucht {
  constructor(pfad) {
    this.pfad = pfad;
    this.liste = [];
    try {
      const j = JSON.parse(readFileSync(pfad, "utf8"));
      if (Array.isArray(j)) this.liste = j;
    } catch {}
  }

  /** Einträge, deren Ende länger als einen Tag zurückliegt, braucht niemand mehr */
  bereinigen(jetzt = Date.now()) {
    const vorher = this.liste.length;
    this.liste = this.liste.filter((e) => Date.parse(e.end) > jetzt - TAG_MS);
    if (this.liste.length !== vorher) this.speichern();
  }

  /** Steht der Zeitraum schon als gebucht drin? */
  deckt(job) {
    return this.liste.find((e) => Date.parse(e.start) <= Date.parse(job.start) && Date.parse(e.end) >= Date.parse(job.end)) ?? null;
  }

  offeneMeldungen() {
    return this.liste.filter((e) => !e.gemeldet);
  }

  eintragen({ start, end, id = null, nummer = null, platz = null }, gemeldet = false) {
    const e = { start: iso(start), end: iso(end), id, nummer, platz, gemeldet, am: new Date().toISOString() };
    this.liste.push(e);
    this.speichern();
    return e;
  }

  markiereGemeldet(eintrag) {
    eintrag.gemeldet = true;
    this.speichern();
  }

  speichern() {
    const tmp = `${this.pfad}.neu`;
    writeFileSync(tmp, JSON.stringify(this.liste, null, 2), { mode: 0o600 });
    renameSync(tmp, this.pfad);
  }
}
