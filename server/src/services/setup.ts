import fs from "node:fs";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { currentAccount } from "../accounts.js";
import { passwordConfigured } from "../auth.js";
import { googleStatus } from "./google.js";
import { listExams, listSubjects, upcomingExams } from "./subjects.js";
import { refreshMensa } from "./mensa.js";
import { refreshWeather } from "./weather.js";
import { botInfo } from "./notion.js";
import { templateFor } from "./templates.js";
import { pferdStatus } from "./pferd-status.js";

export type CheckStatus = "ok" | "todo" | "warn" | "optional";

export interface SetupCheck {
  id: string;
  group: "basis" | "daten" | "optional";
  title: string;
  status: CheckStatus;
  detail: string;
  /** Seite in Orbit, auf der es weitergeht */
  to?: string;
  /** Abschnitt in docs/EINRICHTUNG.md, z. B. "Schritt 3: Cloudflare Tunnel" */
  doc?: string;
}

export interface SetupStatus {
  checks: SetupCheck[];
  required: { done: number; total: number };
  probed: boolean;
}

const DEFAULT_PASSWORDS = new Set(["bitte-aendern", "demo", "orbit", "passwort", "password", "123456"]);

function ago(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? (now.getTime() - t) / 3_600_000 : null;
}

/** Technische Netzfehler in einen verständlichen Satz übersetzen. */
export function netMessage(e: unknown): string {
  const err = e as Error & { cause?: { code?: string } };
  const code = err?.cause?.code ?? "";
  const msg = err?.message ?? String(e);
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return "Adresse nicht gefunden, ist der Server online?";
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR/.test(code) || /fetch failed/i.test(msg)) return "keine Verbindung";
  return msg.replace(/^(Mensa|Wetter):\s*/, "");
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what}: keine Antwort nach ${ms / 1000} s`)), ms))]);
}

/**
 * Prüft, was für den Alltag mit Orbit eingerichtet ist. Ohne probe nur lokale Daten (schnell),
 * mit probe werden Mensa, Wetter und Notion einmal live abgefragt.
 */
export async function setupStatus(db: Db, opts: { probe?: boolean; now?: Date } = {}): Promise<SetupStatus> {
  const now = opts.now ?? new Date();
  const checks: SetupCheck[] = [];
  // Freundeskonto: Server, Passwort aus der .env, ILIAS und Notion gehören zum Hauptkonto
  const friend = currentAccount()?.owner === false;
  const ownerOnly = new Set(["password", "https", "notion", "ilias", "timezone", "jobs", "backup"]);
  const add = (c: SetupCheck) => {
    if (friend && ownerOnly.has(c.id)) return;
    checks.push(c);
  };

  // ---------- Grundlagen ----------
  const weak = config.password && (DEFAULT_PASSWORDS.has(config.password.toLowerCase()) || config.password.length < 8);
  add({
    id: "password",
    group: "basis",
    title: "Passwort",
    status: !passwordConfigured(db) ? "todo" : weak && !config.demoEventsFile ? "warn" : "ok",
    detail: !passwordConfigured(db)
      ? "ORBIT_PASSWORD in der .env eintragen und Orbit neu starten."
      : weak && !config.demoEventsFile
        ? "Das Passwort ist zu einfach oder noch der Platzhalter. In der .env ändern (mindestens 8 Zeichen) und neu starten."
        : "Gesetzt.",
    doc: "Schritt 2: Orbit auf den Pi kopieren",
  });

  const https = config.publicUrl.startsWith("https://");
  add({
    id: "https",
    group: "basis",
    title: "Sichere Adresse (https)",
    status: https ? "ok" : "todo",
    detail: https
      ? config.publicUrl.replace(/^https:\/\//, "")
      : `Orbit läuft unter ${config.publicUrl}. Für Mitteilungen auf dem iPhone und den Google-Login braucht es eine https-Adresse, am einfachsten über den Cloudflare Tunnel. Danach ORBIT_PUBLIC_URL in der .env anpassen.`,
    doc: "Schritt 3: Cloudflare Tunnel",
  });

  const subs = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions")?.c ?? 0;
  add({
    id: "push",
    group: "basis",
    title: "Mitteilungen",
    status: subs > 0 ? "ok" : "todo",
    detail: subs > 0 ? `${subs === 1 ? "Ein Gerät" : `${subs} Geräte`} angemeldet.` : "Auf dem iPhone Orbit vom Home-Bildschirm öffnen und Mitteilungen erlauben (Einstellungen › Mitteilungen).",
    to: "/mehr/benachrichtigungen",
  });

  const g = googleStatus(db);
  const lost = db.getSetting<string | null>("google.lostAt", null);
  const lastSync = db.getSetting<string | null>("google.lastSync", null);
  add({
    id: "google",
    group: "basis",
    title: "Google Calendar",
    status: !g.configured ? "todo" : lost && !g.connected ? "warn" : g.connected ? "ok" : "todo",
    detail: !g.configured
      ? "GOOGLE_CLIENT_ID und GOOGLE_CLIENT_SECRET in der .env fehlen. Die Anleitung zeigt, wie du sie in fünf Minuten bekommst."
      : !g.connected
        ? lost
          ? "Die Verbindung ist abgelaufen. Unter Verbindungen neu verbinden."
          : `Unter Verbindungen „Mit Google verbinden“ tippen. In der Google Cloud Console muss als Weiterleitung ${g.redirectUri} eingetragen sein.`
        : `Verbunden${g.email ? ` als ${g.email}` : ""}${lastSync ? "" : ", noch kein Abgleich"}.`,
    to: g.configured ? "/mehr/verbindungen" : undefined,
    doc: "Schritt 4: Google Calendar verbinden",
  });

  // ---------- Deine Daten ----------
  const exams = upcomingExams(db, now);
  add({
    id: "exams",
    group: "daten",
    title: "Klausuren",
    status: exams.length > 0 ? "ok" : "todo",
    detail: exams.length > 0 ? `${exams.length} eingetragen, die nächste: ${exams[0].code}.` : "Noch keine kommende Klausur eingetragen.",
    to: "/mehr/faecher",
  });

  const examSubjects = new Set(exams.map((e) => e.subject_id));
  const topicCounts = new Map(db.all<{ subject_id: number; c: number }>("SELECT subject_id, COUNT(*) AS c FROM topics GROUP BY subject_id").map((r) => [r.subject_id, r.c]));
  const subjects = listSubjects(db);
  const withoutTopics = subjects.filter((s) => examSubjects.has(s.id) && !topicCounts.get(s.id));
  add({
    id: "topics",
    group: "daten",
    title: "Themen pro Fach",
    status: withoutTopics.length === 0 ? "ok" : "todo",
    detail:
      withoutTopics.length === 0
        ? "Für jedes Fach mit Klausur ist eine Stoffliste da."
        : `Noch keine Themen für ${withoutTopics.map((s) => s.code).join(", ")}. Ohne Themen plant Orbit mit einem pauschalen Aufwand.${
            withoutTopics.some((s) => templateFor(s.code)) ? " Für die Klausurfächer gibt es eine fertige Vorlage, die du auf der Fachseite übernehmen kannst." : ""
          }`,
    to: withoutTopics.length ? `/lernen/fach/${withoutTopics[0].id}` : "/lernen",
  });

  // Projektfächer: offene Meilensteine ohne Datum
  const undated = db.all<{ title: string; code: string }>(
    "SELECT m.title, s.code FROM milestones m JOIN subjects s ON s.id = m.subject_id WHERE s.archived = 0 AND m.done_at IS NULL AND m.due_date IS NULL ORDER BY m.id",
  );
  const projectSubjects = subjects.filter((s) => s.kind === "project");
  if (projectSubjects.length) {
    add({
      id: "milestones",
      group: "optional",
      title: "Projekt-Fristen",
      status: undated.length ? "todo" : "ok",
      detail: undated.length
        ? `Noch ohne Datum: ${undated.map((m) => `${m.code} ${m.title}`).join(", ")}. Mit Datum erinnert Orbit rechtzeitig daran.`
        : "Alle offenen Meilensteine haben ein Datum.",
      to: `/lernen/fach/${projectSubjects[0].id}`,
    });
  }

  const planned = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE start_at >= ?", now.toISOString())?.c ?? 0;
  add({
    id: "plan",
    group: "daten",
    title: "Lernplan",
    status: planned > 0 ? "ok" : "todo",
    detail: planned > 0 ? `${planned} Lernblöcke geplant.` : "Unter Lernen → Lernplan eine Vorschau berechnen und übernehmen.",
    to: "/lernen/plan",
  });

  // Teilfach (z. B. DT in der TI-Klausur): die ECTS stehen beim Hauptfach mit derselben Klausur
  const allExams = listExams(db);
  const sharesExamWithEcts = (sid: number) =>
    allExams.some((e) => e.subject_id === sid && allExams.some((x) => x.subject_id !== sid && x.starts_at === e.starts_at && subjects.find((s) => s.id === x.subject_id)?.ects != null));
  const noEcts = subjects.filter((s) => s.ects == null && !sharesExamWithEcts(s.id));
  add({
    id: "ects",
    group: "daten",
    title: "ECTS der Fächer",
    status: noEcts.length ? "todo" : "ok",
    detail: noEcts.length
      ? `Für ${noEcts.map((s) => s.code).join(", ")} fehlen die ECTS. Sie zählen für die Statistik „Zeit pro ECTS“.`
      : subjects
          .filter((s) => s.ects != null)
          .map((s) => `${s.code} ${String(s.ects).replace(".", ",")}`)
          .join(" · "),
    to: "/mehr/faecher",
  });

  // ---------- Dienste ----------
  const mensaCache = db.get<{ fetched_at: string }>("SELECT fetched_at FROM cache WHERE key LIKE 'mensa:%' ORDER BY fetched_at DESC LIMIT 1");
  const weatherCache = db.get<{ fetched_at: string }>("SELECT fetched_at FROM cache WHERE key = 'weather'");
  let mensaErr: string | null = null;
  let weatherErr: string | null = null;
  let notionErr: string | null = null;
  if (opts.probe) {
    const [m, w] = await Promise.allSettled([withTimeout(refreshMensa(db, now), 12_000, "Mensa"), withTimeout(refreshWeather(db), 10_000, "Wetter")]);
    if (m.status === "rejected") mensaErr = netMessage(m.reason);
    if (w.status === "rejected") weatherErr = netMessage(w.reason);
  }
  const mensaAge = ago(mensaCache?.fetched_at, now);
  add({
    id: "mensa",
    group: "daten",
    title: "Speiseplan",
    status: mensaErr ? "warn" : mensaAge !== null && mensaAge < 48 ? "ok" : opts.probe ? "ok" : "warn",
    detail: mensaErr
      ? `Der Speiseplan ließ sich nicht laden (${mensaErr}). Orbit versucht es stündlich wieder.`
      : mensaAge !== null || opts.probe
        ? "Wird vom Studierendenwerk geladen."
        : "Noch nicht geladen. Prüfen tippen, um es jetzt zu versuchen.",
    to: "/mensa",
  });
  const weatherAge = ago(weatherCache?.fetched_at, now);
  add({
    id: "weather",
    group: "daten",
    title: "Wetter",
    status: weatherErr ? "warn" : weatherAge !== null && weatherAge < 24 ? "ok" : opts.probe ? "ok" : "warn",
    detail: weatherErr ? `Open-Meteo antwortet nicht (${weatherErr}).` : `Für ${config.location.name}.`,
    to: "/mehr/wetter",
  });

  // ---------- Optional ----------
  if (config.notion.token) {
    if (opts.probe) {
      try {
        await withTimeout(botInfo(), 10_000, "Notion");
      } catch (e) {
        notionErr = (e as Error).message;
      }
    }
    const notes = db.getSetting<unknown>("notion.notes", null);
    const last = db.getSetting<string | null>("notion.lastError", null);
    add({
      id: "notion",
      group: "optional",
      title: "Notion",
      status: notionErr ? "warn" : notes ? "ok" : "todo",
      detail: notionErr ?? (notes ? (last ? `Verbunden, letzter Fehler: ${last}` : "Verbunden, Notizen werden abgeglichen.") : "Token ist da. Unter Notion die Notizen-Datenbank wählen."),
      to: "/mehr/notion",
      doc: "Schritt 9: Notion verbinden",
    });
  } else {
    add({ id: "notion", group: "optional", title: "Notion", status: "optional", detail: "Nicht verbunden. Mit NOTION_TOKEN siehst du deine Notizen pro Fach und kannst Karten aus Notion holen.", doc: "Schritt 9: Notion verbinden" });
  }

  const iliasOk = config.iliasDir && fs.existsSync(config.iliasDir);
  const iliasFiles = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM ilias_files")?.c ?? 0;
  // Läuft PFERD, aber ILIAS lehnt die Anmeldung ab o. Ä., soll das hier auffallen (Netzstörungen nicht)
  const pferdProblem = pferdStatus().problem;
  const pferdBroken = pferdProblem && !["netz", "stumm", "ohne-config"].includes(pferdProblem.code) ? pferdProblem : null;
  add({
    id: "ilias",
    group: "optional",
    title: "ILIAS mit PFERD",
    status: pferdBroken ? "todo" : iliasFiles > 0 ? "ok" : "optional",
    detail: pferdBroken
      ? `${pferdBroken.title}. ${pferdBroken.hint}`
      : iliasFiles > 0
        ? `${iliasFiles} Dateien bekannt.`
        : iliasOk
          ? "Der ILIAS-Ordner ist leer. PFERD ist noch nicht eingerichtet oder hat noch nicht synchronisiert."
          : "Nicht eingerichtet. Mit PFERD siehst du neue Folien im Briefing.",
    to: iliasFiles > 0 || pferdBroken ? "/mehr/ilias" : undefined,
    doc: "Schritt 8: ILIAS mit PFERD",
  });

  const tokens = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM api_tokens")?.c ?? 0;
  add({
    id: "shortcuts",
    group: "optional",
    title: "Siri und Widget",
    status: tokens > 0 ? "ok" : "optional",
    detail: tokens > 0 ? `${tokens === 1 ? "Ein Schlüssel" : `${tokens} Schlüssel`} angelegt.` : "Kurzbefehle für Siri und ein Widget für den Home-Bildschirm.",
    to: "/mehr/kurzbefehle",
  });

  // ---------- Sicherung ----------
  const lastBackup = db.getSetting<{ at: string; bytes: number; name: string } | null>("backup.last", null);
  const backupAge = ago(lastBackup?.at, now);
  if (db.file !== ":memory:") {
    const size = lastBackup ? `${(lastBackup.bytes / 1_048_576).toFixed(1).replace(".", ",")} MB` : "";
    add({
      id: "backup",
      group: "basis",
      title: "Sicherung",
      status: backupAge !== null && backupAge < 48 ? "ok" : config.disableJobs ? "warn" : lastBackup ? "warn" : "todo",
      detail:
        backupAge !== null && backupAge < 48
          ? `Zuletzt gesichert vor ${backupAge < 1 ? "weniger als einer Stunde" : `${Math.round(backupAge)} Stunden`} (${size}). Orbit sichert jede Nacht um 3:30 nach data/backups und behält 14 Tage.`
          : lastBackup
            ? `Letzte Sicherung ist ${Math.round(backupAge! / 24)} Tage alt. Läuft der Server nachts? Unten kannst du jetzt sichern oder eine Kopie herunterladen.`
            : "Noch keine Sicherung. Orbit sichert ab jetzt jede Nacht um 3:30; eine erste kannst du gleich hier anlegen oder herunterladen.",
      to: "/mehr/sicherung",
    });
  }

  // ---------- Server ----------
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz !== "Europe/Berlin" && !config.demoEventsFile) {
    add({ id: "timezone", group: "basis", title: "Zeitzone", status: "warn", detail: `Der Server läuft in ${tz}. TZ=Europe/Berlin setzen, sonst stimmen Uhrzeiten nicht.` });
  }
  if (config.disableJobs && !config.demoEventsFile) {
    add({ id: "jobs", group: "basis", title: "Hintergrundjobs", status: "warn", detail: "ORBIT_DISABLE_JOBS ist gesetzt: keine Briefings, Erinnerungen oder Abgleiche." });
  }

  const required = checks.filter((c) => c.group !== "optional");
  return { checks, required: { done: required.filter((c) => c.status === "ok").length, total: required.length }, probed: Boolean(opts.probe) };
}
