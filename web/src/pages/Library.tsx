// Bib-Platz (anny): wann ein Platz gebraucht wird, was schon gebucht ist, und die Einstellungen dazu.
import { useState } from "react";
import { useApi } from "../lib/useApi";
import { act, del, post, put } from "../lib/api";
import { addDays, hm, parseYmd, shortDate, weekdayShort } from "../lib/format";
import { Empty, ErrorBox, Field, PageHead, Toggle } from "../components/ui";
import { PageSkeleton } from "../components/Skeleton";
import { BusyButton } from "../components/Busy";
import { IconCheck, IconExternal } from "../components/Icons";
import { AnnyBookings } from "../components/AnnyBookings";

export interface LibraryPrefs {
  enabled: boolean;
  days: number[];
  url: string;
  daysAhead: number;
  remindAt: string | null;
  checkinMin: number | null;
  mergeGapMin: number;
  autoBook: boolean;
  seats: string[];
  /** Feste Wochenzeiten, unabhängig von den Lernblöcken */
  slots: SeatSlot[];
  /** Buchungsseite des Lesesaals bei anny, fürs Buchen in Orbit */
  annyRoom: string;
}

export interface SeatSlot {
  day: number;
  from: string;
  to: string;
}

export interface SeatRange {
  start: string;
  end: string;
  codes: string[];
  blocks: number;
  status: "booked" | "partly" | "open";
}

export interface SeatDay {
  date: string;
  bookable: boolean;
  /** wird heute buchbar: heute buchen */
  opensToday?: boolean;
  /** Antwort auf „Wird automatisch gebucht“ */
  decision?: "yes" | "no" | null;
  ranges: SeatRange[];
}

const WEEKDAYS: [number, string][] = [
  [1, "Mo"],
  [2, "Di"],
  [3, "Mi"],
  [4, "Do"],
  [5, "Fr"],
  [6, "Sa"],
  [0, "So"],
];

const STATUS: Record<SeatRange["status"], string> = { booked: "Gebucht", partly: "Teilweise gebucht", open: "Noch offen" };

/** Ab wann ein Tag bei anny buchbar ist (daysAhead Tage vorher), als „ab Di“. */
export function bookableFrom(date: string, daysAhead: number) {
  const d = addDays(parseYmd(date), -daysAhead);
  return `ab ${weekdayShort(d.getDay())}`;
}

/** Bei „Automatisch buchen“: „Buchen?“ mit Ja und Nein pro Tag, nur wenn der Tag buchbar ist und noch etwas offen ist. */
export function AutoBookAsk({ d, onChange }: { d: SeatDay; onChange: () => void }) {
  if (!d.bookable || !d.ranges.some((r) => r.status !== "booked")) return null;
  const set = (decision: "yes" | "no" | null, msg: string) => void act(() => put("/library/decision", { date: d.date, decision }), msg).then(onChange);
  return (
    <div className="hstack" style={{ gap: 8, flexWrap: "wrap", padding: "10px 16px 0" }}>
      {d.decision === "no" ? (
        <>
          <span className="small">Nein: Orbit bucht diesen Tag nicht.</span>
          <button className="btn small" onClick={() => set(null, "Wieder offen")}>Doch buchen</button>
        </>
      ) : d.decision === "yes" ? (
        <>
          <span className="small">Ja: wird gebucht, sobald der Platz verfügbar ist.</span>
          <button className="btn small" onClick={() => set("no", "Nein, dieser Tag wird nicht gebucht")}>Doch nicht</button>
        </>
      ) : (
        <>
          <strong>Buchen?</strong>
          <button className="btn small primary" onClick={() => set("yes", "Ja, wird gebucht")}>
            <IconCheck width={14} height={14} /> Ja
          </button>
          <button className="btn small" onClick={() => set("no", "Nein, dieser Tag wird nicht gebucht")}>Nein</button>
          <span className="small muted">Ohne Antwort bucht Orbit trotzdem.</span>
        </>
      )}
    </div>
  );
}

/** `auto`: Automatisch buchen ist an. Dann gibt es keine Knöpfe zum Von-Hand-Buchen, nur den Stand (decision = deine Antwort auf „Buchen?“). */
export function SeatRow({ r, bookable, url, onChange, from, auto }: { r: SeatRange; bookable: boolean; url: string; onChange: () => void; from?: string; auto?: { decision?: "yes" | "no" | null } }) {
  const booked = r.status === "booked";
  const chip = booked ? STATUS[r.status] : auto && bookable ? (auto.decision === "no" ? "Nein" : auto.decision === "yes" ? "Wird gebucht" : "Buchen?") : bookable ? STATUS[r.status] : `buchbar ${from ?? "später"}`;
  return (
    <div className="row seat-row">
      <div className="seat-info">
        <div className="title hstack" style={{ gap: 8 }}>
          <span style={{ whiteSpace: "nowrap" }}>
            {hm(r.start)}–{hm(r.end)}
          </span>
          <span className={`chip seat-${booked ? "booked" : bookable ? "open" : "later"}`}>{chip}</span>
        </div>
        <div className="meta">
          {r.blocks === 0 ? "Feste Zeit" : `${r.codes.join(", ")} · ${r.blocks === 1 ? "1 Lernblock" : `${r.blocks} Lernblöcke`}`}
        </div>
      </div>
      {!auto && (
        <div className="seat-actions">
          {!booked && bookable && (
            <a className="btn small" href={url} target="_blank" rel="noopener noreferrer">
              Bei anny buchen <IconExternal width={14} height={14} />
            </a>
          )}
          <button
            className={`btn small${booked ? " primary" : ""}`}
            aria-pressed={booked}
            onClick={() => void act(() => post("/library/booked", { start: r.start, end: r.end, booked: !booked }), booked ? "Als offen markiert" : "Als gebucht markiert").then(onChange)}
          >
            <IconCheck width={14} height={14} /> {booked ? "Gebucht" : "Hab gebucht"}
          </button>
        </div>
      )}
    </div>
  );
}

export interface ScriptView {
  lastRun: string;
  session: string | null;
  warnings: string[];
}

/** Was das Buchungsskript zuletzt getan hat, und Warnungen (Skript stumm, Anmeldung läuft ab). */
function ScriptCard({ script }: { script: ScriptView | null }) {
  if (!script) {
    return (
      <div className="card flat">
        <div className="small muted" style={{ padding: "12px 16px" }}>Automatisches Buchen: Noch nichts gelaufen. Nach dem nächsten Lauf steht hier, was passiert ist.</div>
      </div>
    );
  }
  return (
    <div className="card flat">
      <div className="small" style={{ padding: "12px 16px" }}>
        <div>{script.lastRun}</div>
        {script.session && <div className="muted">{script.session}</div>}
        {script.warnings.map((w) => (
          <div key={w} style={{ marginTop: 6, color: "var(--bad)" }}>{w}</div>
        ))}
      </div>
    </div>
  );
}

export interface AnnyStatus {
  configured: boolean;
  until: string | null;
  room: string;
}

/** Anmelden ohne Skript: der Wert eines Cookies aus dem Browser. Skript und sitzung.json bleiben als zweiter Weg. */
function AnnyLogin({ room, busy, token, setToken, send, upload }: { room: string; busy: boolean; token: string; setToken: (v: string) => void; send: (t: string) => Promise<void>; upload: (f: File | undefined) => Promise<void> }) {
  const link = room.trim().replace(/[?#].*$/, "") || "https://anny.eu/book/…";
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div>
        <strong>Anmelden im Browser (am Computer)</strong>
        <ol style={{ margin: "6px 0 0", paddingLeft: 18 }}>
          <li>
            Öffne ein <strong>privates Fenster</strong> (Strg+Umschalt+N, in Firefox Strg+Umschalt+P) und gehe zur{" "}
            <a href={link} target="_blank" rel="noopener noreferrer">Buchungsseite bei anny</a>. Melde dich mit deinem KIT-Konto an (auch Zwei-Faktor).
          </li>
          <li>
            Drücke F12, öffne <strong>Anwendung</strong> (Chrome, Edge) oder <strong>Speicher</strong> (Firefox), dann <strong>Cookies → anny.eu</strong>. Kopiere den <strong>Wert</strong> des Cookies <code>anny_shop_refresh_token</code> (Doppelklick auf den Wert, dann Strg+C).
          </li>
          <li>
            Füge ihn hier ein und speichere. Schließe das private Fenster danach, <strong>ohne dich bei anny abzumelden</strong>.
          </li>
        </ol>
      </div>
      <input className="input" value={token} placeholder="Wert von anny_shop_refresh_token" autoComplete="off" spellCheck={false} onChange={(e) => setToken(e.target.value)} />
      <BusyButton className="btn primary block" busy={busy} busyText="Prüfe bei anny …" disabled={!token.trim()} onClick={() => void send(token)}>
        Anmeldung speichern
      </BusyButton>
      <div className="muted">Am Handy geht das nicht, dort fehlen die Entwicklerwerkzeuge. Nimm dafür einmal einen Computer.</div>
      <details>
        <summary>Alternative für Entwickler: Skript und Datei sitzung.json</summary>
        <div className="stack" style={{ gap: 8, marginTop: 8 }}>
          <div>
            Im Ordner <code>scripts/bib-buchen</code> des Orbit-Projekts (nur wer den Quellcode hat): <code>npm install</code>, dann <code>node bib-buchen.mjs --anmelden --annyurl "{link}"</code>. Es entsteht die Datei <code>sitzung.json</code>, die du hier hochlädst.
          </div>
          <label className="btn block" style={{ textAlign: "center" }}>
            sitzung.json hochladen
            <input type="file" accept=".json,application/json" hidden disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
          </label>
        </div>
      </details>
    </div>
  );
}

/** Automatisch buchen in Orbit: eigene anny-Anmeldung pro Konto (Cookie-Wert oder sitzung.json), Orbit bucht dann selbst. */
function AnnyCard({ anny, onChange }: { anny: AnnyStatus; onChange: () => void }) {
  const [room, setRoom] = useState(anny.room);
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<string[] | null>(null);
  const saveRoom = () => {
    if (room.trim() !== anny.room) void act(() => put("/library/prefs", { annyRoom: room.trim() }), "Link gespeichert").then(onChange);
  };
  const [token, setToken] = useState("");
  const [renew, setRenew] = useState(false);
  // Entweder der Wert des Cookies (aus dem Browser) oder der Inhalt der Datei sitzung.json
  const send = async (text: string) => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      const r = await act(() => put<{ bookings: number }>("/library/anny/session", { file: text }), "Anmeldung bei anny gespeichert");
      if (r) {
        setToken("");
        setRenew(false);
        onChange();
      }
    } finally {
      setBusy(false);
    }
  };
  const upload = async (file: File | undefined) => {
    if (file) await send(await file.text());
  };
  const login = <AnnyLogin room={room} busy={busy} token={token} setToken={setToken} send={send} upload={upload} />;
  return (
    <div className="card">
      <div className="card-title">Anmeldung bei anny (für „Automatisch buchen“)</div>
      <div className="stack small" style={{ gap: 10 }}>
        <div className="muted">
          Orbit bucht mit deiner eigenen anny-Anmeldung, jedes Konto mit seiner. Gespeichert wird kein KIT-Passwort, sondern die Sitzung von anny (nur in der Datenbank dieses Kontos, nie wieder angezeigt, nicht in der Sicherung zum Herunterladen). Wer Zugriff auf den Server hat, könnte damit in deinem Namen buchen.
        </div>
        <Field label="Buchungsseite des Lesesaals" hint="Der Link, den du bei anny zum Buchen öffnest (…anny.eu/book/…).">
          <input className="input" value={room} placeholder="https://anny.eu/book/…" inputMode="url" onChange={(e) => setRoom(e.target.value)} onBlur={saveRoom} />
        </Field>
        {anny.configured ? (
          <>
            <div>
              Angemeldet. {anny.until ? `Die Anmeldung wird bei jedem Lauf verlängert und gilt zurzeit bis ${shortDate(anny.until)}.` : ""} Orbit sieht morgens um 6:02 und abends ab 20:01 nach offenen Zeiten.
            </div>
            <div className="hstack" style={{ flexWrap: "wrap" }}>
              <BusyButton
                className="btn primary"
                busy={busy}
                op="POST /library/anny/run"
                busyText="Einen Moment …"
                onClick={async () => {
                  setBusy(true);
                  try {
                    const r = await act(() => post<{ lines: string[] }>("/library/anny/run", {}));
                    if (r) {
                      setLines(r.lines);
                      onChange();
                    }
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Jetzt nachsehen und buchen
              </BusyButton>
              <button className="btn" aria-expanded={renew} onClick={() => setRenew(!renew)}>
                Neu anmelden
              </button>
              <button className="btn danger" onClick={() => confirm("Anmeldung bei anny aus Orbit entfernen? Dann bucht Orbit nicht mehr.") && void act(() => del("/library/anny/session"), "Anmeldung entfernt").then(onChange)}>
                Entfernen
              </button>
            </div>
            {renew && login}
            {lines && <pre className="small" style={{ whiteSpace: "pre-wrap", margin: 0 }}>{lines.join("\n")}</pre>}
          </>
        ) : (
          login
        )}
      </div>
    </div>
  );
}

export function Library() {
  const { data, error, reload } = useApi<{ prefs: LibraryPrefs; days: SeatDay[]; script?: ScriptView | null; anny?: AnnyStatus }>("/library");
  if (!data) return error ? <ErrorBox error={error} onRetry={() => void reload()} /> : <><PageHead title="Bib-Platz" sub="Lernplätze in der KIT-Bibliothek über anny" /><PageSkeleton /></>;
  return (
    <>
      <PageHead title="Bib-Platz" sub="Lernplätze in der KIT-Bibliothek über anny" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          {data.prefs.enabled && data.prefs.autoBook && <ScriptCard script={data.script ?? null} />}
          {data.anny?.configured && <AnnyBookings reloadKey={String(data.anny.until)} />}
          {data.prefs.enabled ? (
            data.days.length === 0 ? (
              <div className="card">
                <Empty>{data.prefs.slots.length ? "In den nächsten Tagen liegt keine deiner festen Bib-Zeiten an." : "Trage unten bei „Wann brauchst du einen Platz?“ ein, wann du in der Bib sein willst, zum Beispiel Montag 9:45–14:00. Ohne feste Zeiten richtet sich Orbit nach deinen Lernblöcken."}</Empty>
              </div>
            ) : (
              data.days.map((d) => (
                <div key={d.date} className="card flat">
                  <div className="card-title" style={{ padding: "14px 16px 0" }}>
                    {shortDate(d.date)}
                    {!d.bookable && <span className="small muted">buchbar {bookableFrom(d.date, data.prefs.daysAhead)}</span>}
                    {!data.prefs.autoBook && d.opensToday && d.ranges.some((r) => r.status !== "booked") && <span className="chip seat-open">Heute buchen</span>}
                  </div>
                  {data.prefs.autoBook && <AutoBookAsk d={d} onChange={() => void reload()} />}
                  <div className="list">
                    {d.ranges.map((r) => (
                      <SeatRow key={r.start} r={r} bookable={d.bookable} auto={data.prefs.autoBook ? { decision: d.decision } : undefined} from={bookableFrom(d.date, data.prefs.daysAhead)} url={data.prefs.annyRoom || data.prefs.url} onChange={() => void reload()} />
                    ))}
                  </div>
                </div>
              ))
            )
          ) : (
            <div className="card">
              <p style={{ marginTop: 0 }}>
                Orbit sagt dir, wann du für deine Lernblöcke einen Platz in der Bib brauchst, erinnert dich, sobald die Tage bei anny buchbar sind, und kurz vorher an den Check-in.
              </p>
              <button className="btn primary block" style={{ marginBottom: 12 }} onClick={() => void act(() => put("/library/prefs", { ...data.prefs, enabled: true }), "Bib-Platz ist an").then(() => void reload())}>
                Bib-Platz einschalten
              </button>
              <p className="small muted" style={{ marginBottom: 0 }}>
                Gebucht wird bei anny selbst mit deinem KIT-Konto. Mit „Hab gebucht“ merkt sich Orbit die Buchung. Steht die Buchung als „Lernplatz“ oder „Einzelarbeitsplatz“ in deinem Kalender, erkennt Orbit sie auch so.
              </p>
            </div>
          )}
          {/* Einrichten steht unten: oben stehen die Buchungen und die Tage, für die ein Platz fehlt */}
          {data.prefs.enabled && <BookingCard key={JSON.stringify([data.prefs.slots, data.prefs.autoBook, data.prefs.seats])} initial={data.prefs} onSaved={() => void reload()} />}
          {data.prefs.enabled && data.prefs.autoBook && data.anny && <AnnyCard key={JSON.stringify([data.anny.configured, data.anny.room])} anny={data.anny} onChange={() => void reload()} />}
          <div className="small muted" style={{ padding: "0 4px" }}>
            Einzelplätze in der KIT-Bibliothek Süd: ab 3 Tage vorher buchbar und schnell weg, deshalb erinnert Orbit dich an dem Tag, an dem sie buchbar werden. Höchstens 5 Stunden pro Buchung. Gebuchte Lernblöcke bleiben beim Neuplanen liegen. Check-in am Terminal im Erdgeschoss (Neubau) mit dem QR-Code, sonst verfällt der Platz 15 Minuten nach Beginn. Mit der Anmeldung bei anny zeigt Orbit den QR-Code oben bei deinen Buchungen.
          </div>
        </div>
        <LibrarySettings key={JSON.stringify([data.prefs.enabled, data.prefs.days, data.prefs.url, data.prefs.remindAt, data.prefs.checkinMin, data.prefs.mergeGapMin, data.prefs.slots.length > 0])} initial={data.prefs} onSaved={() => void reload()} />
      </div>
    </>
  );
}

/** Das Wichtigste gleich oben: feste Zeiten, Automatik und Wunschplätze, alles wird sofort gespeichert */
function BookingCard({ initial, onSaved }: { initial: LibraryPrefs; onSaved: () => void }) {
  const [p, setP] = useState(initial);
  const [seatsText, setSeatsText] = useState(initial.seats.join("\n"));
  // Nur die eigenen Felder senden: der Server führt sie mit dem Rest zusammen, so überschreibt die Karte nichts, was in „Weitere Einstellungen“ gespeichert wurde
  const save = (patch: Partial<Pick<LibraryPrefs, "slots" | "autoBook" | "seats">>, msg = "Gespeichert") => {
    setP({ ...p, ...patch });
    void act(() => put("/library/prefs", patch), msg).then(onSaved);
  };
  const seats = seatsText.split("\n").map((x) => x.trim()).filter(Boolean);
  const seatsChanged = seats.join("\n") !== p.seats.join("\n");
  return (
    <div className="card">
      <div className="card-title">Wann brauchst du einen Platz?</div>
      <SlotEditor slots={p.slots} onChange={(slots) => save({ slots })} />
      <div className="hstack between mt" style={{ flexWrap: "nowrap" }}>
        <span>
          Automatisch buchen
          <span className="small muted" style={{ display: "block" }}>
            {p.slots.length ? "Orbit bucht diese Zeiten, sobald anny sie freigibt. Dafür meldest du dich darunter bei anny an." : "Trage hier feste Zeiten ein, sonst richtet sich die Buchung nach deinen Lernblöcken."}
          </span>
        </span>
        <Toggle checked={p.autoBook} onChange={(v) => save({ autoBook: v }, v ? "Automatisch buchen ist an" : "Automatisch buchen ist aus")} label="Automatisch buchen" />
      </div>
      {p.autoBook && (
        <label className="field mt">
          Wunschplätze, der beliebteste zuerst
          <textarea className="input" rows={4} value={seatsText} placeholder={"A2.186\nA2.141\nA2.162"} onChange={(e) => setSeatsText(e.target.value)} />
          <span className="small muted">Ein Platz pro Zeile, so wie anny ihn anzeigt (die Raumnummer reicht). Orbit nimmt den ersten, der frei ist. Ohne Angabe nimmt es den ersten freien Platz.</span>
          {seatsChanged && (
            <button type="button" className="btn small primary" style={{ alignSelf: "flex-start" }} onClick={() => save({ seats })}>
              Plätze speichern
            </button>
          )}
        </label>
      )}
    </div>
  );
}

/** Feste Wochenzeiten für den Bib-Platz, zum Beispiel Montag 9:45–14:00 */
function SlotEditor({ slots, onChange }: { slots: SeatSlot[]; onChange: (s: SeatSlot[]) => void }) {
  const [day, setDay] = useState(1);
  const [from, setFrom] = useState("09:45");
  const [to, setTo] = useState("14:00");
  const sorted = [...slots].sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7) || a.from.localeCompare(b.from));
  const label = (d: number) => WEEKDAYS.find(([n]) => n === d)?.[1] ?? "";
  return (
    <div>
      <div style={{ marginBottom: 6 }}>Feste Bib-Zeiten pro Woche</div>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Wenn du hier Zeiten einträgst, richten sich Anzeige, Erinnerung und automatische Buchung nur nach ihnen und nicht mehr nach deinen Lernblöcken. Ein Platz lässt sich höchstens 5 Stunden buchen. Änderungen gelten sofort.
      </div>
      {sorted.length > 0 && (
        <div className="stack" style={{ gap: 6, marginBottom: 8 }}>
          {sorted.map((s) => (
            <div key={`${s.day}-${s.from}`} className="hstack between" style={{ flexWrap: "nowrap" }}>
              <span>
                {label(s.day)} {s.from}–{s.to}
              </span>
              <button type="button" className="btn small" aria-label={`${label(s.day)} ${s.from} bis ${s.to} entfernen`} onClick={() => onChange(slots.filter((x) => x !== s))}>
                Entfernen
              </button>
            </div>
          ))}
        </div>
      )}
      <div className="hstack" style={{ flexWrap: "wrap", gap: 6 }}>
        <select className="input" style={{ width: "auto" }} value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="Wochentag">
          {WEEKDAYS.map(([d, l]) => (
            <option key={d} value={d}>
              {l}
            </option>
          ))}
        </select>
        <input className="input" type="time" style={{ width: 110 }} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Beginn" />
        <input className="input" type="time" style={{ width: 110 }} value={to} onChange={(e) => setTo(e.target.value)} aria-label="Ende" />
        <button type="button" className="btn small" disabled={!from || !to || slots.some((s) => s.day === day && s.from === from && s.to === to)} onClick={() => onChange([...slots, { day, from, to }])}>
          Hinzufügen
        </button>
      </div>
    </div>
  );
}

function LibrarySettings({ initial, onSaved }: { initial: LibraryPrefs; onSaved: () => void }) {
  const [p, setP] = useState(initial);
  const save = (next: LibraryPrefs) => {
    const { enabled, days, url, remindAt, checkinMin, mergeGapMin } = next;
    void act(() => put("/library/prefs", { enabled, days, url, remindAt, checkinMin, mergeGapMin }), "Gespeichert").then(onSaved);
  };
  return (
    <div className="card">
      <div className="card-title">Einstellungen</div>
      <div className="stack" style={{ gap: 14 }}>
        <div className="hstack between" style={{ flexWrap: "nowrap" }}>
          <span>Bib-Platz nutzen</span>
          <Toggle
            checked={p.enabled}
            onChange={(v) => {
              const next = { ...p, enabled: v };
              setP(next);
              save(next);
            }}
            label="Bib-Platz nutzen"
          />
        </div>
        {p.slots.length === 0 && (
        <div>
          <div className="small muted" style={{ marginBottom: 6 }}>
            An diesen Tagen lernst du in der Bib
          </div>
          <div role="group" aria-label="Bib-Tage" style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 6 }}>
            {WEEKDAYS.map(([d, l]) => {
              const on = p.days.includes(d);
              return (
                <button key={d} type="button" className={`btn small${on ? " primary" : ""}`} aria-pressed={on} onClick={() => setP({ ...p, days: on ? p.days.filter((x) => x !== d) : [...p.days, d].sort() })}>
                  {l}
                </button>
              );
            })}
          </div>
        </div>
        )}
        <div className="hstack between" style={{ flexWrap: "nowrap" }}>
          <span>{p.autoBook ? "Nachfrage „Buchen?“" : "Erinnerung zum Buchen"}</span>
          <span className="hstack" style={{ flexWrap: "nowrap" }}>
            {p.remindAt !== null && <input className="input" type="time" style={{ width: 110 }} value={p.remindAt} onChange={(e) => setP({ ...p, remindAt: e.target.value || "08:30" })} />}
            <Toggle checked={p.remindAt !== null} onChange={(v) => setP({ ...p, remindAt: v ? "08:30" : null })} label={p.autoBook ? "Nachfrage Buchen" : "Erinnerung zum Buchen"} />
          </span>
        </div>
        <div className="hstack between" style={{ flexWrap: "nowrap" }}>
          <span>Check-in-Erinnerung</span>
          <span className="hstack" style={{ flexWrap: "nowrap" }}>
            {p.checkinMin !== null && (
              <select className="input" style={{ width: "auto" }} value={p.checkinMin} onChange={(e) => setP({ ...p, checkinMin: Number(e.target.value) })}>
                {[5, 10, 15, 20, 30].map((m) => (
                  <option key={m} value={m}>
                    {m} min vorher
                  </option>
                ))}
              </select>
            )}
            <Toggle checked={p.checkinMin !== null} onChange={(v) => setP({ ...p, checkinMin: v ? 15 : null })} label="Check-in-Erinnerung" />
          </span>
        </div>
        <button className="btn primary block" onClick={() => save(p)}>
          Speichern
        </button>
      </div>
    </div>
  );
}
