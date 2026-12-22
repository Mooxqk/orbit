import type { CSSProperties } from "react";

/** Platzhalter, bis die ersten Daten da sind. Ruhig: kein Flackern bei schnellen Antworten (erscheint erst nach 0,12 s). */
function Bone({ w, h = 14, r, style }: { w?: number | string; h?: number; r?: number; style?: CSSProperties }) {
  return <span className="bone" style={{ width: w ?? "100%", height: h, borderRadius: r, ...style }} />;
}

function CardBone({ lines = 3, head = true }: { lines?: number; head?: boolean }) {
  return (
    <div className="card">
      {head && <Bone w="38%" h={16} style={{ marginBottom: 14 }} />}
      {Array.from({ length: lines }, (_, i) => (
        <Bone key={i} w={i === lines - 1 ? "64%" : "100%"} style={{ marginTop: i ? 10 : 0 }} />
      ))}
    </div>
  );
}

function RowsBone({ rows = 5 }: { rows?: number }) {
  return (
    <div className="card flat list">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="row">
          <Bone w={22} h={22} r={11} style={{ flex: "none" }} />
          <div className="grow">
            <Bone w={`${70 - (i % 3) * 14}%`} />
            <Bone w="35%" h={11} style={{ marginTop: 7 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Ladeplatzhalter für eine ganze Seite oder einen Bereich.
 * `cards`: Kartenraster (Heute, Lernen, Bib-Platz), `list`: Zeilen (Aufgaben).
 */
export function PageSkeleton({ kind = "cards", count }: { kind?: "cards" | "list"; count?: number }) {
  return (
    <div className="skel" role="status" aria-busy="true">
      <span className="sr-only">Lädt …</span>
      <div aria-hidden="true">
        {kind === "list" ? (
          <RowsBone rows={count ?? 6} />
        ) : (
          <div className="grid grid-2" style={{ alignItems: "start" }}>
            <div className="grid">
              <CardBone lines={4} />
              <CardBone lines={2} />
            </div>
            <div className="grid">
              <CardBone lines={3} />
              <CardBone lines={3} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
