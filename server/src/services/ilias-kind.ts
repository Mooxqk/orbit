// Erkennt aus Datei- und Ordnernamen im PFERD-Ordner, was eine Datei ist (Folien, Übungsblatt, Lösung,
// Klausur …), und liest aus dem Text eines Übungsblatts den Abgabetermin. Reine Funktionen ohne Datenbank.

export type IliasKind = "slides" | "script" | "sheet" | "sheet_solution" | "exam" | "exam_solution" | "tutorial" | "link" | "other";

export const KIND_LABEL: Record<IliasKind, string> = {
  slides: "Folien",
  script: "Skript",
  sheet: "Übungsblatt",
  sheet_solution: "Lösung",
  exam: "Klausur",
  exam_solution: "Klausurlösung",
  tutorial: "Tutorium",
  link: "Link",
  other: "Sonstiges",
};

/** Klein, Umlaute aufgelöst: „Übungsblatt_Lösung“ → „uebungsblatt loesung“ */
function plain(s: string): string {
  return s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[_\-.]+/g, " ");
}

const SOLUTION = /loesung|musterloesung|solution|\blsg\b/;
const EXAM = /klausur|\bexams?\b|probeklausur|nachklausur/;
/** Dinge, die zur Klausur gehören, aber keine Klausur sind (Termine, Einsicht, Ergebnisse) */
const EXAM_INFO = /anmeldung|termin|hinweis|information|\binfo|einsicht|ergebnis|notenspiegel|raum|sitzplan|organisation/;
const SHEET_NAME = /uebungsblatt|uebungsblaetter|aufgabenblatt|\bblatt|\bsheet|assignment|hausuebung|\bexercise|\bueb\s*\d|\bub\s*\d|\bzettel/;
const SLIDES_NAME = /folien|folie\b|slides?\b|vorlesung|kapitel|lecture|praesentation|vl\s*\d|\bvl\b/;
const SCRIPT_NAME = /skript|script|scriptum|zusammenfassung|formelsammlung|cheat ?sheet|lecture notes/;
const TUTORIAL_NAME = /tutorium|tutorial|uebungsfolien|zentraluebung|praesenzuebung|kleingruppe|saaluebung|repetitorium/;
const SHEET_FOLDER = /uebung|aufgaben|blaetter|sheets|exercise|hausaufgaben/;
const SLIDES_FOLDER = /vorlesung|folien|slides|lecture|kapitel/;
const SCRIPT_FOLDER = /skript|script/;
const TUTORIAL_FOLDER = /tutorium|tutorien|tutorial|repetitorium/;
const SOLUTION_FOLDER = /loesung|solutions?/;

/** Dateiendungen, die zu einem Übungsblatt passen (kein Bild, keine Musterlösung als Code …) */
const DOC_EXT = /\.(pdf|docx?|pptx?|odt|tex|zip|ipynb|txt|md)$/i;

/**
 * Art einer Datei nach Pfad (erste Ebene ist der Kursordner). Der Dateiname zählt mehr als die Ordner:
 * „Übung/Folien_Tutorium.pdf“ sind Folien, kein Blatt.
 */
export function classifyIliasFile(relPath: string): IliasKind {
  const parts = relPath.split("/");
  const file = parts[parts.length - 1];
  if (/\.url$/i.test(file)) return "link";
  const name = plain(file.replace(/\.[^.]+$/, ""));
  // Kursordner (erste Ebene) nicht mitzählen: „Betriebssysteme“ sagt nichts über die Datei
  const folders = plain(parts.slice(1, -1).join("/"));
  const solution = SOLUTION.test(name) || SOLUTION_FOLDER.test(folders);
  const doc = DOC_EXT.test(file);

  // Klausuren: Name oder Ordner, aber nicht „Klausurtermine.pdf“
  if ((EXAM.test(name) && !EXAM_INFO.test(name)) || (EXAM.test(folders) && !EXAM_INFO.test(name) && doc)) {
    return solution ? "exam_solution" : "exam";
  }
  if (!doc) return "other";
  if (SHEET_NAME.test(name)) return solution ? "sheet_solution" : "sheet";
  if (TUTORIAL_NAME.test(name)) return "tutorial";
  if (SCRIPT_NAME.test(name)) return "script";
  if (SLIDES_NAME.test(name)) return "slides";
  // nur der Ordner verrät es
  if (SHEET_FOLDER.test(folders) && !TUTORIAL_FOLDER.test(folders)) return solution ? "sheet_solution" : "sheet";
  if (TUTORIAL_FOLDER.test(folders)) return "tutorial";
  if (SCRIPT_FOLDER.test(folders)) return "script";
  if (SLIDES_FOLDER.test(folders)) return "slides";
  return "other";
}

/** Nummer des Blatts aus dem Dateinamen: „Uebungsblatt_05“, „Blatt 7“, „ÜB03“, „Sheet-3“ */
export function sheetNumberFromName(file: string): number | null {
  const n = plain(file.replace(/\.[^.]+$/, ""));
  const m = n.match(/(?:blatt|sheet|zettel|uebung|ueb|ub|aufgabenblatt|assignment|exercise|nr|#)\s*0*(\d{1,2})(?!\d)/) ?? n.match(/(?:^|\s)0*(\d{1,2})\s*$/);
  return m ? Number(m[1]) : null;
}

/** Titel für ein neues Orbit-Blatt aus dem Dateinamen: „Blatt 5“, sonst der bereinigte Dateiname */
export function sheetTitleFromName(file: string): string {
  const n = sheetNumberFromName(file);
  if (n) return `Blatt ${n}`;
  return file
    .replace(/\.[^.]+$/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/* ------------------------------------------------ Abgabetermin aus dem Text */

const MONTHS: Record<string, number> = {
  januar: 1, jan: 1, january: 1,
  februar: 2, feb: 2, february: 2,
  maerz: 3, märz: 3, mar: 3, march: 3, mrz: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  oktober: 10, okt: 10, oct: 10, october: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12, dec: 12, december: 12,
};

interface DateHit {
  index: number;
  end: number;
  y: number | null;
  m: number;
  d: number;
}

function findDates(text: string): DateHit[] {
  const hits: DateHit[] = [];
  const add = (index: number, len: number, y: number | null, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    if (y !== null && y < 100) y += 2000;
    if (y !== null && (y < 2000 || y > 2100)) return;
    hits.push({ index, end: index + len, y, m, d });
  };
  // 12.11.2026, 12.11.26, 12.11.
  for (const x of text.matchAll(/(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2})(?!\d))?/g)) {
    add(x.index!, x[0].length, x[3] ? Number(x[3]) : null, Number(x[2]), Number(x[1]));
  }
  // 12. November 2026, 12. Nov.
  for (const x of text.matchAll(/(?<!\d)(\d{1,2})\.\s?([A-Za-zÄÖÜäöü]{3,9})\.?(?:\s+(\d{4}))?/g)) {
    const m = MONTHS[x[2].toLowerCase()];
    if (m) add(x.index!, x[0].length, x[3] ? Number(x[3]) : null, m, Number(x[1]));
  }
  // 2026-11-12
  for (const x of text.matchAll(/(?<!\d)(20\d{2})-(\d{2})-(\d{2})(?!\d)/g)) add(x.index!, x[0].length, Number(x[1]), Number(x[2]), Number(x[3]));
  return hits.sort((a, b) => a.index - b.index);
}

/** Stichwort kurz vor einem Datum (ohne weitere Ziffer dazwischen), das es als Abgabe ausweist */
const DUE_CUE = /(abgabe\w*|abzugeben|einzureichen|einreichen|deadline|due|submission|submit|frist|spaetestens|spätestens|bis zum|bis einschliesslich|bis einschließlich|until)[^\d]{0,25}$/i;
/** Stichwort, das ein Datum als Ausgabe (nicht Abgabe) ausweist */
const ISSUE_CUE = /(ausgabe\w*|ausgegeben|veroeffentlicht|veröffentlicht|released?|issued?|published|online ab)[^\d]{0,25}$/i;

export interface DueGuess {
  /** ISO-Zeitpunkt (lokale Zeit des Servers) */
  due_at: string;
  all_day: boolean;
  /** Fundstelle für die Notiz */
  source: string;
}

/**
 * Sucht „Abgabe: 12.11.2026, 12:00 Uhr“ o. Ä. im Text des Blatts. Nimmt nur Daten mit Abgabe-Stichwort davor
 * und überspringt Ausgabedaten. Ohne Jahr gilt das nächste passende Datum ab etwa einem Monat vor `ref`.
 */
export function findDueDate(text: string, ref: Date): DueGuess | null {
  const t = text.replace(/\s+/g, " ");
  for (const hit of findDates(t)) {
    const before = t.slice(Math.max(0, hit.index - 60), hit.index);
    const cue = before.match(DUE_CUE);
    if (!cue || ISSUE_CUE.test(before)) continue;
    let year = hit.y;
    if (year === null) {
      year = ref.getFullYear();
      const guess = new Date(year, hit.m - 1, hit.d, 23, 59);
      if (guess.getTime() < ref.getTime() - 40 * 86_400_000) year++;
    }
    const after = t.slice(hit.end, hit.end + 40);
    const tm = after.match(/^\W{0,6}(?:um\s+|bis\s+|,\s*|–\s*|-\s*|at\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:uhr|h\b|:\d{2})?/i);
    let h: number | null = null;
    let min = 0;
    if (tm && (tm[2] !== undefined || /uhr|\bh\b/i.test(tm[0]))) {
      h = Number(tm[1]);
      min = tm[2] !== undefined ? Number(tm[2]) : 0;
      if (h > 23 || min > 59) h = null;
    }
    const d = new Date(year, hit.m - 1, hit.d, h ?? 23, h === null ? 59 : min, 0, 0);
    if (Number.isNaN(d.getTime()) || d.getMonth() !== hit.m - 1) continue;
    return { due_at: d.toISOString(), all_day: h === null, source: t.slice(hit.index - before.length + cue.index!, hit.end + (tm ? tm[0].length : 0)).trim() };
  }
  return null;
}
