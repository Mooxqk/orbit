import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { body, HttpError } from "../lib/http.js";
import { normalizeSemester } from "../services/grades.js";
import * as cas from "../services/cas.js";

/**
 * Campus Management des KIT: Kalender-Link (WebCal), Prüfungstermine abgleichen, Notenspiegel einfügen.
 * Hängt in `studies.ts` (also hinter der Anmeldeprüfung). Der Kalender-Link kommt in keiner Antwort vor.
 */
export function casRoutes(db: Db) {
  const api = new Hono();

  api.get("/studies/cas", (c) => c.json(cas.casStatus(db)));

  // Link einfügen: wird sofort geprüft und nur bei einem echten Kalender gespeichert
  api.put("/studies/cas/webcal", async (c) => {
    const b = await body(c, z.object({ url: z.string().min(1).max(1000) }));
    return c.json(await cas.connectCas(db, b.url));
  });
  // Abruf an- oder abschalten (der Link bleibt gespeichert)
  api.put("/studies/cas", async (c) => {
    const b = await body(c, z.object({ enabled: z.boolean() }));
    cas.setCasEnabled(db, b.enabled);
    return c.json(cas.casStatus(db));
  });
  // Trennen: löscht Link, Zwischenspeicher und Merker. Schon übernommene Module und Klausuren bleiben.
  api.delete("/studies/cas", (c) => {
    cas.disconnectCas(db);
    return c.json(cas.casStatus(db));
  });
  api.post("/studies/cas/sync", async (c) => {
    const r = await cas.syncCas(db, { manual: true });
    return c.json({ ...r, status: cas.casStatus(db) });
  });

  api.post("/studies/cas/suggestions/apply", async (c) => {
    const b = await body(c, z.object({ key: z.string().min(1).max(500), markRegistered: z.boolean().optional() }));
    return c.json(cas.applySuggestion(db, b.key, { markRegistered: b.markRegistered }));
  });
  api.post("/studies/cas/suggestions/dismiss", async (c) => {
    const b = await body(c, z.object({ key: z.string().min(1).max(500) }));
    return c.json(cas.dismissSuggestion(db, b.key));
  });

  // Notenspiegel: eingefügten Text lesen, Vorschau zeigen, gewählte Zeilen übernehmen
  const importBody = z.object({
    text: z.string().min(1, "Bitte den Text aus dem Notenspiegel einfügen.").max(300_000),
    level: z.enum(["auto", "modul", "teilleistung", "alle"]).optional(),
    defaultSemester: z.string().trim().max(20).optional(),
    keys: z.array(z.string().max(300)).max(500).optional(),
  });
  const semesterOf = (s: string | undefined) => {
    if (!s) return undefined;
    const n = normalizeSemester(s);
    if (!n) throw new HttpError(400, "Semester wie „WS 26/27“ oder „SS 26“");
    return n;
  };
  api.post("/studies/cas/transcript/preview", async (c) => {
    const b = await body(c, importBody);
    return c.json(cas.previewTranscript(db, b.text, { level: b.level, defaultSemester: semesterOf(b.defaultSemester) }));
  });
  api.post("/studies/cas/transcript/apply", async (c) => {
    const b = await body(c, importBody);
    return c.json(cas.applyTranscript(db, b.text, { level: b.level, defaultSemester: semesterOf(b.defaultSemester), keys: b.keys }), 201);
  });

  return api;
}
