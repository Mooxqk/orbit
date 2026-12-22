// Sicherungen der Datenbank: jede Nacht automatisch, vor jedem Update und auf Knopfdruck zum Herunterladen.
import fs from "node:fs";
import os from "node:os";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import type { Db } from "../db.js";
import { ymd } from "../lib/time.js";

/** So viele nächtliche Sicherungen bleiben liegen (älteste fliegen raus). */
export const KEEP_DAILY = 14;
/** So viele Sicherungen von vor einem Update bleiben liegen. */
export const KEEP_BEFORE_UPDATE = 5;

export interface BackupInfo {
  name: string;
  bytes: number;
  at: string;
}

export function backupDir(dbPath: string) {
  return path.join(path.dirname(dbPath), "backups");
}

/** Konsistente Kopie der laufenden Datenbank (VACUUM INTO), auch während Orbit schreibt. */
export function copyDatabase(db: Db, target: string) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (fs.existsSync(target)) fs.unlinkSync(target);
  db.raw.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
}

export function listBackups(dbPath: string): BackupInfo[] {
  const dir = backupDir(dbPath);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^orbit-.*\.db$/.test(f))
    .map((f) => {
      const st = fs.statSync(path.join(dir, f));
      return { name: f, bytes: st.size, at: st.mtime.toISOString() };
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Älteste zuerst löschen; die Namen enthalten das Datum, also reicht die Sortierung nach Namen. */
function prune(dir: string, pattern: RegExp, keep: number) {
  const files = fs
    .readdirSync(dir)
    .filter((f) => pattern.test(f))
    .sort()
    .reverse();
  for (const f of files.slice(keep)) {
    // -wal/-shm daneben gehören zur selben Sicherung (scripts/zurueckspielen.sh bei gestopptem Orbit)
    for (const part of [f, `${f}-wal`, `${f}-shm`]) fs.rmSync(path.join(dir, part), { force: true });
  }
}

/** Nächtliche Sicherung als backups/orbit-JJJJ-MM-TT.db; merkt sich, wann zuletzt gesichert wurde. */
export function makeBackup(db: Db, dbPath: string, now = new Date()): BackupInfo {
  const dir = backupDir(dbPath);
  const name = `orbit-${ymd(now)}.db`;
  const target = path.join(dir, name);
  copyDatabase(db, target);
  prune(dir, /^orbit-\d{4}-\d{2}-\d{2}\.db$/, KEEP_DAILY);
  prune(dir, /^orbit-vor-zurueckspielen-.*\.db$/, KEEP_BEFORE_UPDATE);
  const info = { name, bytes: fs.statSync(target).size, at: now.toISOString() };
  db.setSetting("backup.last", info);
  return info;
}

/** Sicherung vor einer Datenbank-Umstellung (neue Orbit-Version). Wird vor den Migrationen aufgerufen. */
export function backupBeforeMigration(raw: { exec(sql: string): void }, dbPath: string, fromVersion: number, now = new Date()) {
  const dir = backupDir(dbPath);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, "-");
  // Datum vorne, damit die Sortierung nach Namen auch bei v10 und mehr stimmt
  const target = path.join(dir, `orbit-vor-update-${stamp}-v${fromVersion}.db`);
  if (fs.existsSync(target)) fs.unlinkSync(target);
  raw.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  prune(dir, /^orbit-vor-update-.*\.db$/, KEEP_BEFORE_UPDATE);
  return target;
}

/** Frische Kopie in einer temporären Datei, zum Herunterladen. Aufrufer löscht sie danach. */
export function exportCopy(db: Db): string {
  const target = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "orbit-export-")), "orbit.db");
  copyDatabase(db, target);
  // Der KI-Schlüssel, die anny-Anmeldung und der geheime Campus-Kalender-Link gehören nicht in eine Datei, die man herunterlädt und weitergibt
  const copy = new DatabaseSync(target);
  try {
    copy.exec("PRAGMA secure_delete = ON; DELETE FROM settings WHERE key IN ('ai.key', 'library.anny.session', 'cas.webcal'); VACUUM"); // VACUUM, damit der Schlüssel auch nicht in freien Seiten der Datei bleibt
  } finally {
    copy.close();
  }
  return target;
}
