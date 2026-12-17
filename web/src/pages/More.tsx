import { errorText, flushOutbox, post, toast } from "../lib/api";
import { readOutbox } from "../lib/outbox";
import { Link } from "../lib/router";
import { hardHome } from "../lib/router";
import { PageHead } from "../components/ui";
import { IconCalendar, IconChevron, IconLogout } from "../components/Icons";
import { SETTINGS, visible } from "../components/nav";
import { ProfileLink } from "../components/ProfileLink";

/** Einstellungen. Die übrigen Bereiche (Noten, Karten, Wetter …) stehen in der Seitenleiste bzw. im Menü am Handy. */
export function More() {
  // Freundeskonten: keine Kontenverwaltung
  const items = visible(SETTINGS);
  return (
    <>
      <PageHead title="Einstellungen" gear={false} />
      <div className="card flat list" style={{ marginBottom: 14 }}>
        <ProfileLink />
      </div>
      <div className="card flat list">
        {items.map((i) => (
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
            // Gemerkte Aktionen (offline angelegt) erst senden, sonst wären sie mit dem Abmelden weg
            if (readOutbox().length) await flushOutbox().catch(() => undefined);
            if (readOutbox().length && !window.confirm("Es gibt noch gemerkte Aktionen, die nicht gesendet werden konnten. Beim Abmelden gehen sie verloren. Trotzdem abmelden?")) return;
            try {
              await post("/auth/logout");
            } catch (e) {
              // Nicht erreichbar: dann würde die Sitzung auf dem Server weiterleben, also nicht so tun, als wärst du abgemeldet
              toast(`Abmelden hat nicht geklappt (${errorText(e)}). Versuch es noch einmal, wenn du online bist.`);
              return;
            }
            // Nichts vom Konto auf dem Gerät lassen (falls sich danach jemand anderes anmeldet)
            const keep = localStorage.getItem("orbit.loginName");
            for (const k of Object.keys(localStorage)) if (k.startsWith("orbit.")) localStorage.removeItem(k);
            if (keep) localStorage.setItem("orbit.loginName", keep);
            localStorage.setItem("orbit.authed", "0");
            if (typeof caches !== "undefined") await caches.delete("orbit-api").catch(() => false);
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
