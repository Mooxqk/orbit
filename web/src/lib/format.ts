const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const WD_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
const MON = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sep.", "Okt.", "Nov.", "Dez."];

export const pad = (n: number) => String(n).padStart(2, "0");

export function hm(d: Date | string) {
  const x = typeof d === "string" ? new Date(d) : d;
  return `${pad(x.getHours())}:${pad(x.getMinutes())}`;
}

export function ymd(d: Date) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseYmd(s: string) {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function dayDiff(a: Date, b: Date) {
  return Math.round((startOfDay(a).getTime() - startOfDay(b).getTime()) / 86_400_000);
}

/** "heute", "morgen", "Mi 17.02." */
function toDate(d: Date | string) {
  return typeof d === "string" ? (/^\d{4}-\d{2}-\d{2}$/.test(d) ? parseYmd(d) : new Date(d)) : d;
}

export function relDay(d: Date | string, now = new Date()) {
  const x = toDate(d);
  const diff = dayDiff(x, now);
  if (diff === 0) return "heute";
  if (diff === 1) return "morgen";
  if (diff === -1) return "gestern";
  if (diff === 2) return "übermorgen";
  return `${WD[x.getDay()]} ${pad(x.getDate())}.${pad(x.getMonth() + 1)}.`;
}

/** „morgen“ oder der Wochentag („Montag“), für Sätze wie „Montag gibt es …“ */
export function dayWord(d: Date | string, now = new Date()) {
  const x = toDate(d);
  const diff = dayDiff(x, now);
  if (diff === 0) return "heute";
  if (diff === 1) return "morgen";
  if (diff > 1 && diff < 7) return WD_LONG[x.getDay()];
  return shortDate(x);
}

export function shortDate(d: Date | string) {
  const x = typeof d === "string" ? (/^\d{4}-\d{2}-\d{2}$/.test(d) ? parseYmd(d) : new Date(d)) : d;
  return `${WD[x.getDay()]} ${pad(x.getDate())}.${pad(x.getMonth() + 1)}.`;
}

export function longDate(d: Date | string) {
  const x = typeof d === "string" ? (/^\d{4}-\d{2}-\d{2}$/.test(d) ? parseYmd(d) : new Date(d)) : d;
  return `${WD_LONG[x.getDay()]}, ${x.getDate()}. ${MON[x.getMonth()]}`;
}

export function weekdayShort(i: number) {
  return WD[i];
}

/** 95 -> "1:35 h", 40 -> "40 min" */
/** Dauer wie „45 min“ oder „1:30 h“, mit geschütztem Leerzeichen (die Einheit bricht nie allein um). */
export function dur(min: number) {
  const m = Math.round(min);
  if (m < 60) return `${m}\u00a0min`;
  return `${Math.floor(m / 60)}:${pad(m % 60)}\u00a0h`;
}

/** Für sehr lange Zeiträume: „16 Tage“, „30 Stunden“, sonst wie dur. */
export function longDur(min: number) {
  if (min >= 2 * 1440) return `${Math.floor(min / 1440)}\u00a0Tage`;
  if (min >= 24 * 60) return `${Math.floor(min / 60)}\u00a0Stunden`;
  return dur(min);
}

/** plural(3, "Karte", "Karten") -> "3 Karten" */
export function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** 95 -> "1,6 h" */
export function hours(min: number, digits = 1) {
  return `${(min / 60).toFixed(digits).replace(".", ",")}\u00a0h`;
}

export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function euro(n: number | null | undefined) {
  if (n === null || n === undefined) return "";
  return `${n.toFixed(2).replace(".", ",")} €`;
}

export function daysLeftText(days: number) {
  if (days <= 0) return "heute";
  if (days === 1) return "morgen";
  return `in ${days} Tagen`;
}

/** Wert für <input type="datetime-local"> */
export function toLocalInput(d: Date | string | null) {
  if (!d) return "";
  const x = typeof d === "string" ? new Date(d) : d;
  return `${ymd(x)}T${hm(x)}`;
}

export function fromLocalInput(s: string) {
  return s ? new Date(s).toISOString() : null;
}

export const RECURRENCE_LABEL: Record<string, string> = { daily: "täglich", weekly: "wöchentlich", biweekly: "alle 2 Wochen" };

export const NO_SUBJECT_COLOR = "#8e8e93";
