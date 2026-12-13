import { useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "../lib/router";
import { useStore } from "../lib/store";
import { useNow } from "../lib/useApi";
import { clock, longDur } from "../lib/format";
import { LONG_TIMER_MINUTES } from "../lib/longTimer";
import { IconChevron, IconGear, IconMenu, IconSearch, IconStop } from "./Icons";
import { openPalette } from "./Palette";
import { DEMO, demoLabel } from "../demo/boot";
import { activeTo, GROUPS, MENSA, SETTINGS, TABS, visible } from "./nav";
import { Sheet } from "./ui";
import { ProfileLink } from "./ProfileLink";

const SIDEBAR_TOS = [...TABS, MENSA, ...GROUPS.flatMap((g) => g.items), { to: "/mehr" }, { to: "/mehr/profil" }].map((i) => i.to);

export function Shell({ children }: { children: ReactNode }) {
  const { path } = useLocation();
  const [menu, setMenu] = useState(false);
  // Nach jedem Seitenwechsel ist das Menü zu
  useEffect(() => setMenu(false), [path]);
  const side = activeTo(path, SIDEBAR_TOS);
  // Karteikarten erreicht man über Lernen, also bleibt dort der Lernen-Tab markiert
  const tab = activeTo(path.startsWith("/karten") ? "/lernen" : path, TABS.map((t) => t.to));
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
        <div className="side-scroll">
          {[...TABS, MENSA].map((t) => (
            <Link key={t.to} to={t.to} className={side === t.to ? "active" : ""}>
              <t.icon />
              {t.label}
            </Link>
          ))}
          {GROUPS.map((g) => (
            <div key={g.title} className="side-group">
              <div className="side-title">{g.title}</div>
              {visible(g.items)
                .filter((i) => i.to !== MENSA.to)
                .map((i) => (
                  <Link key={i.to} to={i.to} className={side === i.to ? "active" : ""}>
                    <i.icon />
                    {i.label}
                  </Link>
                ))}
            </div>
          ))}
        </div>
        <ProfileLink compact active={side === "/mehr/profil"} />
        <Link to="/mehr" className={side === "/mehr" ? "active" : ""}>
          <IconGear />
          Einstellungen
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
          <Link key={t.to} to={t.to} className={!menu && tab === t.to ? "active" : ""}>
            <t.icon />
            {t.label}
          </Link>
        ))}
        <button className={menu || !tab ? "active" : ""} onClick={() => setMenu((v) => !v)} aria-expanded={menu} aria-label="Menü mit allen Bereichen">
          <IconMenu />
          Menü
        </button>
      </nav>
      <MenuSheet open={menu} onClose={() => setMenu(false)} path={path} />
    </div>
  );
}

/** Menü am Handy: alle Bereiche als Kacheln, Einstellungen als Liste darunter */
function MenuSheet({ open, onClose, path }: { open: boolean; onClose: () => void; path: string }) {
  const current = activeTo(path, [...GROUPS.flatMap((g) => g.items), ...SETTINGS].map((i) => i.to));
  return (
    <Sheet open={open} onClose={onClose}>
      <button
        className="side-search menu-search"
        onClick={() => {
          onClose();
          openPalette();
        }}
      >
        <IconSearch />
        Suchen
      </button>
      {/* Am Handy zuerst der Alltag (Mensa hat hier keinen eigenen Tab) */}
      {[...GROUPS].reverse().map((g) => (
        <section key={g.title} className="menu-group">
          <div className="menu-title">{g.title}</div>
          <div className="menu-tiles">
            {visible(g.items).map((i) => (
              <Link key={i.to} to={i.to} className={`menu-tile${current === i.to ? " active" : ""}`} onClick={onClose}>
                <i.icon />
                <span>{i.short ?? i.label}</span>
              </Link>
            ))}
          </div>
        </section>
      ))}
      <section className="menu-group">
        <div className="menu-title">Einstellungen</div>
        <div className="card flat list">
          <ProfileLink onClick={onClose} />
          {visible(SETTINGS)
            .slice(0, 5)
            .map((i) => (
              <Link key={i.to} to={i.to} className="row tap" onClick={onClose}>
                <i.icon style={{ width: 20, height: 20, flex: "none" }} />
                <div className="grow title">{i.label}</div>
                <IconChevron className="chev" />
              </Link>
            ))}
          <Link to="/mehr" className="row tap" onClick={onClose}>
            <IconGear style={{ width: 20, height: 20, flex: "none" }} />
            <div className="grow title">Alle Einstellungen</div>
            <IconChevron className="chev" />
          </Link>
        </div>
      </section>
    </Sheet>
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
