import type { StudyBlock } from "../lib/types";
import { act, post } from "../lib/api";
import { markBlock, markBlockDone } from "../lib/blocks";
import { useStore } from "../lib/store";
import { Link } from "../lib/router";
import { hm, longDate, ymd } from "../lib/format";
import { activityForBlock, blockKind } from "./BriefingView";
import { Empty } from "./ui";
import { isPracticeBlock, openPracticeSheet } from "./PracticeSheet";
import { IconCheck, IconPlay, IconSkip } from "./Icons";
import { useState } from "react";
import { WhySheet } from "./WhySheet";

const STATUS_TEXT: Record<string, string> = { done: "erledigt", partial: "teilweise", missed: "verpasst", skipped: "verschoben", cancelled: "abgesagt" };

/** „teilweise (35 von 90 min)“, damit klar ist, wie viel noch fehlt */
function statusText(b: StudyBlock): string {
  if (b.status !== "partial") return STATUS_TEXT[b.status] ?? b.status;
  const len = Math.round((new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000);
  const done = b.done_minutes ?? Math.round(len / 2);
  return `teilweise (${done} von ${len} min), Rest kommt in den Plan`;
}

/** Lernblöcke nach Tagen gruppiert, mit Aktionen. */
export function BlockList({ blocks, actions = true, onDayOff }: { blocks: StudyBlock[]; actions?: boolean; onDayOff?: (day: string, openBlocks: number) => void }) {
  const { subject, colorOf, startTimer } = useStore();
  const [why, setWhy] = useState<number | null>(null);
  const visible = blocks.filter((b) => b.status !== "cancelled");
  if (visible.length === 0) return <Empty>Keine Lernblöcke in diesem Zeitraum.</Empty>;
  const days = new Map<string, StudyBlock[]>();
  for (const b of visible) {
    const k = ymd(new Date(b.start_at));
    days.set(k, [...(days.get(k) ?? []), b]);
  }
  const now = new Date();
  return (
    <div className="stack" style={{ gap: 14 }}>
      <WhySheet blockId={why} onClose={() => setWhy(null)} />
      {actions && visible.some((b) => b.status === "planned") && (
        <div className="block-legend tiny muted" aria-hidden>
          <span>Antippen: Warum?</span>
          <span>
            <IconPlay /> Timer
          </span>
          <span>
            <IconCheck /> Erledigt
          </span>
          <span>
            <IconSkip /> Später
          </span>
        </div>
      )}
      {[...days.entries()].map(([day, list]) => {
        const openLater = list.filter((b) => b.status === "planned" && new Date(b.end_at) > now).length;
        return (
        <div key={day}>
          <div className="hstack between" style={{ margin: "0 0 6px 4px", flexWrap: "nowrap" }}>
            <span className="small muted" style={{ fontWeight: 600 }}>
              {longDate(day)}
            </span>
            {actions && onDayOff && openLater > 0 && (
              <button className="btn ghost small" style={{ padding: "2px 6px", minHeight: 0 }} onClick={() => onDayOff(day, list.filter((b) => b.status === "planned").length)}>
                Frei nehmen
              </button>
            )}
          </div>
          <div className="card flat list">
            {list.map((b) => {
              const s = subject(b.subject_id);
              const future = new Date(b.end_at) > now;
              return (
                <div key={b.id} className="row" style={{ opacity: b.status === "planned" ? 1 : 0.6 }}>
                  <span className="dot" style={{ background: colorOf(b.subject_id) }} />
                  <button type="button" className="grow row-text" aria-label={`${b.title}: Warum dieser Block?`} onClick={() => setWhy(b.id)}>
                    <div className="title clamp-2">{b.title}</div>
                    <div className="meta">
                      {hm(b.start_at)}–{hm(b.end_at)}
                      {/* Kürzel nur, wenn es nicht schon im Titel steht; „Lernblock“ ist der Normalfall */}
                      {s && !b.title.startsWith(s.code) ? ` · ${s.code}` : ""}
                      {b.kind !== "learn" ? ` · ${blockKind(b.kind)}` : ""}
                      {b.status !== "planned" ? ` · ${statusText(b)}` : ""}
                    </div>
                  </button>
                  {b.kind === "sheet" && b.sheet_id && (
                    <Link className="btn ghost small" to={`/blaetter?blatt=${b.sheet_id}`} aria-label={`${b.title}: Blatt öffnen`}>
                      Blatt
                    </Link>
                  )}
                  {actions && b.status === "partial" && (
                    <div className="hstack" style={{ flexWrap: "nowrap", gap: 4 }}>
                      <button className="icon-btn" aria-label="Weitermachen: Timer starten" onClick={() => void startTimer({ subject_id: b.subject_id, block_id: b.id, activity: activityForBlock(b.kind) })}>
                        <IconPlay />
                      </button>
                      <button className="icon-btn" aria-label="Doch fertig: Stoff ist durch" onClick={() => void markBlock(b.id, "done", "Als fertig abgehakt, der Rest fällt weg")}>
                        <IconCheck />
                      </button>
                    </div>
                  )}
                  {actions && b.status === "planned" && (
                    <div className="hstack" style={{ flexWrap: "nowrap", gap: 4 }}>
                      <button className="icon-btn" aria-label="Timer starten" onClick={() => void startTimer({ subject_id: b.subject_id, block_id: b.id, activity: activityForBlock(b.kind) })}>
                        <IconPlay />
                      </button>
                      <button
                        className="icon-btn"
                        aria-label={isPracticeBlock(b) ? "Altklausur eintragen" : "Erledigt"}
                        onClick={() =>
                          isPracticeBlock(b) ? openPracticeSheet({ subjectId: b.subject_id, blockId: b.id }) : void markBlockDone(b.id)
                        }
                      >
                        <IconCheck />
                      </button>
                      {future && (
                        <button className="icon-btn" aria-label="Später: Block neu verteilen" onClick={() => void act(() => post(`/plan/blocks/${b.id}/skip`), "Verschoben, Plan neu verteilt")}>
                          <IconSkip />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        );
      })}
    </div>
  );
}
