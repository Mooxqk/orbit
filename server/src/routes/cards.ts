import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { actionTime, body, HttpError, unexpectedErrorText } from "../lib/http.js";
import { addCards, cardSummary, newPerDay, parseCardLines, previews, queue, review, type Card, type Rating } from "../services/cards.js";
import { aiEnabled } from "../services/ai.js";
import { cardsFromSlides, cardsFromText, slideFiles } from "../services/ai-features.js";

const num = (s: string | undefined) => {
  if (s === undefined || s === "") return undefined;
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ungültige ID");
  return n;
};

export function cardRoutes(db: Db) {
  const r = new Hono();
  r.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    console.error("[cards]", err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  r.get("/summary", (c) => c.json({ ...cardSummary(db), newPerDay: newPerDay(db) }));

  r.get("/queue", (c) => {
    const now = new Date();
    const list = queue(db, { subjectId: num(c.req.query("subject")), limit: Number(c.req.query("limit") ?? 200) }, now);
    return c.json(list.map((card) => ({ ...card, previews: previews(db, card, now) })));
  });

  r.get("/", (c) => {
    const sid = num(c.req.query("subject"));
    return c.json(sid ? db.all<Card>("SELECT * FROM cards WHERE subject_id = ? ORDER BY created_at DESC, id DESC", sid) : db.all<Card>("SELECT * FROM cards ORDER BY created_at DESC, id DESC LIMIT 500"));
  });

  r.post("/parse", async (c) => {
    const { text } = await body(c, z.object({ text: z.string() }));
    return c.json(parseCardLines(text));
  });

  // KI: Karten aus Folien (PDF im ILIAS-Ordner von PFERD). Nur Vorschläge, angelegt wird nach deiner Auswahl über POST /.
  r.get("/slides", (c) => {
    if (!aiEnabled(db, "cards")) return c.json({ enabled: false, files: [] });
    const sid = num(c.req.query("subject"));
    return c.json({ enabled: true, files: sid ? slideFiles(db, sid) : [] });
  });
  r.post("/ai", async (c) => {
    if (!aiEnabled(db, "cards")) throw new HttpError(400, "Die KI für Karten ist nicht eingeschaltet (Mehr → KI).");
    const b = await body(c, z.object({ fileId: z.number().int().optional(), text: z.string().max(40_000).optional(), from: z.number().int().min(1).optional(), to: z.number().int().min(1).optional() }));
    if (b.fileId) return c.json(await cardsFromSlides(db, b.fileId, b.from, b.to));
    if (b.text) return c.json(await cardsFromText(db, b.text));
    throw new HttpError(400, "Wähle eine Datei oder füge Text ein.");
  });

  r.post("/", async (c) => {
    const b = await body(
      c,
      z.object({
        subjectId: z.number().int(),
        text: z.string().optional(),
        cards: z.array(z.object({ front: z.string().min(1), back: z.string().min(1) })).optional(),
        front: z.string().optional(),
        back: z.string().optional(),
        topicId: z.number().int().nullable().optional(),
        source: z.string().optional(),
      }),
    );
    if (!db.get("SELECT id FROM subjects WHERE id = ?", b.subjectId)) throw new HttpError(404, "Fach nicht gefunden");
    const items = b.cards ?? (b.text ? parseCardLines(b.text) : b.front && b.back ? [{ front: b.front, back: b.back }] : []);
    if (items.length === 0) throw new HttpError(400, "Keine Karten erkannt. Format: Frage | Antwort");
    const created = addCards(db, b.subjectId, items.map((i) => ({ ...i, topic_id: b.topicId ?? null })), b.source ?? "manual");
    return c.json({ created: created.length, skipped: items.length - created.length }, 201);
  });

  r.put("/settings", async (c) => {
    const b = await body(c, z.object({ newPerDay: z.number().int().min(0).max(500) }));
    db.setSetting("cards.newPerDay", b.newPerDay);
    return c.json({ ok: true });
  });

  r.put("/:id", async (c) => {
    const id = num(c.req.param("id"))!;
    const cur = db.get<Card>("SELECT * FROM cards WHERE id = ?", id);
    if (!cur) throw new HttpError(404, "Karte nicht gefunden");
    const b = await body(c, z.object({ front: z.string().min(1).optional(), back: z.string().min(1).optional(), suspended: z.boolean().optional(), reset: z.boolean().optional() }));
    db.run("UPDATE cards SET front = ?, back = ?, suspended = ? WHERE id = ?", b.front ?? cur.front, b.back ?? cur.back, b.suspended === undefined ? cur.suspended : b.suspended ? 1 : 0, id);
    if (b.reset) db.run("UPDATE cards SET ease = 2.5, interval_days = 0, reps = 0, lapses = 0, due_at = ?, last_reviewed = NULL WHERE id = ?", new Date().toISOString(), id);
    return c.json(db.get<Card>("SELECT * FROM cards WHERE id = ?", id));
  });

  r.delete("/:id", (c) => {
    db.run("DELETE FROM cards WHERE id = ?", num(c.req.param("id"))!);
    return c.json({ ok: true });
  });

  r.post("/:id/review", async (c) => {
    const { rating } = await body(c, z.object({ rating: z.number().int().min(1).max(4) }));
    const card = review(db, num(c.req.param("id"))!, rating as Rating, actionTime(c));
    if (!card) throw new HttpError(404, "Karte nicht gefunden");
    return c.json({ ...card, previews: previews(db, card) });
  });

  return r;
}
