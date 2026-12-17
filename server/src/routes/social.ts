import { Hono } from "hono";
import { z } from "zod";
import { body, HttpError } from "../lib/http.js";
import { SocialError, type SocialHub } from "../social.js";

const id = z.string().trim().min(1).max(60);
const isoDate = z.string().refine((s) => !isNaN(new Date(s).getTime()), "kein gültiges Datum");

/** SocialError → passende HTTP-Antwort */
function wrap<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof SocialError) throw new HttpError(e.status, e.message);
    throw e;
  }
}

export function socialRoutes(hub: SocialHub) {
  const r = new Hono();

  r.get("/", (c) => c.json(hub.overview()));

  // Freundschaften
  r.post("/requests", async (c) => {
    const b = await body(c, z.object({ to: id }));
    return c.json(wrap(() => hub.request(b.to)));
  });
  r.post("/requests/:id/accept", (c) => c.json(wrap(() => hub.accept(c.req.param("id")))));
  r.delete("/friends/:id", (c) => c.json({ ok: hub.remove(c.req.param("id")) }));

  // Status
  r.put("/status", async (c) => {
    const b = await body(c, z.object({ emoji: z.string().max(16).nullish(), text: z.string().max(200), until: isoDate.nullish() }));
    return c.json(wrap(() => hub.setStatus(b)));
  });
  r.delete("/status", (c) => c.json(hub.clearStatus()));
  r.put("/prefs", async (c) => {
    const b = await body(
      c,
      z.object({
        shareTimer: z.boolean().optional(),
        meetupsInPlan: z.boolean().optional(),
        presets: z
          .array(z.object({ emoji: z.string().trim().max(16).nullable(), text: z.string().trim().min(1).max(80) }))
          .max(16)
          .nullable()
          .optional(),
      }),
    );
    return c.json(wrap(() => hub.setPrefs(b)));
  });

  // Treffen
  r.post("/meetups", async (c) => {
    const b = await body(
      c,
      z.object({
        kind: z.enum(["mensa", "lernen", "gruppe", "sonst"]),
        title: z.string().max(100).nullish(),
        emoji: z.string().max(16).nullish(),
        place: z.string().max(120).nullish(),
        start: isoDate,
        end: isoDate.nullish(),
        note: z.string().max(500).nullish(),
        invite: z.array(id).max(50).optional(),
        groupId: z.number().int().positive().nullish(),
      }),
    );
    return c.json(wrap(() => hub.createMeetup(b)), 201);
  });
  r.put("/meetups/:id", async (c) => {
    const b = await body(
      c,
      z.object({
        title: z.string().max(100).nullish(),
        emoji: z.string().max(16).nullish(),
        place: z.string().max(120).nullish(),
        start: isoDate.optional(),
        end: isoDate.nullish(),
        note: z.string().max(500).nullish(),
        invite: z.array(id).max(50).optional(),
      }),
    );
    return c.json(wrap(() => hub.updateMeetup(Number(c.req.param("id")), b)));
  });
  r.post("/meetups/:id/respond", async (c) => {
    const b = await body(c, z.object({ response: z.enum(["yes", "no"]) }));
    return c.json(wrap(() => hub.respond(Number(c.req.param("id")), b.response)));
  });
  r.post("/meetups/:id/line", async (c) => {
    const b = await body(c, z.object({ line: z.string().trim().min(1).max(80).nullable() }));
    return c.json(wrap(() => hub.voteLine(Number(c.req.param("id")), b.line)));
  });
  r.delete("/meetups/:id", (c) => c.json({ ok: wrap(() => hub.cancelMeetup(Number(c.req.param("id")))) }));

  // Gruppen
  r.post("/groups", async (c) => {
    const b = await body(c, z.object({ name: z.string().max(60), emoji: z.string().max(16).nullish(), members: z.array(id).max(50).default([]) }));
    return c.json(wrap(() => hub.createGroup(b)), 201);
  });
  r.put("/groups/:id", async (c) => {
    const b = await body(c, z.object({ name: z.string().max(60).optional(), emoji: z.string().max(16).nullish(), note: z.string().max(2000).nullish(), add: z.array(id).max(50).optional() }));
    return c.json(wrap(() => hub.updateGroup(Number(c.req.param("id")), b)));
  });
  r.post("/groups/:id/leave", (c) => c.json({ ok: wrap(() => hub.leaveGroup(Number(c.req.param("id")))) }));

  return r;
}
