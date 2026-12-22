// Bib-Platz auf einen Blick: nächste Buchung, Check-in, was heute offen ist, Stand des automatischen Buchens und der Anmeldung,
// dazu deine Buchungen bei anny (kommende, vergangene einklappbar) mit Stornieren. Die Buchungen kommen nur mit eingerichteter Anmeldung bei anny.
import { useState } from "react";
import { renderSVG } from "uqr";
import { useApi } from "../lib/useApi";
import { act, post } from "../lib/api";
import { dur, hm, longDate, plural, relDay, shortDate, ymd } from "../lib/format";
import { IconExternal } from "./Icons";
import { Sheet } from "./ui";
import type { AnnyStatus, LibraryPrefs, ScriptView, SeatDay } from "../pages/Library";

export interface AnnyBooking {
  id: number | string;
  number: string | null;
  start: string;
  end: string;
  seat: string;
  seatName: string;
  code: string | null;
  checkedIn: boolean;
  status: string;
  room: string | null;
  service: string | null;
  durationMin: number;
  checkedInAt: string | null;
  checkedOutAt: string | null;
  createdAt: string | null;
  canceledAt: string | null;
  note: string | null;
  /** Von Orbit selbst gebucht oder bei anny (von Hand oder per Skript) */
  origin: "orbit" | "anny";
  /** Orbit hat die Zeit als gebucht vermerkt */
  inOrbit: boolean;
  checkinUntil: string;
  canCancel: boolean;
}

interface BookingsData {
  configured: boolean;
  bookings: AnnyBooking[];
  past: AnnyBooking[];
  error: string | null;
  expired: boolean;
  pastError: string | null;
  fetchedAt: string | null;
  link: string;
}

const STATUS_TEXT: Record<string, string> = {
  reserved: "Reserviert",
  requested: "Angefragt, wartet auf Freigabe",
  accepted: "Bestätigt",
  rejected: "Abgelehnt",
  canceled: "Storniert",
  expired: "Verfallen, nicht eingecheckt",
};

const t = (iso: string) => hm(iso).replace(/^0/, "");
const range = (b: { start: string; end: string }) => `${t(b.start)}–${t(b.end)}`;
const seatOf = (b: AnnyBooking) => b.seat || b.seatName || "unbekannt";

/** „Platz A2.186 am Mo 21.12., 9:45–14:00“ */
const label = (b: AnnyBooking) => `Platz ${seatOf(b)} am ${shortDate(b.start)}, ${range(b)}`;

/** „in 25 Minuten“, „in 3 Stunden“, sonst „heute“, „morgen“ oder der Wochentag */
function whenText(start: string, now: Date): string {
  const min = Math.round((Date.parse(start) - now.getTime()) / 60_000);
  if (min <= 0) return "läuft gerade";
  if (min < 60) return `in ${plural(min, "Minute", "Minuten")}`;
  if (min < 6 * 60) return `in ${plural(Math.round(min / 60), "Stunde", "Stunden")}`;
  return relDay(start, now);
}

function Qr({ code }: { code: string }) {
  // schwarz auf weiß, auch im dunklen Design, sonst liest das Terminal ihn nicht
  const svg = renderSVG(code, { border: 2, blackColor: "#000000", whiteColor: "#ffffff" });
  return <div role="img" aria-label="QR-Code zum Einchecken" style={{ width: 220, maxWidth: "100%", borderRadius: 8, overflow: "hidden", lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Hinweis zum Check-in einer kommenden Buchung: Text und ob er dringend ist */
function checkinHint(b: AnnyBooking, now: Date): { text: string; urgent: boolean } {
  if (b.checkedIn) return { text: `Eingecheckt${b.checkedInAt ? ` um ${t(b.checkedInAt)} Uhr` : ""}.`, urgent: false };
  const until = Date.parse(b.checkinUntil);
  if (now.getTime() > until) return { text: `Der Check-in war bis ${t(b.checkinUntil)} Uhr möglich. Der Platz kann verfallen sein, sieh bei anny nach.`, urgent: true };
  if (Date.parse(b.start) - now.getTime() <= 60 * 60_000) return { text: `Jetzt am Terminal einchecken, spätestens bis ${t(b.checkinUntil)} Uhr, sonst verfällt der Platz.`, urgent: true };
  return { text: `Check-in am Terminal bis ${t(b.checkinUntil)} Uhr (15 Minuten nach Beginn), sonst verfällt der Platz.`, urgent: false };
}

/** Die Zeile „Heute“: was heute noch offen ist */
function todayText(days: SeatDay[], now: Date): string {
  const day = days.find((d) => d.date === ymd(now));
  if (!day) return "Heute ist keine Bib-Zeit geplant.";
  const open = day.ranges.filter((r) => r.status !== "booked");
  if (!open.length) return "Heute ist alles gebucht.";
  const list = open.map((r) => range(r)).join(" und ");
  if (day.decision === "no") return `Heute offen: ${list}. Du hast „Nein“ gesagt, Orbit bucht nicht.`;
  return `Heute noch offen: ${list}.`;
}

function ExpiryLine({ anny, expired, autoBook, script, now }: { anny: AnnyStatus | undefined; expired: boolean; autoBook: boolean; script: ScriptView | null; now: Date }) {
  if (!anny?.configured) {
    return (
      <div>
        <span className="muted">Anmeldung bei anny: </span>
        <strong>nicht eingerichtet.</strong> {autoBook ? "Ohne sie kann Orbit weder buchen noch Buchungen zeigen oder stornieren." : "Mit ihr zeigt Orbit hier deine Buchungen und kann sie stornieren."} Du richtest sie unten bei „Anmeldung bei anny“ ein.
      </div>
    );
  }
  if (expired) return <div style={{ color: "var(--bad)" }}>Anmeldung bei anny: abgelaufen. Melde dich unten neu an.</div>;
  if (!anny.until) return <div><span className="muted">Anmeldung bei anny: </span>eingerichtet{script?.session ? `. ${script.session}` : ""}.</div>;
  const days = Math.ceil((Date.parse(anny.until) - now.getTime()) / 86_400_000);
  if (days <= 0) return <div style={{ color: "var(--bad)" }}>Anmeldung bei anny: läuft ab oder ist abgelaufen. Melde dich unten neu an.</div>;
  const soon = days <= 2;
  return (
    <div style={soon ? { color: "var(--bad)" } : undefined}>
      <span className={soon ? undefined : "muted"}>Anmeldung bei anny: </span>
      gilt noch bis {shortDate(anny.until)} ({days === 1 ? "morgen zu Ende" : `${days} Tage`}). {soon ? "Sie läuft bald ab: melde dich unten neu an." : "Sie wird bei jedem Lauf verlängert."}
    </div>
  );
}

function Overview({ data, prefs, days, script, anny, now }: { data: BookingsData | undefined; prefs: LibraryPrefs; days: SeatDay[]; script: ScriptView | null; anny: AnnyStatus | undefined; now: Date }) {
  const next = data?.bookings[0];
  const [qr, setQr] = useState(false);
  const hint = next ? checkinHint(next, now) : null;
  return (
    <div className="card">
      <div className="card-title">Bib-Platz auf einen Blick</div>
      <div className="stack" style={{ gap: 10 }}>
        {next ? (
          <div>
            <div className="small muted">Nächste Buchung · {whenText(next.start, now)}</div>
            <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.25 }}>
              {longDate(next.start)}, {range(next)}
            </div>
            <div>
              Platz {next.seatName || next.seat}
              {next.room ? ` · ${next.room}` : ""} · {dur(next.durationMin)}
            </div>
            {hint && <div className="small" style={{ marginTop: 6, color: hint.urgent ? "var(--bad)" : undefined, fontWeight: hint.urgent ? 600 : undefined }}>{hint.text}</div>}
            {next.code && !next.checkedIn && (
              <div style={{ marginTop: 8 }}>
                <button className="btn small" aria-expanded={qr} onClick={() => setQr(!qr)}>
                  {qr ? "QR-Code ausblenden" : "QR-Code zum Einchecken"}
                </button>
                {qr && (
                  <div className="stack" style={{ alignItems: "flex-start", paddingTop: 10 }}>
                    <Qr code={next.code} />
                    <div className="small muted">
                      Am Terminal im Erdgeschoss (Neubau) scannen. Code: <span style={{ fontFamily: "monospace" }}>{next.code}</span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div>
            <div style={{ fontSize: 18, fontWeight: 600 }}>{!anny?.configured ? "Buchungen bei anny sind hier noch nicht sichtbar." : data?.error ? "Die Buchungen bei anny lassen sich gerade nicht laden." : "Keine kommende Buchung bei anny."}</div>
          </div>
        )}
        <div className="stack small" style={{ gap: 6 }}>
          <div>{todayText(days, now)}</div>
          <div>
            <span className="muted">Automatisch buchen: </span>
            {prefs.autoBook ? <strong>an.</strong> : <strong>aus.</strong>} {prefs.autoBook ? (script ? script.lastRun : "Noch nichts gelaufen. Nach dem nächsten Lauf steht hier, was passiert ist.") : "Du buchst selbst bei anny, mit „Hab gebucht“ merkt sich Orbit es."}
          </div>
          {prefs.autoBook && script?.warnings.map((w) => <div key={w} style={{ color: "var(--bad)" }}>{w}</div>)}
          <ExpiryLine anny={anny} expired={!!data?.expired} autoBook={prefs.autoBook} script={script} now={now} />
          {data?.fetchedAt && <div className="muted">Stand von anny: {t(data.fetchedAt)} Uhr. Freie Plätze oder die Auslastung liefert die Schnittstelle von anny nicht mit.</div>}
        </div>
      </div>
    </div>
  );
}

function BookingRow({ b, now, link, onCancel }: { b: AnnyBooking; now: Date; link: string; onCancel: (b: AnnyBooking) => void }) {
  const [more, setMore] = useState(false);
  const hint = checkinHint(b, now);
  return (
    <div className="row" style={{ display: "block" }}>
      <div className="hstack" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="title">
            {longDate(b.start)}, {range(b)}
          </div>
          <div className="meta">
            Platz {b.seatName || b.seat || "unbekannt"}
            {b.room ? ` · ${b.room}` : ""}
            {b.durationMin ? ` · ${dur(b.durationMin)}` : ""}
          </div>
          <div className="hstack" style={{ gap: 6, marginTop: 6 }}>
            <span className={`chip seat-${b.status === "accepted" || b.status === "reserved" ? "booked" : "open"}`}>{STATUS_TEXT[b.status] ?? (b.status || "Status unbekannt")}</span>
            <span className="chip">{b.origin === "orbit" ? "Von Orbit gebucht" : "Bei anny gebucht (von Hand oder Skript)"}</span>
            {!b.inOrbit && <span className="chip seat-later">In Orbit nicht als gebucht vermerkt</span>}
          </div>
        </div>
        <div className="hstack" style={{ gap: 6 }}>
          <button className="btn small" aria-expanded={more} onClick={() => setMore(!more)}>
            {more ? "Weniger" : "Einzelheiten"}
          </button>
          {b.canCancel && (
            <button className="btn small danger" onClick={() => onCancel(b)}>
              Stornieren
            </button>
          )}
        </div>
      </div>
      <div className="small" style={{ marginTop: 6, color: hint.urgent ? "var(--bad)" : undefined }}>{hint.text}</div>
      {more && (
        <div className="stack small" style={{ gap: 4, paddingTop: 10 }}>
          {b.number && <div><span className="muted">Buchungsnummer: </span>{b.number}</div>}
          {b.service && <div><span className="muted">Dienst: </span>{b.service}</div>}
          {b.createdAt && <div><span className="muted">Gebucht am: </span>{shortDate(b.createdAt)}, {t(b.createdAt)} Uhr</div>}
          {b.note && <div><span className="muted">Deine Notiz: </span>{b.note}</div>}
          {b.code && (
            <div>
              <span className="muted">Check-in-Code: </span>
              <span style={{ fontFamily: "monospace" }}>{b.code}</span>
            </div>
          )}
          {!b.inOrbit && <div className="muted">Orbit hat diese Zeit nicht als gebucht vermerkt. Beim nächsten Nachsehen übernimmt Orbit sie, wenn sie zu deinen festen Zeiten passt.</div>}
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer">
              Buchungsseite bei anny öffnen <IconExternal width={14} height={14} />
            </a>
          )}
          <div className="muted">Die Buchung selbst findest du bei anny unter „Buchungen“.</div>
        </div>
      )}
    </div>
  );
}

function PastRow({ b }: { b: AnnyBooking }) {
  const state =
    b.status === "canceled" ? `Storniert${b.canceledAt ? ` am ${shortDate(b.canceledAt)}` : ""}` : b.status === "rejected" || b.status === "expired" ? STATUS_TEXT[b.status] : b.checkedIn ? `Eingecheckt${b.checkedInAt ? ` um ${t(b.checkedInAt)} Uhr` : ""}` : "Nicht eingecheckt";
  return (
    <div className="row" style={{ display: "block" }}>
      <div className="title">
        {longDate(b.start)}, {range(b)}
      </div>
      <div className="meta">
        Platz {b.seatName || b.seat || "unbekannt"}
        {b.room ? ` · ${b.room}` : ""}
        {b.number ? ` · Buchung ${b.number}` : ""}
      </div>
      <div className="small muted">
        {state}
        {b.origin === "orbit" ? " · Von Orbit gebucht" : ""}
      </div>
    </div>
  );
}

/** Die Seite „Bib-Platz“ oben: Überblick, Buchungen bei anny, vergangene Buchungen. */
export function AnnyOverview({ prefs, days, script, anny, onChange }: { prefs: LibraryPrefs; days: SeatDay[]; script: ScriptView | null; anny?: AnnyStatus; onChange: () => void }) {
  const { data, reload } = useApi<BookingsData>(`/library/anny/bookings?k=${encodeURIComponent(String(anny?.until ?? anny?.configured ?? ""))}`);
  const [asking, setAsking] = useState<AnnyBooking | null>(null);
  const [busy, setBusy] = useState(false);
  const now = new Date();
  const link = data?.link || prefs.annyRoom;

  const cancel = async () => {
    if (!asking) return;
    const b = asking;
    setBusy(true);
    try {
      const r = await act(() => post<{ date: string }>(`/library/anny/bookings/${encodeURIComponent(String(b.id))}/cancel`, { confirm: true, start: b.start }), `Storniert: ${label(b)}. Orbit bucht diesen Tag nicht neu.`);
      if (r) {
        setAsking(null);
        void reload();
        onChange();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Overview data={data} prefs={prefs} days={days} script={script} anny={anny} now={now} />
      {anny?.configured && data && (
        <div className="card flat">
          <div className="card-title" style={{ padding: "14px 16px 0" }}>Deine Buchungen bei anny</div>
          {data.error && (
            <div className="small" style={{ padding: "8px 16px", color: "var(--bad)" }}>
              {data.error}
              {data.bookings.length ? " Gezeigt wird der letzte bekannte Stand." : ""}
            </div>
          )}
          {data.bookings.length === 0 && !data.error && <div className="small muted" style={{ padding: "8px 16px 14px" }}>Keine kommenden Buchungen bei anny.</div>}
          <div className="list">
            {data.bookings.map((b) => (
              <BookingRow key={String(b.id)} b={b} now={now} link={link} onCancel={setAsking} />
            ))}
          </div>
          <details style={{ padding: "4px 16px 14px" }}>
            <summary className="small" style={{ cursor: "pointer", padding: "8px 0" }}>
              Vergangene Buchungen{data.past.length ? ` (${data.past.length})` : ""}
            </summary>
            {data.pastError && <div className="small" style={{ color: "var(--bad)", paddingBottom: 6 }}>{data.pastError}</div>}
            {data.past.length === 0 && !data.pastError && <div className="small muted">In den letzten 60 Tagen gab es keine vergangenen Buchungen.</div>}
            <div className="list">
              {data.past.map((b) => (
                <PastRow key={String(b.id)} b={b} />
              ))}
            </div>
          </details>
        </div>
      )}
      <Sheet open={asking !== null} onClose={() => !busy && setAsking(null)} title="Buchung stornieren?">
        {asking && (
          <div className="stack" style={{ gap: 12 }}>
            <p style={{ margin: 0 }}>
              {label(asking)} wirklich stornieren? Das lässt sich nicht rückgängig machen.
            </p>
            <p className="small muted" style={{ margin: 0 }}>
              Orbit führt den Tag danach wieder als offen und bucht ihn nicht neu, bis du „Doch buchen“ sagst.
            </p>
            <button className="btn danger block" disabled={busy} onClick={() => void cancel()}>
              {busy ? "Storniere bei anny …" : "Ja, stornieren"}
            </button>
            <button className="btn block" disabled={busy} onClick={() => setAsking(null)}>
              Nein, behalten
            </button>
          </div>
        )}
      </Sheet>
    </>
  );
}
