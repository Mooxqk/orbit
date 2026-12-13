// Übungsblätter: Schein pro Fach (wie viel fehlt noch, wie viel pro Blatt), Abgaben im Kalender oder als Liste,
// Punkte eintragen. Mit Notion verbunden kommen die Blätter aus der Datenbank und Änderungen gehen zurück.
import { useState } from "react";
import { act, del, post, put, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { addDays, fromLocalInput, relDay, startOfDay, toLocalInput, ymd } from "../lib/format";
import {
  dayKey,
  dueText,
  monthWeeks,
  MONTHS,
  num,
  overdue,
  pointsText,
  sheetLabel,
  STATE_LABEL,
  STATUS_LABEL,
  type Sheet,
  type SheetsData,
  type SheetStatus,
  type SheetSummary,
} from "../lib/sheets";
import { Empty, ErrorBox, Field, PageHead, Progress, Seg, Sheet as Modal, Spinner, SubjectChip, Toggle } from "../components/ui";
import { IconBack, IconChevron, IconExternal, IconPlus, IconRefresh } from "../components/Icons";

const STATUSES: SheetStatus[] = ["open", "working", "submitted", "graded", "skipped"];

function StateChip({ s }: { s: SheetSummary }) {
  const cls = { safe: "status-ok", ok: "", tight: "status-warn", lost: "status-bad", unknown: "muted" }[s.state];
  return <span className={`chip ${cls}`}>{s.state === "safe" ? "✓ " : ""}{STATE_LABEL[s.state]}</span>;
}

function SummaryCard({ s, onGoal }: { s: SheetSummary; onGoal: () => void }) {
  const pct = s.target ? s.collected / s.target : 0;
  return (
    <div className="card schein">
      <div className="hstack between" style={{ flexWrap: "nowrap" }}>
        <SubjectChip code={s.code} color={s.color} />
        <StateChip s={s} />
      </div>
      <div className="schein-num">
        <b>{num(s.collected)}</b>
        <span className="muted">{s.target != null ? ` / ${num(s.target)} Punkte` : " Punkte"}</span>
      </div>
      {s.target != null && <Progress value={pct} color={s.color} />}
      <div className="small" style={{ marginTop: 8 }}>
        {s.state === "safe" && "Punkteziel erreicht. Alles Weitere ist Bonus."}
        {s.state === "unknown" && "Trag ein Punkteziel ein, dann rechnet Orbit, wie viel pro Blatt noch nötig ist."}
        {s.state === "lost" && `Es fehlen ${num(s.needed ?? 0)} Punkte, mit den übrigen Blättern geht das nicht mehr.`}
        {(s.state === "ok" || s.state === "tight") &&
          s.perSheet != null &&
          `Noch ${num(s.needed ?? 0)} Punkte in ${s.open} ${s.open === 1 ? "Blatt" : "Blättern"}, also etwa ${num(s.perSheet)} pro Blatt${s.perSheetPct != null ? ` (${Math.round(s.perSheetPct * 100)} %)` : ""}.`}
      </div>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        {[
          s.rate != null ? `bisher ${Math.round(s.rate * 100)} %` : null,
          `${s.graded} von ${Math.max(s.sheets, s.expected ?? 0)} bewertet`,
          s.next ? `nächste Abgabe ${relDay(s.next.due_at)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      <button className="btn small ghost schein-goal" onClick={onGoal}>
        Ziel {s.targetPct != null && s.target != null ? `${num(s.targetPct)} %` : s.target != null ? `${num(s.target)} P.` : "festlegen"}
      </button>
    </div>
  );
}

function GoalSheet({ s, onClose }: { s: SheetSummary; onClose: () => void }) {
  const [mode, setMode] = useState<"points" | "pct">(s.targetPct != null && !s.notionGoal ? "pct" : "points");
  const [points, setPoints] = useState(s.target != null && s.targetPct == null ? String(s.target) : "");
  const [pct, setPct] = useState(s.targetPct != null ? String(s.targetPct) : "50");
  const [expected, setExpected] = useState(s.expected != null ? String(s.expected) : "");
  const save = async () => {
    const body =
      mode === "points"
        ? { target_points: points ? Number(points.replace(",", ".")) : null, target_pct: null, expected_sheets: expected ? Number(expected) : null }
        : { target_points: null, target_pct: pct ? Number(pct.replace(",", ".")) : null, expected_sheets: expected ? Number(expected) : null };
    const r = await act(() => put<{ notionError: string | null }>(`/sheets/goals/${s.subjectId}`, body), "Ziel gespeichert");
    if (r && "notionError" in r && r.notionError) toast(`In Orbit gespeichert, Notion meldet: ${r.notionError}`);
    if (r) onClose();
  };
  return (
    <Modal open onClose={onClose} title={`Schein ${s.code}`}>
      <div className="stack" style={{ gap: 12 }}>
        <Seg
          value={mode}
          options={[
            { value: "points", label: "Punkte" },
            { value: "pct", label: "Prozent" },
          ]}
          onChange={setMode}
        />
        {mode === "points" ? (
          <Field label="Punkteziel" hint={s.notionGoal ? "Kommt aus Notion und wird dort mitgeändert." : "So viele Punkte brauchst du insgesamt für den Schein."}>
            <input className="input" inputMode="decimal" value={points} placeholder="z. B. 120" onChange={(e) => setPoints(e.target.value)} />
          </Field>
        ) : (
          <Field label="Anteil aller Punkte" hint="Typisch: 50 % der Punkte aller Blätter.">
            <input className="input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          </Field>
        )}
        <Field label="Blätter im Semester" hint="Damit zählen auch Blätter, die noch nicht draußen sind.">
          <input className="input" inputMode="numeric" value={expected} placeholder={String(s.sheets)} onChange={(e) => setExpected(e.target.value)} />
        </Field>
        <button className="btn primary block" onClick={() => void save()}>
          Speichern
        </button>
      </div>
    </Modal>
  );
}

function SheetEditor({ sheet, defaults, onClose }: { sheet: Sheet | null; defaults?: { subject_id?: number; due?: Date }; onClose: () => void }) {
  const { subjects } = useStore();
  const [subjectId, setSubjectId] = useState<number | null>(sheet?.subject_id ?? defaults?.subject_id ?? subjects[0]?.id ?? null);
  const [number, setNumber] = useState(sheet?.number != null ? String(sheet.number) : "");
  const [title, setTitle] = useState(sheet?.title ?? "");
  const [due, setDue] = useState(sheet?.due_at ? toLocalInput(sheet.due_at) : defaults?.due ? `${ymd(defaults.due)}T12:00` : "");
  const [max, setMax] = useState(sheet?.max_points != null ? String(sheet.max_points) : "");
  const [points, setPoints] = useState(sheet?.points != null ? String(sheet.points) : "");
  const [status, setStatus] = useState<SheetStatus>(sheet?.status ?? "open");
  const n = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : null);
  const save = async () => {
    if (points.trim() && Number.isNaN(n(points))) return toast("Punkte bitte als Zahl.");
    const body = {
      subject_id: subjectId,
      number: n(number),
      title: title.trim() || null,
      due_at: fromLocalInput(due),
      due_all_day: false,
      max_points: n(max),
      points: n(points),
      status: n(points) != null && (status === "open" || status === "working" || status === "submitted") ? "graded" : status,
    };
    const r = await act(() => (sheet ? put<{ notionError: string | null }>(`/sheets/${sheet.id}`, body) : post<{ notionError: string | null }>("/sheets", body)), sheet ? "Gespeichert" : "Blatt angelegt");
    if (r && "notionError" in r && r.notionError) toast(`In Orbit gespeichert, Notion meldet: ${r.notionError}`);
    if (r) onClose();
  };
  return (
    <Modal open onClose={onClose} title={sheet ? `${sheet.subject?.code ?? ""} ${sheetLabel(sheet)}`.trim() : "Neues Übungsblatt"}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row">
          <Field label="Fach">
            <select className="input" value={subjectId ?? ""} onChange={(e) => setSubjectId(e.target.value ? Number(e.target.value) : null)}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Blatt Nr.">
            <input className="input" inputMode="numeric" value={number} placeholder="7" onChange={(e) => setNumber(e.target.value)} />
          </Field>
        </div>
        {sheet && (
          <Field label="Titel">
            <input className="input" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        )}
        <Field label="Abgabe">
          <input className="input" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </Field>
        <div className="field-row">
          <Field label="Erreicht">
            <input className="input" inputMode="decimal" value={points} placeholder="–" autoFocus={!!sheet && sheet.status === "submitted"} onChange={(e) => setPoints(e.target.value)} />
          </Field>
          <Field label="Maximal">
            <input className="input" inputMode="decimal" value={max} placeholder="20" onChange={(e) => setMax(e.target.value)} />
          </Field>
        </div>
        <div>
          <div className="field-label small muted">Stand</div>
          <div className="kind-pick">
            {STATUSES.map((s) => (
              <button key={s} type="button" className={`btn small${status === s ? " primary" : ""}`} aria-pressed={status === s} onClick={() => setStatus(s)}>
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </div>
        {sheet?.notion_url && (
          <a className="small muted hstack" href={sheet.notion_url} target="_blank" rel="noreferrer">
            <IconExternal style={{ width: 14, height: 14 }} /> In Notion öffnen · Änderungen gehen auch dorthin
          </a>
        )}
        <button className="btn primary block" onClick={() => void save()}>
          {sheet ? "Speichern" : "Anlegen"}
        </button>
        {sheet && (
          <button
            className="btn danger block"
            onClick={() => {
              if (!confirm(`${sheetLabel(sheet)} löschen?${sheet.notion_id ? " In Notion bleibt die Seite, Orbit holt sie aber nicht wieder." : ""}`)) return;
              void act(() => del(`/sheets/${sheet.id}`), "Gelöscht").then((r) => r && onClose());
            }}
          >
            Löschen
          </button>
        )}
      </div>
    </Modal>
  );
}

function SeriesSheet({ onClose, notion }: { onClose: () => void; notion: boolean }) {
  const { subjects } = useStore();
  const [subjectId, setSubjectId] = useState<number | null>(subjects[0]?.id ?? null);
  const [first, setFirst] = useState(() => toLocalInput(new Date(new Date().setHours(12, 0, 0, 0))));
  const [count, setCount] = useState("12");
  const [every, setEvery] = useState("7");
  const [max, setMax] = useState("");
  const [start, setStart] = useState("1");
  const save = async () => {
    if (!subjectId || !fromLocalInput(first)) return toast("Fach und erste Abgabe fehlen.");
    const r = await act(
      () =>
        post<{ created: number; notionError: string | null }>("/sheets/series", {
          subject_id: subjectId,
          first_due: fromLocalInput(first),
          count: Number(count) || 1,
          interval_days: Number(every) || 7,
          max_points: max.trim() ? Number(max.replace(",", ".")) : null,
          start_number: Number(start) || 1,
        }),
    );
    if (r && "created" in r) {
      toast(r.created ? `${r.created} Blätter angelegt` : "Diese Blätter gibt es schon.");
      if (r.notionError) toast(`Notion meldet: ${r.notionError}`);
      onClose();
    }
  };
  return (
    <Modal open onClose={onClose} title="Mehrere Blätter anlegen">
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row">
          <Field label="Fach">
            <select className="input" value={subjectId ?? ""} onChange={(e) => setSubjectId(Number(e.target.value))}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Ab Blatt Nr.">
            <input className="input" inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
        </div>
        <Field label="Erste Abgabe">
          <input className="input" type="datetime-local" value={first} onChange={(e) => setFirst(e.target.value)} />
        </Field>
        <div className="field-row" style={{ gridTemplateColumns: "1fr 1fr 1fr" }}>
          <Field label="Anzahl">
            <input className="input" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
          </Field>
          <Field label="Alle … Tage">
            <input className="input" inputMode="numeric" value={every} onChange={(e) => setEvery(e.target.value)} />
          </Field>
          <Field label="Max. Punkte">
            <input className="input" inputMode="decimal" value={max} placeholder="20" onChange={(e) => setMax(e.target.value)} />
          </Field>
        </div>
        <div className="small muted">Blätter mit derselben Nummer im Fach werden übersprungen.{notion ? " Die neuen Blätter legt Orbit auch in Notion an." : ""}</div>
        <button className="btn primary block" onClick={() => void save()}>
          Anlegen
        </button>
      </div>
    </Modal>
  );
}

function SheetChip({ s, onOpen }: { s: Sheet; onOpen: () => void }) {
  const done = s.points != null || s.status === "submitted" || s.status === "graded";
  const late = overdue(s);
  return (
    <button className={`cal-sheet${done ? " done" : ""}${late ? " late" : ""}${s.status === "skipped" ? " skipped" : ""}`} style={{ borderLeftColor: s.subject?.color ?? "var(--text3)" }} onClick={onOpen} title={`${s.subject?.code ?? ""} ${sheetLabel(s)} · ${STATUS_LABEL[s.status]} · ${pointsText(s)}`}>
      <span className="cal-sheet-code">{s.subject?.code ?? "?"}</span>
      <span className="cal-sheet-nr">{s.number ?? "•"}</span>
      {done && <span className="cal-sheet-mark">✓</span>}
      {late && <span className="cal-sheet-mark">!</span>}
    </button>
  );
}

function Calendar({ sheets, onOpen, onAdd }: { sheets: Sheet[]; onOpen: (s: Sheet) => void; onAdd: (d: Date) => void }) {
  const today = startOfDay(new Date());
  const [month, setMonth] = useState({ y: today.getFullYear(), m: today.getMonth() });
  const weeks = monthWeeks(month.y, month.m);
  const byDay = new Map<string, Sheet[]>();
  for (const s of sheets) if (s.due_at) byDay.set(dayKey(s.due_at), [...(byDay.get(dayKey(s.due_at)) ?? []), s]);
  const move = (d: number) => setMonth(({ y, m }) => ({ y: m + d < 0 ? y - 1 : m + d > 11 ? y + 1 : y, m: (m + d + 12) % 12 }));
  const inMonth = sheets.filter((s) => s.due_at && new Date(s.due_at).getMonth() === month.m && new Date(s.due_at).getFullYear() === month.y).length;
  return (
    <div className="cal">
      <div className="hstack between cal-head">
        <button className="btn small ghost" onClick={() => move(-1)} aria-label="Vorheriger Monat">
          <IconBack />
        </button>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontWeight: 600 }}>
            {MONTHS[month.m]} {month.y}
          </div>
          <div className="tiny muted">{inMonth ? `${inMonth} ${inMonth === 1 ? "Abgabe" : "Abgaben"}` : "keine Abgaben"}</div>
        </div>
        <button className="btn small ghost" onClick={() => move(1)} aria-label="Nächster Monat">
          <IconChevron />
        </button>
      </div>
      <div className="cal-grid">
        {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((d) => (
          <div key={d} className="cal-wd">
            {d}
          </div>
        ))}
        {weeks.flat().map((d) => {
          const list = byDay.get(ymd(d)) ?? [];
          const other = d.getMonth() !== month.m;
          const isToday = ymd(d) === ymd(today);
          return (
            <div key={ymd(d)} className={`cal-day${other ? " other" : ""}${isToday ? " today" : ""}${d < today ? " past" : ""}`} onDoubleClick={() => onAdd(d)}>
              <div className="cal-date">{d.getDate()}</div>
              {list.map((s) => (
                <SheetChip key={s.id} s={s} onOpen={() => onOpen(s)} />
              ))}
            </div>
          );
        })}
      </div>
      <div className="cal-legend tiny muted">
        <span>
          <span className="cal-key" /> offen
        </span>
        <span>
          <span className="cal-key done" /> abgegeben oder bewertet
        </span>
        <span>
          <span className="cal-key late" /> zu spät
        </span>
        {month.y !== today.getFullYear() || month.m !== today.getMonth() ? (
          <button className="btn small ghost" style={{ marginLeft: "auto" }} onClick={() => setMonth({ y: today.getFullYear(), m: today.getMonth() })}>
            Heute
          </button>
        ) : null}
      </div>
    </div>
  );
}

function SheetRow({ s, onOpen }: { s: Sheet; onOpen: () => void }) {
  const late = overdue(s);
  return (
    <button className="row tap sheet-row" onClick={onOpen}>
      <span className="dot" style={{ background: s.subject?.color ?? "var(--text3)" }} />
      <div className="grow">
        <div className="title">
          {s.subject?.code ?? ""} {sheetLabel(s)}
        </div>
        <div className="meta">
          {s.due_at ? `Abgabe ${relDay(s.due_at)}${s.due_all_day ? "" : `, ${dueText(s).split(" ")[1]}`}` : "ohne Abgabe"}
          {late ? " · zu spät?" : ""}
        </div>
      </div>
      <span className={`chip sheet-status ${s.status}`}>{STATUS_LABEL[s.status]}</span>
      <span className="sheet-points">{pointsText(s)}</span>
    </button>
  );
}

/** Abgegeben, aber noch ohne Punkte: direkt eintragen */
function PointsEntry({ s }: { s: Sheet }) {
  const [v, setV] = useState("");
  const save = () => {
    const n = Number(v.replace(",", "."));
    if (!v.trim() || Number.isNaN(n)) return toast("Punkte bitte als Zahl.");
    void act(() => put(`/sheets/${s.id}`, { points: n, status: "graded" }), "Punkte eingetragen").then(() => setV(""));
  };
  return (
    <div className="row">
      <span className="dot" style={{ background: s.subject?.color ?? "var(--text3)" }} />
      <div className="grow">
        <div className="title">
          {s.subject?.code} {sheetLabel(s)}
        </div>
        <div className="meta">abgegeben {s.due_at ? relDay(s.due_at) : ""}</div>
      </div>
      <input className="input points-input" inputMode="decimal" value={v} placeholder="Punkte" aria-label={`Punkte für ${sheetLabel(s)}`} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      <span className="small muted">/ {s.max_points != null ? num(s.max_points) : "?"}</span>
      <button className="btn small" onClick={save} disabled={!v.trim()}>
        OK
      </button>
    </div>
  );
}

function NotionCard({ n }: { n: SheetsData["notion"] }) {
  const [busy, setBusy] = useState(false);
  if (!n.available) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    await act(fn, ok);
    setBusy(false);
  };
  if (!n.mapping)
    return (
      <div className="card">
        <div className="card-title">Notion</div>
        <div className="small">Hast du deine Blätter in Notion (z. B. Aufgaben mit Typ „Übungsblatt“, Erreicht und Maximal)? Dann holt Orbit sie von dort und schreibt Punkte zurück.</div>
        <button className="btn small mt" disabled={busy} onClick={() => void run(() => post("/sheets/notion/connect"), "Mit Notion verbunden")}>
          Mit Notion verbinden
        </button>
      </div>
    );
  const m = n.mapping;
  return (
    <div className="card">
      <div className="card-title">
        Notion
        <button className="btn small ghost" disabled={busy} onClick={() => void run(() => post("/sheets/notion/sync"), "Abgeglichen")}>
          <IconRefresh /> Abgleichen
        </button>
      </div>
      <div className="small">
        Blätter aus <b>{m.sourceName}</b> ({m.typeProp} = {m.typeValue})
        {m.goals ? (
          <>
            , Punkteziele aus <b>{m.goals.sourceName}</b>
          </>
        ) : (
          ", Punkteziele in Orbit"
        )}
        .
      </div>
      <div className="tiny muted" style={{ marginTop: 4 }}>
        Punkte: {m.points ?? "–"} · Maximal: {m.max ?? "–"} · Abgabe: {m.due ?? "–"} · Stand: {m.status ?? "–"}
        {n.lastSync ? ` · zuletzt ${relDay(n.lastSync.at)} ${new Date(n.lastSync.at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : ""}
      </div>
      <div className="hstack between mt">
        <div className="small">Neue Blätter auch in Notion anlegen</div>
        <Toggle checked={m.pushNew} onChange={(v) => void act(() => put("/sheets/notion", { pushNew: v }))} label="Neue Blätter auch in Notion anlegen" />
      </div>
      <button className="btn small ghost danger mt" onClick={() => confirm("Verbindung zu Notion trennen? Die Blätter bleiben in Orbit.") && void act(() => del("/sheets/notion"), "Getrennt")}>
        Trennen
      </button>
    </div>
  );
}

export function Sheets() {
  const { data, error, reload } = useApi<SheetsData>("/sheets");
  const [view, setView] = useState<"cal" | "list">("cal");
  const [edit, setEdit] = useState<{ sheet: Sheet | null; due?: Date; subject_id?: number } | null>(null);
  const [goal, setGoal] = useState<SheetSummary | null>(null);
  const [series, setSeries] = useState(false);
  const [filter, setFilter] = useState<number | null>(null);

  if (error && !data) return <><PageHead title="Übungsblätter" /><ErrorBox error={error} onRetry={reload} /></>;
  if (!data) return <><PageHead title="Übungsblätter" /><Spinner /></>;

  const now = new Date();
  const sheets = filter ? data.sheets.filter((s) => s.subject_id === filter) : data.sheets;
  const upcoming = sheets.filter((s) => s.due_at && s.points == null && ["open", "working"].includes(s.status) && new Date(s.due_at) >= addDays(startOfDay(now), -3)).slice(0, 6);
  const toGrade = sheets.filter((s) => s.status === "submitted" && s.points == null);
  const empty = data.sheets.length === 0;

  return (
    <>
      <PageHead title="Übungsblätter" sub={empty ? "Scheine, Punkte und Abgaben" : `${data.summary.filter((s) => s.state === "safe").length} von ${data.summary.length} Scheinen sicher`}>
        <button className="btn ghost small" onClick={() => setSeries(true)}>
          Mehrere
        </button>
        <button className="btn primary small" onClick={() => setEdit({ sheet: null })}>
          <IconPlus /> Blatt
        </button>
      </PageHead>

      {empty ? (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="card">
            <div className="card-title">So geht's</div>
            <div className="small" style={{ lineHeight: 1.5 }}>
              Leg deine Übungsblätter an, am schnellsten mit <b>Mehrere</b> (z. B. 12 Blätter, jeden Mittwoch um 12). Trag dann pro Fach ein, wie viele Punkte du für den Schein brauchst. Orbit
              rechnet aus, wie viel du auf den restlichen Blättern noch holen musst, und zeigt alle Abgaben im Kalender.
            </div>
            <div className="hstack mt">
              <button className="btn primary small" onClick={() => setSeries(true)}>
                Mehrere Blätter anlegen
              </button>
              <button className="btn small" onClick={() => setEdit({ sheet: null })}>
                Ein Blatt
              </button>
            </div>
          </div>
          <NotionCard n={data.notion} />
        </div>
      ) : (
        <>
          <div className="schein-grid">
            {data.summary.map((s) => (
              <SummaryCard key={s.subjectId} s={s} onGoal={() => setGoal(s)} />
            ))}
          </div>

          <div className="grid grid-2-wide mt" style={{ alignItems: "start" }}>
            <div className="card">
              <div className="card-title">
                Abgaben
                <Seg
                  value={view}
                  options={[
                    { value: "cal", label: "Kalender" },
                    { value: "list", label: "Liste" },
                  ]}
                  onChange={setView}
                />
              </div>
              {data.summary.length > 1 && (
                <div className="kind-pick" style={{ marginBottom: 10 }}>
                  <button className={`btn small${filter == null ? " primary" : ""}`} onClick={() => setFilter(null)}>
                    Alle
                  </button>
                  {data.summary.map((s) => (
                    <button key={s.subjectId} className={`btn small${filter === s.subjectId ? " primary" : ""}`} onClick={() => setFilter(filter === s.subjectId ? null : s.subjectId)}>
                      {s.code}
                    </button>
                  ))}
                </div>
              )}
              {view === "cal" ? (
                <Calendar sheets={sheets} onOpen={(s) => setEdit({ sheet: s })} onAdd={(d) => setEdit({ sheet: null, due: d, subject_id: filter ?? undefined })} />
              ) : (
                <div className="list sheet-list">
                  {sheets.length === 0 ? <Empty>Keine Blätter.</Empty> : sheets.map((s) => <SheetRow key={s.id} s={s} onOpen={() => setEdit({ sheet: s })} />)}
                </div>
              )}
            </div>

            <div className="stack" style={{ gap: 14 }}>
              {toGrade.length > 0 && (
                <div className="card flat">
                  <div className="card-title" style={{ padding: "16px 16px 0" }}>
                    Punkte eintragen
                  </div>
                  <div className="list">
                    {toGrade.map((s) => (
                      <PointsEntry key={s.id} s={s} />
                    ))}
                  </div>
                </div>
              )}
              <div className="card flat">
                <div className="card-title" style={{ padding: "16px 16px 0" }}>
                  Als Nächstes
                </div>
                {upcoming.length === 0 ? (
                  <div style={{ padding: "0 16px 16px" }}>
                    <Empty>Gerade nichts offen.</Empty>
                  </div>
                ) : (
                  <div className="list">
                    {upcoming.map((s) => (
                      <div key={s.id} className="row">
                        <span className="dot" style={{ background: s.subject?.color ?? "var(--text3)" }} />
                        <button className="row-text" onClick={() => setEdit({ sheet: s })}>
                          <div className="title">
                            {s.subject?.code} {sheetLabel(s)}
                          </div>
                          <div className="meta" style={overdue(s) ? { color: "var(--bad)" } : undefined}>
                            {overdue(s) ? "Abgabe war " : "Abgabe "}
                            {relDay(s.due_at!)}
                            {s.due_all_day ? "" : `, ${dueText(s).split(" ")[1]}`}
                            {s.status === "working" ? " · in Arbeit" : ""}
                          </div>
                        </button>
                        {s.status === "open" && (
                          <button className="btn small ghost" onClick={() => void act(() => put(`/sheets/${s.id}`, { status: "working" }), "In Arbeit")}>
                            Anfangen
                          </button>
                        )}
                        <button className="btn small" onClick={() => void act(() => put(`/sheets/${s.id}`, { status: "submitted" }), "Abgegeben")}>
                          Abgegeben
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <NotionCard n={data.notion} />
            </div>
          </div>
        </>
      )}

      {edit && <SheetEditor key={edit.sheet?.id ?? "neu"} sheet={edit.sheet} defaults={{ due: edit.due, subject_id: edit.subject_id }} onClose={() => setEdit(null)} />}
      {goal && <GoalSheet s={goal} onClose={() => setGoal(null)} />}
      {series && <SeriesSheet notion={Boolean(data.notion.mapping?.pushNew)} onClose={() => setSeries(false)} />}
    </>
  );
}
