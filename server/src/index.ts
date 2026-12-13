import { serve } from "@hono/node-server";
import { config } from "./config.js";
import { Db } from "./db.js";
import { MultiOrbit } from "./multi.js";
import { installAccountConfig } from "./accounts.js";
import { syncPasswordFromEnv, passwordConfigured } from "./auth.js";
import { seedIfEmpty } from "./services/subjects.js";
import { startJobs } from "./services/jobs.js";
import { vapidKeys } from "./services/push.js";

if (!process.env.TZ) process.env.TZ = config.timezone;

let db: Db;
try {
  db = new Db(config.dbPath);
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  if (err.code === "EACCES" || err.code === "EROFS" || /readonly|unable to open/i.test(err.message)) {
    console.error(`[orbit] Kann die Datenbank ${config.dbPath} nicht anlegen (keine Schreibrechte). Auf dem Server vor dem Start "mkdir -p data ilias" im Orbit-Ordner ausführen, damit der Ordner deinem Benutzer gehört.`);
  }
  throw e;
}
seedIfEmpty(db);
syncPasswordFromEnv(db);
vapidKeys(db);

if (!passwordConfigured(db)) {
  console.warn("[orbit] Kein Passwort gesetzt! ORBIT_PASSWORD in der .env eintragen, sonst ist kein Login möglich.");
}

// Mehrere Konten: jedes Konto eigene Datenbank, eine Anfrage geht an das passende Konto
installAccountConfig();
const orbit = new MultiOrbit(db, config.dbPath, { webDist: config.webDist, startJobs });
if (orbit.tenants.size > 1) console.log(`[orbit] ${orbit.tenants.size - 1} weitere Konten geladen`);

const server = serve({ fetch: orbit.fetch, port: config.port, hostname: "0.0.0.0" }, (info) => {
  console.log(`[orbit] läuft auf http://localhost:${info.port} (öffentlich: ${config.publicUrl})`);
});

function shutdown() {
  console.log("[orbit] fahre herunter …");
  orbit.stop();
  server.close();
  orbit.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
