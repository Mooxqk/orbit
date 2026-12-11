import fs from "node:fs";
import path from "node:path";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { listSubjects } from "./subjects.js";

export interface IliasFile {
  id: number;
  rel_path: string;
  course: string;
  name: string;
  size: number;
  mtime: string;
  first_seen: string;
  read_at: string | null;
  subject_id: number | null;
  notion_url?: string | null;
}

const IGNORE = /^(\.|~\$|Thumbs\.db$|desktop\.ini$)|\.(part|tmp|crdownload)$/i;

function walk(root: string, rel = "", out: { rel: string; size: number; mtime: Date }[] = [], depth = 0) {
  if (depth > 8) return out;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (IGNORE.test(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, r, out, depth + 1);
    else if (e.isFile()) {
      const st = fs.statSync(path.join(root, r));
      out.push({ rel: r, size: st.size, mtime: st.mtime });
    }
  }
  return out;
}

export function matchSubject(db: Db, course: string): number | null {
  for (const s of listSubjects(db)) {
    const pattern = s.ilias_match || s.code;
    try {
      const re = new RegExp(pattern.split("|").map((p) => (p.length <= 4 ? `\\b${p}\\b` : p)).join("|"), "i");
      if (re.test(course)) return s.id;
    } catch {
      if (course.toLowerCase().includes(pattern.toLowerCase())) return s.id;
    }
  }
  return null;
}

/** Durchsucht den PFERD-Ordner nach neuen Dateien. Beim allerersten Lauf gilt alles als gelesen. */
export function scanIlias(db: Db, dir = config.iliasDir, now = new Date()): { scanned: number; added: number; error?: string } {
  if (!dir) return { scanned: 0, added: 0, error: "ORBIT_ILIAS_DIR ist nicht gesetzt" };
  if (!fs.existsSync(dir)) return { scanned: 0, added: 0, error: `Ordner ${dir} nicht gefunden` };
  const files = walk(dir);
  const first = (db.get<{ c: number }>("SELECT COUNT(*) AS c FROM ilias_files")?.c ?? 0) === 0;
  let added = 0;
  db.tx(() => {
    for (const f of files) {
      const exists = db.get<{ id: number; size: number }>("SELECT id, size FROM ilias_files WHERE rel_path = ?", f.rel);
      const course = f.rel.includes("/") ? f.rel.split("/")[0] : "(ohne Kurs)";
      if (exists) {
        if (exists.size !== f.size) {
          // geänderte Datei (z. B. neue Folienversion) wieder als neu markieren
          db.run("UPDATE ilias_files SET size = ?, mtime = ?, first_seen = ?, read_at = NULL WHERE id = ?", f.size, f.mtime.toISOString(), now.toISOString(), exists.id);
          added++;
        }
        continue;
      }
      db.run(
        "INSERT INTO ilias_files(rel_path, course, name, size, mtime, first_seen, read_at, subject_id) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
        f.rel,
        course,
        path.basename(f.rel),
        f.size,
        f.mtime.toISOString(),
        now.toISOString(),
        first ? now.toISOString() : null,
        matchSubject(db, course),
      );
      if (!first) added++;
    }
  });
  db.setSetting("ilias.lastScan", { at: now.toISOString(), scanned: files.length, added });
  return { scanned: files.length, added };
}

export function listIliasFiles(db: Db, opts: { unreadOnly?: boolean; since?: Date; limit?: number } = {}): IliasFile[] {
  const where: string[] = [];
  const params: string[] = [];
  if (opts.unreadOnly) where.push("read_at IS NULL");
  if (opts.since) {
    where.push("first_seen >= ?");
    params.push(opts.since.toISOString());
  }
  return db.all<IliasFile>(
    `SELECT * FROM ilias_files ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY first_seen DESC, rel_path LIMIT ${Number(opts.limit ?? 200)}`,
    ...params,
  );
}

export function markIliasRead(db: Db, ids: number[] | "all") {
  const now = new Date().toISOString();
  if (ids === "all") db.run("UPDATE ilias_files SET read_at = ? WHERE read_at IS NULL", now);
  else for (const id of ids) db.run("UPDATE ilias_files SET read_at = ? WHERE id = ?", now, id);
}

export function iliasFilePath(db: Db, id: number): string | null {
  if (!config.iliasDir) return null;
  const f = db.get<IliasFile>("SELECT * FROM ilias_files WHERE id = ?", id);
  if (!f) return null;
  const full = path.resolve(config.iliasDir, f.rel_path);
  if (!full.startsWith(path.resolve(config.iliasDir))) return null;
  return fs.existsSync(full) ? full : null;
}

/** Vorschläge für die Stoffliste: Foliendateien eines Fachs, sortiert nach Name. */
export function topicSuggestions(db: Db, subjectId: number): { title: string; file: string; source: "ilias" }[] {
  const files = db.all<IliasFile>("SELECT * FROM ilias_files WHERE subject_id = ? ORDER BY rel_path", subjectId);
  const existing = new Set(db.all<{ title: string }>("SELECT title FROM topics WHERE subject_id = ?", subjectId).map((t) => t.title.toLowerCase()));
  return files
    .filter((f) => /\.(pdf|pptx?)$/i.test(f.name) && /(folie|vorlesung|kapitel|vl|lecture|slides|\d)/i.test(f.name) && !/(übung|uebung|blatt|lösung|loesung|tutorium|klausur)/i.test(f.rel_path))
    .map((f) => ({ title: prettyTitle(f.name), file: f.rel_path, source: "ilias" as const }))
    .filter((s) => !existing.has(s.title.toLowerCase()));
}

export function prettyTitle(file: string): string {
  return file
    .replace(/\.(pdf|pptx?|docx?)$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Nach geänderten ILIAS-Mustern (z. B. neues Fach DT) die Dateien wieder dem passenden Fach zuordnen. */
export function reassignIliasFiles(db: Db): number {
  let changed = 0;
  for (const { course } of db.all<{ course: string }>("SELECT DISTINCT course FROM ilias_files")) {
    changed += db.run("UPDATE ilias_files SET subject_id = ? WHERE course = ? AND subject_id IS NOT ?", matchSubject(db, course), course, matchSubject(db, course)).changes;
  }
  return changed;
}
