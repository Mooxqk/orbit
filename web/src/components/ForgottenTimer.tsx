import { useStore } from "../lib/store";
import { useNow } from "../lib/useApi";
import { hm, longDur, relDay } from "../lib/format";
import { LONG_TIMER_MINUTES } from "../lib/longTimer";

/** Ein Timer läuft seit über 4 Stunden: groß auf Heute fragen, statt nur oben in der Leiste. */
export function ForgottenTimerCard() {
  const { running, stopTimer, subject } = useStore();
  const now = useNow(60_000);
  if (!running) return null;
  const min = (now.getTime() - new Date(running.start_at).getTime()) / 60_000;
  if (min < LONG_TIMER_MINUTES) return null;
  const start = new Date(running.start_at);
  const day = relDay(start);
  return (
    <div className="card warn-card">
      <div style={{ fontWeight: 700, fontSize: 17 }}>Timer vergessen?</div>
      <p className="small" style={{ margin: "6px 0 0" }}>
        {subject(running.subject_id)?.code ?? "Ohne Fach"} · {running.activity} läuft seit {day === "heute" ? "" : `${day} `}
        {hm(start)} Uhr, also {longDur(min)}. In der Statistik zählt er bis zum Stoppen höchstens 4 Stunden.
      </p>
      <button className="btn primary mt" onClick={() => void stopTimer()}>
        Stoppen und Ende eintragen
      </button>
    </div>
  );
}
