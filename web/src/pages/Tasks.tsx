import { useEffect, useRef, useState } from "react";
import type { Task } from "../lib/types";
import { act, del, errorText, post, put, toast } from "../lib/api";
import { readOutbox } from "../lib/outbox";
import { useApi, useDebounced } from "../lib/useApi";
import { useStore } from "../lib/store";
import { navigate, useLocation } from "../lib/router";
import { fromLocalInput, hm, RECURRENCE_LABEL, relDay, toLocalInput, ymd } from "../lib/format";
import { Empty, Field, PageHead, Seg, Sheet, SubjectChip, Toggle } from "../components/ui";
import { PageSkeleton } from "../components/Skeleton";

import { IconCheck, IconRepeat, IconSparkle } from "../components/Icons";
import type { AiStatus } from "./settings/AiSettings";

const BUCKETS: { key: Task["bucket"]; label: string }[] = [
  { key: "ueberfaellig", label: "Überfällig" },
  { key: "heute", label: "Heute" },
  { key: "morgen", label: "Morgen" },
  { key: "woche", label: "Diese Woche" },
  { key: "spaeter", label: "Später" },
  { key: "ohne", label: "Ohne Datum" },
  { key: "erledigt", label: "Erledigt" },
];

interface Parsed {
  title: string;
  due: string | null;
  allDay: boolean;
  recurrence?: string;
  subjectCode?: string;
}

export function dueText(t: { due_at: string | null; all_day: number }) {
  if (!t.due_at) return "";
  return t.all_day ? relDay(t.due_at) : `${relDay(t.due_at)}, ${hm(t.due_at)}`;
}

/** Ohne Netz eingetippte Aufgaben, bis sie gesendet sind. */
function PendingTasks() {
  const [items, setItems] = useState(() => readOutbox().filter((i) => i.path === "/tasks"));
  useEffect(() => {
    const h = () => setItems(readOutbox().filter((i) => i.path === "/tasks"));
    window.addEventListener("orbit:outbox", h);
    return () => window.removeEventListener("orbit:outbox", h);
  }, []);
  if (items.length === 0) return null;
  return (
    <div style={{ marginBottom: 16 }}>
      <div className="small muted" style={{ fontWeight: 600, margin: "0 4px 6px" }}>
        Wartet auf Netz · {items.length}
      </div>
      <div className="card flat list">
        {items.map((i) => (
          <div key={i.rid} className="row" style={{ opacity: 0.6 }}>
            <span className="check" aria-hidden />
            <div className="grow">
              <div className="title">{String((i.body as { text?: string })?.text ?? "Aufgabe")}</div>
              <div className="meta">gemerkt {hm(i.sentAt)} Uhr</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Tasks() {
  const [showDone, setShowDone] = useState(false);
  const { data: tasks } = useApi<Task[]>(`/tasks${showDone ? "?done=1" : ""}`);
  const [edit, setEdit] = useState<Task | null>(null);
  const open = (tasks ?? []).filter((t) => !t.done_at).length;
  const { query } = useLocation();
  const editId = Number(query.get("edit") ?? 0);
  useEffect(() => {
    if (!editId || !tasks) return;
    const t = tasks.find((x) => x.id === editId);
    if (t) {
      setEdit(t);
      navigate("/aufgaben", { replace: true });
    } else if (!showDone) setShowDone(true);
    else navigate("/aufgaben", { replace: true });
  }, [editId, tasks, showDone]);
  return (
    <>
      <PageHead title="Aufgaben" sub={tasks ? `${open} offen` : undefined}>
        <button className="btn small" onClick={() => setShowDone(!showDone)}>
          {showDone ? "Erledigte ausblenden" : "Erledigte zeigen"}
        </button>
      </PageHead>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <QuickAdd />
          <div className="card small muted only-wide">
            Schreib einfach los: „<b>TGI Blatt 7 Fr 12 Uhr</b>“, „<b>PSE Meeting jeden Montag 14:00</b>“, „<b>Mails checken heute Abend</b>“, „<b>Rückmeldung zahlen bis Ende Januar</b>“. Fach, Datum, Uhrzeit und Wiederholung erkennt Orbit selbst.
          </div>
        </div>
        <div>
          <PendingTasks />
          {!tasks ? (
            <PageSkeleton kind="list" />
          ) : tasks.length === 0 ? (
            <div className="card">
              <Empty>Keine Aufgaben. Leg oben die erste an.</Empty>
            </div>
          ) : (
            <div className="stack" style={{ gap: 16 }}>
              {BUCKETS.map((b) => {
                const list = tasks.filter((t) => t.bucket === b.key);
                if (list.length === 0) return null;
                return (
                  <div key={b.key}>
                    <div className={`small ${b.key === "ueberfaellig" ? "status-bad" : "muted"}`} style={{ fontWeight: 600, margin: "0 4px 6px" }}>
                      {b.label} · {list.length}
                    </div>
                    <div className="card flat list">
                      {list.map((t) => (
                        <TaskRow key={t.id} t={t} onEdit={() => setEdit(t)} />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {edit && <TaskSheet task={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

export function TaskRow({ t, onEdit }: { t: Task; onEdit: () => void }) {
  const { subject, colorOf } = useStore();
  const s = subject(t.subject_id);
  const done = Boolean(t.done_at);
  return (
    <div className="row">
      <button
        className={`check${done ? " on" : ""}`}
        aria-label={done ? "Wieder öffnen" : "Erledigt"}
        onClick={() => void act(() => post(`/tasks/${t.id}/${done ? "reopen" : "complete"}`), done ? undefined : t.recurrence ? "Erledigt, nächster Termin angelegt" : "Erledigt")}
      >
        {done && <IconCheck />}
      </button>
      <div className="grow tap" onClick={onEdit} style={{ cursor: "pointer", opacity: done ? 0.5 : 1 }}>
        <div className="title" style={{ textDecoration: done ? "line-through" : undefined }}>
          {t.priority >= 2 ? <span className="status-bad">!! </span> : t.priority === 1 ? <span className="status-warn">! </span> : null}
          {t.title}
        </div>
        {(t.due_at || t.recurrence || t.notes || t.notion_id) && (
          <div className="meta">
            {t.notion_id && <span className="src-tag" title="Mit Notion verknüpft">Notion</span>}
            {t.notion_id && t.due_at ? " " : ""}
            <span className={t.bucket === "ueberfaellig" ? "status-bad" : undefined}>{dueText(t)}</span>
            {t.recurrence && (
              <>
                {" "}
                <IconRepeat style={{ width: 12, height: 12, verticalAlign: -1 }} /> {RECURRENCE_LABEL[t.recurrence]}
              </>
            )}
            {t.notes ? ` · ${t.notes}` : ""}
          </div>
        )}
      </div>
      {s && <SubjectChip code={s.code} color={colorOf(s.id)} />}
    </div>
  );
}

function QuickAdd() {
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const q = useDebounced(text, 250);
  const { colorOf, subjects } = useStore();
  useEffect(() => {
    if (!q.trim()) {
      setParsed(null);
      return;
    }
    let cancel = false;
    post<Parsed>("/tasks/parse", { text: q }).then(
      (p) => !cancel && setParsed(p),
      () => undefined,
    );
    return () => {
      cancel = true;
    };
  }, [q]);
  const subj = subjects.find((s) => s.code === parsed?.subjectCode);
  const inputRef = useRef<HTMLInputElement>(null);
  const adding = useRef(false);
  useEffect(() => {
    const f = () => inputRef.current?.focus();
    window.addEventListener("orbit:focus-quickadd", f);
    return () => window.removeEventListener("orbit:focus-quickadd", f);
  }, []);
  return (
    <form
      className="card"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!text.trim() || adding.current) return;
        // Doppeltes Enter oder Tippen legt sonst zwei gleiche Aufgaben an
        adding.current = true;
        try {
          const r = await act(() => post("/tasks", { text }), "Aufgabe angelegt");
          if (r) {
            setText("");
            setParsed(null);
          }
        } finally {
          adding.current = false;
        }
      }}
    >
      <div className="hstack" style={{ flexWrap: "nowrap" }}>
        <input ref={inputRef} className="input" placeholder="z. B. TGI Blatt 8 Fr 12 Uhr" value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="done" />
        <button className="btn primary" disabled={!text.trim()}>
          Hinzufügen
        </button>
      </div>
      {parsed && text.trim() && (
        <div className="hstack small mt">
          <span className="muted">„{parsed.title}“</span>
          {parsed.due && <span className="chip">{parsed.allDay ? relDay(parsed.due) : `${relDay(parsed.due)} ${hm(parsed.due)}`}</span>}
          {subj && <SubjectChip code={subj.code} color={colorOf(subj.id)} />}
          {parsed.recurrence && <span className="chip">{RECURRENCE_LABEL[parsed.recurrence]}</span>}
        </div>
      )}
    </form>
  );
}

/** KI: Aufgabe in kleine Schritte teilen. Du siehst und änderst die Vorschläge, angelegt wird erst nach deinem Tipp. */
function StepsBox({ task, onDone }: { task: Task; onDone: () => void }) {
  const { data: ai } = useApi<AiStatus>("/ai");
  const [steps, setSteps] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  if (!ai?.configured || !ai.steps || task.done_at) return null;
  const suggest = async () => {
    setBusy(true);
    try {
      setSteps((await post<{ steps: string[] }>(`/tasks/${task.id}/steps/suggest`, {})).steps);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!steps)
    return (
      <button className="btn block" disabled={busy} onClick={() => void suggest()}>
        <IconSparkle width={15} height={15} /> {busy ? "Überlege …" : "In kleine Schritte teilen"}
      </button>
    );
  const kept = steps.map((s) => s.trim()).filter(Boolean);
  return (
    <div className="card flat stack" style={{ gap: 8, padding: 12, background: "var(--card2)" }}>
      <div className="small muted">Vorschlag der KI. Ändere oder lösche Schritte, dann werden sie als eigene Aufgaben angelegt (gleiches Fach und gleiche Frist).</div>
      {steps.map((s, i) => (
        <div key={i} className="hstack" style={{ flexWrap: "nowrap" }}>
          <input className="input" value={s} onChange={(e) => setSteps(steps.map((x, j) => (j === i ? e.target.value : x)))} />
          <button className="btn ghost small" aria-label="Schritt entfernen" onClick={() => setSteps(steps.filter((_, j) => j !== i))}>
            ×
          </button>
        </div>
      ))}
      <div className="hstack">
        <button
          className="btn primary"
          disabled={!kept.length}
          onClick={async () => {
            const r = await act(() => post(`/tasks/${task.id}/steps`, { steps: kept }), `${kept.length} Schritte angelegt`);
            if (r) onDone();
          }}
        >
          Als Aufgaben anlegen
        </button>
        <button className="btn" onClick={() => setSteps(null)}>
          Verwerfen
        </button>
      </div>
    </div>
  );
}

export function TaskSheet({ task, onClose }: { task: Task; onClose: () => void }) {
  const { subjects } = useStore();
  const [f, setF] = useState({
    title: task.title,
    notes: task.notes ?? "",
    subject_id: task.subject_id,
    hasDue: Boolean(task.due_at),
    allDay: Boolean(task.all_day),
    date: task.due_at ? ymd(new Date(task.due_at)) : ymd(new Date()),
    dt: toLocalInput(task.due_at ?? new Date()),
    recurrence: task.recurrence ?? "",
    priority: String(task.priority),
  });
  const save = async () => {
    const due_at = !f.hasDue ? null : f.allDay ? new Date(`${f.date}T00:00:00`).toISOString() : fromLocalInput(f.dt);
    const r = await act(
      () =>
        put(`/tasks/${task.id}`, {
          title: f.title,
          notes: f.notes || null,
          subject_id: f.subject_id,
          due_at,
          all_day: f.allDay,
          recurrence: f.recurrence || null,
          priority: Number(f.priority),
        }),
      "Gespeichert",
    );
    if (r) onClose();
  };
  return (
    <Sheet open onClose={onClose} title="Aufgabe">
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Titel">
          <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <div className="field-row">
          <Field label="Fach">
            <select className="input" value={f.subject_id ?? ""} onChange={(e) => setF({ ...f, subject_id: e.target.value ? Number(e.target.value) : null })}>
              <option value="">Kein Fach</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Wiederholung">
            <select className="input" value={f.recurrence} onChange={(e) => setF({ ...f, recurrence: e.target.value })}>
              <option value="">Keine</option>
              <option value="daily">Täglich</option>
              <option value="weekly">Wöchentlich</option>
              <option value="biweekly">Alle 2 Wochen</option>
            </select>
          </Field>
        </div>
        <div className="hstack between">
          <span>Fälligkeit</span>
          <Toggle checked={f.hasDue} onChange={(v) => setF({ ...f, hasDue: v })} />
        </div>
        {f.hasDue && (
          <>
            <div className="hstack between">
              <span className="muted">Ganztägig</span>
              <Toggle checked={f.allDay} onChange={(v) => setF({ ...f, allDay: v })} />
            </div>
            {f.allDay ? (
              <input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            ) : (
              <input className="input" type="datetime-local" value={f.dt} onChange={(e) => setF({ ...f, dt: e.target.value })} />
            )}
          </>
        )}
        <div className="hstack between">
          <span>Priorität</span>
          <Seg<string>
            value={f.priority}
            onChange={(v) => setF({ ...f, priority: v })}
            options={[
              { value: "0", label: "Normal" },
              { value: "1", label: "Wichtig" },
              { value: "2", label: "Dringend" },
            ]}
          />
        </div>
        <Field label="Notizen">
          <input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Field>
        <button className="btn primary block" disabled={!f.title.trim()} onClick={() => void save()}>
          Speichern
        </button>
        <StepsBox task={task} onDone={onClose} />
        {task.notion_id && <div className="small muted">Mit Notion verknüpft. Löschen entfernt die Aufgabe nur aus Orbit; in Notion bleibt sie stehen.</div>}
        <button
          className="btn danger block"
          onClick={async () => {
            const r = await act(() => del(`/tasks/${task.id}`), "Aufgabe gelöscht");
            if (r) onClose();
          }}
        >
          Löschen
        </button>
      </div>
    </Sheet>
  );
}
