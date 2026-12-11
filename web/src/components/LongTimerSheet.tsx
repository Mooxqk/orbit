import { useEffect, useState } from "react";
import type { TimeEntry } from "../lib/types";
import { act, del, put } from "../lib/api";
import { useStore } from "../lib/store";
import { dur, fromLocalInput, hm, longDur, relDay, toLocalInput } from "../lib/format";
import { Field, Sheet } from "./ui";

/** Einmal in der App eingebunden: Nachfrage nach einem vergessenen Timer. */
export function LongTimerSheetHost() {
  const [entry, setEntry] = useState<TimeEntry | null>(null);
  useEffect(() => {
    const h = (e: Event) => setEntry((e as CustomEvent<TimeEntry>).detail);
    window.addEventListener("orbit:long-timer", h);
    return () => window.removeEventListener("orbit:long-timer", h);
  }, []);
  if (!entry) return null;
  return <LongTimerSheet key={entry.id} entry={entry} onClose={() => setEntry(null)} />;
}

function LongTimerSheet({ entry, onClose }: { entry: TimeEntry; onClose: () => void }) {
  const { subject } = useStore();
  const start = new Date(entry.start_at);
  const end = new Date(entry.end_at ?? Date.now());
  const minutes = (end.getTime() - start.getTime()) / 60000;
  // Vorschlag: ein üblicher Lernblock von 90 Minuten
  // (auf die volle Minute aufgerundet, weil das Eingabefeld keine Sekunden kennt)
  const [stop, setStop] = useState(toLocalInput(new Date(Math.min(end.getTime(), Math.ceil((start.getTime() + 90 * 60000) / 60000) * 60000))));
  const stopIso = fromLocalInput(stop);
  const valid = !!stopIso && new Date(stopIso) > start && new Date(stopIso) <= end;
  const corrected = valid ? (new Date(stopIso!).getTime() - start.getTime()) / 60000 : 0;
  const code = subject(entry.subject_id)?.code ?? "Ohne Fach";
  const day = relDay(start);
  const since = `${day === "heute" ? "" : `${day} `}${hm(start)}`;
  // Über 16 Stunden hat der Server ihn schon auf 4 h gekürzt (ranMinutes = wie lange er wirklich lief)
  const ran = entry.ranMinutes ?? minutes;
  const plausible = !entry.ranMinutes;
  return (
    <Sheet open onClose={onClose} title="Timer vergessen?">
      <div className="stack" style={{ gap: 12 }}>
        <p>
          {code} · {entry.activity} lief {longDur(ran)}, seit {since} Uhr.{" "}
          {plausible
            ? "Wenn du nur vergessen hast zu stoppen, trag ein, wann du aufgehört hast. Sonst verzerrt der Eintrag deine Statistik."
            : `Da hast du sicher vergessen zu stoppen. Orbit hat den Eintrag auf ${dur(minutes)} gekürzt. Trag ein, wann du wirklich aufgehört hast, oder lösch ihn.`}
        </p>
        <Field label="Aufgehört um">
          <input className="input" type="datetime-local" value={stop} min={toLocalInput(start)} max={toLocalInput(end)} onChange={(e) => setStop(e.target.value)} />
        </Field>
        <button
          className="btn primary block"
          disabled={!valid}
          onClick={async () => {
            const r = await act(() => put(`/time/entries/${entry.id}`, { end_at: stopIso }), `Korrigiert: ${dur(corrected)}`);
            if (r) onClose();
          }}
        >
          {valid ? `Auf ${dur(corrected)} kürzen` : "Zeit zwischen Start und Stopp wählen"}
        </button>
        {plausible ? (
          <button className="btn block" onClick={onClose}>
            Stimmt so, {dur(minutes)} behalten
          </button>
        ) : (
          <button className="btn block" onClick={onClose}>
            {dur(minutes)} behalten
          </button>
        )}
        <button
          className="btn ghost block"
          onClick={async () => {
            const r = await act(() => del(`/time/entries/${entry.id}`), "Eintrag gelöscht");
            if (r) onClose();
          }}
        >
          Eintrag löschen
        </button>
      </div>
    </Sheet>
  );
}
