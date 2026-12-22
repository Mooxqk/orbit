// Alle Ziele der App an einer Stelle: Seitenleiste am Desktop, Menü am Handy und die Einstellungsseite nutzen dieselbe Liste.
import type { ComponentType, SVGProps } from "react";
import {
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
  IconSparkle,
  IconSliders,
  IconSeat,
  IconSheet,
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
  /** Untertitel für Freundes-Konten, wenn er für sie anders lauten muss */
  friendSub?: string;
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

/** Die Tabs am Handy, dazu Mensa am Desktop */
export const TABS: NavItem[] = [
  { to: "/", label: "Heute", icon: IconToday },
  { to: "/lernen", label: "Lernen", sub: "Wochenplan, Fächer und Klausuren", icon: IconLearn },
  { to: "/zeit", label: "Zeit", icon: IconTime },
  { to: "/aufgaben", label: "Aufgaben", icon: IconTasks },
  { to: "/freunde", label: "Freunde", sub: "Status, Treffen und Gruppen", icon: IconUsers },
];

export const MENSA: NavItem = { to: "/mensa", label: "Mensa", sub: "Speiseplan und dein Tipp", icon: IconMensa };

export const GROUPS: NavGroup[] = [
  {
    title: "Studium",
    items: [
      { to: "/karten", label: "Karteikarten", short: "Karten", sub: "Wiederholen und verwalten", icon: IconCards },
      { to: "/blaetter", label: "Übungsblätter", short: "Blätter", sub: "Punkte, Schein und Abgaben im Kalender", icon: IconSheet },
      { to: "/bib", label: "Bib-Platz", sub: "Lernplätze bei anny planen und buchen", icon: IconSeat },
      { to: "/mehr/studium", label: "Noten und ECTS", short: "Noten, ECTS", sub: "ECTS, Notenschnitt, frühere Semester", icon: IconGrad },
      { to: "/rueckblick", label: "Wochenrückblick", short: "Rückblick", sub: "Lernzeit, Ziele und Ausblick pro Woche", icon: IconChart },
      { to: "/mehr/ilias", label: "ILIAS-Dateien", short: "ILIAS", sub: "Neue Dateien und Stand von PFERD", icon: IconFile, ownerOnly: true },
      { to: "/mehr/notion", label: "Notion", sub: "Notizen, Stofflisten, Aufgaben", icon: IconNote, ownerOnly: true },
    ],
  },
  {
    title: "Alltag",
    items: [
      { to: "/briefing", label: "Briefing", sub: "Dein Tag zum Lesen und Vorlesen, auch frühere", icon: IconSpeaker },
      MENSA,
      { to: "/mehr/wetter", label: "Wetter", sub: "Stündlich und 7 Tage", icon: IconCloud },
      { to: "/alltag", label: "Gewohnheiten", sub: "Serien abhaken und Countdowns", icon: IconFlame },
    ],
  },
];

export const SETTINGS: NavItem[] = [
  { to: "/mehr/einrichtung", label: "Einrichtung", sub: "Was läuft schon, was fehlt noch", icon: IconCheckCircle },
  { to: "/mehr/faecher", label: "Fächer und Klausuren", sub: "Farben, ECTS, Termine, Semesterstart", icon: IconLearn },
  { to: "/mehr/lernregeln", label: "Lernregeln", sub: "Lernzeiten, Blocklänge, freie Tage, Vorlesungsfrei", icon: IconSliders },
  { to: "/mehr/benachrichtigungen", label: "Mitteilungen", sub: "Briefing-Zeiten, Erinnerungen, Ruhezeit", icon: IconBell },
  { to: "/mehr/mensa", label: "Mensa-Vorlieben", sub: "Uni-Tage, Lieblingsessen, ausgeblendete Linien", icon: IconMensa },
  { to: "/mehr/verbindungen", label: "Verbindungen", sub: "Google Calendar, ILIAS, Notion", friendSub: "Google Calendar und Kalender-Abo", icon: IconLink },
  { to: "/mehr/stimme", label: "Vorlesestimme", sub: "Stimme wählen, Tempo, Hörprobe", icon: IconSpeaker },
  { to: "/mehr/campus", label: "Campus Management", sub: "KIT-Kalender, Prüfungstermine, Noten einfügen", icon: IconLink },
  { to: "/mehr/ki", label: "KI", sub: "Aufgaben teilen, Karten aus Folien, frische Briefings", icon: IconSparkle },
  { to: "/mehr/kurzbefehle", label: "Siri und Kurzbefehle", sub: "Timer, Aufgaben und Briefing per Sprache", icon: IconSiri },
  { to: "/mehr/sicherung", label: "Sicherung", sub: "Jede Nacht automatisch, Kopie herunterladen", icon: IconDownload },
  { to: "/mehr/konten", label: "Konten für Freunde", sub: "Eigenes Orbit für Freunde auf deinem Server", icon: IconUsers, ownerOnly: true },
];

export function isOwner(): boolean {
  return localStorage.getItem("orbit.owner") !== "0";
}

export function visible(items: NavItem[]): NavItem[] {
  const owner = isOwner();
  return items.filter((i) => owner || !i.ownerOnly).map((i) => (!owner && i.friendSub ? { ...i, sub: i.friendSub } : i));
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
