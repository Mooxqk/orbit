import { post } from "../lib/api";
import { Link } from "../lib/router";
import { hardHome } from "../lib/router";
import { PageHead } from "../components/ui";
import {
  IconArchive,
  IconBell,
  IconCalendar,
  IconChart,
  IconCheckCircle,
  IconChevron,
  IconCloud,
  IconDownload,
  IconFile,
  IconGrad,
  IconLearn,
  IconLink,
  IconLogout,
  IconMensa,
  IconNote,
  IconSiri,
  IconSliders,
} from "../components/Icons";

const ITEMS = [
  { to: "/mehr/einrichtung", label: "Einrichtung", sub: "Was läuft schon, was fehlt noch", icon: IconCheckCircle },
  { to: "/mehr/sicherung", label: "Sicherung", sub: "Jede Nacht automatisch, Kopie herunterladen", icon: IconDownload },
  { to: "/mehr/verbindungen", label: "Verbindungen", sub: "Google Calendar, ILIAS, Notion", icon: IconLink },
  { to: "/mehr/benachrichtigungen", label: "Mitteilungen", sub: "Briefing-Zeiten, Erinnerungen, Ruhezeit", icon: IconBell },
  { to: "/mehr/faecher", label: "Fächer und Klausuren", sub: "Farben, ECTS, Termine, Semesterstart", icon: IconLearn },
  { to: "/mehr/studium", label: "Studium und Noten", sub: "ECTS, Notenschnitt, frühere Semester", icon: IconGrad },
  { to: "/mehr/lernregeln", label: "Lernregeln", sub: "Lernzeiten, Blocklänge, freie Tage", icon: IconSliders },
  { to: "/mehr/mensa", label: "Mensa-Vorlieben", sub: "Mensa, Lieblingsessen, ausgeblendete Linien", icon: IconMensa },
  { to: "/mehr/kurzbefehle", label: "Siri und Kurzbefehle", sub: "Timer, Aufgaben und Briefing per Sprache", icon: IconSiri },
  { to: "/mehr/notion", label: "Notion", sub: "Notizen, Stofflisten, Aufgaben", icon: IconNote },
  { to: "/mehr/ilias", label: "ILIAS-Dateien", sub: "Neue Dateien aus PFERD", icon: IconFile },
  { to: "/rueckblick", label: "Wochenrückblick", sub: "Lernzeit, Ziele und Ausblick pro Woche", icon: IconChart },
  { to: "/mehr/briefings", label: "Briefing-Archiv", sub: "Frühere Morgen- und Abendbriefings", icon: IconArchive },
  { to: "/mehr/wetter", label: "Wetter", sub: "Stündlich und 7 Tage", icon: IconCloud },
];

export function More() {
  return (
    <>
      <PageHead title="Mehr" gear={false} />
      <div className="card flat list">
        {ITEMS.map((i) => (
          <Link key={i.to} to={i.to} className="row tap">
            <i.icon style={{ width: 22, height: 22, flex: "none" }} />
            <div className="grow">
              <div className="title">{i.label}</div>
              <div className="meta">{i.sub}</div>
            </div>
            <IconChevron className="chev" />
          </Link>
        ))}
      </div>
      <div className="card flat list mt">
        <button
          className="row tap"
          style={{ background: "none", border: "none", width: "100%", textAlign: "left", color: "var(--bad)" }}
          onClick={async () => {
            await post("/auth/logout").catch(() => undefined);
            localStorage.setItem("orbit.authed", "0");
            hardHome();
          }}
        >
          <IconLogout style={{ width: 22, height: 22 }} />
          <div className="grow title">Abmelden</div>
        </button>
      </div>
      <div className="tiny muted center mt2">
        <IconCalendar style={{ width: 12, height: 12, verticalAlign: -1 }} /> Orbit 0.1 · läuft auf deinem Server
      </div>
    </>
  );
}
