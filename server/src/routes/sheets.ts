import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { body, HttpError, unexpectedErrorText } from "../lib/http.js";
import { notionConfigured } from "../services/notion.js";
import { getSubject, listSubjects } from "../services/subjects.js";
import {
  createSeries,
  createSheet,
  deleteSheet,
  detectSheetsMapping,
  getSheet,
  listSheets,
  pushGoal,
  pushSafe,
  pushSheet,
  setGoal,
  sheetsMapping,
  summarize,
  syncSheets,
  updateSheet,
  SHEET_STATUSES,
  type SheetStatus,
} from "../services/sheets.js";

const id = (s: string | undefined) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ungültige ID");
  return n;
};

const isoDate = z.string().refine((s) => !isNaN(new Date(s).getTime()), "kein gültiges Datum");
const status = z.enum(SHEET_STATUSES as [SheetStatus, ...SheetStatus[]]);
const fields = {
  subject_id: z.number().int().positive().nullable().optional(),
  number: z.number().int().min(0).max(99).nullable().optional(),
  title: z.string().max(120).nullable().optional(),
  due_at: isoDate.nullable().optional(),
  due_all_day: z.boolean().optional(),
  points: z.number().min(0).max(10000).nullable().optional(),
  max_points: z.number().positive().max(10000).nullable().optional(),
  status: status.optional(),
};

function checkSubject(db: Db, sid: number | null | undefined) {
  if (sid != null && !getSubject(db, sid)) throw new HttpError(400, "Dieses Fach gibt es nicht.");
}

export function sheetRoutes(db: Db) {
  const r = new Hono();
  r.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    console.error("[sheets]", err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  r.get("/", (c) => {
    const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
    const m = sheetsMapping(db);
    return c.json({
      sheets: listSheets(db).map((s) => {
        const sub = s.subject_id ? subjects.get(s.subject_id) : undefined;
        return { ...s, subject: sub ? { id: sub.id, code: sub.code, color: sub.color } : null };
      }),
      summary: summarize(db),
      notion: {
        available: notionConfigured(),
        mapping: m
          ? { sourceName: m.sourceName, typeProp: m.typeProp, typeValue: m.typeValue, points: m.points, max: m.max, due: m.due, status: m.status, goals: m.goals ? { sourceName: m.goals.sourceName, target: m.goals.target } : null, pushNew: m.pushNew }
          : null,
        lastSync: db.getSetting("notion.sheetsLastSync", null),
      },
    });
  });

  r.post("/", async (c) => {
    const b = await body(c, z.object(fields));
    checkSubject(db, b.subject_id);
    const s = createSheet(db, b);
    const notionError = await pushSafe(db, () => pushSheet(db, s.id, { create: true }));
    return c.json({ ...getSheet(db, s.id)!, notionError }, 201);
  });

  r.post("/series", async (c) => {
    const b = await body(
      c,
      z.object({
        subject_id: z.number().int().positive(),
        first_due: isoDate,
        count: z.number().int().min(1).max(30),
        interval_days: z.number().int().min(1).max(31).default(7),
        max_points: z.number().positive().max(10000).nullable().optional(),
        start_number: z.number().int().min(0).max(99).default(1),
        all_day: z.boolean().optional(),
      }),
    );
    checkSubject(db, b.subject_id);
    const made = createSeries(db, b);
    let notionError: string | null = null;
    for (const s of made) notionError = (await pushSafe(db, () => pushSheet(db, s.id, { create: true }))) ?? notionError;
    return c.json({ created: made.length, notionError }, 201);
  });

  r.put("/:id", async (c) => {
    const b = await body(c, z.object(fields));
    checkSubject(db, b.subject_id);
    const s = updateSheet(db, id(c.req.param("id")), b);
    if (!s) throw new HttpError(404, "Dieses Blatt gibt es nicht.");
    const notionError = await pushSafe(db, () => pushSheet(db, s.id));
    return c.json({ ...getSheet(db, s.id)!, notionError });
  });

  r.delete("/:id", (c) => c.json({ ok: deleteSheet(db, id(c.req.param("id"))) }));

  r.put("/goals/:subjectId", async (c) => {
    const sid = id(c.req.param("subjectId"));
    checkSubject(db, sid);
    const b = await body(
      c,
      z.object({
        target_points: z.number().min(0).max(100000).nullable().optional(),
        target_pct: z.number().min(0).max(100).nullable().optional(),
        expected_sheets: z.number().int().min(0).max(60).nullable().optional(),
      }),
    );
    const g = setGoal(db, sid, b);
    const notionError = b.target_points !== undefined ? await pushSafe(db, () => pushGoal(db, sid)) : null;
    return c.json({ ...g, notionError });
  });

  // Notion: Datenbank suchen und verbinden, abgleichen, trennen
  r.post("/notion/connect", async (c) => {
    if (!notionConfigured()) throw new HttpError(400, "Notion ist nicht verbunden. Erst unter Einstellungen › Verbindungen einrichten.");
    const m = await detectSheetsMapping(db);
    if (!m) throw new HttpError(404, "In Notion gibt es keine Datenbank mit einem Typ „Übungsblatt“. Lege die Blätter in Orbit an oder gib einer Aufgaben-Datenbank eine Auswahl mit „Übungsblatt“.");
    db.setSetting("notion.sheets", m);
    const sync = await syncSheets(db);
    return c.json({ mapping: { sourceName: m.sourceName, typeValue: m.typeValue, goals: m.goals?.sourceName ?? null }, sync });
  });
  r.post("/notion/sync", async (c) => {
    if (!sheetsMapping(db)) throw new HttpError(400, "Übungsblätter sind nicht mit Notion verbunden.");
    return c.json(await syncSheets(db));
  });
  r.put("/notion", async (c) => {
    const b = await body(c, z.object({ pushNew: z.boolean() }));
    const m = sheetsMapping(db);
    if (!m) throw new HttpError(400, "Übungsblätter sind nicht mit Notion verbunden.");
    db.setSetting("notion.sheets", { ...m, pushNew: b.pushNew });
    return c.json({ ok: true });
  });
  r.delete("/notion", (c) => {
    db.setSetting("notion.sheets", null);
    return c.json({ ok: true });
  });

  return r;
}
