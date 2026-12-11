import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { body, HttpError, unexpectedErrorText } from "../lib/http.js";
import { listSubjects } from "../services/subjects.js";
import { prettyTitle, type IliasFile } from "../services/ilias.js";
import {
  botInfo,
  createSummaryPage,
  getSource,
  listNotes,
  listSources,
  listTemplates,
  notesMapping,
  NotionError,
  notionConfigured,
  pageOutline,
  suggestNotesMapping,
  suggestTasksMapping,
  syncNotes,
  syncNotion,
  syncTasks,
  tasksMapping,
  type NotesMapping,
  type TasksMapping,
} from "../services/notion.js";

const notesSchema = z.object({
  sourceId: z.string().min(1),
  title: z.string().min(1),
  subject: z.string().nullable(),
  kind: z.string().nullable(),
  date: z.string().nullable(),
  summaryKind: z.string().nullable().default(null),
  template: z.object({ id: z.string(), name: z.string() }).nullable().default(null),
  defaults: z.record(z.string(), z.string()).default({}),
});

const tasksSchema = z.object({
  sourceId: z.string().min(1),
  title: z.string().min(1),
  done: z.string().min(1),
  doneOptions: z.array(z.string()).default([]),
  doneOption: z.string().nullable().default(null),
  openOption: z.string().nullable().default(null),
  due: z.string().nullable(),
  subject: z.string().nullable(),
  pushNew: z.boolean().default(false),
});

function checkProps(props: { name: string; type: string }[], wanted: [string | null, string[]][]) {
  for (const [name, types] of wanted) {
    if (!name) continue;
    const p = props.find((x) => x.name === name);
    if (!p) throw new HttpError(400, `Die Eigenschaft „${name}“ gibt es in dieser Datenbank nicht.`);
    if (!types.includes(p.type)) throw new HttpError(400, `„${name}“ hat den falschen Typ (${p.type}).`);
  }
}

export function notionRoutes(db: Db) {
  const r = new Hono();

  r.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    if (err instanceof NotionError) return c.json({ error: err.message }, err.status === 400 ? 400 : 502);
    console.error("[notion]", err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  r.get("/status", async (c) => {
    const configured = notionConfigured();
    let bot = db.getSetting<{ name: string; workspace: string | null } | null>("notion.bot", null);
    let error: string | null = null;
    if (configured && (!bot || c.req.query("check") === "1")) {
      try {
        bot = await botInfo();
        db.setSetting("notion.bot", bot);
      } catch (e) {
        error = (e as Error).message;
      }
    }
    return c.json({
      configured,
      bot: configured ? bot : null,
      error,
      notes: notesMapping(db),
      tasks: tasksMapping(db),
      noteCount: db.get<{ c: number }>("SELECT COUNT(*) AS c FROM notion_pages")?.c ?? 0,
      linkedTasks: db.get<{ c: number }>("SELECT COUNT(*) AS c FROM tasks WHERE notion_id IS NOT NULL AND done_at IS NULL")?.c ?? 0,
      lastSync: db.getSetting("notion.lastSync", null),
      lastError: db.getSetting("notion.lastError", null),
    });
  });

  r.get("/sources", async (c) => c.json(await listSources()));

  r.get("/sources/:id/suggest", async (c) => {
    const src = await getSource(c.req.param("id"));
    const subjects = listSubjects(db);
    return c.json({ source: src, notes: suggestNotesMapping(src, subjects), tasks: suggestTasksMapping(src, subjects), templates: await listTemplates(src.id) });
  });

  r.put("/notes", async (c) => {
    const b = await body(c, z.object({ mapping: notesSchema.nullable() }));
    if (!b.mapping) {
      db.deleteSetting("notion.notes");
      db.run("DELETE FROM notion_pages");
      return c.json({ ok: true, notes: 0 });
    }
    const src = await getSource(b.mapping.sourceId);
    checkProps(src.properties, [
      [b.mapping.title, ["title"]],
      [b.mapping.subject, ["select", "multi_select", "rich_text", "status"]],
      [b.mapping.kind, ["select", "multi_select", "status"]],
      [b.mapping.date, ["date"]],
      ...Object.keys(b.mapping.defaults).map((k) => [k, ["select", "multi_select", "status", "rich_text"]] as [string, string[]]),
    ]);
    const mapping: NotesMapping = { ...b.mapping, sourceName: src.title, props: src.properties };
    db.setSetting("notion.notes", mapping);
    db.run("DELETE FROM notion_pages");
    const notes = await syncNotes(db);
    return c.json({ ok: true, notes });
  });

  r.put("/tasks", async (c) => {
    const b = await body(c, z.object({ mapping: tasksSchema.nullable() }));
    if (!b.mapping) {
      db.deleteSetting("notion.tasks");
      return c.json({ ok: true, tasks: null });
    }
    const src = await getSource(b.mapping.sourceId);
    checkProps(src.properties, [
      [b.mapping.title, ["title"]],
      [b.mapping.done, ["checkbox", "status"]],
      [b.mapping.due, ["date"]],
      [b.mapping.subject, ["select", "multi_select", "rich_text", "status"]],
    ]);
    const doneType = src.properties.find((p) => p.name === b.mapping!.done)!.type as "checkbox" | "status";
    if (doneType === "status" && b.mapping.doneOptions.length === 0) throw new HttpError(400, "Wähle mindestens einen Status, der als erledigt zählt.");
    const mapping: TasksMapping = { ...b.mapping, doneType, sourceName: src.title, props: src.properties };
    db.setSetting("notion.tasks", mapping);
    const tasks = await syncTasks(db);
    return c.json({ ok: true, tasks });
  });

  r.post("/sync", async (c) => {
    const res = await syncNotion(db);
    if (res.error) throw new NotionError(502, res.error);
    return c.json(res);
  });

  r.get("/notes", (c) => {
    const s = c.req.query("subject");
    return c.json(listNotes(db, { subjectId: s ? Number(s) : undefined, limit: Number(c.req.query("limit") ?? 200) }));
  });

  r.post("/outline", async (c) => {
    const { url } = await body(c, z.object({ url: z.string().min(3) }));
    return c.json(await pageOutline(url));
  });

  r.post("/summary", async (c) => {
    const b = await body(c, z.object({ iliasFileId: z.number().int().optional(), title: z.string().min(1).optional(), subjectId: z.number().int().nullable().optional() }));
    if (b.iliasFileId) {
      const f = db.get<IliasFile>("SELECT * FROM ilias_files WHERE id = ?", b.iliasFileId);
      if (!f) throw new HttpError(404, "Datei nicht gefunden");
      if (f.notion_url) return c.json({ url: f.notion_url, existed: true });
      const res = await createSummaryPage(db, { title: b.title ?? prettyTitle(f.name), subjectId: b.subjectId ?? f.subject_id, source: `ILIAS: ${f.rel_path}`, iliasFileId: f.id });
      return c.json({ ...res, existed: false }, 201);
    }
    if (!b.title) throw new HttpError(400, "Titel fehlt");
    return c.json({ ...(await createSummaryPage(db, { title: b.title, subjectId: b.subjectId ?? null })), existed: false }, 201);
  });

  return r;
}
