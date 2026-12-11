import { act, put, QUEUED, toast } from "./api";

/** „ Thema „X“ ist damit durch.“ für den Hinweis nach einem erledigten Lernblock. */
export function finishedText(titles?: string[]): string {
  if (!titles?.length) return "";
  if (titles.length === 1) return ` Thema „${titles[0]}“ ist damit durch.`;
  return ` ${titles.length} Themen sind damit durch.`;
}

type BlockResult = { finishedTopics?: string[]; replanned?: boolean };

/**
 * Status eines Lernblocks setzen und Bescheid geben, was daraus folgt:
 * fertig gewordene Themen und ob Orbit den Plan gleich angepasst hat.
 */
export async function markBlock(id: number, status: "done" | "partial" | "missed" | "planned", label: string) {
  const r = await act(() => put<BlockResult>(`/plan/blocks/${id}`, { status }));
  if (r && r !== QUEUED) {
    const extra = finishedText(r.finishedTopics) + (r.replanned ? " Der Plan ist angepasst." : "");
    toast(extra ? `${label.replace(/\.$/, "")}.${extra}` : label);
  }
  return r;
}

/** Lernblock abhaken; meldet, welche Themen dadurch fertig geworden sind. */
export function markBlockDone(id: number, label = "Erledigt") {
  return markBlock(id, "done", label);
}
