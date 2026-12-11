import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { actionTime, body, HttpError, unexpectedErrorText } from "../lib/http.js";
import { addPractice, deletePractice, getPractice, listPractice, percent, practiceFiles, practiceSummary, suggestTitle, updatePractice } from "../services/practice.js";
import { getSubject } from "../services/subjects.js";
import { getBlock, setBlockStatus } from "../services/study.js";

const id = (s: string | undefined) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ungültige ID");
  return n;
};

const fields = {
  subject_id: z.number().int().positive(),
  title: z.string().trim().min(1).max(120),
  done_at: z.string().datetime({ offset: true }).optional(),
  points: z.number().min(0).max(10000).nullable().optional(),
  max_points: z.number().positive().max(10000).nullable().optional(),
  minutes: z.number().int().min(1).max(600).nullable().optional(),
  notes: z.string().max(4000).nullable().optional(),
};

function checkPoints(p: { points?: number | null; max_points?: number | null }) {
  if (p.points != null && p.max_points != null && p.points > p.max_points) throw new HttpError(400, "Es sind mehr Punkte eingetragen als die Klausur hat.");
}

export function practiceRoutes(db: Db) {
  const r = new Hono();
  r.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    console.error("[practice]", err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  r.get("/", (c) => {
    const s = c.req.query("subject");
    return c.json(listPractice(db, s ? id(s) : undefined));
  });

  r.get("/summary", (c) => c.json(practiceSummary(db)));

  r.get("/suggest", (c) => c.json({ title: suggestTitle(db, id(c.req.query("subject"))) }));
  r.get("/files", (c) => c.json(practiceFiles(db, id(c.req.query("subject")))));

  r.post("/", async (c) => {
    const p = await body(c, z.object({ ...fields, block_id: z.number().int().positive().nullable().optional() }));
    checkPoints(p);
    if (!getSubject(db, p.subject_id)) throw new HttpError(400, "Unbekanntes Fach");
    const at = actionTime(c);
    if (p.done_at && new Date(p.done_at).getTime() > Date.now() + 36 * 3600_000) throw new HttpError(400, "Das Datum liegt in der Zukunft.");
    // Aus einem Lernblock heraus: Block gleich als erledigt markieren, aber nur einmal eintragen
    if (p.block_id) {
      const block = getBlock(db, p.block_id);
      if (!block) throw new HttpError(400, "Unbekannter Lernblock");
      const existing = db.get<{ id: number }>("SELECT id FROM practice_exams WHERE block_id = ?", p.block_id);
      if (existing) {
        const updated = updatePractice(db, existing.id, p)!;
        return c.json({ ...updated, pct: percent(updated) });
      }
      if (block.status === "planned") await setBlockStatus(db, block.id, "done");
    }
    const created = addPractice(db, { ...p, done_at: p.done_at ?? at.toISOString() }, at);
    return c.json({ ...created, pct: percent(created) }, 201);
  });

  r.put("/:id", async (c) => {
    const pid = id(c.req.param("id"));
    const cur = getPractice(db, pid);
    if (!cur) throw new HttpError(404, "Altklausur nicht gefunden");
    const p = await body(c, z.object({ ...fields, subject_id: fields.subject_id.optional(), title: fields.title.optional() }));
    checkPoints({ points: p.points !== undefined ? p.points : cur.points, max_points: p.max_points !== undefined ? p.max_points : cur.max_points });
    const updated = updatePractice(db, pid, p)!;
    return c.json({ ...updated, pct: percent(updated) });
  });

  r.delete("/:id", (c) => {
    if (!deletePractice(db, id(c.req.param("id")))) throw new HttpError(404, "Altklausur nicht gefunden");
    return c.json({ ok: true });
  });

  return r;
}
