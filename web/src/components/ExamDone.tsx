import { useState } from "react";
import type { Briefing } from "../lib/types";
import { act, del, post } from "../lib/api";
import { Link } from "../lib/router";
import { daysLeftText } from "../lib/format";
import { themed } from "../lib/palette";
import { IconTrash, IconX } from "./Icons";

const KEY = "orbit.examDone.dismissed";

function readDismissed(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Die ersten Tage nach der letzten Klausur eines Fachs: sagen, was sich ändert,
 * und die liegen gebliebenen Aufgaben des Fachs zum Abhaken oder Löschen anbieten.
 */
export function ExamDoneCard({ b }: { b: Briefing }) {
  const [dismissed, setDismissed] = useState(readDismissed);
  const list = (b.examsDone ?? []).filter((e) => !dismissed.includes(e.id));
  if (list.length === 0) return null;
  const next = b.exams[0];
  const hide = (id: number) => {
    const v = [...dismissed, id].slice(-20);
    localStorage.setItem(KEY, JSON.stringify(v));
    setDismissed(v);
  };
  return (
    <>
      {list.map((e) => (
        <div key={e.id} className="card flat" style={{ borderLeft: `4px solid ${themed(e.color)}` }}>
          <div className="hstack between" style={{ flexWrap: "nowrap", padding: "14px 12px 0 16px", alignItems: "flex-start" }}>
            <div style={{ fontWeight: 700, fontSize: 17 }}>{e.code} ist geschrieben</div>
            <button className="icon-btn" aria-label="Ausblenden" onClick={() => hide(e.id)}>
              <IconX />
            </button>
          </div>
          <div className="small muted" style={{ padding: "4px 16px 12px" }}>
            Orbit plant {e.code} nicht mehr ein, die Karteikarten ruhen und das Wochenziel zählt nicht mehr.
            {next ? ` Die Zeit geht jetzt an ${next.code}, die Klausur ist ${daysLeftText(next.daysLeft)}.` : ""}
          </div>
          {e.openTasks.length > 0 && (
            <>
              <div className="small" style={{ fontWeight: 600, padding: "0 16px 2px" }}>
                Noch offen für {e.code}
              </div>
              <div className="list">
                {e.openTasks.map((t) => (
                  <div key={t.id} className="row">
                    <button className="check" aria-label={`Erledigt: ${t.title}`} onClick={() => void act(() => post(`/tasks/${t.id}/complete`), "Erledigt")} />
                    <div className="grow">
                      <div className="title">{t.title}</div>
                    </div>
                    <button className="icon-btn" aria-label={`${t.title} löschen`} onClick={() => void act(() => del(`/tasks/${t.id}`), "Aufgabe gelöscht")}>
                      <IconTrash />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
          {e.subjectId != null && (
            <div style={{ padding: "8px 16px 0" }}>
              <Link to={`/mehr/studium?fach=${e.subjectId}`} className="btn small">
                Note eintragen, wenn sie da ist
              </Link>
            </div>
          )}
          <div className="tiny muted" style={{ padding: "8px 16px 14px" }}>
            Nachklausur? Unter <Link to="/mehr/faecher" style={{ textDecoration: "underline" }}>Fächer und Klausuren</Link> den neuen Termin eintragen, dann ist {e.code} wieder
            im Plan.
          </div>
        </div>
      ))}
    </>
  );
}
