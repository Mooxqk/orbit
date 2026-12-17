// Freunde: Typen und kleine Helfer für Status, Treffen und Gruppen.
import { hm, relDay } from "./format";

export type MeetupKind = "mensa" | "lernen" | "gruppe" | "sonst";

export interface Person {
  id: string;
  name: string;
  /** Adresse des Profilbilds; ohne Bild ein Kreis mit Anfangsbuchstabe */
  avatar?: string | null;
  color?: string | null;
}

export interface FriendStatus {
  emoji: string | null;
  text: string;
  source: "live" | "set" | "seen" | "none";
  since?: string;
  until?: string | null;
}

export interface Meetup {
  id: number;
  kind: MeetupKind;
  emoji: string;
  title: string;
  place: string | null;
  start: string;
  end: string;
  note: string | null;
  creator: Person;
  mine: boolean;
  group: { id: number; name: string } | null;
  myResponse: "yes" | "no" | null;
  people: (Person & { response: "yes" | "no" | null })[];
  /** Vorgeschlagene Mensa-Linien mit den Konto-IDs und Namen derer, die sie wollen */
  lines: { line: string; people: string[]; names: string[] }[];
  myLine: string | null;
  /** Alle Zugesagten (mindestens zwei) wollen dieselbe Linie */
  agreedLine: string | null;
}

export interface Group {
  id: number;
  name: string;
  emoji: string | null;
  note: string | null;
  created_by: string;
  members: Person[];
}

export interface StatusPreset {
  emoji: string | null;
  text: string;
}

export interface SocialPrefs {
  shareTimer: boolean;
  meetupsInPlan: boolean;
  presets: StatusPreset[] | null;
  meetupDefaults: Partial<Record<MeetupKind, { minutes: number; place: string | null }>>;
}

export interface SocialOverview {
  me: Person & { status: FriendStatus };
  prefs: SocialPrefs;
  friends: (Person & { status: FriendStatus })[];
  incoming: (Person & { at: string })[];
  outgoing: (Person & { at: string })[];
  others: Person[];
  groups: Group[];
  meetups: Meetup[];
  /** zuletzt genutzte Orte */
  places?: string[];
}

/** Dauer und Ort, die Orbit für eine Art vorschlägt: zuletzt gewählt, sonst die Vorgabe */
export function kindDefaults(kind: MeetupKind, prefs?: SocialPrefs) {
  const base = KINDS.find((k) => k.value === kind)!;
  const last = prefs?.meetupDefaults?.[kind];
  return { minutes: last?.minutes ?? base.minutes, place: last ? (last.place ?? "") : base.place };
}

export const KINDS: { value: MeetupKind; emoji: string; label: string; minutes: number; place: string }[] = [
  { value: "mensa", emoji: "🍽️", label: "Mensa", minutes: 45, place: "Mensa am Adenauerring" },
  { value: "lernen", emoji: "📚", label: "Lernen", minutes: 120, place: "KIT-Bibliothek" },
  { value: "gruppe", emoji: "👥", label: "Gruppenarbeit", minutes: 120, place: "" },
  { value: "sonst", emoji: "✨", label: "Sonstiges", minutes: 60, place: "" },
];

export const PLACES = ["Mensa am Adenauerring", "Cafeteria am Adenauerring", "KIT-Bibliothek", "Fachschaft", "Infobau", "Discord", "Zoom"];

export const STATUS_PRESETS: StatusPreset[] = [
  { emoji: "🍽️", text: "Lust auf Mensa" },
  { emoji: "📚", text: "In der Bib" },
  { emoji: "🏠", text: "Lerne zuhause" },
  { emoji: "☕", text: "Kaffeepause" },
  { emoji: "🏓", text: "Beim Tischtennis" },
  { emoji: "🎧", text: "Bitte nicht stören" },
];

export type StatusDuration = "1h" | "3h" | "evening" | "until" | "open";

export const DURATIONS: { value: StatusDuration; label: string }[] = [
  { value: "1h", label: "1 Std." },
  { value: "3h", label: "3 Std." },
  { value: "evening", label: "Heute" },
  { value: "until", label: "Bis …" },
  { value: "open", label: "Ohne Ende" },
];

/** Ende des Status; bei „Bis …“ die Uhrzeit (HH:MM), liegt sie schon hinter uns, dann morgen */
export function untilFor(d: StatusDuration, now = new Date(), time = ""): string | null {
  if (d === "open") return null;
  if (d === "until") {
    const [h, m] = time.split(":").map(Number);
    if (!Number.isFinite(h)) return null;
    const x = new Date(now);
    x.setHours(h, m || 0, 0, 0);
    if (x <= now) x.setDate(x.getDate() + 1);
    return x.toISOString();
  }
  if (d === "evening") {
    const x = new Date(now);
    x.setHours(23, 59, 0, 0);
    return x.toISOString();
  }
  return new Date(now.getTime() + (d === "1h" ? 1 : 3) * 3_600_000).toISOString();
}

/** Vorschlag für den Beginn: Mensa um 12 (heute, wenn es noch passt, sonst am nächsten Werktag), sonst die übernächste volle Stunde */
export function defaultStart(kind: MeetupKind, now = new Date()): Date {
  const d = new Date(now);
  if (kind === "mensa") {
    d.setHours(12, 0, 0, 0);
    if (now.getTime() > d.getTime() - 15 * 60_000) d.setDate(d.getDate() + 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    return d;
  }
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 2);
  if (d.getHours() >= 21 || d.getHours() < 8) {
    if (d.getHours() >= 21) d.setDate(d.getDate() + 1);
    d.setHours(10);
  }
  return d;
}

/** „heute 12:00–12:45“ */
export function meetupWhen(m: Pick<Meetup, "start" | "end">, now = new Date()) {
  return `${relDay(m.start, now)} ${hm(m.start)}–${hm(m.end)}`;
}

export function statusLine(s: FriendStatus, now = new Date()): string {
  if (s.source === "set" && s.until) {
    const u = new Date(s.until);
    const sameDay = u.toDateString() === now.toDateString();
    if (u.getHours() === 23 && u.getMinutes() === 59 && sameDay) return `${s.text} · heute`;
    return `${s.text} · bis ${sameDay ? "" : `${relDay(u, now)} `}${hm(u)}`;
  }
  return s.text;
}

const AVATAR = ["#5e8bff", "#ff8a5b", "#38c793", "#c77dff", "#ffbf3c", "#4cc9f0", "#ff6b8b"];

export function avatarColor(id: string) {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR[h % AVATAR.length];
}

/** Treffen, auf die man noch antworten muss */
export function openInvites(o: SocialOverview) {
  return o.meetups.filter((m) => !m.mine && m.myResponse === null);
}
