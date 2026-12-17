import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { addDays, parseYmd, ymd } from "../lib/time.js";
import { addTopics, getSubject, lastExamBySubject, listExams, listSubjects, listTopics, parseTopicLines, subjectProgress, upcomingExams } from "../services/subjects.js";
import * as time from "../services/timetracking.js";
import * as study from "../services/study.js";
import { reassignIliasFiles, topicSuggestions } from "../services/ilias.js";
import { actionTime, body, HttpError } from "../lib/http.js";
import * as projects from "../services/projects.js";
import { addPartSubject } from "../services/parts.js";
import { practiceSummary } from "../services/practice.js";
import { templateView } from "../services/templates.js";
import { cardSummary } from "../services/cards.js";
import { applyStartTemplates, startState } from "../services/start.js";
import { notionTopicSuggestions } from "../services/notion.js";
import { id, isoDate, ymdSchema } from "./shared.js";

export function subjectRoutes(db: Db) {
  const api = new Hono();

  // Fächer
  api.get("/subjects", (c) => {
    const subjects = listSubjects(db, c.req.query("all") === "1");
    const progress = new Map(subjectProgress(db).map((p) => [p.subject_id, p]));
    const exams = upcomingExams(db);
    const semStart = parseYmd(db.getSetting<string>("semester.start", ymd(addDays(new Date(), -90))));
    const stats = time.computeStats(db, semStart, new Date());
    const report = study.examStatus(db);
    const now = new Date();
    const week = time.computeStats(db, addDays(now, -7), now);
    const cards = new Map(cardSummary(db, now).bySubject.map((b) => [b.subjectId, b]));
    const practice = new Map(practiceSummary(db).map((p) => [p.subjectId, p]));
    const lastExam = lastExamBySubject(db);
    return c.json(
      subjects.map((s) => {
        const k = cards.get(s.id);
        const last = lastExam.get(s.id) ?? null;
        return {
          ...s,
          lastExamAt: last,
          /** Alle Klausuren des Fachs sind geschrieben */
          examsOver: last !== null && new Date(last) < now,
          progress: progress.get(s.id) ?? { total: 0, done: 0, minutes_total: 0, minutes_done: 0 },
          nextExam: exams.find((e) => e.subject_id === s.id) ?? null,
          semesterMinutes: stats.bySubject.find((b) => b.subjectId === s.id)?.minutes ?? 0,
          weekMinutes: week.bySubject.find((b) => b.subjectId === s.id)?.minutes ?? 0,
          planStatus: report?.exams.find((e) => e.subjectId === s.id) ?? null,
          cards: k ? { due: k.due, fresh: k.fresh, total: k.total, mature: k.mature, resting: k.resting } : null,
          practice: practice.get(s.id) ?? null,
          nextMilestone: s.kind === "project" ? projects.nextMilestone(db, s.id, now) : null,
        };
      }),
    );
  });
  const subjectSchema = z.object({
    code: z.string().trim().min(1).max(12),
    name: z.string().min(1),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    ects: z.number().nullable().optional(),
    ilias_match: z.string().nullable().optional(),
    archived: z.boolean().optional(),
    position: z.number().int().optional(),
    kind: z.enum(["exam", "project"]).optional(),
  });
  const codeTaken = (code: string, except?: number) => db.get<{ code: string }>("SELECT code FROM subjects WHERE lower(code) = lower(?) AND id != ?", code.trim(), except ?? 0)?.code;
  api.post("/subjects", async (c) => {
    const s = await body(c, subjectSchema);
    const taken = codeTaken(s.code);
    if (taken) throw new HttpError(409, `Ein Fach mit dem Kürzel ${taken} gibt es schon.`);
    const r = db.run(
      "INSERT INTO subjects(code, name, color, ects, ilias_match, position, kind) VALUES(?, ?, ?, ?, ?, ?, ?)",
      s.code,
      s.name,
      s.color,
      s.ects ?? null,
      s.ilias_match ?? s.code,
      s.position ?? 99,
      s.kind ?? "exam",
    );
    return c.json(getSubject(db, r.lastInsertRowid), 201);
  });
  api.put("/subjects/:id", async (c) => {
    const sid = id(c.req.param("id"));
    const cur = getSubject(db, sid);
    if (!cur) return c.json({ error: "Nicht gefunden" }, 404);
    const s = await body(c, subjectSchema.partial());
    const taken = s.code ? codeTaken(s.code, sid) : undefined;
    if (taken) throw new HttpError(409, `Ein Fach mit dem Kürzel ${taken} gibt es schon.`);
    db.run(
      "UPDATE subjects SET code = ?, name = ?, color = ?, ects = ?, ilias_match = ?, archived = ?, position = ?, kind = ? WHERE id = ?",
      s.code ?? cur.code,
      s.name ?? cur.name,
      s.color ?? cur.color,
      s.ects !== undefined ? s.ects : cur.ects,
      s.ilias_match !== undefined ? s.ilias_match : cur.ilias_match,
      s.archived !== undefined ? (s.archived ? 1 : 0) : cur.archived,
      s.position ?? cur.position,
      s.kind ?? cur.kind,
      sid,
    );
    if (s.ilias_match !== undefined && s.ilias_match !== cur.ilias_match) reassignIliasFiles(db);
    return c.json(getSubject(db, sid));
  });
  // Zweites Fach für dieselbe Klausur (z. B. DT neben RO in der TI-Klausur)
  api.post("/subjects/:id/part", async (c) => {
    const b = await body(
      c,
      z.object({
        code: z.string().trim().min(1).max(12),
        name: z.string().trim().max(80).optional(),
        reviewOnly: z.boolean().optional(),
        onlyFreeAndExam: z.boolean().optional(),
      }),
    );
    return c.json(addPartSubject(db, id(c.req.param("id")), { ...b, name: b.name ?? b.code }), 201);
  });

  // Klausuren
  api.get("/exams", (c) => c.json(listExams(db)));
  const examSchema = z.object({
    subject_id: z.number().int(),
    title: z.string().min(1),
    starts_at: isoDate,
    duration_min: z.number().int().positive().optional(),
    location: z.string().nullable().optional(),
    review_days: z.number().int().min(0).max(14).optional(),
    effort_hours: z.number().nullable().optional(),
    notes: z.string().nullable().optional(),
    register_by: ymdSchema.nullable().optional(),
    withdraw_by: ymdSchema.nullable().optional(),
    registered: z.boolean().optional(),
  });
  api.post("/exams", async (c) => {
    const e = await body(c, examSchema);
    const r = db.run(
      "INSERT INTO exams(subject_id, title, starts_at, duration_min, location, review_days, effort_hours, notes, register_by, withdraw_by, registered) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      e.subject_id,
      e.title,
      new Date(e.starts_at).toISOString(),
      e.duration_min ?? 120,
      e.location ?? null,
      e.review_days ?? 2,
      e.effort_hours ?? null,
      e.notes ?? null,
      e.register_by ?? null,
      e.withdraw_by ?? null,
      e.registered ? 1 : 0,
    );
    return c.json(db.get("SELECT * FROM exams WHERE id = ?", r.lastInsertRowid), 201);
  });
  api.put("/exams/:id", async (c) => {
    const eid = id(c.req.param("id"));
    const cur = db.get<Record<string, unknown>>("SELECT * FROM exams WHERE id = ?", eid);
    if (!cur) return c.json({ error: "Nicht gefunden" }, 404);
    const e = await body(c, examSchema.partial());
    const merged = { ...cur, ...e, starts_at: e.starts_at ? new Date(e.starts_at).toISOString() : cur.starts_at, registered: e.registered === undefined ? cur.registered : e.registered ? 1 : 0 };
    // Neue Fristen oder anderer Stand: die Erinnerungen dürfen wieder kommen
    const changed = merged.register_by !== cur.register_by || merged.withdraw_by !== cur.withdraw_by || merged.registered !== cur.registered;
    db.run(
      "UPDATE exams SET subject_id = ?, title = ?, starts_at = ?, duration_min = ?, location = ?, review_days = ?, effort_hours = ?, notes = ?, register_by = ?, withdraw_by = ?, registered = ?, reminders_sent = ? WHERE id = ?",
      merged.subject_id as number,
      merged.title as string,
      merged.starts_at as string,
      merged.duration_min as number,
      (merged.location ?? null) as string | null,
      merged.review_days as number,
      (merged.effort_hours ?? null) as number | null,
      (merged.notes ?? null) as string | null,
      (merged.register_by ?? null) as string | null,
      (merged.withdraw_by ?? null) as string | null,
      merged.registered as number,
      changed ? "" : (cur.reminders_sent as string),
      eid,
    );
    return c.json(db.get("SELECT * FROM exams WHERE id = ?", eid));
  });
  api.delete("/exams/:id", (c) => {
    db.run("DELETE FROM exams WHERE id = ?", id(c.req.param("id")));
    return c.json({ ok: true });
  });

  // Themen
  api.get("/subjects/:id/topics", (c) => c.json(listTopics(db, id(c.req.param("id")))));
  api.post("/subjects/:id/topics", async (c) => {
    const sid = id(c.req.param("id"));
    const b = await body(c, z.object({ text: z.string().optional(), title: z.string().optional(), minutes: z.number().int().positive().optional(), source: z.string().optional() }));
    const items = b.text ? parseTopicLines(b.text, b.minutes ?? 90) : b.title ? [{ title: b.title, minutes: b.minutes ?? 90 }] : [];
    if (items.length === 0) throw new HttpError(400, "Keine Themen übergeben");
    return c.json(addTopics(db, sid, items, b.source ?? "manual"), 201);
  });
  api.get("/subjects/:id/template", (c) => c.json(templateView(db, id(c.req.param("id")))));

  // Erste Schritte: Vorlagen für alle Klausurfächer auf einmal, Stand bis zum ersten Plan
  api.get("/start", (c) => c.json(startState(db)));
  api.post("/start/templates", async (c) => {
    const b = await body(c, z.object({ subjectIds: z.array(z.number().int()).optional(), cards: z.boolean().optional() }));
    return c.json(applyStartTemplates(db, b), 201);
  });

  // Projektfächer: Meilensteine und Projektzeit

  const milestoneSchema = z.object({ title: z.string().trim().min(1).max(120), due_date: ymdSchema.nullable().optional(), note: z.string().max(500).nullable().optional() });
  api.get("/subjects/:id/milestones", (c) => c.json(projects.listMilestones(db, id(c.req.param("id")))));
  api.post("/subjects/:id/milestones", async (c) => {
    const sid = id(c.req.param("id"));
    if (!getSubject(db, sid)) throw new HttpError(404, "Fach nicht gefunden");
    const m = await body(c, milestoneSchema);
    return c.json(projects.addMilestone(db, sid, m), 201);
  });
  api.put("/milestones/:id", async (c) => {
    const m = await body(c, milestoneSchema.partial().extend({ done: z.boolean().optional() }));
    const r = projects.updateMilestone(db, id(c.req.param("id")), m, actionTime(c));
    return r ? c.json(r) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.delete("/milestones/:id", (c) => c.json({ ok: projects.deleteMilestone(db, id(c.req.param("id"))) }));

  api.get("/subjects/:id/project", (c) => {
    const v = projects.projectView(db, id(c.req.param("id")));
    return v ? c.json(v) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.put("/subjects/:id/project", async (c) => {
    const sid = id(c.req.param("id"));
    if (!getSubject(db, sid)) throw new HttpError(404, "Fach nicht gefunden");
    const b = await body(
      c,
      z.object({
        start: ymdSchema.nullable().optional(),
        priorHours: z.number().min(0).max(2000).nullable().optional(),
        weeklyHours: z.number().min(0).max(40).nullable().optional(),
      }),
    );
    projects.setProjectSettings(db, sid, {
      ...(b.start !== undefined ? { start: b.start ?? undefined } : {}),
      ...(b.priorHours !== undefined ? { priorMinutes: b.priorHours === null ? undefined : Math.round(b.priorHours * 60) } : {}),
      ...(b.weeklyHours !== undefined ? { weeklyHours: b.weeklyHours === null ? undefined : b.weeklyHours } : {}),
    });
    return c.json(projects.projectView(db, sid));
  });
  api.get("/subjects/:id/suggestions", (c) => {
    const sid = id(c.req.param("id"));
    const notionList = notionTopicSuggestions(db, sid);
    const seen = new Set(notionList.map((s) => s.title.toLowerCase()));
    return c.json([...notionList, ...topicSuggestions(db, sid).filter((s) => !seen.has(s.title.toLowerCase()))]);
  });
  api.put("/topics/:id", async (c) => {
    const tid = id(c.req.param("id"));
    const cur = db.get<{ title: string; est_minutes: number; done_at: string | null; position: number }>("SELECT * FROM topics WHERE id = ?", tid);
    if (!cur) return c.json({ error: "Nicht gefunden" }, 404);
    const b = await body(c, z.object({ title: z.string().min(1).optional(), est_minutes: z.number().int().positive().optional(), done: z.boolean().optional(), position: z.number().int().optional() }));
    const done = b.done === undefined ? cur.done_at : b.done ? cur.done_at ?? actionTime(c).toISOString() : null;
    db.run("UPDATE topics SET title = ?, est_minutes = ?, done_at = ?, position = ? WHERE id = ?", b.title ?? cur.title, b.est_minutes ?? cur.est_minutes, done, b.position ?? cur.position, tid);
    return c.json(db.get("SELECT * FROM topics WHERE id = ?", tid));
  });
  api.post("/subjects/:id/topics/reorder", async (c) => {
    const { ids } = await body(c, z.object({ ids: z.array(z.number().int()) }));
    db.tx(() => ids.forEach((t, i) => db.run("UPDATE topics SET position = ? WHERE id = ?", i, t)));
    return c.json({ ok: true });
  });
  api.delete("/topics/:id", (c) => {
    db.run("DELETE FROM topics WHERE id = ?", id(c.req.param("id")));
    return c.json({ ok: true });
  });

  return api;
}
