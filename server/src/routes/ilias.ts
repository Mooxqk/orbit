import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { iliasFilePath, listIliasFiles, markIliasRead, unmatchedCourses } from "../services/ilias.js";
import { createSheetNow, syncIlias } from "../services/ilias-sync.js";
import { indexBacklog } from "../services/ilias-text.js";
import type { IliasKind } from "../services/ilias-kind.js";
import { pferdStatus, requestPferdRun } from "../services/pferd-status.js";
import { HttpError } from "../lib/http.js";
import { contentType } from "../static.js";
import { body } from "../lib/http.js";
import { id } from "./shared.js";

export function iliasRoutes(db: Db) {
  const api = new Hono();

  // ILIAS
  const KINDS = ["slides", "script", "sheet", "sheet_solution", "exam", "exam_solution", "tutorial", "link", "other"] as const;
  api.get("/ilias/files", (c) => {
    const kind = KINDS.find((k) => k === c.req.query("kind")) as IliasKind | undefined;
    return c.json({
      files: listIliasFiles(db, { unreadOnly: c.req.query("unread") === "1", limit: 300, kind }),
      configured: Boolean(config.iliasDir),
      lastScan: db.getSetting("ilias.lastScan", null),
      unmatched: unmatchedCourses(db),
    });
  });
  // Stand von PFERD (letzter Lauf, nächster Lauf, Fehler auf Deutsch) und Textindex für die Suche
  api.get("/ilias/status", (c) => c.json({ ...pferdStatus(), textBacklog: indexBacklog(db) }));
  // „Jetzt prüfen“: PFERD sofort laufen lassen (Orbit liest danach selbst ein, sobald PFERD fertig ist)
  api.post("/ilias/run", (c) => c.json(requestPferdRun()));
  api.post("/ilias/files/:id/sheet", async (c) => {
    const r = await createSheetNow(db, id(c.req.param("id")));
    if (!r) throw new HttpError(400, "Die Datei gehört zu keinem aktiven Fach. Ergänze beim Fach unter ILIAS-Ordner erkennen den Ordnernamen.");
    return c.json({ created: r.created, sheet: r.sheet });
  });
  api.post("/ilias/read", async (c) => {
    const b = await body(c, z.object({ ids: z.array(z.number().int()).optional(), all: z.boolean().optional() }));
    markIliasRead(db, b.all ? "all" : b.ids ?? []);
    return c.json({ ok: true });
  });
  api.post("/ilias/scan", async (c) => c.json(await syncIlias(db)));
  api.get("/ilias/files/:id/download", (c) => {
    const p = iliasFilePath(db, id(c.req.param("id")));
    if (!p) return c.json({ error: "Datei nicht gefunden" }, 404);
    markIliasRead(db, [id(c.req.param("id"))]);
    return c.body(fs.readFileSync(p), 200, {
      "content-type": contentType(p),
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(path.basename(p))}`,
    });
  });

  return api;
}
