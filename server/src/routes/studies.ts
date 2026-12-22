import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { getSubject } from "../services/subjects.js";
import { body, HttpError } from "../lib/http.js";
import * as grades from "../services/grades.js";
import { id } from "./shared.js";
import { casRoutes } from "./cas.js";

export function studiesRoutes(db: Db) {
  const api = new Hono();

  // Studium: Module, ECTS und Notenschnitt
  const semesterSchema = z
    .string()
    .trim()
    .min(2)
    .max(20)
    .refine((v) => grades.normalizeSemester(v) !== null, "Semester wie „WS 26/27“ oder „SS 26“");
  const gradeSchema = z
    .number()
    .min(1, "Noten gehen von 1,0 bis 5,0")
    .max(5, "Noten gehen von 1,0 bis 5,0")
    .transform((g) => Math.round(g * 10) / 10);
  const moduleSchema = z.object({
    semester: semesterSchema,
    title: z.string().trim().min(1).max(120),
    ects: z.number().min(0.5).max(60),
    grade: gradeSchema.nullable().optional(),
    status: z.enum(["passed", "planned", "failed"]).optional(),
    counts: z.boolean().optional(),
    subject_id: z.number().int().nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  });
  api.get("/studies", (c) => c.json({ summary: grades.studiesSummary(db), modules: grades.listModules(db) }));
  api.post("/studies/modules", async (c) => {
    const m = await body(c, moduleSchema);
    if (m.subject_id != null && !getSubject(db, m.subject_id)) throw new HttpError(404, "Fach nicht gefunden");
    return c.json(grades.addModule(db, m), 201);
  });
  api.put("/studies/modules/:id", async (c) => {
    const m = await body(c, moduleSchema.partial());
    const r = grades.updateModule(db, id(c.req.param("id")), m);
    return r ? c.json(r) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.delete("/studies/modules/:id", (c) => c.json({ ok: grades.deleteModule(db, id(c.req.param("id"))) }));
  api.post("/studies/import", async (c) => {
    const b = await body(c, z.object({ subjectIds: z.array(z.number().int()).optional() }));
    return c.json(grades.importSubjects(db, b.subjectIds), 201);
  });
  api.put("/studies/settings", async (c) => {
    const b = await body(c, z.object({ targetEcts: z.number().int().min(30).max(400) }));
    db.setSetting("studies.targetEcts", b.targetEcts);
    return c.json(grades.studiesSummary(db));
  });

  // Campus Management des KIT (Kalender-Link, Prüfungstermine, Notenspiegel einfügen)
  api.route("/", casRoutes(db));

  return api;
}
