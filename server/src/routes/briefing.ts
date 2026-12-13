import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { ymd } from "../lib/time.js";
import * as time from "../services/timetracking.js";
import { widgetData } from "../services/widget.js";
import { buildBriefing, getBriefingById, listBriefings } from "../services/briefing.js";
import { getBriefingPrefs, setBriefingPrefs } from "../services/story.js";
import { runBriefing } from "../services/jobs.js";
import { body } from "../lib/http.js";
import { buildWeekReview, parseWeekParam } from "../services/review.js";
import { id } from "./shared.js";

export function briefingRoutes(db: Db) {
  const api = new Hono();

  // Kompakte Daten für das Homescreen-Widget (Scriptable) und andere Kurzansichten
  api.get("/widget", async (c) => c.json(await widgetData(db)));

  api.get("/review/week", (c) => c.json(buildWeekReview(db, parseWeekParam(c.req.query("start")))));

  // Heute / Briefing
  api.get("/today", async (c) => {
    const now = new Date();
    const b = await buildBriefing(db, now.getHours() >= 20 ? "evening" : "morning", now);
    return c.json({ briefing: b, running: time.runningEntry(db) ?? null });
  });

  // Das Briefing zum Lesen: gespeichertes von heute (abends das Abendbriefing), sonst frisch gebaut
  api.get("/briefing/latest", async (c) => {
    const now = new Date();
    const row = db.get<{ id: number; payload: string }>(
      "SELECT id, payload FROM briefings WHERE date = ? ORDER BY CASE kind WHEN 'evening' THEN 0 ELSE 1 END LIMIT 1",
      ymd(now),
    );
    if (row) return c.json({ id: row.id, briefing: JSON.parse(row.payload) });
    const b = await buildBriefing(db, now.getHours() >= 18 ? "evening" : "morning", now);
    return c.json({ id: null, briefing: b });
  });

  api.get("/briefing/prefs", (c) => c.json(getBriefingPrefs(db)));
  api.put("/briefing/prefs", async (c) => {
    const patch = await body(
      c,
      z.object({
        commuteMin: z.number().int().min(0).max(240).optional(),
        readyMin: z.number().int().min(0).max(240).optional(),
        sleepHours: z.number().min(4).max(12).optional(),
        leaveReminderMin: z.number().int().min(0).max(120).nullable().optional(),
        rainAlerts: z.boolean().optional(),
        bedReminder: z.boolean().optional(),
        frostEvening: z.boolean().optional(),
        frostScrapeMin: z.number().int().min(0).max(30).optional(),
        birthday: z
          .string()
          .regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
          .nullable()
          .optional(),
      }),
    );
    return c.json(setBriefingPrefs(db, patch));
  });
  api.get("/briefings", (c) => c.json(listBriefings(db, Number(c.req.query("limit") ?? 30))));
  api.get("/briefings/:id", (c) => {
    const b = getBriefingById(db, id(c.req.param("id")));
    return b ? c.json(b) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.post("/briefings/run", async (c) => {
    const { kind, push } = await body(c, z.object({ kind: z.enum(["morning", "evening"]).default("morning"), push: z.boolean().default(false) }));
    const b = await runBriefing(db, kind, new Date(), push);
    return c.json(b);
  });

  return api;
}
