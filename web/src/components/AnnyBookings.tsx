// Deine Buchungen bei anny: Platz, Zeit und der Check-in-Code als QR-Code (nur mit eingerichteter Anmeldung bei anny).
import { useState } from "react";
import { renderSVG } from "uqr";
import { useApi } from "../lib/useApi";
import { hm, longDate } from "../lib/format";

interface AnnyBooking {
  id: number;
  number: string | null;
  start: string;
  end: string;
  seat: string;
  seatName: string;
  code: string | null;
  checkedIn: boolean;
}

function Qr({ code }: { code: string }) {
  // schwarz auf weiß, auch im dunklen Design, sonst liest das Terminal ihn nicht
  const svg = renderSVG(code, { border: 2, blackColor: "#000000", whiteColor: "#ffffff" });
  return <div role="img" aria-label="QR-Code zum Einchecken" style={{ width: 220, maxWidth: "100%", borderRadius: 8, overflow: "hidden", lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: svg }} />;
}

export function AnnyBookings({ reloadKey }: { reloadKey?: string }) {
  const { data } = useApi<{ bookings: AnnyBooking[]; error: string | null }>(`/library/anny/bookings?k=${encodeURIComponent(reloadKey ?? "")}`);
  const [open, setOpen] = useState<number | null>(null);
  if (!data || (!data.bookings.length && !data.error)) return null;
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>Deine Buchungen bei anny</div>
      {data.error && (
        <div className="small" style={{ padding: "8px 16px", color: "var(--bad)" }}>
          {data.error}
          {data.bookings.length ? " Gezeigt wird der letzte bekannte Stand." : ""}
        </div>
      )}
      <div className="list">
        {data.bookings.map((b) => (
          <div key={b.id} className="row" style={{ display: "block" }}>
            <div className="hstack" style={{ justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <div>
                <div className="title">
                  {longDate(b.start)}, {hm(b.start)}–{hm(b.end)}
                </div>
                <div className="meta">
                  Platz {b.seatName || b.seat || "unbekannt"}
                  {b.number ? ` · Buchung ${b.number}` : ""}
                  {b.checkedIn ? " · eingecheckt" : ""}
                </div>
              </div>
              {b.code && !b.checkedIn && (
                <button className="btn small" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
                  {open === b.id ? "QR-Code ausblenden" : "QR-Code zum Einchecken"}
                </button>
              )}
            </div>
            {b.code && open === b.id && (
              <div style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "flex-start", paddingTop: 12 }}>
                <Qr code={b.code} />
                <div className="small muted">
                  Am Terminal im Erdgeschoss (Neubau) scannen. Code: <span style={{ fontFamily: "monospace" }}>{b.code}</span>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
