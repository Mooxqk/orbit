import { useState } from "react";
import type { Briefing } from "../lib/types";
import { Link } from "../lib/router";
import { plural, relDay } from "../lib/format";
import { IconX } from "./Icons";

const KEY = "orbit.away.dismissed";

/** Am Tag der Rückkehr nach ein paar Tagen ohne Orbit: was liegen blieb und ob der Plan noch aufgeht. */
export function AwayCard({ b }: { b: Briefing }) {
  const a = b.away;
  const [hidden, setHidden] = useState(() => !!a && localStorage.getItem(KEY) === a.since);
  if (!a || hidden) return null;
  const knapp = a.tight.filter((t) => t.status === "knapp").map((t) => t.code);
  const rueck = a.tight.filter((t) => t.status === "rueckstand").map((t) => t.code);
  return (
    <div className="card">
      <div className="hstack between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <div style={{ fontWeight: 700, fontSize: 17 }}>Willkommen zurück</div>
        <button
          className="icon-btn"
          aria-label="Ausblenden"
          onClick={() => {
            localStorage.setItem(KEY, a.since);
            setHidden(true);
          }}
        >
          <IconX />
        </button>
      </div>
      <p className="small" style={{ margin: "6px 0 0" }}>
        Zuletzt warst du am {relDay(a.since)} in Orbit, vor {plural(a.days, "Tag", "Tagen")}.{" "}
        {a.missed > 0
          ? `${plural(a.missed, "Lernblock ist", "Lernblöcke sind")} in der Zeit liegen geblieben. Orbit hat den Stoff neu verteilt, du musst nichts extra nachholen.`
          : "In der Zeit ist nichts liegen geblieben."}
      </p>
      <p className="small" style={{ margin: "8px 0 0" }}>
        {rueck.length > 0
          ? `Für ${rueck.join(" und ")} passt nicht mehr alles vor die Klausur. Was helfen würde, steht direkt darunter.`
          : knapp.length > 0
            ? `Für ${knapp.join(" und ")} wird es knapp, der Plan geht aber noch auf.`
            : "Der Plan geht weiter auf, für alle Klausuren."}
      </p>
      <div className="hstack mt" style={{ gap: 8 }}>
        <Link to="/lernen/plan" className="btn small">
          Lernplan ansehen
        </Link>
      </div>
    </div>
  );
}
