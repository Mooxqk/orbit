import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { body, HttpError, unexpectedErrorText } from "../lib/http.js";
import { notionConfigured } from "../services/notion.js";
import { getSubject, listSubjects } from "../services/subjects.js";
import { replanAfterSheetChange } from "../services/study.js";
import { SHEET_MAX_MINUTES, SHEET_MIN_MINUTES, setSubjectSheetMinutes, sheetEstimate, subjectSheetMinutes } from "../services/sheet-plan.js";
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
  saveSheetsMapping,
  notionSourcesForSheets,
  MappingError,
  SHEET_KINDS,
  SHEET_STATUSES,
  type SheetKind,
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
  kind: z.enum(SHEET_KINDS as [SheetKind, ...SheetKind[]]).optional(),
  note: z.string().max(500).nullable().optional(),
  est_minutes: z.number().int().min(SHEET_MIN_MINUTES).max(SHEET_MAX_MINUTES).nullable().optional(),
};

function checkSubject(db: Db, sid: number | null | undefined) {
  if (sid != null && !getSubject(db, sid)) throw new HttpError(400, "Dieses Fach gibt es nicht.");
}

export function sheetRoutes(db: Db) {
  const r = new Hono();
  /** Lernplan anpassen (läuft nacheinander mit dem Kalenderabgleich), ohne die Antwort aufzuhalten */
  const replan = () => void replanAfterSheetChange(db).catch((e) => console.warn("[sheets] Lernplan:", (e as Error).message));
  r.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    console.error("[sheets]", err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  r.get("/", (c) => {
    const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
    const m = sheetsMapping(db);
    const perSubject = subjectSheetMinutes(db);
    return c.json({
      sheetMinutes: perSubject,
      sheets: listSheets(db).map((s) => {
        const sub = s.subject_id ? subjects.get(s.subject_id) : undefined;
        return { ...s, subject: sub ? { id: sub.id, code: sub.code, color: sub.color } : null, est: sheetEstimate(s, perSubject) };
      }),
      summary: summarize(db),
      notion: {
        available: notionConfigured(),
        mapping: m
          ? {
              sourceId: m.sourceId,
              sourceName: m.sourceName,
              typeProp: m.typeProp,
              typeValue: m.typeValue,
              subject: m.subject,
              points: m.points,
              max: m.max,
              due: m.due,
              status: m.status,
              statusOptions: m.statusOptions,
              relation: m.relation,
              goals: m.goals ? { sourceId: m.goals.sourceId, sourceName: m.goals.sourceName, target: m.goals.target, kind: m.goals.kind ?? "points" } : null,
              goalsOff: Boolean(m.goalsOff),
              pushNew: m.pushNew,
            }
          : null,
        lastSync: db.getSetting("notion.sheetsLastSync", null),
        goalsError: db.getSetting<{ at: string; message: string } | null>("notion.sheetsGoalsError", null),
      },
    });
  });

  r.post("/", async (c) => {
    const b = await body(c, z.object(fields));
    checkSubject(db, b.subject_id);
    const s = createSheet(db, b);
    const notionError = await pushSafe(db, () => pushSheet(db, s.id, { create: true }));
    replan();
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
    replan();
    return c.json({ created: made.length, notionError }, 201);
  });

  r.put("/:id", async (c) => {
    const b = await body(c, z.object(fields));
    checkSubject(db, b.subject_id);
    const s = updateSheet(db, id(c.req.param("id")), b);
    if (!s) throw new HttpError(404, "Dieses Blatt gibt es nicht.");
    const notionError = await pushSafe(db, () => pushSheet(db, s.id));
    replan();
    return c.json({ ...getSheet(db, s.id)!, notionError });
  });

  r.delete("/:id", (c) => {
    const ok = deleteSheet(db, id(c.req.param("id")));
    if (ok) replan();
    return c.json({ ok });
  });

  // Aufwand pro Blatt für ein Fach (Standard für Blätter ohne eigene Angabe), null = zurück auf den Standard
  r.put("/minutes/:subjectId", async (c) => {
    const sid = id(c.req.param("subjectId"));
    checkSubject(db, sid);
    const b = await body(c, z.object({ minutes: z.number().int().min(SHEET_MIN_MINUTES).max(SHEET_MAX_MINUTES).nullable() }));
    const all = setSubjectSheetMinutes(db, sid, b.minutes);
    replan();
    return c.json({ sheetMinutes: all });
  });

  r.put("/goals/:subjectId", async (c) => {
    const sid = id(c.req.param("subjectId"));
    checkSubject(db, sid);
    const b = await body(
      c,
      z.object({
        goal_kind: z.enum(["points", "pct", "sheets"]).nullable().optional(),
        target_points: z.number().min(0).max(100000).nullable().optional(),
        target_pct: z.number().min(0).max(100).nullable().optional(),
        required_sheets: z.number().int().min(0).max(60).nullable().optional(),
        pass_pct: z.number().min(0).max(100).nullable().optional(),
        drop_worst: z.number().int().min(0).max(20).nullable().optional(),
        expected_sheets: z.number().int().min(0).max(60).nullable().optional(),
      }),
    );
    const g = setGoal(db, sid, b);
    const notionError = b.target_points !== undefined || b.target_pct !== undefined ? await pushSafe(db, () => pushGoal(db, sid)) : null;
    return c.json({ ...g, notionError });
  });

  // Notion: Datenbank suchen und verbinden, abgleichen, trennen
  r.post("/notion/connect", async (c) => {
    if (!notionConfigured()) throw new HttpError(400, "Notion ist nicht verbunden. Erst unter Einstellungen › Verbindungen einrichten.");
    const m = await detectSheetsMapping(db);
    if (!m) throw new HttpError(404, "In Notion gibt es keine Datenbank mit einem Typ „Übungsblatt“. Lege die Blätter in Orbit an oder gib einer Aufgaben-Datenbank eine Auswahl mit „Übungsblatt“.");
    db.setSetting("notion.sheets", m);
    const sync = await syncSheets(db);
    replan();
    return c.json({ mapping: { sourceName: m.sourceName, typeValue: m.typeValue, goals: m.goals?.sourceName ?? null }, sync });
  });
  r.get("/notion/sources", async (c) => {
    if (!notionConfigured()) throw new HttpError(400, "Notion ist nicht verbunden.");
    return c.json(await notionSourcesForSheets());
  });
  r.put("/notion/mapping", async (c) => {
    if (!notionConfigured()) throw new HttpError(400, "Notion ist nicht verbunden.");
    const opt = z.string().max(200).nullable().optional();
    const b = await body(
      c,
      z.object({
        sourceId: z.string().min(1).max(100),
        typeProp: z.string().min(1).max(200),
        typeValue: z.string().min(1).max(200),
        subject: opt,
        due: opt,
        points: opt,
        max: opt,
        status: opt,
        statusOptions: z.record(z.string(), z.string().max(200).nullable()).optional(),
        relation: opt,
        goals: z.object({ sourceId: z.string().min(1).max(100), target: opt.transform((v) => v ?? null), kind: z.enum(["points", "pct"]).optional() }).nullable().optional(),
        pushNew: z.boolean().optional(),
      }),
    );
    try {
      await saveSheetsMapping(db, b as Parameters<typeof saveSheetsMapping>[1]);
    } catch (e) {
      if (e instanceof MappingError) throw new HttpError(400, e.message);
      throw e;
    }
    db.setSetting("notion.sheetsGoalsError", null);
    const synced = await syncSheets(db);
    replan();
    return c.json(synced);
  });
  r.post("/notion/sync", async (c) => {
    if (!sheetsMapping(db)) throw new HttpError(400, "Übungsblätter sind nicht mit Notion verbunden.");
    const synced = await syncSheets(db);
    replan();
    return c.json(synced);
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
