// Campus-Kalender (Internetkalender/WebCal aus dem Campus-Management-Portal des KIT): iCalendar-Text lesen.
// Reiner Parser ohne Netz und Datenbank. Der genaue Inhalt des KIT-Kalenders ist nicht bestätigt (der Link steht nur
// hinter der Anmeldung), darum liest er nur das, was in jedem iCalendar steht, und rät bei Unklarem nicht.

export interface CasEvent {
  /** UID aus dem Kalender; bei Serientermine mit dem Beginn verlängert, damit jeder Termin eindeutig bleibt */
  uid: string;
  title: string;
  /** ISO-Zeit (UTC) */
  start: string;
  end: string | null;
  allDay: boolean;
  location: string | null;
  description: string | null;
  /** „pruefung“: Titel klingt nach Klausur oder Prüfung; sonst Veranstaltungstermin */
  kind: "pruefung" | "termin";
}

const EXAM_WORDS = /klausur|pr(ü|ue|u)fung|exam|nachklausur|nachpr(ü|ue|u)fung|m(ü|ue|u)ndlich/i;

export function looksLikeExam(title: string): boolean {
  return EXAM_WORDS.test(title);
}

/** Zeilen entfalten (Fortsetzungszeilen beginnen mit Leerzeichen oder Tab). */
function unfold(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseLine(line: string): Prop | null {
  let inQuote = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuote = !inQuote;
    else if (ch === ":" && !inQuote) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts: string[] = [];
  let cur = "";
  inQuote = false;
  for (const ch of head) {
    if (ch === '"') inQuote = !inQuote;
    if (ch === ";" && !inQuote) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: parts[0].toUpperCase(), params, value };
}

const unescapeText = (s: string) => s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");

interface Local {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** Unterschied (ms) zwischen der Wanduhr in `tz` und UTC zum Zeitpunkt `t`. */
function tzOffsetMs(t: number, tz: string): number {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(t / 1000) * 1000;
}

/** Wanduhrzeit in einer Zeitzone → Zeitpunkt. Unbekannte Zeitzone: Europa/Berlin (Karlsruhe). */
function localToDate(l: Local, tz: string): Date {
  const guess = Date.UTC(l.y, l.mo - 1, l.d, l.h, l.mi, l.s);
  let zone = tz;
  try {
    tzOffsetMs(guess, zone);
  } catch {
    zone = "Europe/Berlin";
  }
  const first = guess - tzOffsetMs(guess, zone);
  return new Date(guess - tzOffsetMs(first, zone));
}

interface When {
  date: Date;
  allDay: boolean;
  /** Wanduhr-Teile (für Serien in der Wanduhr, damit die Uhrzeit über die Zeitumstellung gleich bleibt) */
  local: Local | null;
  tz: string;
  utc: boolean;
}

function parseWhen(p: Prop): When | null {
  const v = p.value.trim();
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const local: Local = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] ?? 0), mi: +(m[5] ?? 0), s: +(m[6] ?? 0) };
  const allDay = m[4] === undefined || p.params.VALUE === "DATE";
  const utc = m[7] === "Z";
  const tz = utc ? "UTC" : (p.params.TZID ?? "Europe/Berlin");
  const date = localToDate(local, tz);
  if (isNaN(date.getTime())) return null;
  return { date, allDay, local, tz, utc };
}

interface Rule {
  freq: "DAILY" | "WEEKLY";
  interval: number;
  count: number | null;
  until: Date | null;
  byday: number[];
}

const DAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };

function parseRule(value: string): Rule | null {
  const kv = Object.fromEntries(value.split(";").map((x) => x.split("=") as [string, string]));
  if (kv.FREQ !== "DAILY" && kv.FREQ !== "WEEKLY") return null;
  let until: Date | null = null;
  if (kv.UNTIL) {
    const w = parseWhen({ name: "UNTIL", params: {}, value: kv.UNTIL });
    if (w) until = w.allDay ? new Date(w.date.getTime() + 86_399_000) : w.date;
  }
  return {
    freq: kv.FREQ,
    interval: Math.max(1, Number(kv.INTERVAL) || 1),
    count: kv.COUNT ? Math.max(1, Number(kv.COUNT) || 1) : null,
    until,
    byday: (kv.BYDAY ?? "")
      .split(",")
      .map((d) => DAYS[d.slice(-2)])
      .filter((d) => d !== undefined),
  };
}

const MAX_OCCURRENCES = 400;
const MAX_SPAN_DAYS = 800;

/** Alle Beginnzeiten einer Serie (einfache Regeln: täglich oder wöchentlich, mit Anzahl, Ende und Wochentagen). */
function expand(first: When, rule: Rule, exdates: Set<number>): Date[] {
  const out: Date[] = [];
  const base = first.local!;
  const limit = first.date.getTime() + MAX_SPAN_DAYS * 86_400_000;
  const make = (dayOffset: number): Date => {
    if (first.utc) return new Date(first.date.getTime() + dayOffset * 86_400_000);
    const d = new Date(Date.UTC(base.y, base.mo - 1, base.d + dayOffset));
    return localToDate({ y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: base.h, mi: base.mi, s: base.s }, first.tz);
  };
  const startWeekday = new Date(Date.UTC(base.y, base.mo - 1, base.d)).getUTCDay();
  let produced = 0;
  const push = (d: Date): boolean => {
    if (d.getTime() < first.date.getTime()) return true;
    if (rule.until && d > rule.until) return false;
    if (d.getTime() > limit) return false;
    produced++;
    if (!exdates.has(d.getTime())) out.push(d);
    return !(rule.count && produced >= rule.count) && out.length < MAX_OCCURRENCES;
  };
  if (rule.freq === "DAILY") {
    for (let i = 0; i < MAX_OCCURRENCES * 2; i++) if (!push(make(i * rule.interval))) break;
    return out;
  }
  const days = rule.byday.length ? [...rule.byday].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)) : [startWeekday];
  const mondayOffset = -((startWeekday + 6) % 7);
  for (let w = 0; w < MAX_OCCURRENCES * 2; w++) {
    for (const wd of days) {
      if (!push(make(mondayOffset + w * 7 * rule.interval + ((wd + 6) % 7)))) return out;
    }
  }
  return out;
}

/**
 * Termine aus einem iCalendar-Text. Abgesagte Termine (STATUS:CANCELLED) fehlen, Serien werden aufgelöst
 * (täglich/wöchentlich), Änderungen einzelner Serientermine (RECURRENCE-ID) werden nicht berücksichtigt.
 */
export function parseIcs(text: string): CasEvent[] {
  const lines = unfold(text);
  const events: CasEvent[] = [];
  let cur: Prop[] | null = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^BEGIN:VEVENT$/i.test(line)) cur = [];
    else if (/^END:VEVENT$/i.test(line)) {
      if (cur) events.push(...fromProps(cur));
      cur = null;
    } else if (cur) {
      const p = parseLine(line);
      if (p) cur.push(p);
    }
  }
  const byKey = new Map<string, CasEvent>();
  for (const e of events) byKey.set(`${e.uid}|${e.start}`, e);
  return [...byKey.values()].sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title, "de")).slice(0, 4000);
}

function fromProps(props: Prop[]): CasEvent[] {
  const get = (n: string) => props.find((p) => p.name === n);
  if (get("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return [];
  const ds = get("DTSTART");
  const first = ds ? parseWhen(ds) : null;
  if (!first) return [];
  const de = get("DTEND");
  const endW = de ? parseWhen(de) : null;
  const dur = get("DURATION")?.value.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$/);
  const durMs = endW ? endW.date.getTime() - first.date.getTime() : dur ? ((+(dur[1] ?? 0) * 24 + +(dur[2] ?? 0)) * 60 + +(dur[3] ?? 0)) * 60_000 : null;
  const title = unescapeText(get("SUMMARY")?.value ?? "").replace(/\s+/g, " ").trim() || "Ohne Titel";
  const loc = unescapeText(get("LOCATION")?.value ?? "").replace(/\s+/g, " ").trim();
  const desc = unescapeText(get("DESCRIPTION")?.value ?? "").trim();
  const uid = (get("UID")?.value ?? "").trim() || `${title}@${first.date.toISOString()}`;
  const ex = new Set<number>();
  for (const p of props.filter((x) => x.name === "EXDATE")) {
    for (const v of p.value.split(",")) {
      const w = parseWhen({ name: "EXDATE", params: p.params, value: v });
      if (w) ex.add(w.date.getTime());
    }
  }
  const rr = get("RRULE");
  const rule = rr ? parseRule(rr.value) : null;
  const starts = rule && first.local ? expand(first, rule, ex) : [first.date];
  return starts.map((s) => ({
    uid: starts.length > 1 ? `${uid}#${s.toISOString()}` : uid,
    title,
    start: s.toISOString(),
    end: durMs !== null && durMs > 0 ? new Date(s.getTime() + durMs).toISOString() : null,
    allDay: first.allDay,
    location: loc || null,
    description: desc ? desc.slice(0, 600) : null,
    kind: looksLikeExam(title) ? "pruefung" : "termin",
  }));
}
