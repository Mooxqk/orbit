// Zugang zur anny-Schnittstelle (https://docs.anny.co/developers/api-reference/customer), ohne Browser.
// Die Sitzung stammt aus `bib-buchen.mjs --anmelden` (Datei sitzung.json). Das Skript kennt kein Passwort:
// es nutzt den Zugangsschlüssel der Sitzung und erneuert ihn selbst mit dem Erneuerungsschlüssel (OAuth „refresh_token“).

import { readFileSync, writeFileSync, renameSync, copyFileSync, existsSync } from "node:fs";
import { sperren, entsperren } from "./sperre.mjs";

export const API = "https://b.anny.eu/api/v1";
export const TOKEN_URL = "https://auth.anny.eu/oauth/token";
/** Öffentliche Client-ID der anny-Webseite (steht im JWT als „aud“) */
const CLIENT_ID_STANDARD = "9ecadc4d-1091-4203-8312-88cce205908f";
const ZUGANG_COOKIE = "anny_shop_jwt";
const ERNEUERN_COOKIE = "anny_shop_refresh_token";
const ERNEUERN_TAGE = 7;
const TIMEOUT = 20_000;

export class AnnyFehler extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}
/** Die Anmeldung ist abgelaufen oder wurde abgelehnt: `--anmelden` ist nötig */
export class SitzungAbgelaufen extends Error {}

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Läuft der Schlüssel (JWT) in weniger als `reserveSek` Sekunden ab? */
export function jwtAblauf(jwt) {
  try {
    return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")).exp * 1000;
  } catch {
    return 0;
  }
}

export class Sitzung {
  constructor(pfad) {
    this.pfad = pfad;
    if (!existsSync(pfad)) throw new SitzungAbgelaufen(`Keine Sitzung gefunden (${pfad}). Zuerst \`node bib-buchen.mjs --anmelden\` ausführen.`);
    this.neuLaden();
  }

  neuLaden() {
    this.daten = JSON.parse(readFileSync(this.pfad, "utf8"));
    if (!Array.isArray(this.daten.cookies)) this.daten.cookies = [];
  }

  cookie(name) {
    return this.daten.cookies.find((c) => c.name === name && /(^|\.)anny\.eu$/.test(c.domain) && !c.domain.includes("auth."));
  }

  /** Setzt oder legt ein Cookie an (Wert wird kodiert, Ablauf in Sekunden seit 1970) */
  setzeCookie(name, wert, ablaufSek) {
    let c = this.cookie(name);
    if (!c) {
      c = { name, value: "", domain: "anny.eu", path: "/", expires: -1, httpOnly: false, secure: true, sameSite: "Lax" };
      this.daten.cookies.push(c);
    }
    c.value = encodeURIComponent(wert);
    c.expires = ablaufSek;
  }

  get zugang() {
    const c = this.cookie(ZUGANG_COOKIE);
    return c ? decodeURIComponent(c.value) : null;
  }
  get erneuern() {
    const c = this.cookie(ERNEUERN_COOKIE);
    return c ? decodeURIComponent(c.value) : null;
  }
  /** Bis wann gilt der Erneuerungsschlüssel (ms) */
  get erneuernBis() {
    const c = this.cookie(ERNEUERN_COOKIE);
    return c && c.expires > 0 ? c.expires * 1000 : 0;
  }
  zugangGueltig(jetzt = Date.now()) {
    return !!this.zugang && jwtAblauf(this.zugang) - jetzt > 120_000;
  }

  speichern() {
    // Erst in eine Nebendatei, dann umbenennen: eine halb geschriebene Sitzung darf es nie geben
    const tmp = `${this.pfad}.neu`;
    writeFileSync(tmp, JSON.stringify(this.daten, null, 2), { mode: 0o600 });
    renameSync(tmp, this.pfad);
  }

  /** Gültiger Zugangsschlüssel; erneuert ihn bei Bedarf (läuft in weniger als 2 Minuten ab, oder `erzwingen`). */
  async token({ erzwingen = false } = {}) {
    if (!erzwingen && this.zugangGueltig()) return this.zugang;
    // Nur einer erneuert: anny gibt bei jeder Erneuerung einen neuen Erneuerungsschlüssel aus und entwertet den alten
    const sperrPfad = `${this.pfad}.lock`;
    const bis = Date.now() + 30_000;
    for (;;) {
      try {
        sperren(sperrPfad, { alterMs: 60_000 });
        break;
      } catch (e) {
        if (Date.now() > bis) throw e;
        await pause(500);
      }
    }
    try {
      this.neuLaden(); // vielleicht hat ein anderer Lauf gerade erneuert
      if (!erzwingen && this.zugangGueltig()) return this.zugang;
      return await this.erneuernUndSpeichern();
    } finally {
      entsperren(sperrPfad);
    }
  }

  async erneuernUndSpeichern() {
    const jetzt = Date.now();
    const rt = this.erneuern;
    if (!rt) throw new SitzungAbgelaufen("In der Sitzung fehlt der Erneuerungsschlüssel. Bitte `node bib-buchen.mjs --anmelden` ausführen.");
    if (this.erneuernBis && this.erneuernBis < jetzt) throw new SitzungAbgelaufen("Der Erneuerungsschlüssel der Sitzung ist abgelaufen. Bitte `node bib-buchen.mjs --anmelden` ausführen und die Sitzungsdatei neu auf den Server legen.");
    let clientId = CLIENT_ID_STANDARD;
    try {
      clientId = JSON.parse(Buffer.from(this.zugang.split(".")[1], "base64url").toString("utf8")).aud || clientId;
    } catch {}
    const r = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", client_id: clientId, refresh_token: rt, scope: "" }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (r.status === 400 || r.status === 401) throw new SitzungAbgelaufen("anny hat die Erneuerung der Anmeldung abgelehnt. Bitte `node bib-buchen.mjs --anmelden` ausführen und die Sitzungsdatei neu auf den Server legen.");
    if (!r.ok) throw new AnnyFehler(`Erneuerung der Anmeldung fehlgeschlagen (HTTP ${r.status})`, r.status);
    const j = await r.json();
    if (!j.access_token) throw new AnnyFehler("Erneuerung der Anmeldung ohne Zugangsschlüssel beantwortet", r.status);
    this.setzeCookie(ZUGANG_COOKIE, j.access_token, Math.floor((jetzt + (j.expires_in ?? 3600) * 1000) / 1000));
    if (j.refresh_token) this.setzeCookie(ERNEUERN_COOKIE, j.refresh_token, Math.floor((jetzt + ERNEUERN_TAGE * 86_400_000) / 1000));
    try {
      this.speichern();
    } catch (e) {
      // Der alte Erneuerungsschlüssel ist jetzt womöglich ungültig: den neuen wenigstens daneben retten
      try {
        writeFileSync(`${this.pfad}.rettung`, JSON.stringify(this.daten, null, 2), { mode: 0o600 });
      } catch {}
      throw new SitzungAbgelaufen(`Die erneuerte Sitzung konnte nicht gespeichert werden (${e.message}). Der neue Stand liegt in ${this.pfad}.rettung, sonst bitte \`--anmelden\` wiederholen.`);
    }
    // Sicherung des NEUEN Stands (der alte ist nach der Erneuerung ohnehin ungültig)
    try {
      copyFileSync(this.pfad, `${this.pfad}.bak`);
    } catch {}
    return this.zugang;
  }
}

/** Ruft die Schnittstelle auf. `sitzung` = null: ohne Anmeldung (Verfügbarkeit und Plätze sind öffentlich). */
export async function api(sitzung, methode, pfad, { query, body } = {}) {
  const url = new URL(`${API}${pfad}`);
  for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v);
  const headers = { accept: "application/json", "user-agent": "orbit-bib-buchen (persönliches Skript)" };
  if (sitzung) headers.authorization = `Bearer ${await sitzung.token()}`;
  if (body) headers["content-type"] = "application/json";
  const r = await fetch(url, { method: methode, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(TIMEOUT) });
  const text = await r.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  if (r.status === 401 && sitzung) throw new SitzungAbgelaufen("anny hat den Zugangsschlüssel abgelehnt. Bitte `node bib-buchen.mjs --anmelden` ausführen.");
  if (!r.ok) throw new AnnyFehler(`anny antwortet auf ${methode} ${pfad} mit ${r.status}: ${(json?.detail || json?.message || text).toString().slice(0, 200)}`, r.status, json ?? text);
  return json;
}
