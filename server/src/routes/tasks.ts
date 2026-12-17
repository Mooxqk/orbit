import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { parseQuickAdd } from "../lib/quickadd.js";
import { listSubjects } from "../services/subjects.js";
import { bucketOf, completeTask, createTask, deleteTask, getTask, listTasks, reopenTask, updateTask } from "../services/tasks.js";
import { actionTime, body, HttpError } from "../lib/http.js";
import { forgetTask, pushTaskSafe } from "../services/notion.js";
import { id, isoDate } from "./shared.js";
import { aiEnabled } from "../services/ai.js";
import { suggestSteps } from "../services/ai-features.js";

export function taskRoutes(db: Db) {
  const api = new Hono();

  // Aufgaben
  const taskSchema = z.object({
    title: z.string().min(1),
    notes: z.string().nullable().optional(),
    subject_id: z.number().int().nullable().optional(),
    due_at: isoDate.nullable().optional(),
    all_day: z.boolean().optional(),
    recurrence: z.enum(["daily", "weekly", "biweekly"]).nullable().optional(),
    priority: z.number().int().min(0).max(2).optional(),
  });
  // KI: Aufgabe in kleine Schritte teilen. Vorschlag zuerst, angelegt wird erst nach deiner Bestätigung.
  api.post("/tasks/:id/steps/suggest", async (c) => {
    if (!aiEnabled(db, "steps")) throw new HttpError(400, "Die KI für Aufgaben ist nicht eingeschaltet (Mehr → KI).");
    return c.json({ steps: await suggestSteps(db, id(c.req.param("id"))) });
  });
  api.post("/tasks/:id/steps", async (c) => {
    const parent = getTask(db, id(c.req.param("id")));
    if (!parent) throw new HttpError(404, "Aufgabe nicht gefunden");
    const { steps } = await body(c, z.object({ steps: z.array(z.string().trim().min(1).max(200)).min(1).max(10) }));
    const created = db.tx(() =>
      steps.map((title) => createTask(db, { title, notes: `Schritt von: ${parent.title}`, subject_id: parent.subject_id, due_at: parent.due_at, all_day: !!parent.all_day, priority: parent.priority })),
    );
    return c.json(created, 201);
  });
  api.get("/tasks", (c) => {
    const now = new Date();
    const tasks = listTasks(db, { includeDone: c.req.query("done") === "1" });
    return c.json(tasks.map((t) => ({ ...t, bucket: t.done_at ? "erledigt" : bucketOf(t, now) })));
  });
  api.post("/tasks/parse", async (c) => {
    const { text } = await body(c, z.object({ text: z.string() }));
    const r = parseQuickAdd(text, listSubjects(db));
    return c.json({ ...r, due: r.due?.toISOString() ?? null });
  });
  api.post("/tasks", async (c) => {
    const raw = await body(c, z.object({ text: z.string().optional() }).passthrough());
    if (raw.text && !("title" in raw)) {
      const subjects = listSubjects(db);
      const r = parseQuickAdd(raw.text, subjects, actionTime(c));
      const t = createTask(db, {
        title: r.title,
        subject_id: subjects.find((s) => s.code === r.subjectCode)?.id ?? null,
        due_at: r.due?.toISOString() ?? null,
        all_day: r.allDay,
        recurrence: r.recurrence ?? null,
      });
      await pushTaskSafe(db, t.id, { create: true });
      return c.json(getTask(db, t.id), 201);
    }
    const parsed = taskSchema.safeParse(raw);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const t = parsed.data;
    const created = createTask(db, { ...t, due_at: t.due_at ? new Date(t.due_at).toISOString() : null });
    await pushTaskSafe(db, created.id, { create: true });
    return c.json(getTask(db, created.id), 201);
  });
  api.put("/tasks/:id", async (c) => {
    const t = await body(c, taskSchema.partial());
    const r = updateTask(db, id(c.req.param("id")), { ...t, due_at: t.due_at === undefined ? undefined : t.due_at ? new Date(t.due_at).toISOString() : null });
    if (!r) return c.json({ error: "Nicht gefunden" }, 404);
    await pushTaskSafe(db, r.id);
    return c.json(getTask(db, r.id));
  });
  api.post("/tasks/:id/complete", async (c) => {
    const r = completeTask(db, id(c.req.param("id")), actionTime(c));
    if (!r) return c.json({ error: "Nicht gefunden" }, 404);
    await pushTaskSafe(db, r.task.id);
    if (r.next) await pushTaskSafe(db, r.next.id, { create: true });
    return c.json(r);
  });
  api.post("/tasks/:id/reopen", async (c) => {
    const t = reopenTask(db, id(c.req.param("id")));
    if (t) await pushTaskSafe(db, t.id);
    return c.json(t);
  });
  api.delete("/tasks/:id", (c) => {
    const t = getTask(db, id(c.req.param("id")));
    if (t) forgetTask(db, t);
    deleteTask(db, id(c.req.param("id")));
    return c.json({ ok: true });
  });

  return api;
}
