import { getLectureSettings, isLectureCalendar, setLectureSettings } from "../services/lectures.js";
import { applyRescue, rescueOptions } from "../services/rescue.js";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { addDays, parseHm, startOfDay, ymd } from "../lib/time.js";
import * as google from "../services/google.js";
import { listSubjects, upcomingExams } from "../services/subjects.js";
import * as study from "../services/study.js";
import { blockReport, explainBlock } from "../services/why.js";
import { DEFAULT_RULES } from "../services/planner.js";
import { body, HttpError } from "../lib/http.js";
import { id, range, isoDate } from "./shared.js";

export function planRoutes(db: Db) {
  const api = new Hono();

  // Lernplan
  api.get("/plan/rules", (c) => c.json({ rules: study.getRules(db), defaults: DEFAULT_RULES, autoReplan: db.getSetting<boolean>("planner.autoReplan", true) }));
  api.put("/plan/rules", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const r = await body(
      c,
      z.object({
        dayStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        dayEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        weekendStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        blockMinutes: z.number().int().min(25).max(240).optional(),
        minBlockMinutes: z.number().int().min(15).max(120).optional(),
        breakMinutes: z.number().int().min(0).max(120).optional(),
        maxBlocksPerDay: z.number().int().min(1).max(10).optional(),
        maxSameSubjectPerDay: z.number().int().min(1).max(10).optional(),
        freeWeekdays: z.array(z.number().int().min(0).max(6)).optional(),
        bufferMinutes: z.number().int().min(0).max(120).optional(),
        reviewBlocksPerDay: z.number().int().min(0).max(6).optional(),
        spacedReview: z.boolean().optional(),
        examPhaseDays: z.number().int().min(0).max(60).optional(),
        examPhaseMaxBlocksPerDay: z.number().int().min(1).max(10).optional(),
        restOnExamDay: z.boolean().optional(),
        practiceDays: z.number().int().min(0).max(60).optional(),
        spread: z.boolean().optional(),
        lunchBreak: z.boolean().optional(),
        learnDoneDays: z.number().int().min(0).max(60).optional(),
        focusDays: z.number().int().min(0).max(30).optional(),
        effortFactor: z.number().min(0.5).max(3).optional(),
        subjectRules: z
          .record(
            z.string().regex(/^\d+$/),
            z.object({
              only: z.array(z.object({ from: day, to: day })).max(10),
              skip: z.array(z.object({ from: day, to: day })).max(10),
              reviewOnly: z.boolean(),
            }),
          )
          .optional(),
        autoReplan: z.boolean().optional(),
      }),
    );
    const { autoReplan, ...rules } = r;
    const merged = { ...study.getRules(db), ...rules };
    if (parseHm(merged.dayStart) >= parseHm(merged.dayEnd)) throw new HttpError(400, "Der früheste Beginn muss vor dem spätesten Ende liegen.");
    if (parseHm(merged.weekendStart) + merged.minBlockMinutes > parseHm(merged.dayEnd)) throw new HttpError(400, "Am Wochenende passt so kein Block mehr vor das späteste Ende.");
    if (merged.minBlockMinutes > merged.blockMinutes) throw new HttpError(400, "Der kürzeste Block darf nicht länger sein als die normale Blocklänge.");
    if (merged.freeWeekdays.length >= 7) throw new HttpError(400, "Mindestens ein Wochentag muss zum Lernen übrig bleiben.");
    if (parseHm(merged.dayEnd) - parseHm(merged.dayStart) < merged.minBlockMinutes) throw new HttpError(400, "Zwischen Beginn und Ende passt kein einziger Block.");
    if (autoReplan !== undefined) db.setSetting("planner.autoReplan", autoReplan);
    const before = JSON.stringify(study.getRules(db));
    db.setSetting("planner.rules", { ...db.getSetting("planner.rules", {}), ...rules });
    // Geänderte Regeln gleich anwenden, wenn es schon einen Plan gibt (sonst merkt man nichts davon)
    let replanned = false;
    let changes: { added: number; removed: number; moved: number } | undefined;
    if (JSON.stringify(study.getRules(db)) !== before && db.getSetting("planner.lastApplied", null) && upcomingExams(db).length > 0) {
      const r = await study.applyPlan(db);
      replanned = true;
      changes = { added: r.plan.diff.added.length, removed: r.plan.diff.removed.length, moved: r.plan.diff.moved.length };
    }
    return c.json({ rules: study.getRules(db), autoReplan: db.getSetting<boolean>("planner.autoReplan", true), replanned, changes });
  });
  // Vorlesungsfreie Zeit: Uni-Termine zählen dort nicht
  api.get("/lectures", async (c) => {
    const s = getLectureSettings(db);
    let calendars: { id: string; name: string; lecture: boolean }[] = [];
    try {
      if (google.googleStatus(db).connected) calendars = (await google.listCalendars(db)).map((x) => ({ id: x.id, name: x.name, lecture: isLectureCalendar(s, { calendarId: x.id, calendarName: x.name }) }));
    } catch {
      // ohne Google: nur die Zeiträume
    }
    return c.json({ ...s, calendarList: calendars });
  });
  api.put("/lectures", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const b = await body(
      c,
      z.object({
        calendars: z.array(z.string()).nullable().optional(),
        free: z.array(z.object({ from: day, to: day, label: z.string().trim().max(40).optional() })).max(20).optional(),
      }),
    );
    if (b.free?.some((r) => r.from > r.to)) throw new HttpError(400, "Ein Zeitraum endet vor seinem Beginn.");
    const next = setLectureSettings(db, b);
    google.invalidateEventCache(db);
    return c.json(next);
  });
  api.get("/plan/preview", async (c) => c.json(await study.previewPlan(db)));
  api.post("/plan/apply", async (c) => c.json(await study.applyPlan(db)));
  api.get("/plan/status", (c) => c.json({ report: study.examStatus(db), lastApplied: db.getSetting("planner.lastApplied", null), lastSync: db.getSetting("google.lastSync", null) }));
  api.get("/plan/blocks", (c) => {
    const { from, to } = range(c, startOfDay(new Date()), addDays(startOfDay(new Date()), 14));
    return c.json(study.listBlocks(db, from, to));
  });
  api.put("/plan/blocks/:id", async (c) => {
    const { status, minutes } = await body(
      c,
      z.object({ status: z.enum(["planned", "done", "partial", "missed", "skipped"]), minutes: z.number().int().min(1).max(24 * 60).nullable().optional() }),
    );
    const b = await study.updateBlockStatus(db, id(c.req.param("id")), status, new Date(), minutes);
    if (!b) return c.json({ error: "Nicht gefunden" }, 404);
    // Alle Blöcke von heute erledigt? Dann feiert die App kurz.
    const now = new Date();
    const today = study.listBlocks(db, startOfDay(now), addDays(startOfDay(now), 1)).filter((x) => x.status !== "skipped");
    const dayComplete = (status === "done" || status === "partial") && today.length > 0 && today.every((x) => x.status === "done" || x.status === "partial");
    return c.json({ ...b, dayComplete, dayBlocks: today.length });
  });

  // Diese Woche pro Fach: erledigte und geplante Blöcke (für die Ringe auf „Heute“)
  api.get("/plan/week", (c) => {
    const now = new Date();
    const monday = startOfDay(addDays(now, -((now.getDay() + 6) % 7)));
    const blocks = study.listBlocks(db, monday, addDays(monday, 7)).filter((x) => x.status !== "skipped");
    const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
    const by = new Map<number, { subjectId: number; code: string; color: string; done: number; total: number; minutesDone: number }>();
    for (const x of blocks) {
      const s = subjects.get(x.subject_id);
      if (!s) continue;
      const cur = by.get(s.id) ?? { subjectId: s.id, code: s.code, color: s.color, done: 0, total: 0, minutesDone: 0 };
      cur.total++;
      const len = (new Date(x.end_at).getTime() - new Date(x.start_at).getTime()) / 60000;
      if (x.status === "done") (cur.done += 1), (cur.minutesDone += len);
      if (x.status === "partial") (cur.done += 0.5), (cur.minutesDone += len / 2);
      by.set(s.id, cur);
    }
    const list = [...by.values()].sort((a, b) => b.total - a.total);
    const total = list.reduce((n, x) => n + x.total, 0);
    const done = list.reduce((n, x) => n + x.done, 0);
    return c.json({ from: ymd(monday), subjects: list, total, done });
  });
  // Wochenplan: Block von Hand verschieben (bleibt dann beim Neuplanen liegen) oder wieder freigeben
  api.put("/plan/blocks/:id/move", async (c) => {
    const { start } = await body(c, z.object({ start: isoDate }));
    return c.json(await study.moveBlock(db, id(c.req.param("id")), new Date(start)));
  });
  // Lernblock von Hand: anlegen, Thema oder Dauer ändern, löschen
  api.post("/plan/blocks", async (c) => {
    const b = await body(
      c,
      z.object({
        subjectId: z.number().int().positive(),
        topicId: z.number().int().positive().nullable().optional(),
        start: isoDate,
        minutes: z.number().int().min(1).max(24 * 60),
        title: z.string().max(120).optional(),
      }),
    );
    const r = await study.createBlock(db, { subjectId: b.subjectId, topicId: b.topicId ?? null, start: new Date(b.start), minutes: b.minutes, title: b.title });
    return c.json(r, 201);
  });
  api.put("/plan/blocks/:id/details", async (c) => {
    const b = await body(c, z.object({ topicId: z.number().int().positive().nullable().optional(), minutes: z.number().int().min(1).max(24 * 60).optional(), title: z.string().max(120).optional() }));
    return c.json(await study.editBlock(db, id(c.req.param("id")), b));
  });
  api.delete("/plan/blocks/:id", (c) => {
    study.deleteBlock(db, id(c.req.param("id")));
    return c.json({ ok: true });
  });
  api.put("/plan/blocks/:id/pin", async (c) => {
    const { pinned } = await body(c, z.object({ pinned: z.boolean() }));
    const b = study.setPinned(db, id(c.req.param("id")), pinned);
    return b ? c.json(b) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.get("/plan/days-off", (c) => c.json({ daysOff: study.getDaysOff(db), reasons: study.getDaysOffReasons(db), extraDays: study.getExtraDays(db) }));
  api.post("/plan/extra-days", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const { dates, on } = await body(c, z.object({ dates: z.array(day).min(1).max(31), on: z.boolean() }));
    const extraDays = study.setExtraDays(db, dates, on);
    let replanned = false;
    if (db.getSetting("planner.lastApplied", null)) {
      await study.applyPlan(db);
      replanned = true;
    }
    return c.json({ extraDays, replanned });
  });
  api.get("/plan/rescue", async (c) => c.json(await rescueOptions(db)));
  api.post("/plan/rescue", async (c) => {
    const { keys } = await body(c, z.object({ keys: z.array(z.enum(["extraDays", "moreBlocks", "longerDays"])).min(1) }));
    return c.json(await applyRescue(db, keys));
  });
  api.post("/plan/days-off", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const { date, dates, off, reason } = await body(
      c,
      z.object({ date: day.optional(), dates: z.array(day).max(120).optional(), off: z.boolean().default(true), reason: z.string().trim().max(80).optional() }),
    );
    const list = [...new Set([...(dates ?? []), ...(date ? [date] : [])])];
    if (list.length === 0) throw new HttpError(400, "Welcher Tag? Bitte ein Datum angeben.");
    if (off && list.some((d) => d < ymd(new Date()))) throw new HttpError(400, "Vergangene Tage lassen sich nicht mehr freinehmen.");
    return c.json(await study.setDaysOff(db, list, off, reason || undefined));
  });
  api.get("/plan/blocks/:id/why", (c) => {
    const why = explainBlock(db, Number(c.req.param("id")));
    return why ? c.json(why) : c.json({ error: "Block nicht gefunden" }, 404);
  });

  api.get("/plan/blocks/:id/report", async (c) => {
    const text = await blockReport(db, Number(c.req.param("id")));
    return text ? c.json({ text }) : c.json({ error: "Block nicht gefunden" }, 404);
  });

  api.post("/plan/blocks/:id/skip", async (c) => {
    const b = await study.setBlockStatus(db, id(c.req.param("id")), "skipped");
    if (!b) return c.json({ error: "Nicht gefunden" }, 404);
    const r = await study.applyPlan(db);
    return c.json({ block: b, replanned: r.created, unplaced: r.plan.unplaced.length });
  });
  api.post("/plan/sync", async (c) => c.json(await study.syncBlocksToGoogle(db)));

  return api;
}
