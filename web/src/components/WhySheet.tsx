// „Warum dieser Block?“: zeigt, nach welchen Regeln der Planer einen Block gelegt hat.
import { useApi } from "../lib/useApi";
import { toast } from "../lib/api";
import { Link } from "../lib/router";
import { Sheet, Spinner } from "./ui";

interface BlockWhy {
  blockId: number;
  title: string;
  sentences: string[];
  facts: { label: string; value: string }[];
  /** Verweis in der App, z. B. auf das Übungsblatt */
  link?: { label: string; url: string };
}

export function WhySheet({ blockId, onClose }: { blockId: number | null; onClose: () => void }) {
  return (
    <Sheet open={blockId !== null} onClose={onClose} title="Warum dieser Block?">
      {blockId !== null && <WhyBody id={blockId} />}
    </Sheet>
  );
}

function WhyBody({ id }: { id: number }) {
  const { data, error } = useApi<BlockWhy>(`/plan/blocks/${id}/why`);
  // Vorab laden: iOS erlaubt das Kopieren nur direkt im Tipp, nicht nach einer Netzwerkabfrage
  const report = useApi<{ text: string }>(`/plan/blocks/${id}/report`);
  if (error) return <p className="muted">Konnte die Erklärung nicht laden.</p>;
  if (!data) return <Spinner />;
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div style={{ fontWeight: 600 }}>{data.title}</div>
      <div className="why-facts">
        {data.facts.map((f) => (
          <div key={f.label}>
            <div className="small muted">{f.label}</div>
            <div style={{ fontWeight: 600 }}>{f.value}</div>
          </div>
        ))}
      </div>
      {data.sentences.map((s, i) => (
        <p key={i} style={{ margin: 0 }}>
          {s}
        </p>
      ))}
      {data.link && (
        <Link className="btn block" to={data.link.url}>
          {data.link.label}
        </Link>
      )}
      <div className="small muted" style={{ borderTop: "1px solid var(--line)", paddingTop: 12 }}>
        Kommt dir der Block komisch vor? Kopier die Details und schick sie Claude im Chat. Termine stehen darin nur als Uhrzeiten.
      </div>
      <button className="btn block" disabled={!report.data} onClick={() => void copyReport(report.data?.text ?? "")}>
        Details kopieren
      </button>
    </div>
  );
}

async function copyReport(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Kopiert. Jetzt im Chat einfügen.");
  } catch {
    toast("Kopieren hat nicht geklappt.");
  }
}
