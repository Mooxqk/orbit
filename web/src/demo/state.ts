/**
 * Beispielansicht: die wichtigsten Aktionen im Arbeitsspeicher nachspielen, damit man Orbit
 * ausprobieren kann (Timer, Lernblock abhaken, Aufgaben anlegen und abhaken, Karten bewerten).
 * Alles andere lehnt die Beispielansicht freundlich ab. Nach dem Neuladen ist alles wieder wie vorher.
 */
import { parseQuickAdd } from "../../../server/src/lib/quickadd";
import { addDays, startOfDay } from "../lib/format";

type R = Record<string, unknown>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;

let nextId = 9000;
const iso = () => new Date().toISOString();

function bucketOf(t: Json, now = new Date()) {
  if (!t.due_at) return "ohne";
  const due = new Date(t.due_at);
  const today = startOfDay(now);
  if (t.all_day ? due < today : due < now) return "ueberfaellig";
  if (due < addDays(today, 1)) return "heute";
  if (due < addDays(today, 2)) return "morgen";
  if (due < addDays(today, 7)) return "woche";
  return "spaeter";
}

const today = (r: R) => (r["/api/today"] as Json | undefined)?.briefing as Json | undefined;
const subjects = (r: R) => (r["/api/subjects"] as Json[] | undefined) ?? [];
const codeOf = (r: R, id: number | null) => subjects(r).find((s) => s.id === id)?.code as string | undefined;
const lists = (r: R, prefix: string) => Object.keys(r).filter((k) => k.startsWith(prefix) && Array.isArray(r[k])).map((k) => r[k] as Json[]);

function addMinutes(r: R, subjectId: number | null, minutes: number) {
  const b = today(r);
  if (!b || minutes <= 0) return;
  b.time.todayMinutes += minutes;
  const code = codeOf(r, subjectId);
  if (!code) return;
  const row = (b.time.bySubjectToday as Json[]).find((x) => x.code === code);
  if (row) row.minutes += minutes;
  else b.time.bySubjectToday.push({ code, minutes });
}

function setRunning(r: R, e: Json | null) {
  r["/api/time/running"] = e;
  const t = r["/api/today"] as Json | undefined;
  if (t) t.running = e;
}

function briefingTask(r: R, t: Json) {
  const bucket = bucketOf(t);
  return { id: t.id, title: t.title, due_at: t.due_at, all_day: t.all_day, bucket, ...(codeOf(r, t.subject_id) ? { code: codeOf(r, t.subject_id) } : {}) };
}

function syncTaskLists(r: R, t: Json, open: boolean) {
  const all = (r["/api/tasks"] as Json[] | undefined) ?? [];
  const done = (r["/api/tasks?done=1"] as Json[] | undefined) ?? [];
  for (const l of [all, done]) {
    const i = l.findIndex((x) => x.id === t.id);
    if (i >= 0) l.splice(i, 1);
  }
  if (open) all.push({ ...t, bucket: bucketOf(t) });
  done.push({ ...t, bucket: open ? bucketOf(t) : "erledigt" });
  r["/api/tasks"] = all;
  r["/api/tasks?done=1"] = done;
  const b = today(r);
  if (b) {
    b.tasks = (b.tasks as Json[]).filter((x) => x.id !== t.id);
    const bt = briefingTask(r, t);
    if (open && ["ueberfaellig", "heute"].includes(bt.bucket)) b.tasks.push(bt);
  }
}

function findTask(r: R, id: number): Json | undefined {
  for (const l of lists(r, "/api/tasks")) {
    const t = l.find((x) => x.id === id);
    if (t) return t;
  }
}

/** Antwort für eine Änderung oder null, wenn die Beispielansicht sie nicht nachspielt. */
export function demoMutation(r: R, method: string, path: string, body: Json): [number, unknown] | null {
  let m: RegExpMatchArray | null;

  if (method === "POST" && path === "/api/time/start") {
    const before = r["/api/time/running"] as Json | null;
    if (before) demoMutation(r, "POST", "/api/time/stop", {});
    const e = { id: nextId++, subject_id: body.subject_id ?? null, activity: body.activity ?? "Lernen", topic_id: body.topic_id ?? null, task_id: body.task_id ?? null, block_id: body.block_id ?? null, start_at: iso(), end_at: null, note: body.note ?? null, source: "timer", pomodoro: body.pomodoro ?? 0, nag_sent: 0 };
    setRunning(r, e);
    return [201, e];
  }
  if (method === "POST" && path === "/api/time/stop") {
    const run = r["/api/time/running"] as Json | null;
    if (!run) return [200, { stopped: null }];
    const stopped = { ...run, end_at: iso() };
    setRunning(r, null);
    const mins = (Date.parse(stopped.end_at) - Date.parse(run.start_at)) / 60_000;
    if (mins < 1) return [200, { stopped: null, discarded: true }];
    for (const l of lists(r, "/api/time/entries")) l.push(stopped);
    addMinutes(r, run.subject_id, Math.round(mins));
    return [200, { stopped, finishedTopics: [] }];
  }

  if (method === "PUT" && (m = path.match(/^\/api\/plan\/blocks\/(\d+)$/))) {
    const id = Number(m[1]);
    let block: Json | undefined;
    const b = today(r);
    for (const l of [...lists(r, "/api/plan/blocks"), ...(b ? [b.blocks as Json[]] : [])]) {
      const x = l.find((y) => y.id === id);
      if (!x) continue;
      if (!block && x.status !== body.status && (body.status === "done" || body.status === "partial")) {
        const len = (Date.parse(x.end_at) - Date.parse(x.start_at)) / 60_000;
        addMinutes(r, x.subject_id, Math.round(body.status === "partial" ? len / 2 : len));
      }
      x.status = body.status;
      block = block ?? x;
    }
    return block ? [200, { ...block, finishedTopics: [] }] : [404, { error: "Nicht gefunden" }];
  }

  if (method === "POST" && path === "/api/tasks/parse") {
    const p = parseQuickAdd(String(body.text ?? ""), subjects(r) as { code: string; name: string }[]);
    return [200, { ...p, due: p.due?.toISOString() ?? null }];
  }
  if (method === "POST" && path === "/api/tasks") {
    let t: Json;
    if (body.text && !("title" in body)) {
      const p = parseQuickAdd(String(body.text), subjects(r) as { code: string; name: string }[]);
      const subject = subjects(r).find((s) => s.code === p.subjectCode);
      t = { title: p.title, subject_id: subject?.id ?? null, due_at: p.due?.toISOString() ?? null, all_day: p.allDay ? 1 : 0, recurrence: p.recurrence ?? null, priority: 0 };
    } else {
      t = { title: String(body.title ?? "Aufgabe"), subject_id: body.subject_id ?? null, due_at: body.due_at ? new Date(body.due_at).toISOString() : null, all_day: body.all_day ? 1 : 0, recurrence: body.recurrence ?? null, priority: body.priority ?? 0 };
    }
    const task = { id: nextId++, notes: null, done_at: null, reminders_sent: "", created_at: iso(), notion_id: null, notion_edited_at: null, ...t };
    syncTaskLists(r, task, true);
    return [201, task];
  }
  if (method === "POST" && (m = path.match(/^\/api\/tasks\/(\d+)\/(complete|reopen)$/))) {
    const t = findTask(r, Number(m[1]));
    if (!t) return [404, { error: "Nicht gefunden" }];
    const task = { ...t, done_at: m[2] === "complete" ? iso() : null };
    syncTaskLists(r, task, m[2] === "reopen");
    return [200, m[2] === "complete" ? { task } : task];
  }
  if (method === "DELETE" && (m = path.match(/^\/api\/tasks\/(\d+)$/))) {
    for (const l of lists(r, "/api/tasks")) {
      const i = l.findIndex((x) => x.id === Number(m![1]));
      if (i >= 0) l.splice(i, 1);
    }
    const b = today(r);
    if (b) b.tasks = (b.tasks as Json[]).filter((x) => x.id !== Number(m![1]));
    return [200, { ok: true }];
  }

  if (method === "POST" && (m = path.match(/^\/api\/cards\/(\d+)\/review$/))) {
    for (const l of lists(r, "/api/cards/queue")) {
      const c = l.find((x) => x.id === Number(m![1]));
      if (c) return [200, c];
    }
    return [200, { id: Number(m[1]) }];
  }
  return null;
}
