// Alle Ziele der App an einer Stelle: Seitenleiste am Desktop, Menü am Handy und die Einstellungsseite nutzen dieselbe Liste.
import type { ComponentType, SVGProps } from "react";
import {
  IconArchive,
  IconBell,
  IconCalendar,
  IconCards,
  IconChart,
  IconCheckCircle,
  IconCloud,
  IconDownload,
  IconFile,
  IconFlame,
  IconGrad,
  IconLearn,
  IconLink,
  IconMensa,
  IconNote,
  IconSiri,
  IconSliders,
  IconSeat,
  IconSpeaker,
  IconTasks,
  IconTime,
  IconToday,
  IconUsers,
} from "./Icons";

export interface NavItem {
  to: string;
  label: string;
  /** kurzer Name für Kacheln im Menü */
  short?: string;
  sub?: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  /** nur im Hauptkonto (Freunde haben kein Notion und kein ILIAS) */
  ownerOnly?: boolean;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

/** Die vier Tabs am Handy, dazu Mensa am Desktop */
export const TABS: NavItem[] = [
  { to: "/", label: "Heute", icon: IconToday },
  { to: "/lernen", label: "Lernen", icon: IconLearn },
  { to: "/zeit", label: "Zeit", icon: IconTime },
  { to: "/aufgaben", label: "Aufgaben", icon: IconTasks },
];

export const MENSA: NavItem = { to: "/mensa", label: "Mensa", sub: "Speiseplan und dein Tipp", icon: IconMensa };

export const GROUPS: NavGroup[] = [
  {
    title: "Studium",
    items: [
      { to: "/lernen/plan", label: "Lernplan", sub: "Woche, 14 Tage, Neu planen", icon: IconCalendar },
      { to: "/karten", label: "Karteikarten", short: "Karten", sub: "Wiederholen und verwalten", icon: IconCards },
      { to: "/bib", label: "Bib-Platz", sub: "Lernplätze bei anny planen und buchen", icon: IconSeat },
      { to: "/mehr/studium", label: "Noten und ECTS", short: "Noten, ECTS", sub: "ECTS, Notenschnitt, frühere Semester", icon: IconGrad },
      { to: "/rueckblick", label: "Wochenrückblick", short: "Rückblick", sub: "Lernzeit, Ziele und Ausblick pro Woche", icon: IconChart },
      { to: "/mehr/ilias", label: "ILIAS-Dateien", short: "ILIAS", sub: "Neue Dateien aus PFERD", icon: IconFile, ownerOnly: true },
      { to: "/mehr/notion", label: "Notion", sub: "Notizen, Stofflisten, Aufgaben", icon: IconNote, ownerOnly: true },
    ],
  },
  {
    title: "Alltag",
    items: [
      { to: "/briefing", label: "Briefing", sub: "Dein Tag zum Lesen und Vorlesen", icon: IconSpeaker },
      MENSA,
      { to: "/mehr/wetter", label: "Wetter", sub: "Stündlich und 7 Tage", icon: IconCloud },
      { to: "/alltag", label: "Gewohnheiten", sub: "Serien abhaken und Countdowns", icon: IconFlame },
      { to: "/mehr/briefings", label: "Briefing-Archiv", short: "Briefings", sub: "Frühere Morgen- und Abendbriefings", icon: IconArchive },
    ],
  },
];

export const SETTINGS: NavItem[] = [
  { to: "/mehr/einrichtung", label: "Einrichtung", sub: "Was läuft schon, was fehlt noch", icon: IconCheckCircle },
  { to: "/mehr/faecher", label: "Fächer und Klausuren", sub: "Farben, ECTS, Termine, Semesterstart", icon: IconLearn },
  { to: "/mehr/lernregeln", label: "Lernregeln", sub: "Lernzeiten, Blocklänge, freie Tage, Vorlesungsfrei", icon: IconSliders },
  { to: "/mehr/benachrichtigungen", label: "Mitteilungen", sub: "Briefing-Zeiten, Erinnerungen, Ruhezeit", icon: IconBell },
  { to: "/mehr/mensa", label: "Mensa-Vorlieben", sub: "Uni-Tage, Lieblingsessen, ausgeblendete Linien", icon: IconMensa },
  { to: "/mehr/verbindungen", label: "Verbindungen", sub: "Google Calendar, ILIAS, Notion", icon: IconLink },
  { to: "/mehr/kurzbefehle", label: "Siri und Kurzbefehle", sub: "Timer, Aufgaben und Briefing per Sprache", icon: IconSiri },
  { to: "/mehr/sicherung", label: "Sicherung", sub: "Jede Nacht automatisch, Kopie herunterladen", icon: IconDownload },
  { to: "/mehr/konten", label: "Konten für Freunde", sub: "Eigenes Orbit für Freunde auf deinem Server", icon: IconUsers, ownerOnly: true },
];

export function isOwner(): boolean {
  return localStorage.getItem("orbit.owner") !== "0";
}

export function visible(items: NavItem[]): NavItem[] {
  const owner = isOwner();
  return items.filter((i) => owner || !i.ownerOnly);
}

/** Aktiv ist der genaueste passende Eintrag (/lernen/plan schlägt /lernen) */
export function activeTo(path: string, candidates: string[]): string | null {
  let best: string | null = null;
  for (const to of candidates) {
    const hit = to === "/" ? path === "/" : path === to || path.startsWith(to + "/");
    if (hit && (!best || to.length > best.length)) best = to;
  }
  return best;
}
