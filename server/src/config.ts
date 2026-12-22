import path from "node:path";

function env(name: string, fallback?: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

const dataDir = env("ORBIT_DATA_DIR", path.resolve(process.cwd(), "data"))!;

export const config = {
  port: Number(env("PORT", "8080")),
  dataDir,
  dbPath: env("ORBIT_DB", path.join(dataDir, "orbit.db"))!,
  /** Öffentliche Adresse, unter der Orbit erreichbar ist (z. B. https://orbit.example.de). Nötig für Google-Login und Push. */
  publicUrl: env("ORBIT_PUBLIC_URL", "http://localhost:8080")!.replace(/\/$/, ""),
  /** Passwort für den Login. Beim ersten Start wird es gehasht in der Datenbank gespeichert. */
  password: env("ORBIT_PASSWORD"),
  userName: env("ORBIT_NAME", "Max")!,
  /** Ordner, in den PFERD die ILIAS-Dateien synchronisiert (im Container gemountet). */
  iliasDir: env("ORBIT_ILIAS_DIR"),
  /** Ordner, in dem der PFERD-Container seinen Status ablegt und Anstöße von Orbit abholt (gemeinsam gemountet). */
  pferdDir: env("ORBIT_PFERD_DIR"),
  google: {
    clientId: env("GOOGLE_CLIENT_ID"),
    clientSecret: env("GOOGLE_CLIENT_SECRET"),
  },
  notion: {
    /** Token der internen Notion-Integration (beginnt mit ntn_). */
    token: env("NOTION_TOKEN"),
    /** Nur für Tests und Demo änderbar. */
    apiUrl: env("NOTION_API_URL", "https://api.notion.com")!.replace(/\/$/, ""),
  },
  /** Kontakt für Web Push (VAPID). */
  vapidSubject: env("VAPID_SUBJECT", "mailto:orbit@localhost")!,
  location: {
    name: env("ORBIT_LOCATION_NAME", "Karlsruhe")!,
    lat: Number(env("ORBIT_LAT", "49.0094")),
    lon: Number(env("ORBIT_LON", "8.4044")),
  },
  timezone: "Europe/Berlin",
  /** Statische Dateien der Web-App (nach dem Build). */
  webDist: env("ORBIT_WEB_DIST", path.resolve(process.cwd(), "../web/dist"))!,
  /** Hintergrundjobs abschalten (für Tests). */
  disableJobs: env("ORBIT_DISABLE_JOBS") === "1",
  /** Nur für Demo und Entwicklung: Termine aus einer JSON-Datei statt aus Google Calendar. */
  demoEventsFile: env("ORBIT_DEMO_EVENTS"),
  secureCookies: env("ORBIT_SECURE_COOKIES", "auto")!,
};

export type Config = typeof config;
