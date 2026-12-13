import { useEffect, useState } from "react";
import { Sheet } from "./ui";
import { markBlock, type BlockDoneRequest } from "../lib/blocks";
import { toast } from "../lib/api";

export function BlockDoneSheetHost() {
  const [req, setReq] = useState<BlockDoneRequest | null>(null);
  useEffect(() => {
    const h = (e: Event) => setReq((e as CustomEvent<BlockDoneRequest>).detail);
    window.addEventListener("orbit:block-done", h);
    return () => window.removeEventListener("orbit:block-done", h);
  }, []);
  if (!req) return null;
  const close = () => setReq(null);
  const rest = Math.max(0, req.plannedMinutes - req.trackedMinutes);
  return (
    <Sheet open onClose={close} title="Block früher fertig?">
      <p className="small" style={{ marginTop: 0 }}>
        Du hast {req.trackedMinutes} von {req.plannedMinutes} Minuten an „{req.title}“ gelernt. Ist der Stoff des Blocks schon durch?
      </p>
      <div className="stack" style={{ gap: 8 }}>
        <button
          className="btn primary block"
          onClick={() => {
            close();
            void markBlock(req.id, "done", "Als früher fertig abgehakt");
          }}
        >
          Ja, früher fertig
        </button>
        <button
          className="btn block"
          onClick={() => {
            close();
            toast(`Teilweise erledigt. Den Rest (${rest} min) plant Orbit heute Nacht für die nächsten Tage ein.`);
          }}
        >
          Nein, Rest später
        </button>
      </div>
    </Sheet>
  );
}
