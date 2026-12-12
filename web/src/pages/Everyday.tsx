// Gewohnheiten (mit Serien) und eigene Countdowns verwalten. Abgehakt wird auf „Heute“ oder hier.
import { useState } from "react";
import { useApi } from "../lib/useApi";
import { act, del, post, toast } from "../lib/api";
import { addDays, parseYmd, shortDate, startOfDay, ymd } from "../lib/format";
import { countdownText, frequencyText, habitStatus, toggleHabit, type Countdown, type Habit } from "../lib/everyday";
import { Empty, Field, PageHead, Spinner } from "../components/ui";
import { IconCheck, IconTrash } from "../components/Icons";

const HABIT_IDEAS: { emoji: string; title: string; perWeek: number }[] = [
  { emoji: "🏓", title: "Tischtennis", perWeek: 2 },
  { emoji: "💧", title: "2 l Wasser", perWeek: 7 },
  { emoji: "🏃", title: "Sport", perWeek: 3 },
  { emoji: "📵", title: "Handy weg vor dem Schlafen", perWeek: 7 },
  { emoji: "📖", title: "Lesen", perWeek: 7 },
  { emoji: "🚶", title: "Spazieren", perWeek: 4 },
];

/** Nächster Termin eines Datums ohne Jahr (MM-TT), heute oder später */
function next(mmdd: string, now = new Date()) {
  const y = now.getFullYear();
  const d = `${y}-${mmdd}`;
  return d >= ymd(now) ? d : `${y + 1}-${mmdd}`;
}

function countdownIdeas(have: Countdown[]) {
  const ideas = [
    { emoji: "🎄", title: "Weihnachten", date: next("12-24") },
    { emoji: "🎆", title: "Silvester", date: next("12-31") },
    { emoji: "🏖️", title: "Semesterferien", date: "2027-03-26" },
  ];
  return ideas.filter((i) => i.date >= ymd(new Date()) && !have.some((c) => c.title === i.title));
}

const WEEKDAY = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

function Last7({ days }: { days: boolean[] }) {
  const today = startOfDay(new Date());
  return (
    <div className="last7" aria-label={`Letzte 7 Tage: ${days.filter(Boolean).length} erledigt`}>
      {days.map((on, i) => {
        const d = addDays(today, i - 6);
        return (
          <span key={i} className="last7-day">
            <span className={`last7-dot${on ? " on" : ""}`} />
            <span className="tiny muted">{WEEKDAY[d.getDay()]}</span>
          </span>
        );
      })}
    </div>
  );
}

function DeleteButton({ label, onDelete }: { label: string; onDelete: () => void }) {
  const [ask, setAsk] = useState(false);
  if (ask)
    return (
      <span className="hstack" style={{ flexWrap: "nowrap" }}>
        <button className="btn small danger" onClick={onDelete}>
          Löschen
        </button>
        <button className="btn small" onClick={() => setAsk(false)}>
          Nein
        </button>
      </span>
    );
  return (
    <button className="icon-btn" aria-label={`${label} löschen`} onClick={() => setAsk(true)}>
      <IconTrash />
    </button>
  );
}

function HabitForm() {
  const [emoji, setEmoji] = useState("");
  const [title, setTitle] = useState("");
  const [perWeek, setPerWeek] = useState(7);
  const add = async (h = { emoji, title, perWeek }) => {
    if (!h.title.trim()) return toast("Wie heißt die Gewohnheit?");
    const ok = await act(() => post("/habits", { title: h.title.trim(), emoji: h.emoji.trim() || null, perWeek: h.perWeek }), "Hinzugefügt");
    if (ok) {
      setEmoji("");
      setTitle("");
      setPerWeek(7);
    }
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="field-row ev-form">
        <Field label="Emoji">
          <input className="input" style={{ maxWidth: 70 }} value={emoji} maxLength={4} placeholder="🏓" onChange={(e) => setEmoji(e.target.value)} />
        </Field>
        <Field label="Gewohnheit">
          <input className="input" value={title} maxLength={40} placeholder="z. B. Tischtennis" onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        </Field>
        <Field label="Wie oft">
          <select className="input" value={perWeek} onChange={(e) => setPerWeek(Number(e.target.value))}>
            {[7, 1, 2, 3, 4, 5, 6].map((n) => (
              <option key={n} value={n}>
                {frequencyText(n)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <button className="btn primary block" onClick={() => void add()}>
        Hinzufügen
      </button>
    </div>
  );
}

function CountdownForm() {
  const [emoji, setEmoji] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const add = async () => {
    if (!title.trim()) return toast("Worauf zählst du runter?");
    if (!date || date < ymd(new Date())) return toast("Bitte ein Datum ab heute wählen.");
    const ok = await act(() => post("/countdowns", { title: title.trim(), emoji: emoji.trim() || null, date }), "Hinzugefügt");
    if (ok) {
      setEmoji("");
      setTitle("");
      setDate("");
    }
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="field-row ev-form">
        <Field label="Emoji">
          <input className="input" style={{ maxWidth: 70 }} value={emoji} maxLength={4} placeholder="🌴" onChange={(e) => setEmoji(e.target.value)} />
        </Field>
        <Field label="Worauf">
          <input className="input" value={title} maxLength={60} placeholder="z. B. Urlaub, Konzert" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Datum">
          <input className="input" type="date" min={ymd(new Date())} value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <button className="btn primary block" onClick={() => void add()}>
        Hinzufügen
      </button>
    </div>
  );
}

export function Everyday() {
  const habits = useApi<Habit[]>("/habits");
  const countdowns = useApi<Countdown[]>("/countdowns");
  const hs = habits.data;
  const cs = countdowns.data;
  const habitIdeas = HABIT_IDEAS.filter((i) => !hs?.some((h) => h.title === i.title)).slice(0, 4);
  const cIdeas = countdownIdeas(cs ?? []);
  return (
    <>
      <PageHead title="Gewohnheiten und Countdowns" sub="Abhaken auf „Heute“, Serien zählen von selbst" backTo="/" />
      <div className="card">
        <div className="card-title">Gewohnheiten</div>
        {!hs && <Spinner />}
        {hs && hs.length === 0 && <Empty>Noch keine Gewohnheit. Täglich oder ein paarmal pro Woche, Orbit zählt die Serie.</Empty>}
        {hs && hs.length > 0 && (
          <div className="stack" style={{ gap: 0 }}>
            {hs.map((h) => (
              <div key={h.id} className="habit-row">
                <button className={`check${h.doneToday ? " on" : ""}`} aria-label={h.doneToday ? `${h.title}: zurücknehmen` : `${h.title}: heute abhaken`} onClick={() => void toggleHabit(h)}>
                  {h.doneToday && <IconCheck />}
                </button>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>
                    {h.emoji ? `${h.emoji} ` : ""}
                    {h.title}
                  </div>
                  <div className="tiny muted">
                    {frequencyText(h.perWeek)} · {habitStatus(h)}
                  </div>
                  <Last7 days={h.last7} />
                </div>
                <DeleteButton label={h.title} onDelete={() => void act(() => del(`/habits/${h.id}`), "Gelöscht")} />
              </div>
            ))}
          </div>
        )}
        {habitIdeas.length > 0 && (
          <div className="hstack" style={{ gap: 6, margin: "12px 0" }}>
            <span className="small muted">Ideen:</span>
            {habitIdeas.map((i) => (
              <button key={i.title} className="chip" onClick={() => void act(() => post("/habits", i), "Hinzugefügt")}>
                {i.emoji} {i.title} · {frequencyText(i.perWeek)}
              </button>
            ))}
          </div>
        )}
        <HabitForm />
      </div>

      <div className="card">
        <div className="card-title">Countdowns</div>
        <div className="small muted" style={{ marginBottom: 10 }}>
          Stehen auf „Heute“. Im Morgenbriefing tauchen sie an runden Tagen auf (100, 50, 30, 14, 7, 3, 1 Tag vorher und am Tag selbst).
        </div>
        {!cs && <Spinner />}
        {cs && cs.length === 0 && <Empty>Noch kein Countdown. Urlaub, Konzert, Heimfahrt?</Empty>}
        {cs && cs.length > 0 && (
          <div className="stack" style={{ gap: 0 }}>
            {cs.map((c) => (
              <div key={c.id} className="habit-row">
                <span className="countdown-days">{c.daysLeft === 0 ? "🎉" : c.daysLeft}</span>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>
                    {c.emoji ? `${c.emoji} ` : ""}
                    {c.title}
                  </div>
                  <div className="tiny muted">
                    {shortDate(parseYmd(c.date))} · {countdownText(c)}
                  </div>
                </div>
                <DeleteButton label={c.title} onDelete={() => void act(() => del(`/countdowns/${c.id}`), "Gelöscht")} />
              </div>
            ))}
          </div>
        )}
        {cIdeas.length > 0 && (
          <div className="hstack" style={{ gap: 6, margin: "12px 0" }}>
            <span className="small muted">Ideen:</span>
            {cIdeas.map((i) => (
              <button key={i.title} className="chip" onClick={() => void act(() => post("/countdowns", i), "Hinzugefügt")}>
                {i.emoji} {i.title}
              </button>
            ))}
          </div>
        )}
        <CountdownForm />
      </div>
    </>
  );
}
