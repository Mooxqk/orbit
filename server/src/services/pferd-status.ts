// Status des PFERD-Containers. Der Container (pferd/run.py) schreibt `status.json` in einen gemeinsamen Ordner
// (ORBIT_PFERD_DIR) und holt dort `run-now` ab, wenn Orbit „Jetzt prüfen“ auslösen will. Orbit liest nur den Status;
// Zugangsdaten und Konfiguration des Containers bleiben im Ordner pferd/ und sind für Orbit nicht sichtbar.

import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { HttpError } from "../lib/http.js";

export type PferdState = "unbekannt" | "wartet" | "laeuft" | "fehler" | "pausiert" | "haengt" | "ohne-config";

export interface PferdProblem {
  /** kurzer Schlüssel, z. B. „login“ – gleiche Probleme melden wir nur einmal per Mitteilung */
  code: string;
  title: string;
  hint: string;
}

export interface PferdStatus {
  /** ORBIT_PFERD_DIR ist gesetzt (im Container eingebunden) */
  available: boolean;
  state: PferdState;
  /** letzter Lauf ohne Fehler; null, solange es keinen Lauf gab */
  ok: boolean | null;
  startedAt: string | null;
  finishedAt: string | null;
  nextRunAt: string | null;
  intervalMinutes: number | null;
  trigger: "zeitplan" | "manuell" | "start" | null;
  /** was PFERD im letzten Lauf neu geladen, geändert und gelöscht hat */
  added: number;
  changed: number;
  deleted: number;
  addedFiles: string[];
  problem: PferdProblem | null;
  /** letzte Ausgabezeilen, nur bei Fehlern */
  tail: string[];
  /** „Jetzt prüfen“ ist angefordert, PFERD hat es noch nicht aufgenommen */
  runRequested: boolean;
}

interface RawStatus {
  version?: number;
  state?: string;
  startedAt?: string | null;
  finishedAt?: string | null;
  exitCode?: number | null;
  trigger?: string | null;
  nextRunAt?: string | null;
  intervalMinutes?: number | null;
  added?: string[];
  changed?: string[];
  deleted?: number;
  tail?: string[];
  blocked?: string | null;
  timedOut?: boolean;
  updatedAt?: string | null;
}

const STATUS_FILE = "status.json";
const TRIGGER_FILE = "run-now";
/** Nach so langer Funkstille eines laufenden Laufs gilt PFERD als hängend */
const RUNNING_SILENCE_MS = 4 * 60_000;
/** So lange nach dem geplanten Lauf wartet Orbit, bevor es „läuft nicht“ meldet */
const OVERDUE_MS = 45 * 60_000;

/** Übersetzt die Ausgabe von PFERD in eine Meldung, die man ohne Englisch versteht. */
export function explainPferdError(tail: string[], exitCode: number | null, timedOut = false): PferdProblem {
  const text = tail.join("\n");
  const has = (re: RegExp) => re.test(text);
  if (timedOut) {
    return { code: "zeit", title: "Der Abgleich hat zu lange gedauert", hint: "PFERD wurde nach einer Stunde abgebrochen. Beim nächsten Lauf macht es weiter, die fertigen Dateien bleiben erhalten. Hilft das nicht, in pferd.cfg weniger Kurse eintragen oder Videos auslassen (videos = no)." };
  }
  if (has(/invalid credentials|invalid username|invalid password|incorrect credentials|login failed/i)) {
    return {
      code: "login",
      title: "ILIAS lehnt die Anmeldung ab",
      hint: "Kürzel oder Passwort in pferd/login.txt stimmen nicht mehr, oft weil das KIT-Passwort abgelaufen ist oder du es geändert hast. Neues Passwort eintragen und danach „Jetzt prüfen“ drücken. PFERD versucht es bis dahin nicht erneut, damit das KIT-Konto nicht gesperrt wird.",
    };
  }
  if (has(/entitlements changed|attributeRelease/i)) {
    return { code: "freigabe", title: "ILIAS will eine neue Datenfreigabe", hint: "Einmal im Browser bei ILIAS anmelden und die Freigabe der Daten bestätigen. Danach „Jetzt prüfen“ drücken." };
  }
  if (has(/two-factor|zwei-faktor|\btfa\b|\botp\b|one-time/i)) {
    return { code: "faktor", title: "ILIAS fragt einen zweiten Faktor ab", hint: "Das geht nicht unbeaufsichtigt. Den Abgleich dann von Hand mit „docker compose --profile pferd run --rm -it pferd pferd --config /config/pferd.cfg“ starten und den Code eingeben." };
  }
  if (has(/credential file|no credential file|first line must start|second line must start/i)) {
    return { code: "login-datei", title: "Die Zugangsdatei fehlt oder ist falsch aufgebaut", hint: "pferd/login.txt braucht genau zwei Zeilen: „username=…“ (KIT-Kürzel) und „password=…“. Vorlage: pferd/login.example.txt." };
  }
  if (has(/unknown crawler type|configoptionerror|section '|unknown section|unable to parse|rule.*parse|invalid rule|missing option|not a valid/i)) {
    const line = tail.find((l) => /^\s*(Error|Fehler)\b/i.test(l) && /section|rule|option|config/i.test(l));
    return { code: "config", title: "Die PFERD-Einstellungen enthalten einen Fehler", hint: `pferd/pferd.cfg prüfen${line ? `: ${line.replace(/^\s*Error\s*/i, "").trim().slice(0, 200)}` : ""}. Vorlage: pferd/pferd.example.cfg.` };
  }
  if (has(/cannot connect|connection ?(error|refused|reset)|name or service not known|temporary failure in name resolution|timeouterror|timed out|serverdisconnected|clientconnector|\bssl|network is unreachable|(http|status|code)\W{0,3}50[234]/i)) {
    return { code: "netz", title: "ILIAS war nicht erreichbar", hint: "Entweder hat der Server gerade kein Netz oder ILIAS wird gewartet. Beim nächsten Lauf versucht PFERD es automatisch wieder." };
  }
  if (has(/permission denied|read-only file system|no space left|errno 13|errno 28|errno 30/i)) {
    return { code: "dateien", title: "PFERD kann nicht in den ILIAS-Ordner schreiben", hint: "Rechte oder Speicherplatz prüfen: Der Ordner ilias/ muss beschreibbar sein und der Datenträger Platz haben." };
  }
  return {
    code: "fehler",
    title: `PFERD meldet einen Fehler${exitCode ? ` (Code ${exitCode})` : ""}`,
    hint: "Die letzten Zeilen der Ausgabe stehen unten. Mehr zeigt „docker compose logs pferd“.",
  };
}

function readRaw(dir: string): RawStatus | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, STATUS_FILE), "utf8"));
    return j && typeof j === "object" ? (j as RawStatus) : null;
  } catch {
    return null;
  }
}

const strings = (v: unknown, max: number): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, max).map((x) => x.slice(0, 400)) : []);
const iso = (v: unknown): string | null => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

export function pferdStatus(now = new Date(), dir = config.pferdDir): PferdStatus {
  const base: PferdStatus = {
    available: Boolean(dir),
    state: "unbekannt",
    ok: null,
    startedAt: null,
    finishedAt: null,
    nextRunAt: null,
    intervalMinutes: null,
    trigger: null,
    added: 0,
    changed: 0,
    deleted: 0,
    addedFiles: [],
    problem: null,
    tail: [],
    runRequested: false,
  };
  if (!dir) return base;
  base.runRequested = fs.existsSync(path.join(dir, TRIGGER_FILE));
  const raw = readRaw(dir);
  if (!raw) {
    base.problem = { code: "stumm", title: "PFERD hat sich noch nicht gemeldet", hint: "Läuft der Container? Auf dem Server „docker compose --profile pferd up -d --build“, in der .env COMPOSE_PROFILES=…,pferd und den Ordner pferd-status einbinden (siehe Einrichtung, Schritt 8)." };
    return base;
  }
  const added = strings(raw.added, 500);
  const changed = strings(raw.changed, 500);
  Object.assign(base, {
    startedAt: iso(raw.startedAt),
    finishedAt: iso(raw.finishedAt),
    nextRunAt: iso(raw.nextRunAt),
    intervalMinutes: typeof raw.intervalMinutes === "number" ? raw.intervalMinutes : null,
    trigger: raw.trigger === "zeitplan" || raw.trigger === "manuell" || raw.trigger === "start" ? raw.trigger : null,
    added: added.length,
    changed: changed.length,
    deleted: typeof raw.deleted === "number" ? raw.deleted : 0,
    addedFiles: [...added, ...changed].slice(0, 20),
  });
  const updated = iso(raw.updatedAt);
  const failed = typeof raw.exitCode === "number" && raw.exitCode !== 0;
  const tail = strings(raw.tail, 60);

  if (raw.state === "ohne-config") {
    base.state = "ohne-config";
    base.problem = { code: "ohne-config", title: "pferd.cfg fehlt", hint: "Vorlage pferd/pferd.example.cfg nach pferd/pferd.cfg kopieren und die Kurs-IDs eintragen." };
    return base;
  }
  if (raw.state === "laeuft") {
    base.state = "laeuft";
    if (updated && now.getTime() - new Date(updated).getTime() > RUNNING_SILENCE_MS) {
      base.state = "haengt";
      base.problem = { code: "haengt", title: "PFERD antwortet nicht mehr", hint: "Der Container scheint festzuhängen. Mit „docker compose restart pferd“ neu starten." };
    }
    return base;
  }
  base.ok = raw.exitCode === 0 || raw.exitCode === null || raw.exitCode === undefined ? (raw.finishedAt ? true : null) : false;
  if (raw.blocked === "login") {
    base.state = "pausiert";
    base.problem = explainPferdError(["Invalid credentials"], raw.exitCode ?? 1);
    base.tail = tail;
    return base;
  }
  if (failed) {
    base.state = "fehler";
    base.problem = explainPferdError(tail, raw.exitCode ?? 1, raw.timedOut);
    base.tail = tail;
    return base;
  }
  base.state = "wartet";
  const next = base.nextRunAt ? new Date(base.nextRunAt).getTime() : null;
  if (next !== null && now.getTime() > next + OVERDUE_MS && !base.runRequested) {
    base.state = "haengt";
    base.problem = { code: "ueberfaellig", title: "PFERD läuft nicht mehr nach Plan", hint: "Der letzte Lauf ist länger her als geplant. Mit „docker compose restart pferd“ neu starten oder „docker compose logs pferd“ ansehen." };
  }
  return base;
}

/** Bittet den Container, sofort zu synchronisieren. */
export function requestPferdRun(dir = config.pferdDir, now = new Date()): { ok: true } {
  if (!dir) throw new HttpError(400, "Der PFERD-Ordner ist nicht eingebunden (ORBIT_PFERD_DIR).");
  const st = pferdStatus(now, dir);
  if (st.state === "laeuft") throw new HttpError(409, "PFERD läuft gerade schon. Neue Dateien erscheinen, sobald der Lauf fertig ist.");
  if (st.state === "ohne-config") throw new HttpError(409, "pferd.cfg fehlt, PFERD kann nichts abgleichen.");
  try {
    fs.writeFileSync(path.join(dir, TRIGGER_FILE), now.toISOString());
  } catch {
    throw new HttpError(500, "Orbit kann den Auftrag nicht ablegen. Auf dem Server den Ordner pferd-status beschreibbar machen: „chmod 777 pferd-status“, dann „docker compose restart pferd“.");
  }
  return { ok: true };
}
