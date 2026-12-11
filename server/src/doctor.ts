/**
 * Prüft die Einrichtung von der Kommandozeile aus, z. B. auf dem Pi:
 *   docker compose exec orbit node dist/doctor.js
 */
import { config } from "./config.js";
import { Db } from "./db.js";
import { setupStatus, type CheckStatus } from "./services/setup.js";

if (!process.env.TZ) process.env.TZ = config.timezone;

const color = process.stdout.isTTY;
const paint = (code: string, s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const ICON: Record<CheckStatus, string> = { ok: paint("32", "✓"), todo: paint("33", "○"), warn: paint("31", "!"), optional: paint("90", "·") };
const GROUP = { basis: "Grundlagen", daten: "Deine Daten", optional: "Optional" } as const;

const db = new Db(config.dbPath);
const s = await setupStatus(db, { probe: !process.argv.includes("--schnell") });
console.log(paint("1", `Orbit-Einrichtung: ${s.required.done} von ${s.required.total} erledigt`));
for (const g of ["basis", "daten", "optional"] as const) {
  const list = s.checks.filter((c) => c.group === g);
  if (!list.length) continue;
  console.log(`\n${paint("1", GROUP[g])}`);
  for (const c of list) {
    console.log(` ${ICON[c.status]} ${c.title}`);
    console.log(paint("90", `   ${c.detail}`));
    if (c.status !== "ok" && c.doc) console.log(paint("90", `   Anleitung: docs/EINRICHTUNG.md, ${c.doc}`));
  }
}
db.close();
process.exit(s.checks.some((c) => c.status === "warn") ? 1 : 0);
