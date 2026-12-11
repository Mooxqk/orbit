import type { SubjectTemplate } from "../lib/types";
import { hours, plural } from "../lib/format";

/** Hinweis „Vorlage für dieses Fach“ mit Knopf zum Einfügen ins Eingabefeld. */
export function TemplateOffer({ template, kind, onUse, used }: { template: SubjectTemplate; kind: "topics" | "cards"; onUse: (text: string) => void; used: boolean }) {
  const missingTopics = template.topics.filter((t) => !t.exists);
  const missingCards = template.cards.filter((c) => !c.exists);
  const n = kind === "topics" ? missingTopics.length : missingCards.length;
  if (n === 0) return null;
  const text = kind === "topics" ? template.topicsText : template.cardsText;
  return (
    <div className="card flat" style={{ padding: 12, background: "var(--card2)" }}>
      <div className="hstack between" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>
            {kind === "topics"
              ? `Vorlage: ${plural(n, "Thema", "Themen")}, ca. ${hours(missingTopics.reduce((a, t) => a + t.minutes, 0), 0)}`
              : `Startpaket: ${plural(n, "Grundbegriff", "Grundbegriffe")}`}
          </div>
          <div className="small muted" style={{ marginTop: 2 }}>
            {kind === "topics" ? template.note : "Definitionen und Sätze, die in fast jeder Klausur vorkommen. Vor dem Anlegen kannst du sie im Feld anpassen oder Zeilen löschen."}
          </div>
        </div>
        <button className="btn small" style={{ flex: "none" }} disabled={used} onClick={() => onUse(text)}>
          {used ? "Eingefügt" : "Einfügen"}
        </button>
      </div>
    </div>
  );
}
