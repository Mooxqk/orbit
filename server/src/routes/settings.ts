import fs from "node:fs";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import * as auth from "../auth.js";
import { ymd } from "../lib/time.js";
import { removeSubscription, saveSubscription, sendPush, vapidKeys } from "../services/push.js";
import { notifySettings } from "../services/jobs.js";
import { body, HttpError } from "../lib/http.js";
import * as backup from "../services/backup.js";
import { setupStatus } from "../services/setup.js";
import { search } from "../services/search.js";
import { id } from "./shared.js";
import { aiStatus, setAi } from "../services/ai.js";

export function settingsRoutes(db: Db) {
  const api = new Hono();

  api.get("/setup", async (c) => c.json(await setupStatus(db, { probe: c.req.query("probe") === "1" })));

  // KI (eigener Schlüssel pro Konto): der Schlüssel wird nie zurückgegeben, nur ob er gesetzt ist
  api.get("/ai", (c) => c.json(aiStatus(db)));
  api.put("/ai", async (c) => {
    const patch = await body(
      c,
      z.object({
        key: z.string().max(400).nullable().optional(),
        model: z.string().trim().min(3).max(80).optional(),
        steps: z.boolean().optional(),
        cards: z.boolean().optional(),
        briefing: z.boolean().optional(),
      }),
    );
    setAi(db, patch);
    return c.json(aiStatus(db));
  });

  // Sicherungen
  api.get("/backup", (c) =>
    c.json({ last: db.getSetting<backup.BackupInfo | null>("backup.last", null), files: db.file === ":memory:" ? [] : backup.listBackups(db.file), keep: backup.KEEP_DAILY }),
  );
  api.post("/backup", (c) => {
    if (db.file === ":memory:") throw new HttpError(400, "Diese Datenbank liegt nur im Speicher und lässt sich nicht sichern.");
    return c.json(backup.makeBackup(db, db.file));
  });
  api.get("/backup/download", (c) => {
    const file = backup.exportCopy(db);
    try {
      const data = fs.readFileSync(file);
      return c.body(data, 200, {
        "content-type": "application/vnd.sqlite3",
        "content-disposition": `attachment; filename="orbit-${ymd(new Date())}.db"`,
        "cache-control": "no-store",
      });
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });

  api.get("/search", (c) => c.json(search(db, (c.req.query("q") ?? "").slice(0, 100))));

  // Push
  api.get("/push/key", (c) => c.json({ publicKey: vapidKeys(db).publicKey, count: (db.get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions")?.c ?? 0) }));
  api.post("/push/subscribe", async (c) => {
    const sub = await body(c, z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }));
    saveSubscription(db, sub, c.req.header("user-agent"));
    return c.json({ ok: true });
  });
  api.post("/push/unsubscribe", async (c) => {
    const { endpoint } = await body(c, z.object({ endpoint: z.string() }));
    removeSubscription(db, endpoint);
    return c.json({ ok: true });
  });
  api.post("/push/test", async (c) => c.json(await sendPush(db, { title: "Orbit", body: "Test-Benachrichtigung: alles verbunden.", url: "/" }, { force: true })));

  // Einstellungen
  api.get("/settings", (c) =>
    c.json({
      name: config.userName,
      notify: notifySettings(db),
      quiet: db.getSetting("push.quiet", { start: "22:30", end: "06:45" }),
      semesterStart: db.getSetting("semester.start", null),
      hideTitles: db.getSetting("calendar.hideTitles", ["Schlaf"]),
      iliasDir: config.iliasDir ?? null,
      iliasLastScan: db.getSetting("ilias.lastScan", null),
      publicUrl: config.publicUrl,
      lastPush: db.getSetting("push.lastSent", null),
    }),
  );
  api.put("/settings", async (c) => {
    const s = await body(
      c,
      z.object({
        notify: z
          .object({
            morningTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            weekendMorningTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            eveningTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            blockReminderMin: z.number().int().min(0).max(120).nullable().optional(),
            taskReminders: z.boolean().optional(),
            timerNagHours: z.number().min(0).max(24).nullable().optional(),
            mensaReminderTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            weeklyReviewTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            smartHints: z.boolean().optional(),
            mensaFavoriteTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
          })
          .optional(),
        quiet: z.object({ start: z.string(), end: z.string() }).nullable().optional(),
        semesterStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        hideTitles: z.array(z.string()).optional(),
      }),
    );
    if (s.notify) db.setSetting("notify", { ...db.getSetting("notify", {}), ...s.notify });
    if (s.quiet !== undefined) db.setSetting("push.quiet", s.quiet);
    if (s.semesterStart) db.setSetting("semester.start", s.semesterStart);
    if (s.hideTitles) db.setSetting("calendar.hideTitles", s.hideTitles);
    return c.json({ ok: true });
  });

  // API-Tokens (Kurzbefehle)
  api.get("/tokens", (c) => c.json(db.all("SELECT id, name, created_at, last_used FROM api_tokens ORDER BY id")));
  api.post("/tokens", async (c) => {
    const { name } = await body(c, z.object({ name: z.string().min(1).max(60) }));
    return c.json({ token: auth.createApiToken(db, name) }, 201);
  });
  api.delete("/tokens/:id", (c) => {
    db.run("DELETE FROM api_tokens WHERE id = ?", id(c.req.param("id")));
    return c.json({ ok: true });
  });

  return api;
}
