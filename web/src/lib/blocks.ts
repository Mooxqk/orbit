import { act, put, QUEUED, toast } from "./api";
import { confetti } from "./confetti";

/** „ Thema „X“ ist damit durch.“ für den Hinweis nach einem erledigten Lernblock. */
export function finishedText(titles?: string[]): string {
  if (!titles?.length) return "";
  if (titles.length === 1) return ` Thema „${titles[0]}“ ist damit durch.`;
  return ` ${titles.length} Themen sind damit durch.`;
}

type BlockResult = { finishedTopics?: string[]; replanned?: boolean; dayComplete?: boolean; dayBlocks?: number };

const DAY_DONE = ["Alle Lernblöcke für heute geschafft. Stark!", "Tagesziel erreicht. Feierabend hast du dir verdient.", "Alles von heute abgehakt. Läuft bei dir."];

/**
 * Status eines Lernblocks setzen und Bescheid geben, was daraus folgt:
 * fertig gewordene Themen und ob Orbit den Plan gleich angepasst hat.
 */
export async function markBlock(id: number, status: "done" | "partial" | "missed" | "planned", label: string) {
  const r = await act(() => put<BlockResult>(`/plan/blocks/${id}`, { status }));
  if (r && r !== QUEUED) {
    const extra = finishedText(r.finishedTopics) + (r.replanned ? " Der Plan ist angepasst." : "");
    if (r.dayComplete && (status === "done" || status === "partial")) {
      confetti();
      toast(DAY_DONE[new Date().getDate() % DAY_DONE.length] + extra);
    } else toast(extra ? `${label.replace(/\.$/, "")}.${extra}` : label);
  }
  return r;
}

/** Lernblock abhaken; meldet, welche Themen dadurch fertig geworden sind. */
export function markBlockDone(id: number, label = "Erledigt") {
  return markBlock(id, "done", label);
}

export interface BlockDoneRequest {
  id: number;
  title: string;
  trackedMinutes: number;
  plannedMinutes: number;
}

/** Nach einem zu früh gestoppten Timer fragen, ob der Stoff trotzdem durch ist. */
export function openBlockDoneSheet(req: BlockDoneRequest) {
  window.dispatchEvent(new CustomEvent("orbit:block-done", { detail: req }));
}
