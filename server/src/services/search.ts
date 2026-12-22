import type { Db } from "../db.js";
import { norm } from "../lib/norm.js";
import { searchIliasText } from "./ilias-text.js";

export interface SearchHit {
  type: "task" | "topic" | "subject" | "exam" | "note" | "file";
  id: number | string;
  title: string;
  sub: string;
  /** Interner Pfad in der App oder externer Link. */
  href: string;
  external?: boolean;
  subjectId: number | null;
  done?: boolean;
  score: number;
}

export { norm };

function score(text: string, words: string[]): number {
  const t = norm(text);
  let s = 0;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) return 0;
    s += i === 0 ? 3 : t[i - 1] === " " ? 2 : 1;
  }
  return s;
}

export function search(db: Db, q: string, limitPerType = 6): SearchHit[] {
  const words = norm(q).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const subjects = db.all<{ id: number; code: string; name: string }>("SELECT id, code, name FROM subjects WHERE archived = 0");
  const codeOf = (id: number | null) => subjects.find((s) => s.id === id)?.code ?? null;
  const hits: SearchHit[] = [];
  const push = (list: SearchHit[]) => hits.push(...list.filter((h) => h.score > 0).sort((a, b) => b.score - a.score || Number(a.done ?? 0) - Number(b.done ?? 0)).slice(0, limitPerType));

  push(
    subjects.map((s) => ({ type: "subject", id: s.id, title: `${s.code} · ${s.name}`, sub: "Fach", href: `/lernen/fach/${s.id}`, subjectId: s.id, score: score(`${s.code} ${s.name}`, words) * 2 })),
  );

  push(
    db
      .all<{ id: number; title: string; notes: string | null; subject_id: number | null; done_at: string | null; due_at: string | null }>(
        "SELECT id, title, notes, subject_id, done_at, due_at FROM tasks WHERE done_at IS NULL OR done_at > datetime('now', '-60 days')",
      )
      .map((t) => ({
        type: "task" as const,
        id: t.id,
        title: t.title,
        sub: `Aufgabe${t.done_at ? " · erledigt" : ""}${codeOf(t.subject_id) ? ` · ${codeOf(t.subject_id)}` : ""}`,
        href: `/aufgaben?edit=${t.id}`,
        subjectId: t.subject_id,
        done: Boolean(t.done_at),
        score: score(`${t.title} ${t.notes ?? ""} ${codeOf(t.subject_id) ?? ""}`, words),
      })),
  );

  push(
    db.all<{ id: number; title: string; subject_id: number; done_at: string | null }>("SELECT id, title, subject_id, done_at FROM topics").map((t) => ({
      type: "topic" as const,
      id: t.id,
      title: t.title,
      sub: `Thema · ${codeOf(t.subject_id) ?? ""}${t.done_at ? " · gelernt" : ""}`,
      href: `/lernen/fach/${t.subject_id}`,
      subjectId: t.subject_id,
      done: Boolean(t.done_at),
      score: score(`${t.title} ${codeOf(t.subject_id) ?? ""}`, words),
    })),
  );

  push(
    db.all<{ id: number; title: string; subject_id: number; starts_at: string }>("SELECT id, title, subject_id, starts_at FROM exams").map((e) => ({
      type: "exam" as const,
      id: e.id,
      title: e.title,
      sub: `Klausur · ${new Date(e.starts_at).toLocaleDateString("de-DE", { day: "numeric", month: "long" })}`,
      href: `/lernen/fach/${e.subject_id}`,
      subjectId: e.subject_id,
      score: score(`${e.title} klausur pruefung ${codeOf(e.subject_id) ?? ""}`, words),
    })),
  );

  push(
    db.all<{ id: string; title: string; url: string; subject_id: number | null; kind: string | null }>("SELECT id, title, url, subject_id, kind FROM notion_pages").map((n) => ({
      type: "note" as const,
      id: n.id,
      title: n.title,
      sub: `Notion${n.kind ? ` · ${n.kind}` : ""}${codeOf(n.subject_id) ? ` · ${codeOf(n.subject_id)}` : ""}`,
      href: n.url,
      external: true,
      subjectId: n.subject_id,
      score: score(`${n.title} ${n.kind ?? ""} ${codeOf(n.subject_id) ?? ""}`, words),
    })),
  );

  push(
    db.all<{ id: number; name: string; rel_path: string; subject_id: number | null }>("SELECT id, name, rel_path, subject_id FROM ilias_files ORDER BY first_seen DESC LIMIT 5000").map((f) => ({
      type: "file" as const,
      id: f.id,
      title: f.name,
      sub: `ILIAS · ${f.rel_path.split("/").slice(0, -1).join(" / ")}`,
      href: `/api/ilias/files/${f.id}/download`,
      external: true,
      subjectId: f.subject_id,
      score: score(`${f.rel_path} ${codeOf(f.subject_id) ?? ""}`, words),
    })),
  );

  // Treffer im Text der PDFs (nur Dateien, die nicht schon über den Namen gefunden wurden)
  if (norm(q).length >= 3) {
    const known = new Set(hits.filter((h) => h.type === "file").map((h) => h.id));
    hits.push(
      ...searchIliasText(db, words, limitPerType)
        .filter((f) => !known.has(f.id))
        .map((f) => ({
          type: "file" as const,
          id: f.id,
          title: f.name,
          sub: `ILIAS · im Text${f.snippet ? `: ${f.snippet}` : ""}`,
          href: `/api/ilias/files/${f.id}/download`,
          external: true,
          subjectId: f.subject_id,
          score: 1,
        })),
    );
  }

  return hits;
}
