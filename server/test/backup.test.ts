import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { backupDir, exportCopy, listBackups, makeBackup } from "../src/services/backup.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "orbit-test-")), "orbit.db");

describe("Sicherungen", () => {
  it("legt nachts eine lesbare Kopie an und behält nur 14", () => {
    const file = tmp();
    const db = new Db(file);
    seedIfEmpty(db);
    for (let i = 0; i < 16; i++) {
      const at = new Date(Date.UTC(2027, 0, 1 + i, 3, 30));
      makeBackup(db, file, at);
    }
    const list = listBackups(file);
    expect(list).toHaveLength(14);
    expect(list.some((b) => b.name === "orbit-2027-01-01.db")).toBe(false);
    expect(db.getSetting<{ name: string } | null>("backup.last", null)?.name).toBe("orbit-2027-01-16.db");
    const copy = new DatabaseSync(path.join(backupDir(file), "orbit-2027-01-16.db"));
    expect((copy.prepare("SELECT COUNT(*) AS c FROM subjects").get() as { c: number }).c).toBe(listSubjects(db, true).length);
    copy.close();
    db.close();
  });

  it("räumt alte Stände vom Zurückspielen mit auf, samt -wal-Datei", () => {
    const file = tmp();
    const db = new Db(file);
    const dir = backupDir(file);
    fs.mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= 7; i++) fs.writeFileSync(path.join(dir, `orbit-vor-zurueckspielen-2027-01-0${i}-10-00-00.db`), "x");
    fs.writeFileSync(path.join(dir, "orbit-vor-zurueckspielen-2027-01-01-10-00-00.db-wal"), "x");
    makeBackup(db, file, new Date(Date.UTC(2027, 0, 8, 3, 30)));
    const left = fs.readdirSync(dir).filter((f) => f.startsWith("orbit-vor-zurueckspielen-"));
    expect(left).toHaveLength(5);
    expect(left).not.toContain("orbit-vor-zurueckspielen-2027-01-01-10-00-00.db-wal");
    expect(left).toContain("orbit-vor-zurueckspielen-2027-01-07-10-00-00.db");
    db.close();
  });

  it("sichert vor einer Umstellung der Datenbank durch ein Update", () => {
    const file = tmp();
    const db = new Db(file);
    seedIfEmpty(db);
    db.close();
    // Stand vor Migration 6 nachbauen
    const raw = new DatabaseSync(file);
    raw.exec("DROP INDEX study_blocks_sheet; ALTER TABLE study_blocks DROP COLUMN sheet_id; ALTER TABLE study_blocks DROP COLUMN pinned; ALTER TABLE study_blocks DROP COLUMN done_minutes; ALTER TABLE exams DROP COLUMN register_by; ALTER TABLE exams DROP COLUMN withdraw_by; ALTER TABLE exams DROP COLUMN registered; ALTER TABLE exams DROP COLUMN reminders_sent; DROP TABLE modules; DROP TABLE milestones; ALTER TABLE subjects DROP COLUMN kind; DROP TABLE meetup_invites; DROP TABLE meetups; DROP TABLE sheets; DROP TABLE sheet_goals; ALTER TABLE ilias_files DROP COLUMN kind; ALTER TABLE ilias_files DROP COLUMN auto_sheet; DROP TABLE ilias_text; PRAGMA user_version = 5;");
    raw.close();
    const again = new Db(file);
    const saved = fs.readdirSync(backupDir(file)).filter((f) => f.startsWith("orbit-vor-update-") && f.endsWith("-v5.db"));
    expect(saved).toHaveLength(1);
    const old = new DatabaseSync(path.join(backupDir(file), saved[0]));
    expect((old.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(5);
    old.close();
    expect(listSubjects(again, true).find((s) => s.code === "PSE")?.kind).toBe("project");
    again.close();
  });

  it("gibt zum Herunterladen eine frische Kopie heraus", () => {
    const db = new Db(tmp());
    seedIfEmpty(db);
    const f = exportCopy(db);
    const copy = new DatabaseSync(f);
    expect((copy.prepare("SELECT COUNT(*) AS c FROM exams").get() as { c: number }).c).toBeGreaterThan(0);
    copy.close();
    db.close();
  });
});
