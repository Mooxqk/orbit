import { useEffect, useState } from "react";
import { errorText, toast } from "../lib/api";
import { currentSubscription, enablePush, isIos, isStandalone, pushSupported } from "../lib/push";
import { IconX } from "./Icons";

/** Hinweise für die Ersteinrichtung auf diesem Gerät (installieren, Mitteilungen). Einzeln ausblendbar. */
export function SetupHints() {
  const [hint, setHint] = useState<"install" | "push" | null>(null);
  useEffect(() => {
    const dismissed = (k: string) => localStorage.getItem(`orbit.hint.${k}`) === "1";
    if (isIos() && !isStandalone()) {
      if (!dismissed("install")) setHint("install");
      return;
    }
    if (!pushSupported() || dismissed("push") || Notification.permission === "denied") return;
    currentSubscription().then((s) => !s && setHint("push"), () => undefined);
  }, []);
  if (!hint) return null;
  const close = () => {
    localStorage.setItem(`orbit.hint.${hint}`, "1");
    setHint(null);
  };
  return (
    <div className="card hstack" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
      <div className="grow" style={{ flex: 1 }}>
        {hint === "install" ? (
          <>
            <b>Orbit als App installieren</b>
            <div className="small muted" style={{ marginTop: 4 }}>
              In Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Danach Orbit vom Home-Bildschirm öffnen. Erst dann gibt es Mitteilungen für Briefing und Erinnerungen.
            </div>
          </>
        ) : (
          <>
            <b>Mitteilungen einschalten</b>
            <div className="small muted" style={{ marginTop: 4 }}>
              Für Morgenbriefing, Lernblock-Erinnerungen und fällige Aufgaben.
            </div>
            <button
              className="btn primary small mt"
              onClick={async () => {
                try {
                  await enablePush();
                  toast("Mitteilungen aktiviert");
                  close();
                } catch (e) {
                  toast(errorText(e));
                }
              }}
            >
              Aktivieren
            </button>
          </>
        )}
      </div>
      <button className="icon-btn" style={{ width: 30, height: 30, background: "transparent" }} aria-label="Hinweis ausblenden" onClick={close}>
        <IconX />
      </button>
    </div>
  );
}
