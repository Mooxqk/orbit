import { addDays, startOfDay } from "./time.js";

export interface QuickAddResult {
  title: string;
  subjectCode?: string;
  due?: Date;
  allDay: boolean;
  recurrence?: "daily" | "weekly" | "biweekly";
}

const WEEKDAY_WORDS: Record<string, number> = {
  so: 0, sonntag: 0,
  mo: 1, montag: 1,
  di: 2, dienstag: 2,
  mi: 3, mittwoch: 3,
  do: 4, donnerstag: 4,
  fr: 5, freitag: 5,
  sa: 6, samstag: 6,
};

const MONTHS = ["januar", "februar", "märz", "april", "mai", "juni", "juli", "august", "september", "oktober", "november", "dezember"];
const MONTH_RE = "januar|februar|märz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember";

/** Tageszeiten ohne Uhrzeit: „heute Abend“, „morgen früh“, „nachmittags“ */
const DAYPARTS: Record<string, number> = { früh: 8, frueh: 8, morgens: 8, vormittag: 10, vormittags: 10, mittag: 12, mittags: 12, nachmittag: 15, nachmittags: 15, abend: 19, abends: 19 };

export type SubjectRef = string | { code: string; name?: string | null };

function nextWeekday(now: Date, wd: number, allowToday: boolean): Date {
  const today = startOfDay(now);
  let diff = (wd - today.getDay() + 7) % 7;
  if (diff === 0 && !allowToday) diff = 7;
  return addDays(today, diff);
}

/**
 * Liest Eingaben wie "Übungsblatt 5 TGI bis Fr 12 Uhr" oder "Anmeldung Klausur morgen".
 * Erkennt Fach (Kürzel oder Name), Datum (heute, morgen, übermorgen, Wochentag, 24.12., bis 3.2,
 * in 3 Tagen, nächste Woche, am Wochenende, Ende Januar), Uhrzeit (12 Uhr, 12:30, 14.30 Uhr, 14-16 Uhr,
 * um 9, heute Abend) und Wiederholung (jeden Montag, wöchentlich, täglich).
 */
export function parseQuickAdd(input: string, subjects: SubjectRef[], now = new Date()): QuickAddResult {
  let text = ` ${input.trim()} `;
  let due: Date | undefined;
  let allDay = true;
  let recurrence: QuickAddResult["recurrence"];
  let subjectCode: string | undefined;

  const take = (re: RegExp): RegExpMatchArray | null => {
    const m = text.match(re);
    if (m) text = text.replace(m[0], " ");
    return m;
  };

  // Uhrzeit: „12 Uhr“, „12:30“, „14.30 Uhr“, „14-16 Uhr“ (Beginn zählt), „um 9“
  let time: { h: number; min: number } | undefined;
  const tm =
    take(/\s(?:von\s+|um\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*[-–]\s*\d{1,2}(?:[:.]\d{2})?\s*uhr\b/i) ??
    take(/\s(?:um\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*uhr\b/i) ??
    take(/\s(?:um\s+)?(\d{1,2}):(\d{2})(?=\s)/) ??
    take(/\sum\s+(\d{1,2})(?:[:.](\d{2}))?(?=\s)/i);
  if (tm && Number(tm[1]) < 24 && Number(tm[2] ?? 0) < 60) time = { h: Number(tm[1]), min: Number(tm[2] ?? 0) };

  // Wiederholung
  let m = take(/\s(jeden|jede|immer)\s+(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|mo|di|mi|do|fr|sa|so)(?![\wäöüßÄÖÜ])/i);
  if (m) {
    recurrence = "weekly";
    due = nextWeekday(now, WEEKDAY_WORDS[m[2].toLowerCase()], true);
  }
  if (take(/\s(wöchentlich|woechentlich|jede woche)\b/i)) recurrence = "weekly";
  if (take(/\s(alle zwei wochen|zweiwöchentlich|14-tägig)\b/i)) recurrence = "biweekly";
  if (take(/\s(täglich|taeglich|jeden tag)\b/i)) recurrence = "daily";

  // Datum
  if (!due) {
    m = take(/\s(?:bis\s+|am\s+|ab\s+)?(übermorgen|uebermorgen)\b/i);
    if (m) due = addDays(startOfDay(now), 2);
  }
  if (!due) {
    m = take(/\s(?:bis\s+|am\s+|ab\s+)?(heute|morgen)\b/i);
    if (m) due = addDays(startOfDay(now), m[1].toLowerCase() === "heute" ? 0 : 1);
  }
  if (!due) {
    m = take(/\s(?:bis\s+|am\s+)?in\s+(\d+)\s+(tag|tagen|woche|wochen)\b/i);
    if (m) due = addDays(startOfDay(now), Number(m[1]) * (m[2].toLowerCase().startsWith("woche") ? 7 : 1));
  }
  if (!due) {
    m = take(/\s(?:bis\s+(?:zum\s+)?|am\s+)?(\d{1,2})\.(\d{1,2})\.(\d{2,4})?(?=\s)/i);
    if (m) {
      let year = m[3] ? Number(m[3]) : now.getFullYear();
      if (year < 100) year += 2000;
      const d = new Date(year, Number(m[2]) - 1, Number(m[1]));
      if (!m[3] && d < startOfDay(now)) d.setFullYear(year + 1);
      due = d;
    }
  }
  if (!due) {
    // „bis 3.2“ ohne Schlusspunkt nur mit bis/am, sonst wäre „Aufgabe 3.2“ ein Datum
    m = take(/\s(?:bis\s+(?:zum\s+)?|am\s+)(\d{1,2})\.(\d{1,2})(?=\s)/i);
    if (m) {
      const d = new Date(now.getFullYear(), Number(m[2]) - 1, Number(m[1]));
      if (d < startOfDay(now)) d.setFullYear(now.getFullYear() + 1);
      due = d;
    }
  }
  if (!due) {
    m = take(new RegExp(`\\s(?:bis\\s+|zum\\s+|bis\\s+zum\\s+)?(anfang|mitte|ende)\\s+(${MONTH_RE}|des\\s+monats|monat)\\b`, "i"));
    if (m) {
      const word = m[2].toLowerCase().replace("maerz", "märz");
      const mi = MONTHS.indexOf(word);
      let y = now.getFullYear();
      const month = mi >= 0 ? mi : now.getMonth();
      if (mi >= 0 && mi < now.getMonth()) y += 1;
      const part = m[1].toLowerCase();
      due = part === "anfang" ? new Date(y, month, 1) : part === "mitte" ? new Date(y, month, 15) : new Date(y, month + 1, 0);
      if (due < startOfDay(now)) due = startOfDay(now);
    }
  }
  if (!due) {
    m = take(/\s(?:am\s+|bis\s+(?:zum\s+)?|übers\s+|ueber(?:s|\s+das)\s+)?wochenende\b/i);
    if (m) {
      const wd = startOfDay(now).getDay();
      due = wd === 6 || wd === 0 ? startOfDay(now) : nextWeekday(now, 6, false);
    }
  }
  if (!due) {
    m = take(/\s(?:bis\s+|in\s+der\s+|ab\s+)?(?:nächste|naechste|kommende)n?\s+woche\b/i);
    if (m) due = nextWeekday(now, 1, false);
  }
  if (!due) {
    m = take(/\s(?:bis\s+|am\s+|nächsten\s+|naechsten\s+)?(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|mo|di|mi|do|fr|sa|so)(?![\wäöüßÄÖÜ])/i);
    if (m) due = nextWeekday(now, WEEKDAY_WORDS[m[1].toLowerCase()], false);
  }

  // Tageszeit ohne Uhrzeit („heute Abend“, „Freitag nachmittags“); „früh“ nur nach einem Tag
  if (!time) {
    m = text.match(/\s(?:am\s+|gegen\s+)?(früh|frueh|morgens|vormittags?|mittags?|nachmittags?|abends?)\b/i);
    if (m && (due || !/^fr/i.test(m[1]))) {
      text = text.replace(m[0], " ");
      time = { h: DAYPARTS[m[1].toLowerCase()], min: 0 };
    }
  }
  if (time) {
    if (!due) {
      due = startOfDay(now);
      due.setHours(time.h, time.min);
      if (due < now) due = addDays(due, 1);
    } else {
      due.setHours(time.h, time.min, 0, 0);
    }
    allDay = false;
  }

  // Fach: Kürzel als ganzes Wort („PSE-Meeting“ zählt), sonst der ausgeschriebene Name („Betriebssysteme“)
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const refs = subjects.map((x) => (typeof x === "string" ? { code: x, name: null } : x));
  for (const { code } of refs) {
    if (new RegExp(`\\s${esc(code)}(?=[\\s:,\\-/]|$)`, "i").test(text)) {
      subjectCode = code;
      break;
    }
  }
  if (!subjectCode)
    for (const { code, name } of refs) {
      if (name && name.length >= 4 && new RegExp(`\\s${esc(name)}(?![\\wäöüß])`, "i").test(text)) {
        subjectCode = code;
        break;
      }
    }

  const title = text.replace(/\s+/g, " ").replace(/\s(bis|am|um)\s*$/i, "").trim();
  return { title: title || input.trim(), subjectCode, due, allDay, recurrence };
}
