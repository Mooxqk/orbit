import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CardRating, CardSummary, FlashCard, QueueCard, SubjectTemplate } from "../lib/types";
import type { AiStatus } from "./settings/AiSettings";
import { act, api, del, errorText, post, put, QueuedError, refreshAll, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { Link, navigate } from "../lib/router";
import { dayDiff, plural, relDay, shortDate } from "../lib/format";
import { themed } from "../lib/palette";
import { Empty, ErrorBox, Field, PageHead, Progress, Seg, Sheet, Spinner, SubjectChip, Toggle } from "../components/ui";
import { IconCards, IconChevron, IconPlay, IconPlus } from "../components/Icons";
import { TemplateOffer } from "../components/TemplateOffer";

const RATINGS: { r: CardRating; label: string; cls: string }[] = [
  { r: 1, label: "Nochmal", cls: "rate-again" },
  { r: 2, label: "Schwer", cls: "rate-hard" },
  { r: 3, label: "Gut", cls: "rate-good" },
  { r: 4, label: "Leicht", cls: "rate-easy" },
];

/** Gleiche Regel wie auf dem Server: "Frage | Antwort", "Frage :: Antwort", Tab, "->" */
export function parseCardLines(text: string) {
  const out: { front: string; back: string }[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*([-*•]|\d+[.)]|\[[ xX]\])\s*/, "").trim();
    if (!line) continue;
    const m = line.match(/^(.+?)\s*(?:\t|::|\s\|\s|\s→\s|\s->\s)\s*(.+)$/);
    if (m) out.push({ front: m[1].trim(), back: m[2].trim() });
  }
  return out;
}

function typing(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable));
}

/* ------------------------------------------------------------------ Übersicht */

export function CardsHome() {
  const { data, error, reload } = useApi<CardSummary>("/cards/summary");
  const [adding, setAdding] = useState(false);
  const learnable = data ? data.due + data.fresh : 0;
  return (
    <>
      <PageHead title="Karteikarten" sub="Wiederholen mit Plan bis zur Klausur" backTo="/lernen">
        <button className="btn small" onClick={() => setAdding(true)}>
          <IconPlus /> Karten
        </button>
      </PageHead>
      {error && !data && <ErrorBox error={error} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="grid">
            <div className="card">
              <div className="hstack between" style={{ alignItems: "flex-end", flexWrap: "nowrap" }}>
                <div>
                  <div className="hero-num num">{learnable}</div>
                  <div className="small muted">
                    {learnable === 0 ? "Heute ist nichts mehr fällig." : `${plural(data.due, "Wiederholung", "Wiederholungen")} und ${plural(data.fresh, "neue Karte", "neue Karten")} für heute`}
                  </div>
                </div>
                <button className="btn primary" style={{ whiteSpace: "nowrap", flex: "none" }} disabled={learnable === 0} onClick={() => navigate("/karten/lernen")}>
                  <IconPlay /> Alle lernen
                </button>
              </div>
              {data.reviewedToday > 0 && <div className="small muted mt">Heute schon {plural(data.reviewedToday, "Karte", "Karten")} bewertet.</div>}
            </div>
            <div className="card flat list">
              {data.bySubject.map((s) => {
                const n = s.due + Math.min(s.fresh, data.room ?? data.fresh);
                return (
                  <div key={s.subjectId} className="row" style={s.resting ? { opacity: 0.7 } : undefined}>
                    <span className="dot" style={{ background: themed(s.color) }} />
                    <Link to={`/karten/fach/${s.subjectId}`} className="grow" style={{ color: "inherit" }}>
                      <div className="title">
                        <b>{s.code}</b>
                      </div>
                      <div className="meta">
                        {s.total === 0
                          ? "Noch keine Karten"
                          : s.resting
                            ? `Klausur vorbei, ruht · ${plural(s.total, "Karte", "Karten")}`
                            : `${s.due} fällig · ${s.fresh} neu · ${plural(s.total, "Karte", "Karten")}${s.mature ? ` · ${s.mature} sitzen` : ""}`}
                      </div>
                    </Link>
                    {n > 0 && !s.resting ? (
                      <button className="btn small primary" onClick={() => navigate(`/karten/lernen?fach=${s.subjectId}`)}>
                        Lernen
                      </button>
                    ) : (
                      <Link to={`/karten/fach/${s.subjectId}`} className="icon-btn" aria-label={`${s.code} verwalten`}>
                        <IconChevron className="chev" />
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          <div className="grid">
            <div className="card">
              <div className="card-title">Neue Karten pro Tag</div>
              <Seg
                value={String(data.newPerDay)}
                options={["10", "20", "30", "50"].map((v) => ({
                  value: v,
                  label: v,
                }))}
                onChange={(v) => void act(() => put("/cards/settings", { newPerDay: Number(v) }))}
              />
              <div className="small muted mt">Fällige Wiederholungen kommen immer dran. Neue Karten nur bis zu diesem Limit, damit es nicht ausufert.</div>
            </div>
            <div className="card small">
              <div className="card-title">So funktioniert es</div>
              <div className="stack" style={{ gap: 6 }}>
                <div>Nach jeder Antwort bewertest du dich selbst. Gewusste Karten kommen in immer größeren Abständen wieder, vergessene nach 10 Minuten.</div>
                <div>Vor einer Klausur kommt jede Karte spätestens am Vortag noch einmal dran.</div>
                <div>
                  Karten legst du pro Fach an: als Text (<code>Frage | Antwort</code>) oder, wenn die KI eingerichtet ist, aus den Seiten einer Folien-PDF.
                </div>
                <div className="muted kbd-hint">Tastatur: Leertaste zeigt die Antwort, 1 bis 4 bewerten.</div>
              </div>
            </div>
          </div>
        </div>
      )}
      {adding && data && <AddCardsSheet subjects={data.bySubject} onClose={() => setAdding(false)} />}
    </>
  );
}

/* ------------------------------------------------------------------ Lernen */

export function CardsStudy({ subjectId }: { subjectId?: number }) {
  const { subject, running, startTimer } = useStore();
  const [queue, setQueue] = useState<QueueCard[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(0);
  const [reviews, setReviews] = useState(0);
  const [again, setAgain] = useState(0);
  const [edit, setEdit] = useState<FlashCard | null>(null);
  const offlineNoted = useRef(false);
  const sub = subjectId ? subject(subjectId) : undefined;

  const load = useCallback(async () => {
    try {
      setQueue(await api<QueueCard[]>(`/cards/queue${subjectId ? `?subject=${subjectId}` : ""}`));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [subjectId]);
  useEffect(() => {
    void load();
  }, [load]);

  const card = queue?.[0];
  const rate = useCallback(
    async (r: CardRating) => {
      if (!card || busy) return;
      setBusy(true);
      try {
        const updated = await post<QueueCard>(`/cards/${card.id}/review`, {
          rating: r,
        });
        setQueue((q) => {
          const rest = (q ?? []).slice(1);
          // Vergessene Karten kommen in dieser Runde noch einmal (hinten angestellt)
          if (r === 1) return [...rest, updated];
          return rest;
        });
        setReviews((n) => n + 1);
        if (r === 1) setAgain((n) => n + 1);
        else setFinished((n) => n + 1);
        setShown(false);
      } catch (e) {
        if (e instanceof QueuedError) {
          // ohne Netz: Bewertung ist gemerkt, weiter mit der nächsten Karte
          setQueue((q) => {
            const rest = (q ?? []).slice(1);
            return r === 1 ? [...rest, card] : rest;
          });
          setReviews((n) => n + 1);
          if (r === 1) setAgain((n) => n + 1);
          else setFinished((n) => n + 1);
          setShown(false);
          if (!offlineNoted.current) toast("Keine Verbindung zu Orbit: Bewertungen werden gemerkt und später gesendet.");
          offlineNoted.current = true;
        } else toast(errorText(e));
      } finally {
        setBusy(false);
      }
    },
    [card, busy],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".sheet-backdrop, .palette-backdrop")) return;
      if (!card) return;
      if (!shown && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setShown(true);
      } else if (shown && /^[1-4]$/.test(e.key)) {
        e.preventDefault();
        void rate(Number(e.key) as CardRating);
      } else if (shown && e.key === " ") {
        e.preventDefault();
        void rate(3);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, shown, rate]);

  useEffect(() => {
    if (queue && queue.length === 0 && reviews > 0) refreshAll();
  }, [queue, reviews]);

  const total = finished + (queue?.length ?? 0);
  const backTo = subjectId ? `/lernen/fach/${subjectId}` : "/karten";
  const cardSubject = card ? subject(card.subject_id) : undefined;

  return (
    <div data-own-keys="1">
      <PageHead title={sub ? sub.code : "Karteikarten"} sub={`${sub ? "Karteikarten" : "Alle Fächer"}${queue && queue.length > 0 ? ` · ${queue.length} offen` : ""}`} backTo={backTo}>
        {!running && queue && queue.length > 0 && (
          <button
            className="btn small"
            onClick={() =>
              void startTimer({
                subject_id: subjectId ?? card?.subject_id ?? null,
                activity: "Wiederholung",
              })
            }
          >
            <IconPlay /> Timer
          </button>
        )}
      </PageHead>
      {error && <ErrorBox error={error} onRetry={load} />}
      {!queue && !error && <Spinner />}
      {queue && (
        <div className="study">
          {total > 0 && <Progress value={total ? finished / total : 0} color={cardSubject ? themed(cardSubject.color) : undefined} />}
          {card ? (
            <>
              <div className="flashcard card">
                <div className="hstack between small muted" style={{ marginBottom: 12 }}>
                  <span>{cardSubject && <SubjectChip code={cardSubject.code} color={cardSubject.color} />}</span>
                  <span>{card.last_reviewed ? (card.reps === 0 ? "nochmal" : "Wiederholung") : "neu"}</span>
                </div>
                <div className="fc-front">{card.front}</div>
                {shown && (
                  <>
                    <hr className="fc-line" />
                    <div className="fc-back">{card.back}</div>
                  </>
                )}
                <button className="btn ghost small fc-edit" onClick={() => setEdit(card)}>
                  Bearbeiten
                </button>
              </div>
              {!shown ? (
                <button className="btn primary block fc-show" onClick={() => setShown(true)}>
                  Antwort zeigen <kbd>Leertaste</kbd>
                </button>
              ) : (
                <div className="rate-row">
                  {RATINGS.map(({ r, label, cls }) => (
                    <button key={r} className={`btn rate ${cls}`} disabled={busy} onClick={() => void rate(r)}>
                      <span>{label}</span>
                      <span className="tiny">{card.previews[r]}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="card" style={{ textAlign: "center", padding: "32px 20px" }}>
              <IconCards style={{ width: 40, height: 40, color: "var(--text2)" }} />
              {reviews > 0 ? (
                <>
                  <div style={{ fontSize: 22, fontWeight: 700, marginTop: 8 }}>Fertig für heute</div>
                  <div className="muted mt">
                    {plural(finished, "Karte", "Karten")} gelernt
                    {again > 0 ? `, ${again}× nochmal gebraucht` : ", alles beim ersten Mal gewusst"}.
                  </div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: 20, fontWeight: 700, marginTop: 8 }}>Nichts fällig</div>
                  <div className="muted mt">Alle Karten sind für heute durch. Neue Karten legst du beim Fach an.</div>
                </>
              )}
              <div className="hstack mt" style={{ justifyContent: "center" }}>
                <button className="btn" onClick={() => navigate(backTo)}>
                  Zurück
                </button>
                {subjectId && (
                  <Link to={`/karten/fach/${subjectId}`} className="btn">
                    Karten verwalten
                  </Link>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      {edit && (
        <EditCardSheet
          card={edit}
          onClose={() => setEdit(null)}
          onSaved={(c) => setQueue((q) => (c ? (q ?? []).map((x) => (x.id === c.id ? { ...x, ...c } : x)) : (q ?? []).filter((x) => x.id !== edit.id)))}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Verwalten */

export function CardsManage({ subjectId }: { subjectId: number }) {
  const { subject } = useStore();
  const { data, error, reload } = useApi<FlashCard[]>(`/cards?subject=${subjectId}`);
  const { data: summary } = useApi<CardSummary>("/cards/summary");
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<FlashCard | null>(null);
  const [q, setQ] = useState("");
  const s = subject(subjectId);
  const now = new Date();
  const stats = summary?.bySubject.find((x) => x.subjectId === subjectId);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    return (data ?? []).filter((c) => !n || `${c.front} ${c.back}`.toLowerCase().includes(n));
  }, [data, q]);

  const state = (c: FlashCard) => {
    if (c.suspended) return "pausiert";
    if (!c.last_reviewed) return "neu";
    const d = dayDiff(new Date(c.due_at), now);
    if (d <= 0) return "fällig";
    return `wieder ${relDay(c.due_at, now)}`;
  };

  return (
    <>
      <PageHead title={s ? s.code : "Karteikarten"} sub={s ? `Karteikarten · ${s.name}` : undefined} backTo={`/lernen/fach/${subjectId}`}>
        <button className="btn small" onClick={() => setAdding(true)}>
          <IconPlus /> Karten
        </button>
      </PageHead>
      {error && !data && <ErrorBox error={error} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="grid">
            {stats && (
              <div className="kpis">
                <div className="kpi">
                  <div className="v">{stats.due}</div>
                  <div className="l">fällig</div>
                </div>
                <div className="kpi">
                  <div className="v">{stats.fresh}</div>
                  <div className="l">neu</div>
                </div>
                <div className="kpi">
                  <div className="v">{stats.total}</div>
                  <div className="l">Karten</div>
                </div>
                <div className="kpi">
                  <div className="v">{stats.mature}</div>
                  <div className="l">sitzen (ab 21 Tagen)</div>
                </div>
              </div>
            )}
            <button className="btn primary block" disabled={!stats || stats.due + stats.fresh === 0} onClick={() => navigate(`/karten/lernen?fach=${subjectId}`)}>
              <IconPlay /> Jetzt lernen
            </button>
          </div>
          <div className="card flat">
            {data.length === 0 ? (
              <Empty>
                Noch keine Karten. Tippe sie als <code>Frage | Antwort</code> ein oder lass sie von der KI aus Folien vorschlagen (Mehr → KI).
                <div className="mt">
                  <button className="btn primary small" onClick={() => setAdding(true)}>
                    Karten anlegen
                  </button>
                </div>
              </Empty>
            ) : (
              <>
                {data.length > 8 && (
                  <div style={{ padding: "12px 12px 4px" }}>
                    <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`In ${data.length} Karten suchen`} />
                  </div>
                )}
                <div className="list">
                  {list.map((c) => (
                    <button
                      key={c.id}
                      className="row tap"
                      style={{
                        background: "none",
                        border: "none",
                        textAlign: "left",
                        width: "100%",
                        opacity: c.suspended ? 0.5 : 1,
                      }}
                      onClick={() => setEdit(c)}
                    >
                      <div className="grow">
                        <div className="title ellipsis">{c.front}</div>
                        <div className="meta ellipsis">{c.back.split("\n")[0]}</div>
                      </div>
                      <span className="tiny muted" style={{ whiteSpace: "nowrap" }}>
                        {state(c)}
                      </span>
                    </button>
                  ))}
                  {list.length === 0 && (
                    <div className="muted small" style={{ padding: 16 }}>
                      Keine Treffer.
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {adding && <AddCardsSheet subjectId={subjectId} onClose={() => setAdding(false)} />}
      {edit && <EditCardSheet card={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/* ------------------------------------------------------------------ Sheets */

export function AddCardsSheet({ subjectId, subjects, onClose }: { subjectId?: number; subjects?: CardSummary["bySubject"]; onClose: () => void }) {
  const { data: ai } = useApi<AiStatus>("/ai");
  const [sid, setSid] = useState<number | null>(subjectId ?? null);
  const [mode, setMode] = useState<"text" | "folien">("text");
  const [text, setText] = useState("");
  const [fileId, setFileId] = useState<number | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{
    title: string;
    cards: { front: string; back: string }[];
  } | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [usedTemplate, setUsedTemplate] = useState(false);
  const { data: template } = useApi<SubjectTemplate | null>(sid ? `/subjects/${sid}/template` : null);
  const parsed = parseCardLines(text);
  const nonEmptyLines = text.split("\n").filter((l) => l.trim()).length;
  // PDF-Folien des Fachs aus dem ILIAS-Ordner (PFERD), die zuletzt geänderten zuerst
  const { data: slides } = useApi<{ enabled: boolean; files: { id: number; name: string; modified: string; isNew: boolean }[] }>(mode === "folien" && sid ? `/cards/slides?subject=${sid}` : null);
  const suggest = async () => {
    setBusy(true);
    try {
      const body = fileId ? { fileId, from: Number(from) || undefined, to: Number(to) || undefined } : { text: pasted };
      const r = await post<{ file: string | null; pages: { from: number; to: number; of: number } | null; truncated: boolean; cards: { front: string; back: string }[] }>("/cards/ai", body);
      setFound({ title: r.file ? `${r.file}, Seite ${r.pages!.from} bis ${r.pages!.to} von ${r.pages!.of}` : "Eingefügter Text", cards: r.cards });
      setPicked(new Set(r.cards.map((_, i) => i)));
      if (r.truncated) toast("Der Text war lang, die KI hat nur den Anfang gesehen. Wähle für den Rest andere Seiten.");
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!sid) return;
    const cards = mode === "text" ? parsed : (found?.cards ?? []).filter((_, i) => picked.has(i));
    if (cards.length === 0) return;
    const r = await act(() =>
      post<{ created: number; skipped: number }>("/cards", {
        subjectId: sid,
        cards,
        source: mode === "folien" ? "ki" : usedTemplate ? "vorlage" : "manual",
      }),
    );
    if (r) {
      toast(`${plural(r.created, "Karte", "Karten")} angelegt${r.skipped ? `, ${r.skipped} schon vorhanden` : ""}`);
      onClose();
    }
  };

  return (
    <Sheet open onClose={onClose} title="Karten anlegen">
      <div className="stack" style={{ gap: 12 }}>
        {!subjectId && subjects && (
          <Field label="Fach">
            <select
              className="input"
              value={sid ?? ""}
              onChange={(e) => {
                setSid(Number(e.target.value) || null);
                setUsedTemplate(false);
              }}
            >
              <option value="">Fach wählen</option>
              {subjects.map((s) => (
                <option key={s.subjectId} value={s.subjectId}>
                  {s.code}
                </option>
              ))}
            </select>
          </Field>
        )}
        {ai?.configured && ai.cards && (
          <Seg
            value={mode}
            options={[
              { value: "text", label: "Als Text" },
              { value: "folien", label: "Aus Folien (KI)" },
            ]}
            onChange={setMode}
          />
        )}
        {mode === "text" ? (
          <>
            {template && (
              <TemplateOffer
                template={template}
                kind="cards"
                used={usedTemplate}
                onUse={(t) => {
                  setText((old) => (old.trim() ? `${old.trimEnd()}\n${t}` : t));
                  setUsedTemplate(true);
                }}
              />
            )}
            <div className="small muted">
              Eine Karte pro Zeile, Frage und Antwort getrennt durch <code>|</code>, <code>::</code> oder einen Tab (so kommt es aus Excel oder Anki).
            </div>
            <textarea
              className="input"
              rows={9}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"Was ist ein Prozess? | Ein Programm in Ausführung\nTLB :: Puffer für Adressübersetzungen"}
              autoFocus
            />
            {text.trim() && (
              <div className="small muted">
                {plural(parsed.length, "Karte", "Karten")} erkannt
                {nonEmptyLines > parsed.length
                  ? `, ${plural(nonEmptyLines - parsed.length, "Zeile", "Zeilen")} ohne Trenner ${nonEmptyLines - parsed.length === 1 ? "wird" : "werden"} übersprungen`
                  : ""}
                .
              </div>
            )}
          </>
        ) : (
          <>
            <div className="small muted">
              Die KI liest die gewählten Folienseiten (höchstens 15 pro Vorschlag) und schlägt Karten vor. Du wählst vor dem Anlegen aus. Die Dateien kommen aus dem ILIAS-Ordner, den PFERD aktuell hält.
            </div>
            {!sid && <div className="small">Wähle zuerst ein Fach.</div>}
            {sid && slides && slides.files.length > 0 && (
              <div className="card flat list" style={{ maxHeight: 200, overflow: "auto", background: "var(--card2)" }}>
                {slides.files.map((f) => (
                  <button key={f.id} className="row tap" style={{ background: "none", border: "none", width: "100%", textAlign: "left", fontWeight: fileId === f.id ? 700 : 400 }} onClick={() => { setFileId(fileId === f.id ? null : f.id); setFound(null); }}>
                    <div className="grow">
                      <div className="title">
                        {fileId === f.id ? "✓ " : ""}
                        {f.name}
                      </div>
                      <div className="meta">
                        {relDay(f.modified)}
                        {f.isNew ? " · neu" : ""}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
            {sid && slides && slides.files.length === 0 && <div className="small muted">Für dieses Fach liegt keine PDF im ILIAS-Ordner. Du kannst unten Folientext einfügen.</div>}
            {fileId ? (
              <div className="field-row">
                <Field label="Ab Seite">
                  <input className="input" inputMode="numeric" value={from} placeholder="1" onChange={(e) => setFrom(e.target.value)} />
                </Field>
                <Field label="Bis Seite">
                  <input className="input" inputMode="numeric" value={to} placeholder="höchstens 15 Seiten" onChange={(e) => setTo(e.target.value)} />
                </Field>
              </div>
            ) : (
              <textarea className="input" rows={4} value={pasted} placeholder="oder Folientext hier einfügen" onChange={(e) => setPasted(e.target.value)} />
            )}
            <button className="btn" disabled={!sid || busy || (!fileId && pasted.trim().length < 40)} onClick={() => void suggest()}>
              {busy ? "Die KI liest …" : "Karten vorschlagen"}
            </button>
            {found && found.cards.length > 0 && (
              <>
                <div className="small muted">
                  {found.title}: {picked.size} von {found.cards.length} gewählt
                </div>
                <div className="card flat list" style={{ maxHeight: 320, overflow: "auto", background: "var(--card2)" }}>
                  {found.cards.map((c, i) => (
                    <label key={i} className="row tap">
                      <input
                        type="checkbox"
                        checked={picked.has(i)}
                        onChange={(e) => {
                          const n = new Set(picked);
                          if (e.target.checked) n.add(i);
                          else n.delete(i);
                          setPicked(n);
                        }}
                      />
                      <div className="grow">
                        <div className="title">{c.front}</div>
                        <div className="meta">{c.back}</div>
                      </div>
                    </label>
                  ))}
                </div>
              </>
            )}
          </>
        )}
        <button className="btn primary block" disabled={!sid || (mode === "text" ? parsed.length === 0 : picked.size === 0)} onClick={() => void save()}>
          {mode === "text" ? (parsed.length ? `${plural(parsed.length, "Karte", "Karten")} anlegen` : "Anlegen") : picked.size ? `${plural(picked.size, "Karte", "Karten")} anlegen` : "Anlegen"}
        </button>
      </div>
    </Sheet>
  );
}

function EditCardSheet({ card, onClose, onSaved }: { card: FlashCard; onClose: () => void; onSaved?: (c: FlashCard | null) => void }) {
  const [front, setFront] = useState(card.front);
  const [back, setBack] = useState(card.back);
  const [paused, setPaused] = useState(Boolean(card.suspended));
  return (
    <Sheet open onClose={onClose} title="Karte bearbeiten">
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Frage">
          <textarea className="input" rows={2} value={front} onChange={(e) => setFront(e.target.value)} />
        </Field>
        <Field label="Antwort">
          <textarea className="input" rows={5} value={back} onChange={(e) => setBack(e.target.value)} />
        </Field>
        <Toggle checked={paused} onChange={setPaused} label="Pausieren (kommt nicht mehr dran)" />
        {card.last_reviewed && (
          <div className="small muted">
            {card.reps > 0 ? `Abstand ${card.interval_days} Tage` : "Wird gerade neu gelernt"} · {plural(card.lapses, "Mal", "Mal")} vergessen · zuletzt {relDay(card.last_reviewed)}
          </div>
        )}
        <button
          className="btn primary block"
          disabled={!front.trim() || !back.trim()}
          onClick={async () => {
            const r = await act(() =>
              put<FlashCard>(`/cards/${card.id}`, {
                front: front.trim(),
                back: back.trim(),
                suspended: paused,
              }),
            );
            if (r) {
              onSaved?.(r.suspended ? null : r);
              onClose();
            }
          }}
        >
          Speichern
        </button>
        <div className="hstack" style={{ gap: 8 }}>
          {card.last_reviewed && (
            <button
              className="btn"
              style={{ flex: 1 }}
              onClick={async () => {
                const r = await act(() => put<FlashCard>(`/cards/${card.id}`, { reset: true }), "Karte ist wieder neu");
                if (r) {
                  onSaved?.(r);
                  onClose();
                }
              }}
            >
              Neu lernen
            </button>
          )}
          <button
            className="btn danger"
            style={{ flex: 1 }}
            onClick={async () => {
              const r = await act(() => del(`/cards/${card.id}`), "Karte gelöscht");
              if (r) {
                onSaved?.(null);
                onClose();
              }
            }}
          >
            Löschen
          </button>
        </div>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ Kärtchen für andere Seiten */

/** Kurzer Überblick für die Fachseite. */
export function SubjectCardsCard({ subjectId }: { subjectId: number }) {
  const { data } = useApi<CardSummary>("/cards/summary");
  const [adding, setAdding] = useState(false);
  const s = data?.bySubject.find((x) => x.subjectId === subjectId);
  const n = s ? s.due + Math.min(s.fresh, data!.room ?? data!.fresh) : 0;
  return (
    <div className="card">
      <div className="card-title">
        Karteikarten
        <Link to={`/karten/fach/${subjectId}`}>{s && s.total > 0 ? "Alle" : ""}</Link>
      </div>
      {!s ? (
        <Spinner />
      ) : s.total === 0 ? (
        <div className="small muted">Für Definitionen und Sätze: Karten anlegen, Orbit fragt sie bis zur Klausur in wachsenden Abständen ab.</div>
      ) : (
        <div className="small muted">
          {s.due} fällig · {s.fresh} neu · {plural(s.total, "Karte", "Karten")}
          {s.mature ? ` · ${s.mature} sitzen` : ""}
          {s.resting && <div className="mt">Die Klausur ist vorbei, deshalb ruhen die Karten: Sie kommen nicht mehr in „Alle lernen“ und im Briefing vor. Hier kannst du sie trotzdem lernen.</div>}
        </div>
      )}
      <div className="hstack mt" style={{ gap: 8 }}>
        {n > 0 && (
          <button className="btn small primary" onClick={() => navigate(`/karten/lernen?fach=${subjectId}`)}>
            <IconPlay /> {n} lernen
          </button>
        )}
        <button className="btn small" onClick={() => setAdding(true)}>
          <IconPlus /> Karten
        </button>
      </div>
      {adding && <AddCardsSheet subjectId={subjectId} onClose={() => setAdding(false)} />}
    </div>
  );
}
