import { useState } from "react";
import { act, post, QUEUED, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";
import { hours, shortDate, ymd } from "../lib/format";
import { IconX } from "./Icons";

type RescueKey = "extraDays" | "moreBlocks" | "longerDays";
interface Rescue {
  behind: { examId: number; subjectId: number; code: string; startsAt: string; missingMinutes: number }[];
  options: { key: RescueKey; label: string; detail: string; gainMinutes: number; fits: boolean }[];
  restMinutes: number;
}

/** „6 h“, „16,5 h“ */
const hh = (min: number) => hours(min, min % 60 === 0 ? 0 : 1);
const KEY = "orbit.rescue.hidden";

/**
 * Rückstand auffangen: Für ein Fach passt nicht mehr alles vor die Klausur. Orbit zeigt, was
 * konkret hilft (ein freier Tag mehr, ein Block mehr, länger lernen) und wie viel das jeweils bringt.
 * Auf Heute ausblendbar (für den Tag), im Lernplan immer da.
 */
export function RescueCard({ dismissible = false }: { dismissible?: boolean }) {
  const { data } = useApi<Rescue>("/plan/rescue");
  const [busy, setBusy] = useState<string | null>(null);
  const stamp = data?.behind.length ? `${ymd(new Date())}|${data.behind.map((b) => `${b.code}:${b.missingMinutes}`).join(",")}` : "";
  const [hidden, setHidden] = useState<string | null>(() => localStorage.getItem(KEY));
  if (!data || data.behind.length === 0) return null;
  if (dismissible && hidden === stamp) return null;

  const apply = async (keys: RescueKey[], id: string) => {
    setBusy(id);
    const r = await act(() => post<{ applied: RescueKey[]; rescue: Rescue }>("/plan/rescue", { keys }));
    setBusy(null);
    if (!r || (r as unknown) === QUEUED) return;
    const left = r.rescue.behind.reduce((s, b) => s + b.missingMinutes, 0);
    toast(left > 0 ? `Übernommen, der Plan ist angepasst. Es fehlen noch ${hh(left)}.` : "Übernommen. Jetzt passt alles vor die Klausur.");
  };

  const one = data.behind.length === 1 ? data.behind[0] : null;
  const missing = data.behind.reduce((s, b) => s + b.missingMinutes, 0);
  return (
    <div className="card warn-card">
      <div className="hstack between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <div style={{ fontWeight: 700, fontSize: 17 }}>{one ? `${one.code}: ${hh(one.missingMinutes)} passen nicht mehr` : `${hh(missing)} passen nicht mehr`}</div>
        {dismissible && (
          <button
            className="icon-btn"
            aria-label="Für heute ausblenden"
            onClick={() => {
              localStorage.setItem(KEY, stamp);
              setHidden(stamp);
            }}
          >
            <IconX />
          </button>
        )}
      </div>
      <p className="small" style={{ margin: "6px 0 0" }}>
        {one
          ? `Bis zur Klausur am ${shortDate(new Date(one.startsAt))} reicht deine Lernzeit nicht mehr für den ganzen ${one.code}-Stoff.`
          : `Bis zu den Klausuren reicht deine Lernzeit nicht mehr ganz: ${data.behind.map((b) => `${b.code} ${hh(b.missingMinutes)}`).join(", ")}.`}{" "}
        {data.options.length ? "Das würde helfen:" : ""}
      </p>
      {data.options.length > 0 && (
        <div className="list" style={{ margin: "8px -16px 0" }}>
          {data.options.map((o) => (
            <div key={o.key} className="row" style={{ minHeight: 0, padding: "10px 16px" }}>
              <div className="grow">
                <div className="title" style={{ fontSize: 15 }}>{o.label}</div>
                <div className="meta">
                  {o.detail} · {o.fits ? "dann passt alles" : `+${hh(o.gainMinutes)}`}
                </div>
              </div>
              <button className="btn small" disabled={busy !== null} onClick={() => void apply([o.key], o.key)}>
                {busy === o.key ? "Plane…" : "Übernehmen"}
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="small muted" style={{ margin: "8px 0 0" }}>
        {data.options.length > 1 && data.restMinutes > 0
          ? `Auch mit allem zusammen fehlen noch ${hh(data.restMinutes)}. `
          : data.options.length === 0
            ? "Mehr Lernzeit ist in deinen Regeln nicht mehr drin. "
            : ""}
        {data.restMinutes > 0 || data.options.length === 0
          ? "Was bleibt: Themen, die du schon kannst oder weglässt, im Fach abhaken oder kürzer schätzen."
          : "Zurückstellen kannst du das jederzeit unter Lernregeln."}
      </p>
      <div className="hstack mt" style={{ gap: 8 }}>
        {data.options.length > 1 && (
          <button
            className="btn small primary"
            disabled={busy !== null}
            onClick={() => void apply(
              data.options.map((o) => o.key),
              "all",
            )}
          >
            {busy === "all" ? "Plane…" : "Alles übernehmen"}
          </button>
        )}
        {data.behind.map((b) => (
          <Link key={b.subjectId} to={`/lernen/fach/${b.subjectId}`} className="btn small">
            {b.code}-Themen
          </Link>
        ))}
      </div>
    </div>
  );
}
