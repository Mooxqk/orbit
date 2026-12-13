import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { addDays, MINUTE } from "../lib/time.js";
import { parseQuickAdd } from "../lib/quickadd.js";
import { listSubjects } from "../services/subjects.js";
import { createTask } from "../services/tasks.js";
import * as time from "../services/timetracking.js";
import * as study from "../services/study.js";
import { buildBriefing, speakText } from "../services/briefing.js";
import { body } from "../lib/http.js";
import { pushTaskSafe } from "../services/notion.js";
import { discardIfTooShort, settleTimer } from "./time.js";

export function shortcutRoutes(db: Db) {
  const api = new Hono();

  // Kurzbefehle / Siri: einfache Textantworten
  api.get("/shortcuts/briefing", async (c) => c.text(speakText(await buildBriefing(db, new Date().getHours() >= 20 ? "evening" : "morning"))));
  api.get("/shortcuts/mensa", async (c) => {
    const b = await buildBriefing(db, "morning");
    if (!b.mensa?.open) return c.text("Heute gibt es keinen Speiseplan.");
    const r = b.mensa.recommendation;
    const alt = b.mensa.alternatives.map((a) => `${a.title} an ${a.line}`).join(", ");
    return c.text(`Mein Tipp: ${r?.title} an ${r?.line}${r?.prices.student ? ` für ${r.prices.student.toFixed(2).replace(".", ",")} Euro` : ""}. ${alt ? `Außerdem: ${alt}.` : ""}`);
  });
  api.post("/shortcuts/timer", async (c) => {
    const b = await body(c, z.object({ subject: z.string().optional(), activity: z.string().optional(), action: z.enum(["start", "stop", "toggle"]).default("toggle") }));
    const run = time.runningEntry(db);
    if (b.action === "stop" || (b.action === "toggle" && run && !b.subject)) {
      if (!run) return c.text("Es läuft kein Timer.");
      const e = time.stopRunning(db)!;
      if (discardIfTooShort(db, e)) return c.text("Timer gestoppt. Unter einer Minute, daher nicht gespeichert.");
      await settleTimer(db, e.id);
      const mins = Math.round((new Date(e.end_at!).getTime() - new Date(e.start_at).getTime()) / MINUTE);
      return c.text(`Timer gestoppt nach ${mins} ${mins === 1 ? "Minute" : "Minuten"}.`);
    }
    // Siri schreibt Kürzel oft gesprochen: „T G I“, „W.T.“; Vergleich ohne Leerzeichen und Punkte
    const said = (b.subject ?? "").toLowerCase().replace(/[\s.\-]/g, "");
    const subj = said ? listSubjects(db).find((s) => s.code.toLowerCase() === said || (said.length >= 4 && s.name.toLowerCase().replace(/\s/g, "").includes(said))) : undefined;
    if (b.subject && !subj) return c.text(`Fach ${b.subject} kenne ich nicht.`);
    const stopped = time.stopRunning(db);
    if (stopped && !discardIfTooShort(db, stopped)) await settleTimer(db, stopped.id);
    time.startTimer(db, { subject_id: subj?.id ?? null, activity: b.activity ?? "Lernen" });
    return c.text(`Timer läuft: ${subj?.code ?? "ohne Fach"}, ${b.activity ?? "Lernen"}.`);
  });
  api.post("/shortcuts/task", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().min(1) }));
    const subjects = listSubjects(db);
    const r = parseQuickAdd(text, subjects);
    const t = createTask(db, { title: r.title, subject_id: subjects.find((s) => s.code === r.subjectCode)?.id ?? null, due_at: r.due?.toISOString() ?? null, all_day: r.allDay, recurrence: r.recurrence ?? null });
    await pushTaskSafe(db, t.id, { create: true });
    const when = r.due ? `, fällig ${r.due.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}${r.allDay ? "" : ` um ${r.due.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr`}` : "";
    return c.text(`Aufgabe gespeichert: ${r.title}${when}${r.recurrence ? ", wiederholt sich" : ""}.`);
  });
  api.post("/shortcuts/block-done", async (c) => {
    const now = new Date();
    const b = study.listBlocks(db, addDays(now, -1), now).filter((x) => x.status === "planned").pop();
    if (!b) return c.text("Kein offener Lernblock gefunden.");
    const r = await study.setBlockStatus(db, b.id, "done");
    const fin = r?.finishedTopics ?? [];
    return c.text(`Erledigt: ${b.title}.${fin.length === 1 ? ` Das Thema ${fin[0]} ist damit durch.` : fin.length > 1 ? ` ${fin.length} Themen sind damit durch.` : ""}`);
  });

  return api;
}
