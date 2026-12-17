import { useState } from "react";
import { act, put } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Field, PageHead, Spinner, Toggle } from "../../components/ui";

export interface AiStatus {
  configured: boolean;
  model: string;
  steps: boolean;
  cards: boolean;
  briefing: boolean;
  usage: { month: string; calls: number; inputTokens: number; outputTokens: number };
  maxCallsPerDay: number;
}

const num = (n: number) => n.toLocaleString("de-DE");

export function AiSettings() {
  const { data, reload } = useApi<AiStatus>("/ai");
  const [key, setKey] = useState("");
  if (!data) return <Spinner />;
  const save = (patch: Record<string, unknown>, msg = "Gespeichert") => void act(() => put("/ai", patch), msg).then(() => reload());
  return (
    <>
      <PageHead title="KI" sub="Nur auf Wunsch, mit deinem eigenen Schlüssel" backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="card-title">Anthropic-Schlüssel</div>
            <p className="small" style={{ marginTop: 0 }}>
              Jedes Konto trägt seinen eigenen Schlüssel ein (console.anthropic.com). Er liegt nur in der Datenbank dieses Kontos, wird nie wieder angezeigt, nie ins Protokoll geschrieben und steht nicht in der Sicherung zum Herunterladen. Ohne Schlüssel bleibt die KI unsichtbar und alles andere läuft wie bisher.
            </p>
            <div className="stack" style={{ gap: 10 }}>
              <div className="small">{data.configured ? "Ein Schlüssel ist gesetzt." : "Noch kein Schlüssel gesetzt."}</div>
              <Field label={data.configured ? "Neuen Schlüssel eintragen" : "Schlüssel"}>
                <input className="input" type="password" autoComplete="off" value={key} placeholder="sk-ant-…" onChange={(e) => setKey(e.target.value)} />
              </Field>
              <button
                className="btn primary block"
                disabled={!key.trim()}
                onClick={() => {
                  save({ key: key.trim() }, "Schlüssel gespeichert");
                  setKey("");
                }}
              >
                Speichern
              </button>
              {data.configured && (
                <button className="btn danger block" onClick={() => save({ key: null }, "Schlüssel entfernt")}>
                  Schlüssel entfernen
                </button>
              )}
            </div>
          </div>
          {data.configured && (
            <div className="card">
              <div className="card-title">Was die KI darf</div>
              <div className="stack" style={{ gap: 10 }}>
                {(
                  [
                    ["steps", "Aufgaben in Schritte teilen", "Knopf in der Aufgabe"],
                    ["cards", "Karteikarten aus Folien vorschlagen", "Bei Karteikarten → Aus Folien (KI)"],
                    ["briefing", "Briefing in frischen Worten", "Abwechslungsreich, ab und zu mit Witz"],
                  ] as const
                ).map(([key, title, hint]) => (
                  <div key={key} className="hstack between" style={{ flexWrap: "nowrap", gap: 12 }}>
                    <span>
                      {title}
                      <span className="small muted" style={{ display: "block" }}>
                        {hint}
                      </span>
                    </span>
                    <Toggle checked={data[key]} onChange={(v) => save({ [key]: v })} label={title} />
                  </div>
                ))}
                <div className="small muted">
                  Orbit schickt nur das Nötige: bei Aufgaben Titel und Notiz, bei Karten die gewählten Folienseiten (höchstens 15), beim Briefing die Sätze des Tages. Alles, was die KI vorschlägt, siehst du, bevor es gespeichert wird. Beim Briefing prüft Orbit, dass alle Zahlen und Uhrzeiten erhalten bleiben, sonst bleibt der Originaltext.
                </div>
              </div>
            </div>
          )}
        </div>
        {data.configured && (
          <div className="card">
            <div className="card-title">Verbrauch</div>
            <div className="small">
              Diesen Monat: {num(data.usage.calls)} Aufrufe, {num(data.usage.inputTokens)} Tokens gesendet, {num(data.usage.outputTokens)} empfangen. Höchstens {data.maxCallsPerDay} Aufrufe pro Tag.
            </div>
            <div className="small muted" style={{ marginTop: 8 }}>Modell: {data.model}</div>
          </div>
        )}
      </div>
    </>
  );
}
