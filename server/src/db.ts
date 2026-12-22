import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { backupBeforeMigration } from "./services/backup.js";

export type Row = Record<string, unknown>;

const MIGRATIONS: string[] = [
  // 1: Grundschema
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    user_agent TEXT
  );
  CREATE TABLE api_tokens (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    last_used TEXT
  );
  CREATE TABLE subjects (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    ects REAL,
    ilias_match TEXT,
    archived INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE exams (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    starts_at TEXT NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 120,
    location TEXT,
    review_days INTEGER NOT NULL DEFAULT 2,
    effort_hours REAL,
    notes TEXT
  );
  CREATE TABLE topics (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    est_minutes INTEGER NOT NULL DEFAULT 90,
    done_at TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL
  );
  CREATE TABLE study_blocks (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'learn',
    title TEXT NOT NULL,
    start_at TEXT NOT NULL,
    end_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned',
    gcal_event_id TEXT,
    reminded INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX study_blocks_start ON study_blocks(start_at);
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    notes TEXT,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    due_at TEXT,
    all_day INTEGER NOT NULL DEFAULT 1,
    done_at TEXT,
    recurrence TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    reminders_sent TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE time_entries (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    activity TEXT NOT NULL,
    topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
    block_id INTEGER REFERENCES study_blocks(id) ON DELETE SET NULL,
    start_at TEXT NOT NULL,
    end_at TEXT,
    note TEXT,
    source TEXT NOT NULL DEFAULT 'timer',
    pomodoro INTEGER NOT NULL DEFAULT 0,
    nag_sent INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX time_entries_start ON time_entries(start_at);
  CREATE TABLE push_subscriptions (
    endpoint TEXT PRIMARY KEY,
    keys TEXT NOT NULL,
    user_agent TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE briefings (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(date, kind)
  );
  CREATE TABLE ilias_files (
    id INTEGER PRIMARY KEY,
    rel_path TEXT NOT NULL UNIQUE,
    course TEXT NOT NULL,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime TEXT NOT NULL,
    first_seen TEXT NOT NULL,
    read_at TEXT,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL
  );
  CREATE TABLE cache (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  `,
  // 2: Notion
  `
  CREATE TABLE notion_pages (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    url TEXT NOT NULL,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    kind TEXT,
    date TEXT,
    edited_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX notion_pages_subject ON notion_pages(subject_id);
  CREATE TABLE notion_ignored (page_id TEXT PRIMARY KEY, at TEXT NOT NULL);
  ALTER TABLE tasks ADD COLUMN notion_id TEXT;
  ALTER TABLE tasks ADD COLUMN notion_edited_at TEXT;
  CREATE UNIQUE INDEX tasks_notion ON tasks(notion_id) WHERE notion_id IS NOT NULL;
  ALTER TABLE ilias_files ADD COLUMN notion_url TEXT;
  `,
  // 3: Karteikarten
  `
  CREATE TABLE cards (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
    front TEXT NOT NULL,
    back TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    ease REAL NOT NULL DEFAULT 2.5,
    interval_days REAL NOT NULL DEFAULT 0,
    reps INTEGER NOT NULL DEFAULT 0,
    lapses INTEGER NOT NULL DEFAULT 0,
    due_at TEXT NOT NULL,
    last_reviewed TEXT,
    suspended INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX cards_due ON cards(due_at);
  CREATE INDEX cards_subject ON cards(subject_id);
  CREATE TABLE card_reviews (
    id INTEGER PRIMARY KEY,
    card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    rating INTEGER NOT NULL,
    was_new INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL,
    interval_days REAL NOT NULL
  );
  CREATE INDEX card_reviews_at ON card_reviews(at);
  `,
  // 4: Lernblöcke über mehrere Themen
  `ALTER TABLE study_blocks ADD COLUMN parts TEXT;`,
  // 5: Altklausuren
  `
  CREATE TABLE practice_exams (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done_at TEXT NOT NULL,
    points REAL,
    max_points REAL,
    minutes INTEGER,
    notes TEXT,
    block_id INTEGER REFERENCES study_blocks(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX practice_exams_subject ON practice_exams(subject_id, done_at);
  `,
  // 6: Projektfächer (z. B. PSE) mit Meilensteinen statt Klausur
  `
  ALTER TABLE subjects ADD COLUMN kind TEXT NOT NULL DEFAULT 'exam';
  UPDATE subjects SET kind = 'project' WHERE code = 'PSE' AND NOT EXISTS (SELECT 1 FROM exams WHERE exams.subject_id = subjects.id);
  CREATE TABLE milestones (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    due_date TEXT,
    note TEXT,
    done_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX milestones_subject ON milestones(subject_id, due_date);
  `,
  // 7: Studium: Module mit ECTS und Note, auch aus früheren Semestern
  `
  CREATE TABLE modules (
    id INTEGER PRIMARY KEY,
    semester TEXT NOT NULL,
    title TEXT NOT NULL,
    ects REAL NOT NULL,
    grade REAL,
    status TEXT NOT NULL DEFAULT 'passed',
    counts INTEGER NOT NULL DEFAULT 1,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE SET NULL,
    note TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX modules_semester ON modules(semester);
  `,
  // 8: von Hand verschobene Lernblöcke bleiben beim Neuplanen liegen
  `ALTER TABLE study_blocks ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;`,
  // 9: PSE-Termine laut Max (12.12.): Zwischenpräsentation Ende Januar, Abschlusspräsentation Ende März
  `
  UPDATE milestones SET due_date = '2027-01-29', note = 'Ende Januar, genaues Datum offen'
    WHERE title = 'Zwischenpräsentation' AND due_date IS NULL AND done_at IS NULL;
  UPDATE milestones SET title = 'Abschlusspräsentation', note = 'Ende März, genaues Datum offen'
    WHERE title = 'Projektabschluss' AND done_at IS NULL;
  `,
  // 10: Freunde (nur in der Hauptdatenbank benutzt, sie verbindet alle Konten des Servers)
  `
  CREATE TABLE IF NOT EXISTS friendships (
    a TEXT NOT NULL,
    b TEXT NOT NULL,
    status TEXT NOT NULL,
    requested_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    accepted_at TEXT,
    PRIMARY KEY (a, b)
  );
  CREATE TABLE IF NOT EXISTS social_status (
    account TEXT PRIMARY KEY,
    emoji TEXT,
    text TEXT NOT NULL,
    until TEXT,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS friend_groups (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    emoji TEXT,
    note TEXT,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS friend_group_members (
    group_id INTEGER NOT NULL REFERENCES friend_groups(id) ON DELETE CASCADE,
    account TEXT NOT NULL,
    PRIMARY KEY (group_id, account)
  );
  CREATE TABLE IF NOT EXISTS meetups (
    id INTEGER PRIMARY KEY,
    creator TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    place TEXT,
    starts_at TEXT NOT NULL,
    ends_at TEXT NOT NULL,
    note TEXT,
    group_id INTEGER REFERENCES friend_groups(id) ON DELETE SET NULL,
    cancelled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS meetups_start ON meetups(starts_at);
  CREATE TABLE IF NOT EXISTS meetup_invites (
    meetup_id INTEGER NOT NULL REFERENCES meetups(id) ON DELETE CASCADE,
    account TEXT NOT NULL,
    response TEXT,
    responded_at TEXT,
    PRIMARY KEY (meetup_id, account)
  );
  `,
  // 11: Übungsblätter und Übungsscheine (Punkteziel pro Fach), optional mit Notion verknüpft
  `
  CREATE TABLE IF NOT EXISTS sheets (
    id INTEGER PRIMARY KEY,
    subject_id INTEGER REFERENCES subjects(id) ON DELETE CASCADE,
    number INTEGER,
    title TEXT NOT NULL,
    due_at TEXT,
    due_all_day INTEGER NOT NULL DEFAULT 0,
    points REAL,
    max_points REAL,
    status TEXT NOT NULL DEFAULT 'open',
    notion_id TEXT UNIQUE,
    notion_url TEXT,
    notion_edited_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sheets_due ON sheets(due_at);
  CREATE TABLE IF NOT EXISTS sheet_goals (
    subject_id INTEGER PRIMARY KEY REFERENCES subjects(id) ON DELETE CASCADE,
    target_points REAL,
    target_pct REAL,
    expected_sheets INTEGER,
    notion_id TEXT,
    updated_at TEXT NOT NULL
  );
  `,
  // 12: mehr Freiheit: Zielarten (Punkte, Prozent, bestandene Blätter), Streichblätter, Bonusblätter, eigenes Emoji für Treffen
  `
  ALTER TABLE sheet_goals ADD COLUMN goal_kind TEXT;
  ALTER TABLE sheet_goals ADD COLUMN pass_pct REAL;
  ALTER TABLE sheet_goals ADD COLUMN required_sheets INTEGER;
  ALTER TABLE sheet_goals ADD COLUMN drop_worst INTEGER;
  ALTER TABLE sheets ADD COLUMN kind TEXT NOT NULL DEFAULT 'normal';
  ALTER TABLE sheets ADD COLUMN note TEXT;
  ALTER TABLE meetups ADD COLUMN emoji TEXT;
  `,
  // 13: Profil: Bild und Farbe pro Konto (in der Hauptdatenbank, damit Freunde sie sehen)
  `
  CREATE TABLE IF NOT EXISTS profiles (
    account TEXT PRIMARY KEY,
    color TEXT,
    avatar_mime TEXT,
    avatar BLOB,
    avatar_at TEXT,
    updated_at TEXT NOT NULL
  );
  `,
  // 14: Lernblöcke: tatsächlich gelernte Minuten (teilweise erledigt), damit der Rest genau neu geplant wird
  `
  ALTER TABLE study_blocks ADD COLUMN done_minutes INTEGER;
  `,
  // 15: Prüfungsfristen: letzter Tag für An- und Abmeldung (YYYY-MM-DD), Haken „angemeldet“, welche Erinnerungen schon raus sind
  `
  ALTER TABLE exams ADD COLUMN register_by TEXT;
  ALTER TABLE exams ADD COLUMN withdraw_by TEXT;
  ALTER TABLE exams ADD COLUMN registered INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE exams ADD COLUMN reminders_sent TEXT NOT NULL DEFAULT '';
  `,
  // 16: Mensa: was man gegessen hat (für die Tipps); Treffen: Vorschlag für die Mensa-Linie pro Person (Hauptdatenbank)
  `
  CREATE TABLE IF NOT EXISTS meal_log (
    id INTEGER PRIMARY KEY,
    date TEXT NOT NULL,
    title TEXT NOT NULL,
    line TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS meal_log_date ON meal_log(date);
  CREATE TABLE IF NOT EXISTS meetup_lines (
    meetup_id INTEGER NOT NULL REFERENCES meetups(id) ON DELETE CASCADE,
    account TEXT NOT NULL,
    line TEXT NOT NULL,
    PRIMARY KEY (meetup_id, account)
  );
  `,
  // 17: ILIAS: Art der Datei (Folien, Übungsblatt, Klausur …), Blatt aus der Datei anlegen, Text der PDFs für die Suche
  `
  ALTER TABLE ilias_files ADD COLUMN kind TEXT;
  ALTER TABLE ilias_files ADD COLUMN auto_sheet TEXT;
  CREATE TABLE IF NOT EXISTS ilias_text (
    file_id INTEGER PRIMARY KEY REFERENCES ilias_files(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    pages INTEGER NOT NULL DEFAULT 0,
    indexed_at TEXT NOT NULL
  );
  `,
  // 18: Übungsblätter im Lernplan: geschätzter Aufwand am Blatt, Lernblöcke verweisen auf ihr Blatt
  `
  ALTER TABLE sheets ADD COLUMN est_minutes INTEGER;
  ALTER TABLE study_blocks ADD COLUMN sheet_id INTEGER REFERENCES sheets(id) ON DELETE SET NULL;
  CREATE INDEX IF NOT EXISTS study_blocks_sheet ON study_blocks(sheet_id);
  `,
  // 19: Campus Management (KIT): welche Kennung (M-/T-…) zu welchem Modul gehört, damit ein erneuter Import nichts doppelt anlegt
  `
  CREATE TABLE IF NOT EXISTS cas_links (
    code TEXT PRIMARY KEY,
    module_id INTEGER NOT NULL REFERENCES modules(id) ON DELETE CASCADE,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS cas_links_module ON cas_links(module_id);
  `,
];

export class Db {
  readonly raw: DatabaseSync;

  constructor(readonly file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.raw = new DatabaseSync(file);
    this.raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.migrate();
  }

  private migrate() {
    const current = (this.raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
    // Neue Orbit-Version mit Umstellung der Datenbank: vorher eine Kopie ablegen, damit nichts verloren gehen kann
    if (this.file !== ":memory:" && current > 0 && current < MIGRATIONS.length) {
      const saved = backupBeforeMigration(this.raw, this.file, current);
      console.log(`[orbit] Datenbank wird umgestellt (v${current} → v${MIGRATIONS.length}), Sicherung: ${saved}`);
    }
    for (let i = current; i < MIGRATIONS.length; i++) {
      this.raw.exec("BEGIN");
      try {
        this.raw.exec(MIGRATIONS[i]);
        this.raw.exec(`PRAGMA user_version = ${i + 1}`);
        this.raw.exec("COMMIT");
      } catch (e) {
        this.raw.exec("ROLLBACK");
        throw e;
      }
    }
  }

  all<T = Row>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  get<T = Row>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }

  run(sql: string, ...params: SQLInputValue[]): { changes: number; lastInsertRowid: number } {
    const r = this.raw.prepare(sql).run(...params);
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  private txDepth = 0;

  /** Transaktion; verschachtelte Aufrufe laufen in der äußeren mit (ein Fehler rollt alles zurück). */
  tx<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      this.txDepth++;
      try {
        return fn();
      } finally {
        this.txDepth--;
      }
    }
    this.raw.exec("BEGIN");
    this.txDepth = 1;
    try {
      const r = fn();
      this.raw.exec("COMMIT");
      return r;
    } catch (e) {
      this.raw.exec("ROLLBACK");
      throw e;
    } finally {
      this.txDepth = 0;
    }
  }

  getSetting<T>(key: string, fallback: T): T {
    const row = this.get<{ value: string }>("SELECT value FROM settings WHERE key = ?", key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  setSetting(key: string, value: unknown) {
    this.run("INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, JSON.stringify(value));
  }

  deleteSetting(key: string) {
    this.run("DELETE FROM settings WHERE key = ?", key);
  }

  getCache<T>(key: string): { value: T; fetchedAt: Date } | undefined {
    const row = this.get<{ value: string; fetched_at: string }>("SELECT value, fetched_at FROM cache WHERE key = ?", key);
    if (!row) return undefined;
    return { value: JSON.parse(row.value) as T, fetchedAt: new Date(row.fetched_at) };
  }

  setCache(key: string, value: unknown, at = new Date()) {
    this.run(
      "INSERT INTO cache(key, value, fetched_at) VALUES(?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, fetched_at = excluded.fetched_at",
      key,
      JSON.stringify(value),
      at.toISOString(),
    );
  }

  close() {
    this.raw.close();
  }
}
