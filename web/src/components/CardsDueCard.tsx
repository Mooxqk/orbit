import { Link } from "../lib/router";
import { IconCards } from "./Icons";

/** Kleine Kachel für Lernen und Heute. */
export function CardsDueCard({ due, fresh }: { due: number; fresh: number }) {
  if (due + fresh === 0) return null;
  return (
    <Link to="/karten/lernen" className="card hstack between" style={{ flexWrap: "nowrap" }}>
      <div className="hstack" style={{ flexWrap: "nowrap", gap: 12 }}>
        <IconCards style={{ width: 26, height: 26, color: "var(--text2)", flex: "none" }} />
        <div>
          <div style={{ fontWeight: 600 }}>Karteikarten</div>
          <div className="small muted">
            {due} fällig{fresh ? ` · ${fresh} neu` : ""}
          </div>
        </div>
      </div>
      <span className="btn small primary">Lernen</span>
    </Link>
  );
}
