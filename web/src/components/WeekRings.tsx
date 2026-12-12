// „Diese Woche“: ein Ring pro Fach, wie viele der geplanten Blöcke schon erledigt sind.
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";

interface WeekSubject {
  subjectId: number;
  code: string;
  color: string;
  done: number;
  total: number;
  minutesDone: number;
}

function Ring({ s }: { s: WeekSubject }) {
  const r = 20;
  const c = 2 * Math.PI * r;
  const frac = s.total ? Math.min(1, s.done / s.total) : 0;
  const full = frac >= 1;
  const n = (x: number) => String(x).replace(".", ",");
  return (
    <div className="week-ring" title={`${s.code}: ${n(s.done)} von ${s.total} Blöcken`}>
      <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden>
        <circle cx="26" cy="26" r={r} fill="none" stroke="var(--card2)" strokeWidth="6" />
        {frac > 0 && <circle
          cx="26"
          cy="26"
          r={r}
          fill="none"
          stroke={s.color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${c * frac} ${c}`}
          transform="rotate(-90 26 26)"
        />}
        {full && <path d="M19 26.5l5 5 9-10" fill="none" stroke="var(--text)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
      <div className="small" style={{ fontWeight: 600 }}>
        {s.code}
      </div>
      <div className="tiny muted">
        {n(s.done)}/{s.total}
      </div>
    </div>
  );
}

export function WeekRings() {
  const { data } = useApi<{ subjects: WeekSubject[]; total: number; done: number }>("/plan/week");
  if (!data || data.total === 0) return null;
  const left = data.total - data.done;
  return (
    <Link to="/lernen/plan" className="card" style={{ display: "block" }}>
      <div className="card-title">
        Diese Woche
        <span className="small muted">{left <= 0 ? "alles geschafft" : `${String(data.done).replace(".", ",")} von ${data.total} Blöcken`}</span>
      </div>
      <div className="week-rings" role="list" aria-label="Erledigte Lernblöcke pro Fach diese Woche">
        {data.subjects.map((s) => (
          <div role="listitem" key={s.subjectId} aria-label={`${s.code}: ${String(s.done).replace(".", ",")} von ${s.total} Blöcken erledigt`}>
            <Ring s={s} />
          </div>
        ))}
      </div>
    </Link>
  );
}
