import { useEffect, useRef, useState } from "react";
import type { MensaPrefs, MensaResponse } from "../../lib/types";
import { put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { PageHead, Spinner, Toggle } from "../../components/ui";
import { IconX } from "../../components/Icons";

const CANTEENS = [
  ["adenauerring", "Mensa am Adenauerring"],
  ["moltke", "Mensa Moltkestraße"],
  ["erzberger", "Mensa Erzbergerstraße"],
  ["gottesaue", "Mensa Schloss Gottesaue"],
  ["holzgarten", "Mensa Holzgartenstraße"],
];
const WEEKDAYS: [number, string][] = [
  [1, "Mo"],
  [2, "Di"],
  [3, "Mi"],
  [4, "Do"],
  [5, "Fr"],
];
const DAY_NAMES = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const sameDays = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));
const TAGS: [string, string][] = [
  ["schwein", "Schwein"],
  ["rind", "Rind"],
  ["gefluegel", "Geflügel"],
  ["fisch", "Fisch"],
];

export function MensaSettings() {
  const { data, reload } = useApi<MensaResponse>("/mensa");
  return (
    <>
      <PageHead title="Mensa-Vorlieben" backTo="/mensa" />
      {/* key: kommt ein frischer Stand vom Server, das Formular damit neu füllen (vorher blieb ein alter Stand aus dem Zwischenspeicher stehen) */}
      {!data ? <Spinner /> : <Form key={JSON.stringify([data.prefs, data.canteen])} data={data} onSaved={() => void reload()} />}
    </>
  );
}

function Form({ data, onSaved }: { data: MensaResponse; onSaved: () => void }) {
  const [p, setP] = useState<MensaPrefs>({ ...data.prefs, uniDays: data.prefs.uniDays ?? [1, 2, 3, 4, 5] });
  const [canteen, setCanteen] = useState(data.canteen);
  // Jede Änderung speichert sich selbst (kurz verzögert, damit mehrere Tipps zusammen gespeichert werden)
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      put("/mensa/prefs", { ...p, canteen })
        .then(() => {
          toast("Gespeichert");
          onSaved();
        })
        .catch(() => toast("Speichern hat nicht geklappt"));
    }, 700);
    return () => clearTimeout(t);
  }, [p, canteen]); // eslint-disable-line react-hooks/exhaustive-deps
  const [fav, setFav] = useState("");
  const uni = p.uniDays ?? [1, 2, 3, 4, 5];
  // Vorschlag aus dem Uni-Kalender (Tage mit Vorlesungen oder Tutorien)
  const { data: sug } = useApi<{ suggestion: number[] | null }>("/mensa/uni-days");
  const suggestion = sug?.suggestion?.filter((d) => d >= 1 && d <= 5) ?? null;
  const lineNames = [...new Set([...data.days.flatMap((d) => d.lines.map((l) => l.name)), ...p.hiddenLines])];
  return (
    <div className="grid grid-2" style={{ alignItems: "start" }}>
      <div className="grid">
        <div className="card">
          <div className="card-title">Mensa</div>
          <select className="input" value={canteen} onChange={(e) => setCanteen(e.target.value)}>
            {CANTEENS.map(([k, n]) => (
              <option key={k} value={k}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="card">
          <div className="card-title">An der Uni</div>
          <div className="small muted" style={{ marginBottom: 10 }}>
            Nur an diesen Tagen schlägt Orbit ein Essen vor und schickt die Mitteilung zum Lieblingsessen. Lieblingsessen werden für diese Tage aufgehoben.
          </div>
          <div role="group" aria-label="Uni-Tage" style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 6 }}>
            {WEEKDAYS.map(([d, l]) => {
              const on = uni.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  className={`btn small${on ? " primary" : ""}`}
                  aria-pressed={on}
                  aria-label={DAY_NAMES[d]}
                  onClick={() => setP({ ...p, uniDays: on ? uni.filter((x) => x !== d) : [...uni, d].sort() })}
                >
                  {l}
                </button>
              );
            })}
          </div>
          {uni.length === 0 && <div className="small mt" style={{ color: "var(--warn)" }}>Kein Tag gewählt: Orbit schlägt dann gar nichts vor.</div>}
          {suggestion && suggestion.length > 0 && !sameDays(suggestion, uni) && (
            <div className="hstack between mt small">
              <span className="muted">Laut Uni-Kalender: {suggestion.map((d) => DAY_NAMES[d].slice(0, 2)).join(", ")}</span>
              <button type="button" className="btn small" onClick={() => setP({ ...p, uniDays: suggestion })}>
                Übernehmen
              </button>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-title">Lieblingsessen</div>
          <div className="small muted" style={{ marginBottom: 8 }}>
            Gerichte mit diesen Wörtern landen oben und bekommen einen Stern. „Curry“ zählt auch fürs [kœri]werk.
          </div>
          <div className="hstack">
            {p.favorites.map((f) => (
              <span key={f} className="chip" style={{ paddingRight: 4 }}>
                {f}
                <button aria-label={`${f} entfernen`} style={{ background: "none", border: "none", padding: 0, display: "flex", cursor: "pointer" }} onClick={() => setP({ ...p, favorites: p.favorites.filter((x) => x !== f) })}>
                  <IconX width={14} height={14} />
                </button>
              </span>
            ))}
          </div>
          <form
            className="hstack mt"
            style={{ flexWrap: "nowrap" }}
            onSubmit={(e) => {
              e.preventDefault();
              const v = fav.trim().toLowerCase();
              if (v && !p.favorites.includes(v)) setP({ ...p, favorites: [...p.favorites, v] });
              setFav("");
            }}
          >
            <input className="input" value={fav} placeholder="z. B. lasagne" onChange={(e) => setFav(e.target.value)} />
            <button className="btn">Dazu</button>
          </form>
        </div>
        <div className="card">
          <div className="card-title">Nicht empfehlen</div>
          <div className="stack">
            {TAGS.map(([k, l]) => (
              <div key={k} className="hstack between">
                <span>{l}</span>
                <Toggle checked={p.avoidTags.includes(k)} onChange={(v) => setP({ ...p, avoidTags: v ? [...p.avoidTags, k] : p.avoidTags.filter((x) => x !== k) })} />
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="card flat">
        <div className="card-title" style={{ padding: "14px 16px 0" }}>
          Linien anzeigen
        </div>
        <div className="list">
          {lineNames.map((n) => {
            const hidden = p.hiddenLines.some((h) => h.toLowerCase() === n.toLowerCase());
            return (
              <div key={n} className="row">
                <div className="grow title">{n}</div>
                <Toggle checked={!hidden} onChange={(v) => setP({ ...p, hiddenLines: v ? p.hiddenLines.filter((h) => h.toLowerCase() !== n.toLowerCase()) : [...p.hiddenLines, n] })} />
              </div>
            );
          })}
        </div>
        <div className="small muted" style={{ padding: 12 }}>
          Änderungen speichern sich sofort.
        </div>
      </div>
    </div>
  );
}
