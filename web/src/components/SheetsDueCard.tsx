// Heute: Übungsblätter, die in den nächsten zwei Tagen fällig sind. Ohne Blätter unsichtbar.
import { act, put } from "../lib/api";
import { Link } from "../lib/router";
import { useApi } from "../lib/useApi";
import { addDays, relDay, startOfDay } from "../lib/format";
import { dueText, overdue, sheetLabel, type SheetsData } from "../lib/sheets";

export function SheetsDueCard() {
  const data = useApi<SheetsData>("/sheets").data;
  if (!data) return null;
  const until = addDays(startOfDay(new Date()), 3);
  const due = data.sheets.filter((s) => s.due_at && s.points == null && ["open", "working"].includes(s.status) && new Date(s.due_at) < until && (new Date(s.due_at) >= startOfDay(new Date()) || (overdue(s) && new Date(s.due_at) >= addDays(startOfDay(new Date()), -7))));
  if (!due.length) return null;
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "16px 16px 0" }}>
        Übungsblätter
        <Link to="/blaetter" className="small muted">
          Alle
        </Link>
      </div>
      <div className="list">
        {due.map((s) => (
          <div key={s.id} className="row">
            <span className="dot" style={{ background: s.subject?.color ?? "var(--text3)" }} />
            <div className="grow">
              <div className="title">
                {s.subject?.code} {sheetLabel(s)}
              </div>
              <div className="meta" style={overdue(s) ? { color: "var(--bad)" } : undefined}>
                {overdue(s) ? "Abgabe war " : "Abgabe "}
                {relDay(s.due_at!)}
                {s.due_all_day ? "" : `, ${dueText(s).split(" ")[1]}`}
                {s.status === "working" ? " · in Arbeit" : ""}
              </div>
            </div>
            <button className="btn small" onClick={() => void act(() => put(`/sheets/${s.id}`, { status: "submitted" }), "Abgegeben")}>
              Abgegeben
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
