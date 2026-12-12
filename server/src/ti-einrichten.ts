/**
 * TI-Klausur aufteilen: RO immer lernen, DT nur in den Weihnachtsferien und 14 Tage vor der Klausur wiederholen.
 * Einmal auf dem Server ausführen (im Ordner ~/orbit-git):
 *   docker compose exec -T orbit node dist/ti-einrichten.js
 * Legt vorher eine Sicherung an. Darf mehrfach laufen, es entsteht nichts doppelt.
 */
import { config } from "./config.js";
import { Db } from "./db.js";
import { makeBackup } from "./services/backup.js";
import { splitRoDt } from "./services/ti-split.js";

if (!process.env.TZ) process.env.TZ = config.timezone;

const de = (d: string) => {
  const [y, m, day] = d.split("-");
  return `${day}.${m}.${y}`;
};
const list = (xs: string[]) => (xs.length ? xs.map((x) => `   - ${x}`).join("\n") : "   - nichts");

const db = new Db(config.dbPath);
let code = 0;
try {
  const backup = makeBackup(db, db.file);
  const r = splitRoDt(db);
  console.log(`Sicherung: ${backup.name}`);
  console.log(r.createdDt ? "DT (Digitaltechnik) als zweites Fach der TI-Klausur angelegt." : "DT gab es schon, Einstellungen angepasst.");
  if (r.addedExam) console.log("DT hat jetzt denselben Klausurtermin wie RO.");
  console.log(`\nVon RO zu DT verschoben:\n${list(r.movedTopics)}`);
  console.log(`\nNeue Themen bei RO:\n${list(r.addedRo)}`);
  console.log(`\nNeue Themen bei DT:\n${list(r.addedDt)}`);
  console.log(`\nRO: wird immer gelernt${r.clearedRo.length ? ` (aufgehoben: ${r.clearedRo.join(", ")})` : ""}.`);
  console.log(`DT: nur wiederholen (halbe Zeit), nur ${r.dtOnly.map((x) => `${de(x.from)} bis ${de(x.to)}`).join(" und ")}.`);
  console.log("\nJetzt in Orbit: Lernplan › Neu planen › Übernehmen.");
} catch (e) {
  console.error(`Fehler: ${e instanceof Error ? e.message : String(e)}`);
  console.error("Es wurde nichts geändert.");
  code = 1;
} finally {
  db.close();
}
process.exit(code);
