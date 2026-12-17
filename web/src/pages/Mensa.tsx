import { useState } from "react";
import type { EatenMeal, MensaLine, MensaResponse } from "../lib/types";
import { act, del, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";
import { euro, relDay, shortDate, ymd } from "../lib/format";
import { Empty, ErrorBox, PageHead, Spinner, Toggle } from "../components/ui";
import { IconRefresh, IconSliders, IconStar } from "../components/Icons";

const TAG_LABEL: Record<string, string> = { vegan: "vegan", vegetarisch: "vegetarisch", schwein: "Schwein", rind: "Rind", gefluegel: "Geflügel", fisch: "Fisch", regional: "regional" };

/**
 * Linien gleichen Namens (z. B. [pizza]werk mit Pizza, Pasta, Salate) kommen in eine Karte,
 * geschlossene Linien in eine Zeile darunter statt je eine leere Karte.
 */
function groupLines(lines: MensaLine[]) {
  const open = new Map<string, { name: string; parts: MensaLine[] }>();
  const closed: string[] = [];
  for (const l of lines) {
    if (l.closed || l.meals.length === 0) {
      closed.push(l.info ? `${l.name} (${l.info})` : l.name);
      continue;
    }
    const g = open.get(l.name) ?? { name: l.name, parts: [] };
    g.parts.push(l);
    open.set(l.name, g);
  }
  return { open: [...open.values()], closed };
}

type LineGroup = { name: string; parts: MensaLine[] };

/** Ungefähre Höhe einer Linien-Karte, damit die beiden Spalten am Desktop gleich lang werden */
function weight(g: LineGroup) {
  let w = 1.2;
  for (const p of g.parts) {
    if (g.parts.length > 1) w += 0.8;
    for (const m of p.meals) w += 1 + (m.extra ? 0.4 : 0) + (m.tags.length ? 0.5 : 0) + (m.title.length > 45 ? 0.8 : 0);
  }
  return w;
}

/** Zwei Spalten ohne Lücken: jede Karte kommt in die gerade kürzere Spalte, die Reihenfolge bleibt erhalten. */
function splitColumns(groups: LineGroup[]): [LineGroup[], LineGroup[]] {
  const cols: [LineGroup[], LineGroup[]] = [[], []];
  const h = [0, 0];
  for (const g of groups) {
    const i = h[0] <= h[1] ? 0 : 1;
    cols[i].push(g);
    h[i] += weight(g) + 0.6;
  }
  return cols;
}

/** Eingetragenes Essen eines Tages: Titel (klein geschrieben) → Eintrag */
type EatenMap = Map<string, EatenMeal>;

function LineCard({ g, favs, tip, eaten, onEat }: { g: LineGroup; favs: Set<string>; tip: string | null; eaten: EatenMap | null; onEat: (title: string, line: string, entry: EatenMeal | undefined) => void }) {
  return (
    <div className="card mensa-line">
      <div className="card-title">
        <span className="mensa-line-name">{g.name}</span>
        {g.parts.length === 1 && g.parts[0].info && <span className="tiny muted mensa-line-info">{g.parts[0].info}</span>}
      </div>
      {g.parts.map((part, pi) => (
        <div key={pi} className="mensa-part">
          {g.parts.length > 1 && <div className="mensa-part-title">{part.info ?? "Weitere"}</div>}
          <div className="stack" style={{ gap: 10 }}>
            {part.meals.map((m, i) => {
              const isTip = tip !== null && m.title === tip;
              const entry = eaten?.get(m.title.trim().toLowerCase());
              return (
                <div key={i} className={`meal${isTip ? " is-tip" : ""}`}>
                  {favs.has(m.title) ? <IconStar className="fav" width={15} height={15} style={{ marginTop: 3, flex: "none" }} aria-label="Lieblingsessen" /> : null}
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: m.prices.student && m.prices.student >= 2.2 ? 600 : 400 }}>
                      {m.title}
                      {isTip && <span className="chip tip-chip">Dein Tipp</span>}
                      {entry && <span className="chip tip-chip eaten-chip">Gegessen</span>}
                    </div>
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
                    {eaten && (
                      <button className="btn small ghost eat-btn" aria-pressed={!!entry} onClick={() => onEat(m.title, g.name, entry)}>
                        {entry ? "Doch nicht gegessen" : "Gegessen"}
                      </button>
                    )}
                  </div>
                  <div className="price">{euro(m.prices.student)}</div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Springt zum Tipp im Speiseplan (es gibt ihn für Handy und Desktop je einmal, sichtbar ist einer). */
function showTip() {
  const el = [...document.querySelectorAll<HTMLElement>(".meal.is-tip")].find((x) => x.offsetParent !== null);
  el?.scrollIntoView({ behavior: "smooth", block: "center" });
}

/** Etwas anderes gegessen (Essen außerhalb des Speiseplans) eintragen, dazu die Einträge des Tages */
function EatenBox({ date, entries }: { date: string; entries: EatenMeal[] }) {
  const [text, setText] = useState("");
  const add = async () => {
    const title = text.trim();
    if (title.length < 2) return;
    const r = await act(() => post("/mensa/eaten", { date, title }), "Eingetragen");
    if (r !== undefined) setText("");
  };
  return (
    <div className="card mt">
      <div className="card-title">Etwas anderes gegessen?</div>
      <div className="hstack" style={{ gap: 8, flexWrap: "nowrap" }}>
        <input className="input" style={{ minWidth: 0 }} value={text} maxLength={120} placeholder="z. B. Döner oder Pasta von zu Hause" aria-label="Was hast du gegessen?" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void add()} />
        <button className="btn small primary" style={{ flex: "none" }} disabled={text.trim().length < 2} onClick={() => void add()}>
          Eintragen
        </button>
      </div>
      {entries.length > 0 && (
        <div className="stack" style={{ gap: 6, marginTop: 10 }}>
          {entries.map((e) => (
            <div key={e.id} className="hstack between" style={{ gap: 8, flexWrap: "nowrap" }}>
              <span className="small" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                {e.title}
                {e.line ? <span className="muted"> · {e.line}</span> : null}
              </span>
              <button className="btn small ghost" style={{ flex: "none" }} aria-label={`${e.title} entfernen`} onClick={() => void act(() => del(`/mensa/eaten/${e.id}`), "Entfernt")}>
                Entfernen
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="tiny muted" style={{ marginTop: 8 }}>
        Orbit schlägt nicht vor, was du gestern gegessen hast, und mag, was du oft isst.
      </div>
    </div>
  );
}

export function Mensa() {
  const { data, error, reload } = useApi<MensaResponse>("/mensa");
  const [idx, setIdx] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const day = data?.days[Math.min(idx, (data?.days.length ?? 1) - 1)];
  // Eintragen geht für heute und morgen (nachträglich für heute, vorab für morgen)
  const canLog = day ? day.date <= ymd(new Date(Date.now() + 86_400_000)) : false;
  const dayEaten = day ? (data?.eaten ?? []).filter((e) => e.date === day.date) : [];
  const eatenMap: EatenMap | null = canLog ? new Map(dayEaten.map((e) => [e.title.trim().toLowerCase(), e])) : null;
  const onEat = (title: string, line: string, entry: EatenMeal | undefined) => {
    if (!day) return;
    if (entry) void act(() => del(`/mensa/eaten/${entry.id}`), "Eintrag entfernt");
    else void act(() => post("/mensa/eaten", { date: day.date, title, line }), "Eingetragen, Orbit passt die Tipps an");
  };
  const lines: MensaLine[] = day ? (showAll ? day.lines : day.filtered.lines) : [];
  const favSet = new Set(day?.favorites ?? []);
  const hiddenNames = day ? [...new Set(day.lines.filter((l) => !day.filtered.lines.some((f) => f.name === l.name)).map((l) => l.name))] : [];
  const hiddenCount = hiddenNames.length;
  const groups = groupLines(lines);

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
            <div
              className="next-card clickable"
              style={{ marginBottom: 14 }}
              role="button"
              tabIndex={0}
              title="Im Speiseplan zeigen"
              onClick={showTip}
              onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && showTip()}
            >
              <div className="label">Dein Tipp</div>
              <div className="what">{day.recommendation.title}</div>
              <div className="when">
                {day.recommendation.line} · {euro(day.recommendation.prices.student)}
                {day.recommendation.favorite ? " · Lieblingsessen" : ""}
              </div>
              {day.note && <div className="tiny muted" style={{ marginTop: 4 }}>{day.note}</div>}
            </div>
          )}

          <div className="mensa-lines only-phone">
            {groups.open.map((g) => (
              <LineCard key={g.name} g={g} favs={favSet} tip={day.recommendation?.title ?? null} eaten={eatenMap} onEat={onEat} />
            ))}
          </div>
          <div className="mensa-cols only-wide">
            {splitColumns(groups.open).map((col, ci) => (
              <div key={ci} className="mensa-col">
                {col.map((g) => (
                  <LineCard key={g.name} g={g} favs={favSet} tip={day.recommendation?.title ?? null} eaten={eatenMap} onEat={onEat} />
                ))}
              </div>
            ))}
          </div>
          {groups.closed.length > 0 && <div className="small muted" style={{ margin: "2px 4px 12px" }}>Geschlossen: {groups.closed.join(", ")}</div>}
          {canLog && <EatenBox date={day.date} entries={dayEaten} />}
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
