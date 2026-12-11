import { useState } from "react";
import { act, post, QUEUED, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Link, navigate } from "../lib/router";
import { hours, plural } from "../lib/format";
import { themed } from "../lib/palette";
import { Toggle } from "./ui";
import { IconCheck, IconX } from "./Icons";

interface StartState {
  done: boolean;
  subjects: { id: number; code: string; color: string; topics: number; templateTopics: number; templateMinutes: number; templateCards: number }[];
  google: { configured: boolean; connected: boolean };
  planApplied: boolean;
  rules: string;
}

const HIDE_KEY = "orbit.start.hiddenUntil";

/**
 * Nach der Einrichtung: vom leeren Orbit zum ersten Lernplan. Stoff aus den Vorlagen,
 * Kalender verbinden, Plan berechnen. Verschwindet, sobald ein Plan übernommen ist.
 */
export function StartCard() {
  const { data } = useApi<StartState>("/start");
  const [cards, setCards] = useState(true);
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(() => Number(localStorage.getItem(HIDE_KEY) ?? 0) > Date.now());
  if (!data || data.done || hidden) return null;

  const missing = data.subjects.filter((s) => s.topics === 0);
  const offer = missing.filter((s) => s.templateTopics > 0);
  const stuffDone = data.subjects.length > 0 && missing.length === 0;
  const totalTopics = offer.reduce((a, s) => a + s.templateTopics, 0);
  const totalCards = offer.reduce((a, s) => a + s.templateCards, 0);

  const takeTemplates = async () => {
    setBusy(true);
    const r = await act(() => post<{ added: { code: string; topics: number; cards: number }[] }>("/start/templates", { cards }));
    setBusy(false);
    if (r && r !== (QUEUED as unknown)) {
      const t = r.added.reduce((a, x) => a + x.topics, 0);
      const c = r.added.reduce((a, x) => a + x.cards, 0);
      toast(`${plural(t, "Thema", "Themen")}${c ? ` und ${plural(c, "Karteikarte", "Karteikarten")}` : ""} angelegt`);
    }
  };

  return (
    <div className="card start-card">
      <div className="hstack between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 17 }}>In drei Schritten zum Lernplan</div>
          <div className="small muted" style={{ marginTop: 4 }}>
            Orbit verteilt deinen Stoff bis zu den Klausuren auf freie Zeiten und trägt die Lernblöcke in deinen Kalender ein.
          </div>
        </div>
        <button
          className="icon-btn"
          aria-label="Eine Woche ausblenden"
          title="Eine Woche ausblenden"
          onClick={() => {
            localStorage.setItem(HIDE_KEY, String(Date.now() + 7 * 86_400_000));
            setHidden(true);
          }}
        >
          <IconX />
        </button>
      </div>

      <ol className="start-steps">
        <li className={stuffDone ? "done" : ""}>
          <StepMark n={1} done={stuffDone} />
          <div className="grow">
            <div className="step-title">Stoff anlegen</div>
            {stuffDone ? (
              <div className="small muted">
                {data.subjects.map((s, i) => (
                  <span key={s.id}>
                    {i > 0 && " · "}
                    <Link to={`/lernen/fach/${s.id}`} style={{ textDecoration: "underline" }}>
                      {s.code} {s.topics}
                    </Link>
                  </span>
                ))}{" "}
                Themen. Anpassen kannst du sie jederzeit beim Fach.
              </div>
            ) : (
              <>
                <div className="small muted">
                  {offer.length > 0
                    ? `Für ${offer.map((s) => s.code).join(", ")} kennt Orbit die typischen Kapitel mit geschätztem Aufwand. Übernimm sie und pass sie danach beim Fach an.`
                    : `Für ${missing.map((s) => s.code).join(", ")} fehlen noch Themen. Leg sie beim Fach an, aus ILIAS, Notion oder von Hand.`}
                </div>
                {offer.length > 0 && (
                  <>
                    <div className="hstack mt" style={{ gap: 6 }}>
                      {offer.map((s) => (
                        <span key={s.id} className="chip">
                          <span className="dot" style={{ background: themed(s.color) }} />
                          {s.code} · {plural(s.templateTopics, "Thema", "Themen")} · {hours(s.templateMinutes, 0)}
                        </span>
                      ))}
                    </div>
                    {totalCards > 0 && (
                      <label className="hstack between small mt" style={{ flexWrap: "nowrap" }}>
                        <span>Dazu {totalCards} Grundbegriffe als Karteikarten</span>
                        <Toggle checked={cards} onChange={setCards} label="Karteikarten-Startpaket mit anlegen" />
                      </label>
                    )}
                    <button className="btn primary mt" disabled={busy} onClick={() => void takeTemplates()}>
                      {busy ? "Lege an…" : `${plural(totalTopics, "Thema", "Themen")} übernehmen`}
                    </button>
                  </>
                )}
                {missing.length > offer.length &&
                  missing
                    .filter((s) => s.templateTopics === 0)
                    .map((s) => (
                      <Link key={s.id} to={`/lernen/fach/${s.id}`} className="btn small mt" style={{ marginRight: 6 }}>
                        {s.code}: Themen anlegen
                      </Link>
                    ))}
              </>
            )}
          </div>
        </li>

        <li className={data.google.connected ? "done" : ""}>
          <StepMark n={2} done={data.google.connected} />
          <div className="grow">
            <div className="step-title">Kalender verbinden {!data.google.connected && <span className="muted small">(empfohlen)</span>}</div>
            {data.google.connected ? (
              <div className="small muted">Google Calendar ist verbunden. Orbit plant um deine Termine herum.</div>
            ) : (
              <>
                <div className="small muted">
                  Damit Orbit um Vorlesungen, Übungen und Termine herum plant und die Blöcke im Kalender „Orbit Lernen“ landen. Geht auch später, dann plant Orbit neu.
                </div>
                <Link to={data.google.configured ? "/mehr/verbindungen" : "/mehr/einrichtung"} className="btn small mt">
                  {data.google.configured ? "Mit Google verbinden" : "So geht's"}
                </Link>
              </>
            )}
          </div>
        </li>

        <li>
          <StepMark n={3} done={false} />
          <div className="grow">
            <div className="step-title">Plan berechnen</div>
            <div className="small muted">
              Lernzeiten: {data.rules}.{" "}
              <Link to="/mehr/lernregeln" style={{ textDecoration: "underline" }}>
                Ändern
              </Link>
            </div>
            <button className={`btn mt ${stuffDone ? "primary" : ""}`} onClick={() => navigate("/lernen/plan?vorschau=1")}>
              Vorschau ansehen
            </button>
            {!stuffDone && <div className="tiny muted mt">Ohne Themen rechnet Orbit mit einem pauschalen Aufwand pro Fach.</div>}
          </div>
        </li>
      </ol>
    </div>
  );
}

function StepMark({ n, done }: { n: number; done: boolean }) {
  return <span className={`step-mark ${done ? "done" : ""}`}>{done ? <IconCheck width={14} height={14} /> : n}</span>;
}
