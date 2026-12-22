// Übungsblätter: Schein pro Fach (wie viel fehlt noch, wie viel pro Blatt), Abgaben im Kalender oder als Liste,
// Punkte eintragen. Mit Notion verbunden kommen die Blätter aus der Datenbank und Änderungen gehen zurück.
import { useState } from "react";
import { act, del, post, put, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { navigate, useLocation } from "../lib/router";
import { addDays, fromLocalInput, relDay, shortDate, startOfDay, toLocalInput, ymd } from "../lib/format";
import {
  dayKey,
  dueText,
  KIND_LABEL,
  monthWeeks,
  MONTHS,
  num,
  overdue,
  pointsText,
  sheetLabel,
  sheetPassed,
  STATE_LABEL,
  STATUS_LABEL,
  type GoalKind,
  type NotionSource,
  type Sheet,
  type SheetKind,
  type SheetsData,
  type SheetsMappingView,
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

const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

function goalButtonText(s: SheetSummary) {
  if (s.mode === "sheets" && s.requiredSheets != null) return `${s.requiredSheets} Blätter`;
  if (s.mode === "pct" && s.targetPct != null) return `${num(s.targetPct)} %`;
  if (s.mode === "points" && s.target != null) return `${num(s.target)} P.`;
  return "festlegen";
}

function SummaryCard({ s, onGoal }: { s: SheetSummary; onGoal: () => void }) {
  const sheetsMode = s.mode === "sheets";
  const pct = sheetsMode ? (s.requiredSheets ? (s.passed ?? 0) / s.requiredSheets : 0) : s.target ? s.collected / s.target : 0;
  const text = (() => {
    if (s.state === "unknown")
      return sheetsMode ? "Trag ein, wie viele Blätter du bestehen musst." : "Leg ein Ziel fest, dann rechnet Orbit, wie viel pro Blatt noch nötig ist.";
    if (sheetsMode) {
      if (s.state === "safe") return "Genug Blätter bestanden. Alles Weitere ist Bonus.";
      if (s.state === "lost") return `Es fehlen ${plural(s.needed ?? 0, "bestandenes Blatt", "bestandene Blätter")}, so viele kommen nicht mehr.`;
      return `Noch ${s.needed} von ${plural(s.open, "offenem Blatt", "offenen Blättern")} bestehen, je ab ${num(s.passPct ?? 50)} %${s.perSheet != null ? ` (etwa ${num(s.perSheet)} Punkte)` : ""}.`;
    }
    if (s.state === "safe") return "Ziel erreicht. Alles Weitere ist Bonus.";
    if (s.state === "lost") return `Es fehlen ${num(s.needed ?? 0)} Punkte, mit den übrigen Blättern geht das nicht mehr.`;
    if (s.perSheet != null)
      return `Noch ${num(s.needed ?? 0)} Punkte in ${s.expectedEstimated ? "etwa " : ""}${plural(s.open, "Blatt", "Blättern")}, also etwa ${num(s.perSheet)} pro Blatt${s.perSheetPct != null ? ` (${Math.round(s.perSheetPct * 100)} %)` : ""}.${
        s.expectedEstimated && s.perSheetPct != null && s.perSheetPct > 1 ? " Das geht nur, wenn mehr Blätter kommen, als Orbit schätzt." : ""
      }`;
    return `Noch ${num(s.needed ?? 0)} Punkte.`;
  })();
  return (
    <div className="card schein">
      <div className="hstack between" style={{ flexWrap: "nowrap" }}>
        <SubjectChip code={s.code} color={s.color} />
        <StateChip s={s} />
      </div>
      <div className="schein-num">
        {sheetsMode ? (
          <>
            <b>{s.passed ?? 0}</b>
            <span className="muted">{s.requiredSheets != null ? ` / ${s.requiredSheets} bestanden` : " bestanden"}</span>
          </>
        ) : (
          <>
            <b>{num(s.collected)}</b>
            <span className="muted">{s.target != null ? ` / ${num(s.target)} Punkte` : " Punkte"}</span>
          </>
        )}
      </div>
      {(sheetsMode ? s.requiredSheets != null : s.target != null) && <Progress value={pct} color={s.color} />}
      <div className="small" style={{ marginTop: 8 }}>
        {text}
      </div>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        {[
          s.rate != null ? `bisher ${Math.round(s.rate * 100)} %` : null,
          `${s.graded} von ${s.expectedEstimated ? "etwa " : ""}${Math.max(s.sheets, s.expected ?? 0)} bewertet`,
          s.dropWorst > 0 ? `${s.dropped} von ${s.dropWorst} gestrichen` : null,
          s.bonus > 0 ? `+${num(s.bonus)} Bonus` : null,
          s.next ? `nächste Abgabe ${relDay(s.next.due_at)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
      {s.expectedEstimated && (
        <div className="tiny muted" style={{ marginTop: 4 }}>
          Geschätzt: etwa {s.expected} Blätter bis {shortDate(s.estimatedUntil!)}{" "}
          <button className="link-btn" style={{ color: "var(--text2)" }} onClick={onGoal}>
            Anpassen
          </button>
        </div>
      )}
      <button className="btn small ghost schein-goal" onClick={onGoal}>
        Ziel {goalButtonText(s)}
        {s.notionGoal && s.mode !== "sheets" ? " · Notion" : ""}
      </button>
    </div>
  );
}

const numIn = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : null);

/** Aufwand für den Lernplan: Stunden im Eingabefeld, Minuten auf dem Server */
const DEFAULT_SHEET_MINUTES = 180;
const hoursText = (min: number | null | undefined) => (min ? String(Math.round((min / 60) * 100) / 100).replace(".", ",") : "");
/** null = leer, undefined = ungültig */
function minutesFromHours(v: string): number | null | undefined {
  const h = numIn(v);
  if (h == null) return null;
  const m = Math.round(h * 60);
  return Number.isFinite(m) && m >= 15 && m <= 1200 ? m : undefined;
}
const EST_RANGE_TEXT = "Der Aufwand pro Blatt liegt zwischen einer Viertelstunde und 20 Stunden.";

function GoalSheet({ s, goalSource, minutes, onClose }: { s: SheetSummary; goalSource: string | null; minutes: number | null; onClose: () => void }) {
  const [mode, setMode] = useState<GoalKind>(s.mode ?? "points");
  const [points, setPoints] = useState(s.mode === "points" && s.target != null ? String(s.target) : "");
  const [pct, setPct] = useState(s.targetPct != null ? String(s.targetPct) : "50");
  const [required, setRequired] = useState(s.requiredSheets != null ? String(s.requiredSheets) : "");
  const [passPct, setPassPct] = useState(s.passPct != null ? String(s.passPct) : "50");
  const [expected, setExpected] = useState(s.expected != null ? String(s.expected) : "");
  const [drop, setDrop] = useState(s.dropWorst ? String(s.dropWorst) : "");
  const [hours, setHours] = useState(hoursText(minutes));
  const save = async (clear = false) => {
    const values = [points, pct, required, passPct, expected, drop, hours].filter((v) => v.trim());
    if (!clear && values.some((v) => Number.isNaN(Number(v.replace(",", "."))))) return toast("Bitte nur Zahlen eintragen.");
    const est = minutesFromHours(hours);
    if (!clear && est === undefined) return toast(EST_RANGE_TEXT);
    const body = clear
      ? { goal_kind: null, target_points: null, target_pct: null, required_sheets: null, pass_pct: null, drop_worst: null, expected_sheets: null }
      : {
          goal_kind: mode,
          expected_sheets: numIn(expected),
          ...(mode === "points" ? { target_points: numIn(points) } : {}),
          ...(mode === "pct" ? { target_pct: numIn(pct) } : {}),
          ...(mode === "sheets" ? { required_sheets: numIn(required), pass_pct: numIn(passPct) } : { drop_worst: numIn(drop) }),
        };
    const r = await act(async () => {
      // Aufwand pro Blatt gehört zum Lernplan, nicht zum Schein: nur ändern, wenn er sich geändert hat
      if (!clear && est !== undefined && est !== minutes) await put(`/sheets/minutes/${s.subjectId}`, { minutes: est });
      return put<{ notionError: string | null }>(`/sheets/goals/${s.subjectId}`, body);
    }, clear ? "Ziel entfernt" : "Ziel gespeichert");
    if (r && "notionError" in r && r.notionError) toast(`In Orbit gespeichert, Notion meldet: ${r.notionError}`);
    if (r) onClose();
  };
  const fromNotion = s.notionGoal && goalSource;
  return (
    <Modal open onClose={onClose} title={`Schein ${s.code}`}>
      <div className="stack" style={{ gap: 12 }}>
        <div>
          <div className="field-label small muted">Was brauchst du für den Schein?</div>
          <Seg
            value={mode}
            options={[
              { value: "points", label: "Punkte" },
              { value: "pct", label: "Prozent" },
              { value: "sheets", label: "Blätter bestehen" },
            ]}
            onChange={setMode}
          />
        </div>
        {mode === "points" && (
          <Field label="Punkteziel" hint={fromNotion ? `Kommt aus Notion (${goalSource}) und wird dort mitgeändert.` : "So viele Punkte brauchst du insgesamt."}>
            <input className="input" inputMode="decimal" value={points} placeholder="z. B. 120" onChange={(e) => setPoints(e.target.value)} />
          </Field>
        )}
        {mode === "pct" && (
          <Field label="Anteil aller Punkte in %" hint="Typisch: 50 % der Punkte aller Blätter.">
            <input className="input" inputMode="decimal" value={pct} onChange={(e) => setPct(e.target.value)} />
          </Field>
        )}
        {mode === "sheets" && (
          <div className="field-row">
            <Field label="Blätter bestehen">
              <input className="input" inputMode="numeric" value={required} placeholder="z. B. 8" onChange={(e) => setRequired(e.target.value)} />
            </Field>
            <Field label="Bestanden ab %">
              <input className="input" inputMode="decimal" value={passPct} onChange={(e) => setPassPct(e.target.value)} />
            </Field>
          </div>
        )}
        <div className="field-row">
          <Field label="Blätter im Semester" hint="Zählt auch Blätter, die noch nicht draußen sind.">
            <input className="input" inputMode="numeric" value={expected} placeholder={s.expected != null ? `${s.expected} (geschätzt)` : String(s.sheets)} onChange={(e) => setExpected(e.target.value)} />
          </Field>
          {mode !== "sheets" && (
            <Field label="Streichblätter" hint="Die schlechtesten zählen nicht.">
              <input className="input" inputMode="numeric" value={drop} placeholder="0" onChange={(e) => setDrop(e.target.value)} />
            </Field>
          )}
        </div>
        <Field label="Zeit pro Blatt in Stunden" hint={`Damit plant Orbit Lernblöcke vor jeder Abgabe. Leer: ${hoursText(DEFAULT_SHEET_MINUTES)} Stunden. Einzelne Blätter kannst du abweichend schätzen.`}>
          <input className="input" inputMode="decimal" value={hours} placeholder={hoursText(DEFAULT_SHEET_MINUTES)} onChange={(e) => setHours(e.target.value)} />
        </Field>
        {fromNotion && mode !== "points" && <div className="small muted">In Notion ({goalSource}) steht ein Punkteziel. Orbit rechnet hier mit deiner Wahl, Notion bleibt unverändert.</div>}
        <div className="small muted">Einzelne Blätter kannst du als Bonus oder „zählt nicht“ markieren: Blatt antippen.</div>
        <button className="btn primary block" onClick={() => void save()}>
          Speichern
        </button>
        {s.mode && (
          <button className="btn ghost block" onClick={() => void save(true)}>
            Ziel entfernen
          </button>
        )}
      </div>
    </Modal>
  );
}

const KINDS: SheetKind[] = ["normal", "bonus", "excluded"];

function SheetEditor({ sheet, defaults, subjectMinutes, onClose }: { sheet: Sheet | null; defaults?: { subject_id?: number; due?: Date }; subjectMinutes: Record<string, number>; onClose: () => void }) {
  const { subjects } = useStore();
  const [subjectId, setSubjectId] = useState<number | null>(sheet?.subject_id ?? defaults?.subject_id ?? subjects[0]?.id ?? null);
  const [number, setNumber] = useState(sheet?.number != null ? String(sheet.number) : "");
  const [title, setTitle] = useState(sheet?.title ?? "");
  const [allDay, setAllDay] = useState(Boolean(sheet?.due_all_day));
  const [due, setDue] = useState(sheet?.due_at ? toLocalInput(sheet.due_at) : defaults?.due ? `${ymd(defaults.due)}T12:00` : "");
  const [max, setMax] = useState(sheet?.max_points != null ? String(sheet.max_points) : "");
  const [points, setPoints] = useState(sheet?.points != null ? String(sheet.points) : "");
  const [status, setStatus] = useState<SheetStatus>(sheet?.status ?? "open");
  const [kind, setKind] = useState<SheetKind>(sheet?.kind ?? "normal");
  const [note, setNote] = useState(sheet?.note ?? "");
  const [hours, setHours] = useState(hoursText(sheet?.est_minutes));
  const save = async () => {
    if ([points, max, number].some((v) => v.trim() && Number.isNaN(numIn(v)))) return toast("Punkte und Nummer bitte als Zahl.");
    const est = minutesFromHours(hours);
    if (est === undefined || Number.isNaN(numIn(hours))) return toast(EST_RANGE_TEXT);
    const dueAt = !due ? null : allDay ? new Date(`${due.slice(0, 10)}T00:00`).toISOString() : fromLocalInput(due);
    const body = {
      subject_id: subjectId,
      number: numIn(number),
      title: title.trim() || null,
      due_at: dueAt,
      due_all_day: allDay,
      max_points: numIn(max),
      points: numIn(points),
      status: numIn(points) != null && (status === "open" || status === "working" || status === "submitted") ? "graded" : status,
      kind,
      note: note.trim() || null,
      est_minutes: est,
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
        <Field label="Titel">
          <input className="input" value={title} maxLength={120} placeholder={number.trim() ? `Blatt ${number.trim()}` : "z. B. Probeklausur"} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div>
          <div className="hstack between field-label small muted">
            <span>Abgabe</span>
            <label className="hstack small" style={{ gap: 6 }}>
              Ganztägig <Toggle checked={allDay} onChange={setAllDay} label="Ganztägig" />
            </label>
          </div>
          {allDay ? (
            <input className="input" type="date" value={due.slice(0, 10)} aria-label="Abgabetag" onChange={(e) => setDue(e.target.value ? `${e.target.value}T00:00` : "")} />
          ) : (
            <input className="input" type="datetime-local" value={due} aria-label="Abgabe" onChange={(e) => setDue(e.target.value)} />
          )}
        </div>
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
        <div>
          <div className="field-label small muted">Für den Schein</div>
          <div className="kind-pick">
            {KINDS.map((k) => (
              <button key={k} type="button" className={`btn small${kind === k ? " primary" : ""}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
                {KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <div className="tiny muted" style={{ marginTop: 4 }}>
            {kind === "bonus" ? "Punkte zählen obendrauf, das Blatt erhöht aber nicht das Ziel." : kind === "excluded" ? "Steht im Kalender, zählt aber nicht für den Schein (z. B. Probeklausur)." : "Zählt ganz normal für den Schein."}
          </div>
        </div>
        <Field label="Aufwand in Stunden" hint="Damit plant Orbit Lernblöcke vor der Abgabe. Sobald du das Blatt abgibst, verschwinden sie.">
          <input className="input" inputMode="decimal" value={hours} placeholder={hoursText((subjectId != null ? subjectMinutes[String(subjectId)] : undefined) ?? DEFAULT_SHEET_MINUTES)} onChange={(e) => setHours(e.target.value)} />
        </Field>
        <Field label="Notiz">
          <textarea className="input" rows={2} value={note} maxLength={500} placeholder="z. B. Aufgabe 3 mit Lena zusammen" onChange={(e) => setNote(e.target.value)} />
        </Field>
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
  const [allDay, setAllDay] = useState(false);
  const save = async () => {
    if (!subjectId || !fromLocalInput(first)) return toast("Fach und erste Abgabe fehlen.");
    const r = await act(
      () =>
        post<{ created: number; notionError: string | null }>("/sheets/series", {
          subject_id: subjectId,
          first_due: allDay ? new Date(`${first.slice(0, 10)}T00:00`).toISOString() : fromLocalInput(first),
          count: Number(count) || 1,
          interval_days: Number(every) || 7,
          max_points: max.trim() ? Number(max.replace(",", ".")) : null,
          start_number: Number(start) || 1,
          all_day: allDay,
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
        <div>
          <div className="hstack between field-label small muted">
            <span>Erste Abgabe</span>
            <label className="hstack small" style={{ gap: 6 }}>
              Ganztägig <Toggle checked={allDay} onChange={setAllDay} label="Ganztägig" />
            </label>
          </div>
          {allDay ? (
            <input className="input" type="date" value={first.slice(0, 10)} aria-label="Erster Abgabetag" onChange={(e) => e.target.value && setFirst(`${e.target.value}T12:00`)} />
          ) : (
            <input className="input" type="datetime-local" value={first} aria-label="Erste Abgabe" onChange={(e) => setFirst(e.target.value)} />
          )}
        </div>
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

function SheetChip({ s, passPct, onOpen }: { s: Sheet; passPct: number | null; onOpen: () => void }) {
  const done = s.points != null || s.status === "submitted" || s.status === "graded";
  const late = overdue(s);
  const passed = sheetPassed(s, passPct);
  const extra = s.kind !== "normal" ? ` · ${KIND_LABEL[s.kind]}` : "";
  return (
    <button
      className={`cal-sheet${done ? " done" : ""}${late ? " late" : ""}${s.status === "skipped" || s.kind === "excluded" ? " skipped" : ""}`}
      style={{ borderLeftColor: s.subject?.color ?? "var(--text3)" }}
      onClick={onOpen}
      title={`${s.subject?.code ?? ""} ${sheetLabel(s)} · ${STATUS_LABEL[s.status]} · ${pointsText(s)}${extra}`}
    >
      <span className="cal-sheet-code">{s.subject?.code ?? "?"}</span>
      <span className="cal-sheet-nr">
        {s.number ?? "•"}
        {s.kind === "bonus" ? "+" : ""}
      </span>
      {passed === false ? <span className="cal-sheet-mark fail">✗</span> : done && <span className="cal-sheet-mark">✓</span>}
      {late && <span className="cal-sheet-mark">!</span>}
    </button>
  );
}

function Calendar({ sheets, passPct, onOpen, onAdd }: { sheets: Sheet[]; passPct: Map<number, number>; onOpen: (s: Sheet) => void; onAdd: (d: Date) => void }) {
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
                <SheetChip key={s.id} s={s} passPct={s.subject_id ? (passPct.get(s.subject_id) ?? null) : null} onOpen={() => onOpen(s)} />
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

function SheetRow({ s, passPct, onOpen }: { s: Sheet; passPct: number | null; onOpen: () => void }) {
  const late = overdue(s);
  const passed = sheetPassed(s, passPct);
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
          {s.kind !== "normal" ? ` · ${KIND_LABEL[s.kind]}` : ""}
          {passed != null ? (passed ? " · bestanden" : " · nicht bestanden") : ""}
          {s.note ? ` · ${s.note}` : ""}
        </div>
      </div>
      <span className={`chip sheet-status ${s.status}`}>{STATUS_LABEL[s.status]}</span>
      <span className="sheet-points">{pointsText(s)}</span>
    </button>
  );
}

/** Maximalpunkte des letzten Blatts im selben Fach, als Vorschlag */
function lastMax(all: Sheet[], s: Sheet): number | null {
  const prev = all.filter((x) => x.subject_id === s.subject_id && x.id !== s.id && x.max_points != null).sort((a, b) => (b.due_at ?? "").localeCompare(a.due_at ?? ""));
  return prev[0]?.max_points ?? null;
}

/** Abgegeben, aber noch ohne Punkte: direkt eintragen. Fehlen die Maximalpunkte (in Notion oft erst nach der Korrektur), gleich mit eintragen. */
function PointsEntry({ s, maxHint }: { s: Sheet; maxHint: number | null }) {
  const [v, setV] = useState("");
  const [mx, setMx] = useState("");
  const needMax = s.max_points == null && s.kind !== "bonus";
  const save = () => {
    const n = Number(v.replace(",", "."));
    if (!v.trim() || Number.isNaN(n)) return toast("Punkte bitte als Zahl.");
    const body: Record<string, unknown> = { points: n, status: "graded" };
    if (needMax && mx.trim()) {
      const m = Number(mx.replace(",", "."));
      if (Number.isNaN(m) || m <= 0) return toast("Maximalpunkte bitte als Zahl.");
      if (n > m) return toast("Mehr Punkte als möglich? Prüf die Zahlen nochmal.");
      body.max_points = m;
    }
    void act(() => put(`/sheets/${s.id}`, body), "Punkte eingetragen").then(() => {
      setV("");
      setMx("");
    });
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
      <input className="input points-input" inputMode="decimal" value={v} placeholder={needMax ? "Pkt." : "Punkte"} aria-label={`Punkte für ${sheetLabel(s)}`} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      <span className="small muted">/</span>
      {needMax ? (
        <input
          className="input points-input max"
          inputMode="decimal"
          value={mx}
          placeholder={maxHint != null ? num(maxHint) : "Max"}
          aria-label={`Maximalpunkte für ${sheetLabel(s)}`}
          title="Maximalpunkte des Blatts"
          onChange={(e) => setMx(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && save()}
        />
      ) : (
        <span className="small muted">{s.max_points != null ? num(s.max_points) : "Bonus"}</span>
      )}
      <button className="btn small" onClick={save} disabled={!v.trim()}>
        OK
      </button>
    </div>
  );
}

type MapForm = {
  sourceId: string;
  typeProp: string;
  typeValue: string;
  subject: string;
  due: string;
  points: string;
  max: string;
  status: string;
  statusOptions: Partial<Record<SheetStatus, string>>;
  relation: string;
  goalsSource: string;
  goalsTarget: string;
  goalsKind: "points" | "pct";
};

const NUMBERISH = ["number", "formula", "rollup"];

function guessForm(src: NotionSource, base?: Partial<MapForm>): MapForm {
  const props = src.properties;
  const find = (types: string[], re?: RegExp, not?: string) => props.find((p) => types.includes(p.type) && p.name !== not && (!re || re.test(p.name)))?.name ?? "";
  const typeProp = find(["select", "multi_select", "status"], /typ|type|art|kategorie/i) || find(["select", "multi_select", "status"]);
  const typeOpts = props.find((p) => p.name === typeProp)?.options ?? [];
  const max = find(["number"], /maximal|^max|möglich|gesamt|total/i);
  return {
    sourceId: src.id,
    typeProp,
    typeValue: typeOpts.find((o) => /übungsblatt|blatt|übung/i.test(o)) ?? typeOpts[0] ?? "",
    subject: find(["select", "multi_select", "rich_text"], /modul|fach|kurs|vorlesung|subject/i, typeProp),
    due: find(["date"], /deadline|abgabe|fällig|due/i) || find(["date"]),
    points: find(["number"], /erreicht|punkte|points|score/i, max),
    max,
    status: find(["status"]) || find(["select"], /status|stand/i, typeProp),
    statusOptions: {},
    relation: find(["relation"], /schein|zulassung|bonus|fortschritt/i),
    goalsSource: "",
    goalsTarget: "",
    goalsKind: "points",
    ...base,
  };
}

function PropSelect({ label, value, onChange, props, types, none = "– nicht nutzen –", hint }: { label: string; value: string; onChange: (v: string) => void; props: NotionSource["properties"]; types: string[]; none?: string; hint?: string }) {
  const list = props.filter((p) => types.includes(p.type));
  return (
    <Field label={label} hint={hint}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{none}</option>
        {list.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

/** Notion-Zuordnung von Hand: welche Datenbank, welche Felder, woher das Punkteziel kommt */
function MappingSheet({ current, onClose }: { current: SheetsMappingView | null; onClose: () => void }) {
  const { data: sources, error, reload } = useApi<NotionSource[]>("/sheets/notion/sources");
  const [form, setForm] = useState<MapForm | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<MapForm>) => setForm((f) => (f ? { ...f, ...patch } : f));

  if (sources && !form) {
    const src = sources.find((s) => s.id === current?.sourceId) ?? sources.find((s) => s.properties.some((p) => (p.options ?? []).some((o) => /übungsblatt/i.test(o)))) ?? sources[0];
    if (src) {
      const base: Partial<MapForm> | undefined = current
        ? {
            typeProp: current.typeProp,
            typeValue: current.typeValue,
            subject: current.subject ?? "",
            due: current.due ?? "",
            points: current.points ?? "",
            max: current.max ?? "",
            status: current.status ?? "",
            statusOptions: current.statusOptions,
            relation: current.relation ?? "",
            goalsSource: current.goals?.sourceId ?? (current.goalsOff ? "" : "auto"),
            goalsTarget: current.goals?.target ?? "",
            goalsKind: current.goals?.kind ?? "points",
          }
        : { goalsSource: "auto" };
      setForm(guessForm(src, src.id === current?.sourceId ? base : { goalsSource: "auto" }));
    }
  }

  const src = sources?.find((s) => s.id === form?.sourceId);
  const goalsSrc = sources?.find((s) => s.id === form?.goalsSource);
  const statusOpts = src?.properties.find((p) => p.name === form?.status)?.options ?? [];
  const typeOpts = src?.properties.find((p) => p.name === form?.typeProp)?.options ?? [];

  const save = async () => {
    if (!form || !src) return;
    if (!form.typeProp || !form.typeValue) return toast("Wähle, woran Orbit Übungsblätter erkennt.");
    setBusy(true);
    const nil = (v: string) => v || null;
    const r = await act(
      () =>
        put("/sheets/notion/mapping", {
          sourceId: form.sourceId,
          typeProp: form.typeProp,
          typeValue: form.typeValue,
          subject: nil(form.subject),
          due: nil(form.due),
          points: nil(form.points),
          max: nil(form.max),
          status: nil(form.status),
          statusOptions: form.status ? Object.fromEntries(STATUSES.map((k) => [k, form.statusOptions[k] ?? null])) : undefined,
          relation: nil(form.relation),
          ...(form.goalsSource === "auto" ? {} : { goals: form.goalsSource ? { sourceId: form.goalsSource, target: nil(form.goalsTarget), kind: form.goalsKind } : null }),
        }),
      "Notion-Zuordnung gespeichert",
    );
    setBusy(false);
    if (r) onClose();
  };

  return (
    <Modal open onClose={onClose} title="Notion-Felder zuordnen">
      {error && !sources ? (
        <ErrorBox error={error} onRetry={reload} />
      ) : !sources || !form ? (
        sources && sources.length === 0 ? (
          <Empty>Orbit sieht in Notion keine Datenbank. Gib sie in Notion frei: Datenbank öffnen › ••• › Verbindungen › Orbit.</Empty>
        ) : (
          <Spinner />
        )
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <Field label="Datenbank mit den Blättern">
            <select className="input" value={form.sourceId} onChange={(e) => setForm(guessForm(sources.find((s) => s.id === e.target.value)!, { goalsSource: form.goalsSource }))}>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
          </Field>
          {src && (
            <>
              <div className="field-row">
                <PropSelect label="Blätter erkennen an" value={form.typeProp} onChange={(v) => set({ typeProp: v, typeValue: src.properties.find((p) => p.name === v)?.options?.[0] ?? "" })} props={src.properties} types={["select", "multi_select", "status"]} none="– wählen –" />
                <Field label="mit dem Wert">
                  <select className="input" value={form.typeValue} onChange={(e) => set({ typeValue: e.target.value })}>
                    {typeOpts.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="field-row">
                <PropSelect label="Fach" value={form.subject} onChange={(v) => set({ subject: v })} props={src.properties} types={["select", "multi_select", "rich_text"]} none="– aus dem Titel –" />
                <PropSelect label="Abgabe" value={form.due} onChange={(v) => set({ due: v })} props={src.properties} types={["date"]} />
              </div>
              <div className="field-row">
                <PropSelect label="Erreichte Punkte" value={form.points} onChange={(v) => set({ points: v })} props={src.properties} types={["number"]} />
                <PropSelect label="Maximale Punkte" value={form.max} onChange={(v) => set({ max: v })} props={src.properties} types={["number"]} />
              </div>
              <PropSelect label="Stand" value={form.status} onChange={(v) => set({ status: v, statusOptions: {} })} props={src.properties} types={["status", "select"]} />
              {form.status && statusOpts.length > 0 && (
                <details className="map-details">
                  <summary className="small">Welcher Wert in Notion für welchen Stand?</summary>
                  <div className="map-status">
                    {STATUSES.map((k) => (
                      <label key={k} className="hstack between small">
                        <span>{STATUS_LABEL[k]}</span>
                        <select className="input" value={form.statusOptions[k] ?? ""} onChange={(e) => set({ statusOptions: { ...form.statusOptions, [k]: e.target.value || undefined } })}>
                          <option value="">automatisch</option>
                          {statusOpts.map((o) => (
                            <option key={o} value={o}>
                              {o}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                </details>
              )}
              <div className="divider" />
              <div className="small" style={{ fontWeight: 600 }}>
                Punkteziel
              </div>
              <Field label="Woher kommt das Ziel?">
                <select className="input" value={form.goalsSource} onChange={(e) => {
                  const g = sources.find((s) => s.id === e.target.value);
                  set({ goalsSource: e.target.value, goalsTarget: g?.properties.find((p) => NUMBERISH.includes(p.type) && /ziel|nötig|benötigt|mindest/i.test(p.name))?.name ?? g?.properties.find((p) => NUMBERISH.includes(p.type))?.name ?? "" });
                }}>
                  <option value="auto">Automatisch über die Verknüpfung</option>
                  <option value="">In Orbit eintragen</option>
                  {sources
                    .filter((s) => s.id !== form.sourceId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        Notion: {s.title}
                      </option>
                    ))}
                </select>
              </Field>
              {form.goalsSource === "auto" && (
                <PropSelect label="Verknüpfung zum Schein" value={form.relation} onChange={(v) => set({ relation: v })} props={src.properties} types={["relation"]} hint="Orbit folgt dieser Verknüpfung und liest dort das Punkteziel." />
              )}
              {goalsSrc && (
                <>
                  <div className="field-row">
                    <PropSelect label="Zahl in dieser Datenbank" value={form.goalsTarget} onChange={(v) => set({ goalsTarget: v })} props={goalsSrc.properties} types={NUMBERISH} none="– wählen –" />
                    <Field label="Die Zahl ist">
                      <select className="input" value={form.goalsKind} onChange={(e) => set({ goalsKind: e.target.value as "points" | "pct" })}>
                        <option value="points">Punkte</option>
                        <option value="pct">Prozent</option>
                      </select>
                    </Field>
                  </div>
                  <PropSelect label="Verknüpfung zum Schein" value={form.relation} onChange={(v) => set({ relation: v })} props={src.properties} types={["relation"]} none="– Fach am Namen erkennen –" />
                </>
              )}
              <div className="tiny muted">Fehlt eine Datenbank? In Notion öffnen › ••• › Verbindungen › Orbit hinzufügen, dann hier neu laden.</div>
            </>
          )}
          <div className="hstack">
            <button className="btn ghost small" onClick={() => void reload()}>
              <IconRefresh /> Neu laden
            </button>
            <button className="btn primary grow" disabled={busy || !src} onClick={() => void save()}>
              Speichern und abgleichen
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function NotionCard({ n }: { n: SheetsData["notion"] }) {
  const [busy, setBusy] = useState(false);
  const [mapping, setMapping] = useState(false);
  if (!n.available) return null;
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    await act(fn, ok);
    setBusy(false);
  };
  const sheet = mapping && <MappingSheet current={n.mapping} onClose={() => setMapping(false)} />;
  if (!n.mapping)
    return (
      <div className="card">
        <div className="card-title">Notion</div>
        <div className="small">Hast du deine Blätter in Notion (z. B. Aufgaben mit Typ „Übungsblatt“, Erreicht und Maximal)? Dann holt Orbit sie von dort, liest das Punkteziel und schreibt Punkte zurück.</div>
        <div className="hstack mt">
          <button className="btn small primary" disabled={busy} onClick={() => void run(() => post("/sheets/notion/connect"), "Mit Notion verbunden")}>
            Automatisch verbinden
          </button>
          <button className="btn small" onClick={() => setMapping(true)}>
            Selbst auswählen
          </button>
        </div>
        {sheet}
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
        Blätter aus <b>{m.sourceName}</b> ({m.typeProp} = {m.typeValue}).
      </div>
      <div className="small" style={{ marginTop: 6 }}>
        {m.goals ? (
          <>
            ✓ Punkteziele aus <b>{m.goals.sourceName}</b>
            {m.goals.target ? ` (${m.goals.target}${m.goals.kind === "pct" ? ", Prozent" : ""})` : ", ohne Zahlenfeld"}
          </>
        ) : m.goalsOff || !m.relation ? (
          "Punkteziele trägst du in Orbit ein."
        ) : (
          "Punkteziele: noch keine Schein-Datenbank."
        )}
      </div>
      {n.goalsError && !m.goalsOff && (
        <div className="small status-warn" style={{ marginTop: 6 }}>
          {n.goalsError.message}
        </div>
      )}
      <div className="tiny muted" style={{ marginTop: 4 }}>
        Fach: {m.subject ?? "aus dem Titel"} · Punkte: {m.points ?? "–"} · Maximal: {m.max ?? "–"} · Abgabe: {m.due ?? "–"} · Stand: {m.status ?? "–"}
        {n.lastSync ? ` · zuletzt ${relDay(n.lastSync.at)} ${new Date(n.lastSync.at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : ""}
      </div>
      <div className="hstack between mt">
        <div className="small">Neue Blätter auch in Notion anlegen</div>
        <Toggle checked={m.pushNew} onChange={(v) => void act(() => put("/sheets/notion", { pushNew: v }))} label="Neue Blätter auch in Notion anlegen" />
      </div>
      <div className="hstack mt">
        <button className="btn small" onClick={() => setMapping(true)}>
          Felder und Ziel ändern
        </button>
        <button className="btn small ghost danger" onClick={() => confirm("Verbindung zu Notion trennen? Die Blätter bleiben in Orbit.") && void act(() => del("/sheets/notion"), "Getrennt")}>
          Trennen
        </button>
      </div>
      {sheet}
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
  // Verweis aus dem Lernplan: /blaetter?blatt=12 öffnet das Blatt
  const { query } = useLocation();
  const wanted = Number(query.get("blatt")) || null;
  const [seen, setSeen] = useState<number | null>(null);
  const linked = wanted && seen !== wanted ? (data?.sheets.find((x) => x.id === wanted) ?? null) : null;

  if (error && !data) return <><PageHead title="Übungsblätter" /><ErrorBox error={error} onRetry={reload} /></>;
  if (!data) return <><PageHead title="Übungsblätter" /><Spinner /></>;

  const now = new Date();
  const sheets = filter ? data.sheets.filter((s) => s.subject_id === filter) : data.sheets;
  const upcoming = sheets.filter((s) => s.due_at && s.points == null && ["open", "working"].includes(s.status) && new Date(s.due_at) >= addDays(startOfDay(now), -3)).slice(0, 6);
  const toGrade = sheets.filter((s) => s.status === "submitted" && s.points == null);
  const empty = data.sheets.length === 0;
  const passPct = new Map(data.summary.filter((x) => x.mode === "sheets" && x.passPct != null).map((x) => [x.subjectId, x.passPct!]));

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
                <Calendar sheets={sheets} passPct={passPct} onOpen={(s) => setEdit({ sheet: s })} onAdd={(d) => setEdit({ sheet: null, due: d, subject_id: filter ?? undefined })} />
              ) : (
                <div className="list sheet-list">
                  {sheets.length === 0 ? <Empty>Keine Blätter.</Empty> : sheets.map((s) => <SheetRow key={s.id} s={s} passPct={s.subject_id ? (passPct.get(s.subject_id) ?? null) : null} onOpen={() => setEdit({ sheet: s })} />)}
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
                      <PointsEntry key={s.id} s={s} maxHint={lastMax(sheets, s)} />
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

      {(edit || linked) && (
        <SheetEditor
          key={edit?.sheet?.id ?? linked?.id ?? "neu"}
          sheet={edit ? edit.sheet : linked}
          defaults={{ due: edit?.due, subject_id: edit?.subject_id }}
          subjectMinutes={data.sheetMinutes ?? {}}
          onClose={() => {
            setEdit(null);
            if (linked) {
              setSeen(linked.id);
              navigate("/blaetter", { replace: true });
            }
          }}
        />
      )}
      {goal && <GoalSheet s={goal} goalSource={data.notion.mapping?.goals?.sourceName ?? null} minutes={data.sheetMinutes?.[String(goal.subjectId)] ?? null} onClose={() => setGoal(null)} />}
      {series && <SeriesSheet notion={Boolean(data.notion.mapping?.pushNew)} onClose={() => setSeries(false)} />}
    </>
  );
}
