// „Warum dieser Block?“: zeigt, nach welchen Regeln der Planer einen Block gelegt hat.
import { useApi } from "../lib/useApi";
import { Sheet, Spinner } from "./ui";

interface BlockWhy {
  blockId: number;
  title: string;
  sentences: string[];
  facts: { label: string; value: string }[];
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
    </div>
  );
}
