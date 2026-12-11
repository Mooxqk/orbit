import { useState } from "react";
import type { MensaPrefs, MensaResponse } from "../../lib/types";
import { act, put } from "../../lib/api";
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
const TAGS: [string, string][] = [
  ["schwein", "Schwein"],
  ["rind", "Rind"],
  ["gefluegel", "Geflügel"],
  ["fisch", "Fisch"],
];

export function MensaSettings() {
  const { data } = useApi<MensaResponse>("/mensa");
  return (
    <>
      <PageHead title="Mensa-Vorlieben" backTo="/mensa" />
      {!data ? <Spinner /> : <Form data={data} />}
    </>
  );
}

function Form({ data }: { data: MensaResponse }) {
  const [p, setP] = useState<MensaPrefs>(data.prefs);
  const [canteen, setCanteen] = useState(data.canteen);
  const [fav, setFav] = useState("");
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
        <div style={{ padding: 12 }}>
          <button className="btn primary block" onClick={() => void act(() => put("/mensa/prefs", { ...p, canteen }), "Gespeichert")}>
            Speichern
          </button>
        </div>
      </div>
    </div>
  );
}
