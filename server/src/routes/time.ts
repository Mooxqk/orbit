import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { addDays, endOfDay, MINUTE, parseYmd, startOfDay, startOfWeek, ymd } from "../lib/time.js";
import * as time from "../services/timetracking.js";
import * as study from "../services/study.js";
import { actionTime, body, HttpError } from "../lib/http.js";
import { id, range, isoDate } from "./shared.js";

export function timeRoutes(db: Db) {
  const api = new Hono();

  // Zeiterfassung
  api.get("/time/activities", (c) => c.json(time.ACTIVITIES));
  api.get("/time/running", (c) => c.json(time.runningEntry(db) ?? null));
  const startSchema = z.object({
    subject_id: z.number().int().nullable().optional(),
    activity: z.string().optional(),
    topic_id: z.number().int().nullable().optional(),
    task_id: z.number().int().nullable().optional(),
    block_id: z.number().int().nullable().optional(),
    note: z.string().nullable().optional(),
    pomodoro: z.number().int().min(0).max(180).optional(),
  });
  api.post("/time/start", async (c) => {
    const s = await body(c, startSchema);
    const at = actionTime(c);
    const before = time.stopRunning(db, at);
    if (before && !discardIfTooShort(db, before)) await settleTimer(db, before.id);
    const e = time.startTimer(db, s, at);
    return c.json(e, 201);
  });
  api.post("/time/stop", async (c) => {
    const run = time.runningEntry(db);
    if (!run) return c.json({ stopped: null });
    const e = time.stopRunning(db, actionTime(c))!;
    if (discardIfTooShort(db, e)) return c.json({ stopped: null, discarded: true });
    const { finishedTopics, settled } = await settleTimer(db, e.id);
    return c.json({ stopped: e, finishedTopics, settled });
  });
  api.get("/time/entries", (c) => {
    const { from, to } = range(c, addDays(startOfDay(new Date()), -7), endOfDay(new Date()));
    return c.json(time.listEntries(db, from, to));
  });
  api.post("/time/entries", async (c) => {
    const e = await body(c, startSchema.extend({ start_at: isoDate, end_at: isoDate }));
    try {
      return c.json(time.addManualEntry(db, e), 201);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });
  api.put("/time/entries/:id", async (c) => {
    const e = await body(c, startSchema.extend({ start_at: isoDate.optional(), end_at: isoDate.nullable().optional() }));
    try {
      const r = time.updateEntry(db, id(c.req.param("id")), e);
      return r ? c.json(r) : c.json({ error: "Nicht gefunden" }, 404);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });
  api.delete("/time/entries/:id", (c) => {
    time.deleteEntry(db, id(c.req.param("id")));
    return c.json({ ok: true });
  });
  api.get("/time/stats", (c) => {
    const now = new Date();
    const r = c.req.query("range") ?? "week";
    let from: Date;
    let to: Date = endOfDay(now);
    if (r === "week") from = startOfWeek(now);
    else if (r === "7d") from = addDays(startOfDay(now), -6);
    else if (r === "month") from = addDays(startOfDay(now), -29);
    else if (r === "semester") from = parseYmd(db.getSetting<string>("semester.start", ymd(addDays(now, -90))));
    else ({ from, to } = range(c, startOfWeek(now), endOfDay(now)));
    if (r === "week") to = endOfDay(addDays(from, 6));
    // Vergleich mit dem gleichen Abschnitt davor (Woche: Vorwoche bis zur gleichen Uhrzeit)
    let previousMinutes: number | null = null;
    if (r === "week" || r === "7d" || r === "month") {
      const until = new Date(Math.min(now.getTime(), to.getTime()));
      let prevFrom: Date;
      let prevUntil: Date;
      if (r === "week") {
        // gleiche Uhrzeit eine Kalenderwoche davor, auch über die Zeitumstellung hinweg
        prevFrom = addDays(from, -7);
        prevUntil = addDays(until, -7);
      } else {
        const span = to.getTime() + 1 - from.getTime();
        prevFrom = new Date(from.getTime() - span);
        prevUntil = new Date(until.getTime() - span);
      }
      previousMinutes = Math.round(time.totalMinutes(db, prevFrom, prevUntil, now));
    }
    return c.json({ ...time.computeStats(db, from, to, now), previousMinutes });
  });
  api.get("/time/export.csv", (c) => {
    const { from, to } = range(c, parseYmd(db.getSetting<string>("semester.start", "2026-10-01")), endOfDay(new Date()));
    return c.body(time.toCsv(db, from, to), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="orbit-zeiten-${ymd(from)}-bis-${ymd(to)}.csv"`,
    });
  });
  api.get("/time/goals", (c) => c.json(db.getSetting<Record<string, number>>("time.weeklyGoals", {})));
  api.put("/time/goals", async (c) => {
    const g = await body(c, z.record(z.string(), z.number().int().min(0).max(6000)));
    db.setSetting("time.weeklyGoals", g);
    return c.json(g);
  });
  api.get("/time/forecast", (c) => c.json(study.examForecast(db)));

  return api;
}

/** Versehentliche Timer (unter einer Minute) nicht speichern. */
export function discardIfTooShort(db: Db, e: time.TimeEntry): boolean {
  if (!e.end_at) return false;
  if (new Date(e.end_at).getTime() - new Date(e.start_at).getTime() >= MINUTE) return false;
  time.deleteEntry(db, e.id);
  return true;
}

/** Nach dem Stoppen: Zeit auf den Lernblock anrechnen. */
export async function settleTimer(db: Db, entryId: number): Promise<{ finishedTopics: string[]; settled?: study.SettledBlock }> {
  const e = db.get<time.TimeEntry>("SELECT * FROM time_entries WHERE id = ?", entryId);
  if (!e || !e.block_id) return { finishedTopics: [] };
  const end = e.end_at ? new Date(e.end_at) : new Date();
  const mins = (end.getTime() - new Date(e.start_at).getTime()) / MINUTE;
  return study.settleBlockFromTimer(db, e.block_id, mins);
}