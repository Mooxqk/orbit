import type { ReactNode } from "react";
import { Link, useLocation } from "../lib/router";
import { useStore } from "../lib/store";
import { useNow } from "../lib/useApi";
import { clock, longDur } from "../lib/format";
import { LONG_TIMER_MINUTES } from "../lib/longTimer";
import { IconGear, IconLearn, IconMensa, IconSearch, IconStop, IconTasks, IconTime, IconToday } from "./Icons";
import { openPalette } from "./Palette";
import { DEMO, demoLabel } from "../demo/boot";

const TABS = [
  { to: "/", label: "Heute", icon: IconToday },
  { to: "/lernen", label: "Lernen", icon: IconLearn },
  { to: "/zeit", label: "Zeit", icon: IconTime },
  { to: "/aufgaben", label: "Aufgaben", icon: IconTasks },
  { to: "/mensa", label: "Mensa", icon: IconMensa },
];

function isActive(path: string, to: string) {
  return to === "/" ? path === "/" : path === to || path.startsWith(to + "/");
}

export function Shell({ children }: { children: ReactNode }) {
  const { path } = useLocation();
  return (
    <div className="app">
      <nav className="sidebar" aria-label="Navigation">
        <div className="brand">
          <img src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
          Orbit
        </div>
        <button className="side-search" onClick={openPalette}>
          <IconSearch />
          Suchen
          <kbd>{navigator.platform.toLowerCase().includes("mac") ? "⌘K" : "Strg K"}</kbd>
        </button>
        {TABS.map((t) => (
          <Link key={t.to} to={t.to} className={isActive(path, t.to) ? "active" : ""}>
            <t.icon />
            {t.label}
          </Link>
        ))}
        <div className="spacer" />
        <Link to="/mehr" className={isActive(path, "/mehr") ? "active" : ""}>
          <IconGear />
          Mehr
        </Link>
      </nav>
      <main className="main">
        {DEMO && (
          <div className="demo-bar" role="note">
            <b>Beispielansicht</b> mit Beispieldaten{demoLabel ? `, ${demoLabel}` : ""}. Timer, Lernblöcke, Aufgaben und Karten kannst du ausprobieren, gespeichert wird nichts.
          </div>
        )}
        {path !== "/zeit" && <TimerBar />}
        {children}
      </main>
      <nav className="tabbar" aria-label="Tabs">
        {TABS.map((t) => (
          <Link key={t.to} to={t.to} className={isActive(path, t.to) ? "active" : ""}>
            <t.icon />
            {t.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function TimerBar() {
  const { running, stopTimer, subject } = useStore();
  const now = useNow(1000);
  if (!running) return null;
  const s = subject(running.subject_id);
  const ms = now.getTime() - new Date(running.start_at).getTime();
  const forgotten = ms >= LONG_TIMER_MINUTES * 60_000;
  return (
    <div className={`timerbar${forgotten ? " forgotten" : ""}`}>
      <Link to="/zeit" className="t">
        {forgotten ? `${longDur(ms / 60_000)}, vergessen?` : clock(ms)}
      </Link>
      <Link to="/zeit" className="w ellipsis">
        {s?.code ?? "Ohne Fach"} · {running.activity}
      </Link>
      <button onClick={() => void stopTimer()} aria-label="Timer stoppen">
        <IconStop /> Stopp
      </button>
    </div>
  );
}
