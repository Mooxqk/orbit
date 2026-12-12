import { useState } from "react";
import type { MensaLine, MensaResponse } from "../lib/types";
import { act, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";
import { euro, relDay, shortDate } from "../lib/format";
import { Empty, ErrorBox, PageHead, Spinner, Toggle } from "../components/ui";
import { IconRefresh, IconSliders, IconStar } from "../components/Icons";

const TAG_LABEL: Record<string, string> = { vegan: "vegan", vegetarisch: "vegetarisch", schwein: "Schwein", rind: "Rind", gefluegel: "Geflügel", fisch: "Fisch", regional: "regional" };

export function Mensa() {
  const { data, error, reload } = useApi<MensaResponse>("/mensa");
  const [idx, setIdx] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const day = data?.days[Math.min(idx, (data?.days.length ?? 1) - 1)];
  const lines: MensaLine[] = day ? (showAll ? day.lines : day.filtered.lines) : [];
  const favSet = new Set(day?.favorites ?? []);
  const hiddenNames = day ? day.lines.filter((l) => !day.filtered.lines.some((f) => f.name === l.name)).map((l) => l.name) : [];
  const hiddenCount = hiddenNames.length;

  return (
    <>
      <PageHead title="Mensa" sub={data ? data.canteenName : undefined}>
        <Link to="/mehr/mensa" className="icon-btn" aria-label="Mensa-Vorlieben">
          <IconSliders />
        </Link>
        <button className="icon-btn" aria-label="Neu laden" onClick={() => void act(() => post("/mensa/refresh"), "Speiseplan aktualisiert")}>
          <IconRefresh />
        </button>
      </PageHead>
      {error && !data && <ErrorBox error={error} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && data.error && (
        <div className="warn-box small" style={{ marginBottom: 12 }}>
          {data.days.length ? `Konnte den Speiseplan nicht neu laden (${data.error}). Angezeigt wird der letzte Stand.` : `Speiseplan gerade nicht erreichbar (${data.error}). Orbit versucht es gleich wieder.`}
        </div>
      )}
      {data && data.days.length === 0 && (
        <div className="card">
          <Empty>Kein Speiseplan verfügbar. Am Wochenende und in den Ferien ist die Mensa meist zu.</Empty>
        </div>
      )}
      {data && day && (
        <>
          <div className="hstack" style={{ overflowX: "auto", flexWrap: "nowrap", paddingBottom: 6, marginBottom: 8 }}>
            {data.days.map((d, i) => (
              <button key={d.date} className={`btn small${i === idx ? " primary" : ""}`} style={{ flex: "none" }} onClick={() => setIdx(i)}>
                {relDay(d.date) === "heute" ? "Heute" : relDay(d.date) === "morgen" ? "Morgen" : shortDate(d.date)}
              </button>
            ))}
          </div>

          {!day.recommendation && day.uniDay === false && (
            <div className="card small muted" style={{ marginBottom: 14 }}>
              An diesem Tag bist du nicht an der Uni, deshalb gibt es keinen Tipp.{" "}
              <Link to="/mehr/mensa">Uni-Tage ändern</Link>
            </div>
          )}
          {day.recommendation && (
            <div className="next-card" style={{ marginBottom: 14 }}>
              <div className="label">Dein Tipp</div>
              <div className="what">{day.recommendation.title}</div>
              <div className="when">
                {day.recommendation.line} · {euro(day.recommendation.prices.student)}
                {day.recommendation.favorite ? " · Lieblingsessen" : ""}
              </div>
              {day.note && <div className="tiny muted" style={{ marginTop: 4 }}>{day.note}</div>}
            </div>
          )}

          <div className="grid grid-2" style={{ alignItems: "start" }}>
            {lines.map((l) => (
              <div key={l.name} className="card">
                <div className="card-title">
                  <span style={{ textTransform: "none", letterSpacing: 0, fontSize: 15, color: "var(--text)" }}>{l.name}</span>
                  {l.info && <span className="tiny muted" style={{ textTransform: "none", letterSpacing: 0 }}>{l.info}</span>}
                </div>
                {l.closed || l.meals.length === 0 ? (
                  <div className="muted small">Geschlossen</div>
                ) : (
                  <div className="stack" style={{ gap: 10 }}>
                    {l.meals.map((m, i) => (
                      <div key={i} className="meal">
                        {favSet.has(m.title) ? <IconStar className="fav" width={15} height={15} style={{ marginTop: 3, flex: "none" }} aria-label="Lieblingsessen" /> : null}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: m.prices.student && m.prices.student >= 2.2 ? 600 : 400 }}>{m.title}</div>
                          {m.extra && <div className="small muted">{m.extra}</div>}
                          {m.tags.length > 0 && (
                            <div className="hstack" style={{ gap: 4, marginTop: 4 }}>
                              {m.tags.map((t) => (
                                <span key={t} className="chip" style={{ fontSize: 11, padding: "1px 7px" }}>
                                  {TAG_LABEL[t] ?? t}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                        <div className="price">{euro(m.prices.student)}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
          {hiddenCount > 0 && (
            <div className="hstack between card mt">
              <span className="small">
                {showAll ? "Alle Linien werden angezeigt" : `${hiddenCount} ${hiddenCount === 1 ? "Linie" : "Linien"} ausgeblendet (${hiddenNames.join(", ")})`}
              </span>
              <Toggle checked={showAll} onChange={setShowAll} label="Alle Linien zeigen" />
            </div>
          )}
          <div className="tiny muted center mt2">Preise für Studierende. Quelle: Speiseplan des Studierendenwerks Karlsruhe{data.fetchedAt ? `, Stand ${new Date(data.fetchedAt).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}.</div>
        </>
      )}
    </>
  );
}
