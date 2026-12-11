import type { PracticeExam, StudyBlock } from "./types";

export interface PracticeSheetRequest {
  subjectId: number;
  /** Aus einem Lernblock „Altklausur rechnen“ heraus: Block wird dabei erledigt */
  blockId?: number;
  practice?: PracticeExam;
  /** Vorbelegte Dauer, z. B. aus dem gerade gestoppten Timer */
  minutes?: number;
  /** Vorbelegter Titel, z. B. der Name der Altklausur aus dem ILIAS-Ordner */
  title?: string;
}

/** Lernblock, in dem eine Altklausur gerechnet werden soll */
export function isPracticeBlock(b: Pick<StudyBlock, "kind" | "title">) {
  // „OS: Altklausur rechnen“ oder mit Namen aus dem ILIAS-Ordner „OS: Klausur WS22-23 rechnen“
  return b.kind === "exam_prep" && / rechnen$/.test(b.title);
}

/** Öffnet das Fenster „Altklausur eintragen“ von überall aus. */
export function openPracticeSheet(req: PracticeSheetRequest) {
  window.dispatchEvent(new CustomEvent<PracticeSheetRequest>("orbit:practice", { detail: req }));
}
