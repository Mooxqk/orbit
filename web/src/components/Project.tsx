import { useState } from "react";
import type { Milestone, ProjectView, SubjectOverview, Task } from "../lib/types";
import { act, del, post, put } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";
import { addDays, dayDiff, daysLeftText, hours, longDate, parseYmd, shortDate, ymd } from "../lib/format";
import { themed } from "../lib/palette";
import { parseNumber } from "./PracticeSheet";
import { BarRows, Columns } from "./Charts";
import { Field, Progress, Seg, Sheet, Spinner } from "./ui";
import { daysText, setDaysOff } from "./DayOff";
import { IconCheck, IconPlus } from "./Icons";
import { TaskRow, TaskSheet } from "../pages/Tasks";

/** „1,5 h“ unter 10 Stunden, darüber ganze Stunden */
const h = (min: number) => hours(min, min < 600 ? 1 : 0);

/** „Mi 20.01. · in 5 Tagen“, „Datum offen“ */
export function milestoneWhen(m: Pick<Milestone, "due_date" | "done_at">, now = new Date()): string {
  if (!m.due_date) return "Datum offen";
  const d = dayDiff(parseYmd(m.due_date), now);
  if (m.done_at || d < 0) return shortDate(m.due_date);
  return `${shortDate(m.due_date)} · ${daysLeftText(d)}`;
}

/* ------------------------------------------------------------------ Lernen-Übersicht */

/** Karte für ein Projektfach auf der Lernen-Seite: nächste Frist und Stunden gegen den Richtwert. */
export function ProjectOverviewCard({ s }: { s: SubjectOverview }) {
  const { data: v } = useApi<ProjectView>(`/subjects/${s.id}/project`);
  const color = themed(s.color);
  const next = s.nextMilestone ?? v?.next ?? null;
  const days = next?.due_date ? dayDiff(parseYmd(next.due_date), new Date()) : null;
  const openCount = v ? v.milestones.filter((m) => !m.done_at).length : null;
  return (
    <Link to={`/lernen/fach/${s.id}`} className="card" style={{ display: "block", position: "relative", overflow: "hidden" }}>
      <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 5, background: color }} />
      <div className="hstack between" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{s.code}</div>
          <div className="small muted ellipsis">{s.name}</div>
        </div>
        {days !== null && (
          <div style={{ textAlign: "right", flex: "none" }}>
            <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1 }}>{days <= 1 ? daysLeftText(days) : days}</div>
            {days > 1 && <div className="tiny muted">Tage</div>}
          </div>
        )}
      </div>
      <div className="small muted mt ellipsis">{next ? `Nächste Frist: ${next.title} · ${milestoneWhen(next)}` : "Projekt ohne offene Frist"}</div>
      {v?.budgetMinutes ? (
        <div className="mt">
          <Progress value={Math.min(1, v.totalMinutes / v.budgetMinutes)} color={color} />
          <div className="tiny muted" style={{ marginTop: 6 }}>
            {h(v.totalMinutes)} von {h(v.budgetMinutes)} Richtwert
            {v.pace === "behind" ? " · unter dem Soll" : v.pace === "ahead" ? " · vor dem Soll" : v.pace === "ok" ? " · im Soll" : ""}
          </div>
        </div>
      ) : null}
      <div className="mini-stats mt">
        <div>
          <b>{h(s.weekMinutes ?? 0)}</b>
          <span>letzte 7 Tage</span>
        </div>
        <div>
          <b>{v?.perWeekNeededMinutes ? h(v.perWeekNeededMinutes) : "–"}</b>
          <span>nötig pro Woche</span>
        </div>
        <div>
          <b>{openCount ?? "–"}</b>
          <span>{openCount === 1 ? "Frist offen" : "Fristen offen"}</span>
        </div>
      </div>
    </Link>
  );
}

/* ------------------------------------------------------------------ Projektzeit */

export function ProjectTimeCard({ subjectId, color, code }: { subjectId: number; color: string; code: string }) {
  const { data: v } = useApi<ProjectView>(`/subjects/${subjectId}/project`);
  const [edit, setEdit] = useState(false);
  if (!v)
    return (
      <div className="card">
        <Spinner />
      </div>
    );
  const weekMax = Math.max(60, ...v.weeks.map((w) => w.minutes), (v.perWeekNeededMinutes ?? 0) * 1.1);
  const maxHours = Math.ceil(weekMax / 60 / 2) * 2 * 60;
  const gap = v.expectedMinutes !== null ? v.expectedMinutes - v.totalMinutes : 0;
  return (
    <div className="card">
      <div className="card-title">
        Projektzeit
        <button className="btn ghost small" onClick={() => setEdit(true)}>
          Anpassen
        </button>
      </div>
      <div className="hstack" style={{ alignItems: "baseline", gap: 8 }}>
        <div className="big num">{h(v.totalMinutes)}</div>
        {v.budgetMinutes && (
          <div className="small muted">
            von {h(v.budgetMinutes)} Richtwert · {Math.round((v.totalMinutes / v.budgetMinutes) * 100)} %
          </div>
        )}
      </div>
      {v.budgetMinutes ? (
        <div className="budget-bar mt" role="img" aria-label={`${Math.round((v.totalMinutes / v.budgetMinutes) * 100)} Prozent des Richtwerts${v.expectedMinutes !== null ? `, Soll bis heute ${h(v.expectedMinutes)}` : ""}`}>
          <div className="fill" style={{ width: `${Math.min(100, (v.totalMinutes / v.budgetMinutes) * 100)}%`, background: color }} />
          {v.expectedMinutes !== null && v.expectedMinutes > 0 && <div className="marker" style={{ left: `${Math.min(100, (v.expectedMinutes / v.budgetMinutes) * 100)}%` }} title={`Soll bis heute: ${h(v.expectedMinutes)}`} />}
        </div>
      ) : (
        <div className="small muted mt">Trag beim Fach ECTS ein, dann rechnet Orbit mit einem Stundenrichtwert.</div>
      )}
      {v.pace && v.expectedMinutes !== null && (
        <div className="small" style={{ marginTop: 8 }}>
          {v.pace === "behind" ? (
            <>
              <span className="status-warn">Unter dem Soll:</span> bis heute wären bei gleichmäßiger Verteilung {h(v.expectedMinutes)} fällig (Strich), es fehlen {h(gap)}.
            </>
          ) : v.pace === "ahead" ? (
            <>
              <span className="status-ok">Vor dem Soll:</span> {h(-gap)} mehr als bei gleichmäßiger Verteilung bis heute.
            </>
          ) : (
            <>
              <span className="status-ok">Im Soll</span> ({h(v.expectedMinutes)} bis heute).
            </>
          )}
        </div>
      )}
      {v.end && v.remainingMinutes !== null && v.perWeekNeededMinutes !== null && (
        <div className="small muted" style={{ marginTop: 4 }}>
          Bis {shortDate(v.end)} noch {h(v.remainingMinutes)}, also etwa {h(v.perWeekNeededMinutes)} pro Woche. Zuletzt waren es {h(v.recentPerWeekMinutes)} pro Woche.
        </div>
      )}
      {v.pace === "behind" && v.priorMinutes === 0 && (
        <div className="small muted" style={{ marginTop: 4 }}>
          Schon vor Orbit an {code} gearbeitet? Unter „Anpassen“ nachtragen, dann stimmt der Stand.
        </div>
      )}

      {v.weeks.length > 1 && (
        <>
          <div className="small muted" style={{ marginTop: 14, fontWeight: 600 }}>
            Pro Woche
          </div>
          <Columns
            points={v.weeks.map((w) => {
              const d = parseYmd(w.week);
              return { label: `${d.getDate()}.${d.getMonth() + 1}.`, tipLabel: `Woche ab ${shortDate(w.week)}`, value: w.minutes };
            })}
            max={maxHours}
            format={(m) => hours(m, m > 0 && m < 600 ? 1 : 0)}
            color={color}
            height={110}
            refLine={v.perWeekNeededMinutes ? { value: v.perWeekNeededMinutes, label: "nötig pro Woche" } : undefined}
          />
          {v.perWeekNeededMinutes ? <div className="tiny muted">Gestrichelt: nötig pro Woche bis zum letzten Meilenstein.</div> : null}
        </>
      )}

      {v.byActivity.length > 0 && (
        <>
          <div className="small muted" style={{ marginTop: 14, marginBottom: 6, fontWeight: 600 }}>
            Wofür
          </div>
          <BarRows labelWidth={112} rows={v.byActivity.map((a) => ({ key: a.activity, label: a.activity, value: a.minutes, valueText: h(a.minutes), color }))} />
        </>
      )}

      <div className="tiny muted" style={{ marginTop: 12 }}>
        {`${v.budgetMinutes && v.ects ? `Richtwert: ${String(v.ects).replace(".", ",")} ECTS × 30 h. ` : ""}Gezählt ab ${longDate(v.start)}${v.priorMinutes > 0 ? `, dazu ${h(v.priorMinutes)} vor Orbit` : ""}`.replace(/\.?$/, ".")}
        {v.weeklyMinutes ? ` Im Lernplan: etwa ${h(v.weeklyMinutes)} Arbeitsblöcke pro Woche${v.weeklySet ? "" : " (Richtwert)"}.` : v.weeklySet ? " Keine Arbeitsblöcke im Lernplan." : ""}
      </div>
      {edit && <ProjectSettingsSheet subjectId={subjectId} view={v} onClose={() => setEdit(false)} />}
    </div>
  );
}

function ProjectSettingsSheet({ subjectId, view, onClose }: { subjectId: number; view: ProjectView; onClose: () => void }) {
  const [start, setStart] = useState(view.start);
  const [prior, setPrior] = useState(view.priorMinutes ? String(Math.round((view.priorMinutes / 60) * 10) / 10).replace(".", ",") : "");
  const [weekly, setWeekly] = useState(view.weeklySet && view.weeklyMinutes !== undefined ? String(Math.round((view.weeklyMinutes / 60) * 10) / 10).replace(".", ",") : "");
  const priorValue = parseNumber(prior);
  const weeklyValue = parseNumber(weekly);
  const invalid = Number.isNaN(priorValue) || (priorValue ?? 0) > 2000 || Number.isNaN(weeklyValue) || (weeklyValue ?? 0) > 40;
  return (
    <Sheet open onClose={onClose} title="Projektzeit anpassen">
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Projektbeginn" hint="Ab hier zählt Orbit die erfasste Zeit und das Soll.">
          <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label="Vor Orbit schon gearbeitet (Stunden)" hint="Zeit, die Orbit nicht erfasst hat, z. B. vor der Einrichtung.">
          <input className="input" inputMode="decimal" value={prior} onChange={(e) => setPrior(e.target.value)} placeholder="0" />
        </Field>
        <Field
          label="Arbeitsblöcke im Lernplan (Stunden pro Woche)"
          hint={`Leer lassen: Orbit nimmt den Richtwert, gerade ${Math.round(((view.weeklyMinutes ?? 0) / 60) * 10) / 10} h. Vor Präsentationen 50 % mehr, in der Klausurphase die Hälfte, in Fokuswochen nichts. 0 = keine Blöcke.`}
        >
          <input className="input" inputMode="decimal" value={weekly} onChange={(e) => setWeekly(e.target.value)} placeholder="automatisch" />
        </Field>
        {invalid && (
          <div className="small status-bad" role="alert">
            Bitte Zahlen eintragen (bis 2000 Stunden vorher, bis 40 Stunden pro Woche).
          </div>
        )}
        <button
          className="btn primary block"
          disabled={invalid || !/^\d{4}-\d{2}-\d{2}$/.test(start)}
          onClick={async () => {
            const r = await act(() => put(`/subjects/${subjectId}/project`, { start, priorHours: priorValue, weeklyHours: weeklyValue }), "Gespeichert");
            if (r) onClose();
          }}
        >
          Speichern
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ Fristen */

/** Wie weit vor einer Frist Orbit Lernblöcke vorschlägt freizuräumen */
const CLEAR_HINT_DAYS = 14;

export function MilestonesCard({ subjectId, code, color }: { subjectId: number; code: string; color: string }) {
  const { data: list } = useApi<Milestone[]>(`/subjects/${subjectId}/milestones`);
  const { data: off } = useApi<{ daysOff: string[]; reasons?: Record<string, string> }>("/plan/days-off");
  const [sheet, setSheet] = useState<{ m: Milestone | null } | null>(null);
  const [clearing, setClearing] = useState<Milestone | null>(null);
  const today = ymd(new Date());
  const reasonFor = (m: Milestone) => `${code}: ${m.title}`;
  /** Schon freigeräumte Tage für diese Frist */
  const clearedFor = (m: Milestone) => Object.entries(off?.reasons ?? {}).filter(([, r]) => r === reasonFor(m)).map(([d]) => d);
  // Offene ohne Datum zuerst: Sie brauchen noch ein Datum (und kommen meist als Nächstes, z. B. „Zwischenpräsentation im Januar“)
  const open = (list ?? []).filter((m) => !m.done_at).sort((a, b) => Number(Boolean(a.due_date)) - Number(Boolean(b.due_date)));
  const done = (list ?? []).filter((m) => m.done_at);
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Fristen und Meilensteine
        <button className="btn ghost small" onClick={() => setSheet({ m: null })}>
          <IconPlus /> Neu
        </button>
      </div>
      {!list ? (
        <Spinner />
      ) : list.length === 0 ? (
        <div className="muted small" style={{ padding: "0 16px 14px" }}>
          Trag Abgaben, Kolloquien und Präsentationen ein. Orbit erinnert im Briefing daran und zeigt, wie viel Zeit bis dahin bleibt.
        </div>
      ) : (
        <div className="list">
          {[...open, ...done].map((m) => (
            <div key={m.id} className="row">
              <button
                className={`check${m.done_at ? " on" : ""}`}
                style={m.done_at ? { background: color, borderColor: color } : undefined}
                aria-label={m.done_at ? "Wieder öffnen" : "Erledigt"}
                onClick={() => void act(() => put(`/milestones/${m.id}`, { done: !m.done_at }), m.done_at ? undefined : "Erledigt")}
              >
                {m.done_at && <IconCheck />}
              </button>
              <div className="grow">
                <button className="tap" style={{ background: "none", border: "none", textAlign: "left", padding: 0, opacity: m.done_at ? 0.5 : 1, width: "100%", color: "inherit", font: "inherit" }} onClick={() => setSheet({ m })}>
                  <div className="title">{m.title}</div>
                  <div className="meta" style={{ whiteSpace: "normal" }}>
                    <span className={!m.due_date && !m.done_at ? "status-warn" : undefined}>{milestoneWhen(m)}</span>
                    {m.note ? ` · ${m.note}` : ""}
                  </div>
                  {!m.done_at && clearedFor(m).length > 0 && <div className="meta">Lernfrei: {daysText(clearedFor(m))}</div>}
                </button>
                {!m.done_at && m.due_date && m.due_date >= today && dayDiff(parseYmd(m.due_date), new Date()) <= CLEAR_HINT_DAYS && (
                  <button className="btn ghost small" style={{ marginTop: 6, marginLeft: -10 }} onClick={() => setClearing(m)}>
                    {clearedFor(m).length ? "Lernfrei ändern" : "Lernplan davor freiräumen"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {sheet && <MilestoneSheet subjectId={subjectId} m={sheet.m} onClose={() => setSheet(null)} />}
      {clearing && <ClearDaysSheet m={clearing} reason={reasonFor(clearing)} cleared={clearedFor(clearing)} onClose={() => setClearing(null)} />}
    </div>
  );
}

/**
 * Lernblöcke vor einer Frist freiräumen: die letzten 1–3 Tage bis einschließlich zum Fristtag
 * werden freie Tage mit Grund, der Stoff wandert auf die übrigen Tage.
 */
function ClearDaysSheet({ m, reason, cleared, onClose }: { m: Milestone; reason: string; cleared: string[]; onClose: () => void }) {
  const today = ymd(new Date());
  const [n, setN] = useState<"1" | "2" | "3">(cleared.length >= 1 && cleared.length <= 3 ? (String(cleared.length) as "1" | "2" | "3") : "2");
  const [busy, setBusy] = useState(false);
  const due = parseYmd(m.due_date!);
  const days = Array.from({ length: Number(n) }, (_, i) => ymd(addDays(due, -i))).filter((d) => d >= today).reverse();
  const run = async () => {
    setBusy(true);
    const drop = cleared.filter((d) => !days.includes(d));
    if (drop.length) await setDaysOff(drop, false);
    const r = await setDaysOff(days, true, reason);
    setBusy(false);
    if (r) onClose();
  };
  return (
    <Sheet open onClose={onClose} title={`Lernfrei vor „${m.title}“`}>
      <p>An diesen Tagen plant Orbit keine Lernblöcke, damit du dich ganz auf {reason.split(":")[0]} konzentrieren kannst. Der Stoff wandert auf die übrigen Tage bis zu den Klausuren, Termine aus deinem Kalender bleiben.</p>
      <div className="mt">
        <Seg
          value={n}
          options={[
            { value: "1", label: "Nur am Tag" },
            { value: "2", label: "2 Tage" },
            { value: "3", label: "3 Tage" },
          ]}
          onChange={setN}
        />
      </div>
      <p className="small muted" style={{ marginTop: 8 }}>
        {days.length ? `Lernfrei: ${daysText(days)}` : "Die Tage liegen schon in der Vergangenheit."}
      </p>
      <div className="hstack mt">
        <button className="btn primary" disabled={busy || days.length === 0} onClick={() => void run()}>
          {busy ? "Plane neu…" : "Lernfrei machen"}
        </button>
        {cleared.length > 0 && (
          <button
            className="btn ghost"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const r = await setDaysOff(cleared, false);
              setBusy(false);
              if (r) onClose();
            }}
          >
            Wieder einplanen
          </button>
        )}
      </div>
    </Sheet>
  );
}

function MilestoneSheet({ subjectId, m, onClose }: { subjectId: number; m: Milestone | null; onClose: () => void }) {
  const [title, setTitle] = useState(m?.title ?? "");
  const [date, setDate] = useState(m?.due_date ?? "");
  const [note, setNote] = useState(m?.note ?? "");
  const save = async () => {
    const payload = { title: title.trim(), due_date: date || null, note: note.trim() || null };
    const r = await act(() => (m ? put(`/milestones/${m.id}`, payload) : post(`/subjects/${subjectId}/milestones`, payload)), m ? "Gespeichert" : "Frist angelegt");
    if (r) onClose();
  };
  return (
    <Sheet open onClose={onClose} title={m ? "Frist bearbeiten" : "Neue Frist"}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Was">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="z. B. Entwurfskolloquium" autoFocus={!m} />
        </Field>
        <Field label="Datum" hint="Leer lassen, wenn es noch nicht feststeht.">
          <div className="hstack" style={{ flexWrap: "nowrap" }}>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            {date && (
              <button className="btn small ghost" onClick={() => setDate("")}>
                Offen
              </button>
            )}
          </div>
        </Field>
        <Field label="Notiz">
          <input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Raum, Uhrzeit, was abzugeben ist" />
        </Field>
        <button className="btn primary block" disabled={!title.trim()} onClick={() => void save()}>
          Speichern
        </button>
        {m && (
          <button
            className="btn block ghost status-bad"
            onClick={async () => {
              const r = await act(() => del(`/milestones/${m.id}`), "Gelöscht");
              if (r) onClose();
            }}
          >
            Löschen
          </button>
        )}
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ Aufgaben im Projekt */

export function ProjectTasksCard({ subjectId, code }: { subjectId: number; code: string }) {
  const { data: tasks } = useApi<Task[]>("/tasks");
  const [title, setTitle] = useState("");
  const [edit, setEdit] = useState<Task | null>(null);
  const mine = (tasks ?? []).filter((t) => t.subject_id === subjectId && !t.done_at);
  const add = async () => {
    const t = title.trim();
    if (!t) return;
    const r = await act(() => post("/tasks", { title: t, subject_id: subjectId }), "Aufgabe angelegt");
    if (r) setTitle("");
  };
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Aufgaben{mine.length ? ` · ${mine.length}` : ""}
        <Link to="/aufgaben">Alle</Link>
      </div>
      <form
        className="hstack"
        style={{ padding: "0 12px 8px", flexWrap: "nowrap" }}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`Neue ${code}-Aufgabe`} aria-label={`Neue ${code}-Aufgabe`} />
        <button className="btn" type="submit" disabled={!title.trim()} aria-label="Anlegen">
          <IconPlus />
        </button>
      </form>
      {!tasks ? (
        <Spinner />
      ) : mine.length === 0 ? (
        <div className="muted small" style={{ padding: "0 16px 14px" }}>
          Keine offenen Aufgaben für {code}.
        </div>
      ) : (
        <div className="list">
          {mine.slice(0, 8).map((t) => (
            <TaskRow key={t.id} t={t} onEdit={() => setEdit(t)} />
          ))}
        </div>
      )}
      {edit && <TaskSheet task={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}
