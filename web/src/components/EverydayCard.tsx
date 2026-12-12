// „Heute“: Gewohnheiten zum Abhaken und die nächsten Countdowns. Erscheint erst, wenn es etwas davon gibt.
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";
import { countdownText, habitStatus, toggleHabit, type Countdown, type Habit } from "../lib/everyday";
import { IconCheck } from "./Icons";

export function EverydayCard() {
  const habits = useApi<Habit[]>("/habits").data ?? [];
  const countdowns = (useApi<Countdown[]>("/countdowns").data ?? []).slice(0, 3);
  if (!habits.length && !countdowns.length) return null;
  const open = habits.filter((h) => !h.doneToday && (h.perWeek >= 7 || h.weekCount < h.perWeek)).length;
  return (
    <div className="card">
      <div className="card-title">
        Alltag
        <Link to="/alltag" className="small muted">
          {habits.length ? (open ? `${open} offen` : "alles abgehakt") : "Bearbeiten"}
        </Link>
      </div>
      {habits.length > 0 && (
        <div className="habit-grid">
          {habits.map((h) => (
            <button key={h.id} className={`habit${h.doneToday ? " on" : ""}`} aria-pressed={h.doneToday} onClick={() => void toggleHabit(h)}>
              <span className="habit-emoji" aria-hidden>
                {h.emoji ?? "•"}
              </span>
              <span className="habit-text">
                <b>{h.title}</b>
                <span className="tiny muted">{habitStatus(h)}</span>
              </span>
              <span className={`check${h.doneToday ? " on" : ""}`} aria-hidden>
                {h.doneToday && <IconCheck />}
              </span>
            </button>
          ))}
        </div>
      )}
      {countdowns.length > 0 && (
        <div className="countdown-row" style={{ marginTop: habits.length ? 12 : 0 }}>
          {countdowns.map((c) => (
            <Link key={c.id} to="/alltag" className={`countdown${c.daysLeft <= 1 ? " soon" : ""}`}>
              <span className="countdown-days">{c.daysLeft === 0 ? "🎉" : c.daysLeft}</span>
              <span className="countdown-text">
                <b>
                  {c.emoji ? `${c.emoji} ` : ""}
                  {c.title}
                </b>
                <span className="tiny muted">{countdownText(c)}</span>
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
