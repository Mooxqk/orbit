import { useEffect, useState } from "react";
import { act, put, QUEUED } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Spinner } from "./ui";

type Range = { from: string; to: string; label?: string };
interface LectureData {
  calendars: string[] | null;
  free: Range[];
  calendarList: { id: string; name: string; lecture: boolean }[];
}

/** Vorlesungsfreie Zeiträume und welche Kalender Uni-Termine enthalten. */
export function LectureFreeCard() {
  const { data, reload } = useApi<LectureData>("/lectures");
  const [free, setFree] = useState<Range[]>([]);
  const [cals, setCals] = useState<string[] | null>(null);
  useEffect(() => {
    if (!data) return;
    setFree(data.free);
    setCals(data.calendars ?? data.calendarList.filter((c) => c.lecture).map((c) => c.id));
  }, [data]);
  if (!data) return <div className="card"><Spinner /></div>;
  const save = async () => {
    const r = await act(
      () => put("/lectures", { free: free.filter((x) => x.from && x.to), calendars: cals }),
      "Gespeichert. Tippe im Lernplan auf „Neu planen“, damit die freie Zeit genutzt wird.",
    );
    if (r && (r as unknown) !== QUEUED) reload();
  };
  const set = (i: number, patch: Partial<Range>) => setFree(free.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="card">
      <div className="card-title">Vorlesungsfrei</div>
      <p className="small muted" style={{ margin: "0 0 12px" }}>
        Wiederkehrende Vorlesungen stehen im Kalender oft auch in den Ferien. In diesen Zeiträumen ignoriert Orbit Termine aus deinen Uni-Kalendern: Der Lernplan nutzt die Zeit, und das Briefing zeigt sie nicht.
      </p>
      <div className="stack" style={{ gap: 8 }}>
        {free.map((r, i) => (
          <div key={i} className="stack" style={{ gap: 6 }}>
            <input className="input" placeholder="Name, z. B. Weihnachtsferien" aria-label="Name" value={r.label ?? ""} onChange={(e) => set(i, { label: e.target.value })} maxLength={40} />
            <div className="hstack" style={{ flexWrap: "nowrap" }}>
              <input className="input" type="date" aria-label="Von" value={r.from} onChange={(e) => set(i, { from: e.target.value })} />
              <input className="input" type="date" aria-label="Bis" value={r.to} onChange={(e) => set(i, { to: e.target.value })} />
              <button className="btn ghost small" aria-label="Zeitraum entfernen" onClick={() => setFree(free.filter((_, j) => j !== i))}>
                ✕
              </button>
            </div>
          </div>
        ))}
        <div className="hstack">
          <button className="btn ghost small" onClick={() => setFree([...free, { from: "", to: "" }])}>
            + Zeitraum
          </button>
          {!free.some((r) => r.from === "2026-12-22") && (
            <button className="btn ghost small" onClick={() => setFree([...free, { from: "2026-12-22", to: "2027-01-10", label: "Weihnachtsferien" }])}>
              + Weihnachtsferien 22.12.–10.01.
            </button>
          )}
        </div>
      </div>
      {data.calendarList.length > 0 && (
        <div className="mt">
          <div className="small muted">Uni-Kalender (deren Termine in diesen Zeiträumen nicht zählen)</div>
          <div className="stack" style={{ gap: 6, marginTop: 6 }}>
            {data.calendarList.map((c) => (
              <label key={c.id} className="hstack" style={{ flexWrap: "nowrap", gap: 8 }}>
                <input
                  type="checkbox"
                  checked={(cals ?? []).includes(c.id)}
                  onChange={(e) => setCals(e.target.checked ? [...(cals ?? []), c.id] : (cals ?? []).filter((x) => x !== c.id))}
                />
                <span>{c.name}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      <button className="btn primary block mt" onClick={() => void save()}>
        Speichern
      </button>
    </div>
  );
}
