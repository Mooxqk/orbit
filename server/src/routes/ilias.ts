import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { iliasFilePath, listIliasFiles, markIliasRead, scanIlias } from "../services/ilias.js";
import { contentType } from "../static.js";
import { body } from "../lib/http.js";
import { id } from "./shared.js";

export function iliasRoutes(db: Db) {
  const api = new Hono();

  // ILIAS
  api.get("/ilias/files", (c) => c.json({ files: listIliasFiles(db, { unreadOnly: c.req.query("unread") === "1", limit: 300 }), configured: Boolean(config.iliasDir), lastScan: db.getSetting("ilias.lastScan", null) }));
  api.post("/ilias/read", async (c) => {
    const b = await body(c, z.object({ ids: z.array(z.number().int()).optional(), all: z.boolean().optional() }));
    markIliasRead(db, b.all ? "all" : b.ids ?? []);
    return c.json({ ok: true });
  });
  api.post("/ilias/scan", (c) => c.json(scanIlias(db)));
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
