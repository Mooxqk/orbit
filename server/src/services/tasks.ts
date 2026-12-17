import type { Db } from "../db.js";
import { addDays, endOfDay, startOfDay } from "../lib/time.js";

export interface Task {
  id: number;
  title: string;
  notes: string | null;
  subject_id: number | null;
  due_at: string | null;
  all_day: number;
  done_at: string | null;
  recurrence: string | null;
  priority: number;
  reminders_sent: string;
  created_at: string;
  notion_id?: string | null;
  notion_edited_at?: string | null;
}

export interface TaskInput {
  title: string;
  notes?: string | null;
  subject_id?: number | null;
  due_at?: string | null;
  all_day?: boolean;
  recurrence?: string | null;
  priority?: number;
}

export function createTask(db: Db, t: TaskInput): Task {
  const id = db.run(
    "INSERT INTO tasks(title, notes, subject_id, due_at, all_day, recurrence, priority, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
    t.title,
    t.notes ?? null,
    t.subject_id ?? null,
    t.due_at ?? null,
    t.all_day === false ? 0 : 1,
    t.recurrence ?? null,
    t.priority ?? 0,
    new Date().toISOString(),
  ).lastInsertRowid;
  return getTask(db, id)!;
}

export function getTask(db: Db, id: number): Task | undefined {
  return db.get<Task>("SELECT * FROM tasks WHERE id = ?", id);
}

export function updateTask(db: Db, id: number, patch: Partial<TaskInput>): Task | undefined {
  const cur = getTask(db, id);
  if (!cur) return undefined;
  const dueChanged = patch.due_at !== undefined && patch.due_at !== cur.due_at;
  db.run(
    "UPDATE tasks SET title = ?, notes = ?, subject_id = ?, due_at = ?, all_day = ?, recurrence = ?, priority = ?, reminders_sent = ? WHERE id = ?",
    patch.title ?? cur.title,
    patch.notes !== undefined ? patch.notes : cur.notes,
    patch.subject_id !== undefined ? patch.subject_id : cur.subject_id,
    patch.due_at !== undefined ? patch.due_at : cur.due_at,
    patch.all_day !== undefined ? (patch.all_day ? 1 : 0) : cur.all_day,
    patch.recurrence !== undefined ? patch.recurrence : cur.recurrence,
    patch.priority ?? cur.priority,
    dueChanged ? "" : cur.reminders_sent,
    id,
  );
  return getTask(db, id);
}

function nextDue(due: Date, recurrence: string): Date {
  switch (recurrence) {
    case "daily":
      return addDays(due, 1);
    case "biweekly":
      return addDays(due, 14);
    case "weekly":
    default:
      return addDays(due, 7);
  }
}

/** Hakt eine Aufgabe ab. Bei Wiederholung wird die nächste Instanz angelegt. */
export function completeTask(db: Db, id: number, now = new Date()): { task: Task; next?: Task } | undefined {
  const t = getTask(db, id);
  if (!t) return undefined;
  // Schon erledigt (Doppeltippen, zweites Gerät): nichts ändern, sonst entstünde bei Wiederholungen jedes Mal eine weitere Folgeaufgabe
  if (t.done_at) return { task: t };
  db.run("UPDATE tasks SET done_at = ? WHERE id = ?", now.toISOString(), id);
  let next: Task | undefined;
  if (t.recurrence && t.due_at) {
    let due = nextDue(new Date(t.due_at), t.recurrence);
    while (due < startOfDay(now)) due = nextDue(due, t.recurrence);
    next = createTask(db, {
      title: t.title,
      notes: t.notes,
      subject_id: t.subject_id,
      due_at: due.toISOString(),
      all_day: t.all_day === 1,
      recurrence: t.recurrence,
      priority: t.priority,
    });
  }
  return { task: getTask(db, id)!, next };
}

export function reopenTask(db: Db, id: number) {
  db.run("UPDATE tasks SET done_at = NULL WHERE id = ?", id);
  return getTask(db, id);
}

export function deleteTask(db: Db, id: number) {
  db.run("DELETE FROM tasks WHERE id = ?", id);
}

export function listTasks(db: Db, opts: { includeDone?: boolean; doneSinceDays?: number } = {}): Task[] {
  if (opts.includeDone) {
    const since = addDays(new Date(), -(opts.doneSinceDays ?? 7)).toISOString();
    return db.all<Task>("SELECT * FROM tasks WHERE done_at IS NULL OR done_at >= ? ORDER BY done_at IS NOT NULL, due_at IS NULL, due_at, priority DESC, id", since);
  }
  return db.all<Task>("SELECT * FROM tasks WHERE done_at IS NULL ORDER BY due_at IS NULL, due_at, priority DESC, id");
}

/** Offene Aufgaben, die bis zum Ende von "Tag + days" fällig sind (inkl. überfällige). */
export function dueSoon(db: Db, now: Date, days: number): Task[] {
  const until = endOfDay(addDays(now, days)).toISOString();
  return db.all<Task>("SELECT * FROM tasks WHERE done_at IS NULL AND due_at IS NOT NULL AND due_at <= ? ORDER BY due_at, priority DESC", until);
}

export type TaskBucket = "ueberfaellig" | "heute" | "morgen" | "woche" | "spaeter" | "ohne";

export function bucketOf(t: Task, now = new Date()): TaskBucket {
  if (!t.due_at) return "ohne";
  const due = new Date(t.due_at);
  const today = startOfDay(now);
  if (t.all_day ? due < today : due < now) return "ueberfaellig";
  if (due < addDays(today, 1)) return "heute";
  if (due < addDays(today, 2)) return "morgen";
  if (due < addDays(today, 7)) return "woche";
  return "spaeter";
}
