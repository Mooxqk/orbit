import { useState } from "react";
import type { Briefing } from "../lib/types";
import { act, post, QUEUED, toast } from "../lib/api";
import { hours, parseYmd, relDay, shortDate } from "../lib/format";
import { Sheet } from "./ui";

type DayOffResult = { daysOff: string[]; reasons: Record<string, string>; skipped: number; replanned: boolean; unplacedMinutes: number };

/** „Heute“, „Morgen“ oder „Mo 15.02.“ */
export function dayName(date: string) {
  const r = relDay(parseYmd(date));
  if (r === "heute" || r === "morgen" || r === "übermorgen") return r[0].toUpperCase() + r.slice(1);
  return shortDate(date);
}

/** „Mi 13.01.“, „Mi 13.01. und Do 14.01.“, „Di 12.01. bis Do 14.01.“ (Tage aufsteigend) */
export function daysText(dates: string[]) {
  const d = [...dates].sort();
  if (d.length === 1) return dayName(d[0]);
  if (d.length === 2) return `${dayName(d[0])} und ${dayName(d[1])}`;
  return `${dayName(d[0])} bis ${dayName(d[d.length - 1])}`;
}

/** Tag freinehmen oder zurückgeben; Orbit plant danach neu. */
export async function setDayOff(date: string, off: boolean) {
  return setDaysOff([date], off);
}

/** Mehrere Tage auf einmal, optional mit Grund (etwa „PSE: Zwischenpräsentation“). */
export async function setDaysOff(dates: string[], off: boolean, reason?: string) {
  const r = await act(() => post<DayOffResult>("/plan/days-off", { dates, off, reason }));
  if (r && (r as unknown) !== QUEUED) {
    const one = dates.length === 1;
    const parts = [off ? `${daysText(dates)} ${one ? "ist" : "sind"} ${reason ? "lernfrei" : "frei"}.` : `${daysText(dates)} ${one ? "wird" : "werden"} wieder eingeplant.`];
    if (r.replanned) parts.push("Der Plan ist angepasst.");
    if (r.unplacedMinutes > 0) parts.push(`Achtung: ${hours(r.unplacedMinutes)} passen nicht mehr vor die Klausuren.`);
    toast(parts.join(" "));
  }
  return r;
}

/** Nachfrage vor dem Freinehmen, mit dem, was dabei passiert. */
export function DayOffSheet({ date, blocks, onClose }: { date: string | null; blocks: number; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  if (!date) return null;
  const what = blocks === 0 ? "den Tag" : blocks === 1 ? "den offenen Lernblock" : `die ${blocks} offenen Lernblöcke`;
  return (
    <Sheet open onClose={onClose} title={`${dayName(date)} freinehmen?`}>
      <p>Krank, Familie oder einfach durch: Orbit nimmt {what} raus und verteilt den Stoff auf die anderen Tage bis zur Klausur. Termine aus deinem Kalender bleiben, wie sie sind.</p>
      <p className="small muted" style={{ marginTop: 8 }}>Rückgängig geht jederzeit im Lernplan.</p>
      <div className="hstack mt">
        <button
          className="btn primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await setDayOff(date, true);
            setBusy(false);
            if (r) onClose();
          }}
        >
          {busy ? "Plane neu…" : "Tag freinehmen"}
        </button>
        <button className="btn" onClick={onClose}>
          Abbrechen
        </button>
      </div>
    </Sheet>
  );
}

/** Zeile unter dem Tagesablauf: heute freinehmen oder das Freinehmen zurücknehmen. */
export function TodayDayOff({ b }: { b: Briefing }) {
  const [asking, setAsking] = useState(false);
  if (b.dayOff) {
    return (
      <div className="hstack between mt" style={{ flexWrap: "nowrap" }}>
        <span className="small muted">{b.dayOffReason ? `Heute lernfrei für ${b.dayOffReason}.` : "Heute hast du frei genommen."}</span>
        <button className="btn ghost small" onClick={() => void setDayOff(b.date, false)}>
          Rückgängig
        </button>
      </div>
    );
  }
  const open = b.blocks.filter((x) => x.status === "planned").length;
  if (open === 0) return null;
  return (
    <>
      <button className="btn ghost small mt" onClick={() => setAsking(true)}>
        {b.kind === "evening" ? "Heute ging nichts? Tag freinehmen" : "Heute geht nichts? Tag freinehmen"}
      </button>
      <DayOffSheet date={asking ? b.date : null} blocks={open} onClose={() => setAsking(false)} />
    </>
  );
}
