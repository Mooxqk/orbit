import { useState } from "react";
import type { Settings } from "../../lib/types";
import { act, del, post, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Empty, PageHead, Spinner } from "../../components/ui";
import { IconTrash } from "../../components/Icons";

interface Token {
  id: number;
  name: string;
  created_at: string;
  last_used: string | null;
}

const RECIPES = [
  { name: "Briefing vorlesen", say: "„Hey Siri, Orbit Briefing“", method: "GET", path: "/api/shortcuts/briefing", body: null, hint: "Danach die Aktion „Text sprechen“ mit dem Ergebnis." },
  { name: "Was gibt's in der Mensa?", say: "„Hey Siri, Mensa“", method: "GET", path: "/api/shortcuts/mensa", body: null, hint: "Danach „Text sprechen“." },
  { name: "Timer starten", say: "„Hey Siri, TGI lernen“", method: "POST", path: "/api/shortcuts/timer", body: '{"subject":"TGI","activity":"Lernen","action":"start"}', hint: "Pro Fach einen Kurzbefehl anlegen. Fächer: Kürzel wie TGI, OS, WT, RO, PSE." },
  { name: "Timer stoppen", say: "„Hey Siri, Timer stopp“", method: "POST", path: "/api/shortcuts/timer", body: '{"action":"stop"}', hint: "Antwort sagt, wie lange du gelernt hast." },
  { name: "Aufgabe notieren", say: "„Hey Siri, Orbit Aufgabe“", method: "POST", path: "/api/shortcuts/task", body: '{"text":"<Diktierter Text>"}', hint: "Vorher die Aktion „Text diktieren“ und deren Ergebnis als text einsetzen." },
  { name: "Lernblock erledigt", say: "„Hey Siri, Block erledigt“", method: "POST", path: "/api/shortcuts/block-done", body: null, hint: "Hakt den aktuellen Lernblock ab." },
];

async function widgetScript(base: string): Promise<string> {
  const [src, tok] = await Promise.all([
    fetch("/orbit-widget.js", { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error("Skript nicht gefunden");
      return r.text();
    }),
    post<{ token: string }>("/tokens", { name: "Widget (Scriptable)" }),
  ]);
  return src.replace("__ORBIT_URL__", base).replace("__ORBIT_TOKEN__", tok.token);
}

function WidgetCard({ base }: { base: string }) {
  const [script, setScript] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="card small stack" style={{ gap: 8 }}>
      <div className="card-title">Widget für Homescreen und Sperrbildschirm</div>
      <div>
        Mit der kostenlosen App <b>Scriptable</b> zeigt dein iPhone den nächsten Termin oder Lernblock, den Klausur-Countdown und offene Aufgaben als Widget an, auch auf dem Sperrbildschirm.
      </div>
      <ol className="steps">
        <li>Scriptable aus dem App Store laden.</li>
        <li>Hier auf „Skript kopieren“ tippen. Orbit legt dafür einen eigenen Schlüssel an.</li>
        <li>In Scriptable auf <b>+</b> tippen, einfügen, oben den Namen „Orbit“ geben.</li>
        <li>Homescreen lange drücken, <b>+</b>, Scriptable, Größe wählen. Das Widget antippen und bei „Script“ Orbit auswählen.</li>
      </ol>
      <div className="hstack">
        <button
          className="btn primary small"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const text = widgetScript(base);
            try {
              // Safari erlaubt das Kopieren nur direkt im Tipp, daher das Versprechen gleich übergeben
              if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
                await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
              } else {
                await navigator.clipboard.writeText(await text);
              }
              toast("Skript kopiert. Jetzt in Scriptable einfügen.");
            } catch {
              toast("Kopieren ging nicht automatisch. Bitte unten markieren und kopieren.");
            }
            try {
              setScript(await text);
            } catch (e) {
              toast((e as Error).message);
            }
            setBusy(false);
            window.dispatchEvent(new CustomEvent("orbit:refresh"));
          }}
        >
          Skript kopieren
        </button>
      </div>
      {script && <textarea className="input" readOnly rows={5} value={script} onFocus={(e) => e.currentTarget.select()} style={{ fontFamily: "ui-monospace, monospace", fontSize: 12 }} />}
    </div>
  );
}

export function Shortcuts() {
  const { data: tokens } = useApi<Token[]>("/tokens");
  const { data: settings } = useApi<Settings>("/settings");
  const [newToken, setNewToken] = useState<string | null>(null);
  const base = settings?.publicUrl?.replace(/\/$/, "") || location.origin;
  return (
    <>
      <PageHead title="Siri und Kurzbefehle" backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="card-title">1. Zugangsschlüssel</div>
            <div className="small muted" style={{ marginBottom: 10 }}>
              Kurzbefehle brauchen einen eigenen Schlüssel statt deines Passworts. Du siehst ihn nur einmal, also gleich in den Kurzbefehl kopieren.
            </div>
            {newToken && (
              <div className="warn-box" style={{ marginBottom: 10 }}>
                <div className="small">Dein neuer Schlüssel:</div>
                <code style={{ wordBreak: "break-all", fontSize: 15 }}>{newToken}</code>
                <div className="mt">
                  <button
                    className="btn small"
                    onClick={() => {
                      void navigator.clipboard?.writeText(newToken).then(() => toast("Kopiert"));
                    }}
                  >
                    Kopieren
                  </button>
                </div>
              </div>
            )}
            <button
              className="btn primary"
              onClick={async () => {
                const r = await act(() => post<{ token: string }>("/tokens", { name: `Kurzbefehle ${new Date().toLocaleDateString("de-DE")}` }));
                if (r) setNewToken(r.token);
              }}
            >
              Neuen Schlüssel erstellen
            </button>
          </div>
          <div className="card flat">
            <div className="card-title" style={{ padding: "14px 16px 0" }}>
              Aktive Schlüssel
            </div>
            {!tokens ? (
              <Spinner />
            ) : tokens.length === 0 ? (
              <Empty>Noch keine.</Empty>
            ) : (
              <div className="list">
                {tokens.map((t) => (
                  <div key={t.id} className="row">
                    <div className="grow">
                      <div className="title">{t.name}</div>
                      <div className="meta">{t.last_used ? `zuletzt benutzt ${new Date(t.last_used).toLocaleString("de-DE")}` : "noch nie benutzt"}</div>
                    </div>
                    <button className="icon-btn" aria-label="Schlüssel löschen" onClick={() => confirm(`„${t.name}“ löschen? Kurzbefehle damit funktionieren dann nicht mehr.`) && void act(() => del(`/tokens/${t.id}`), "Gelöscht")}>
                      <IconTrash />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <WidgetCard base={base} />
        </div>
        <div className="grid">
          <div className="card small">
            <div className="card-title">2. Kurzbefehl anlegen</div>
            In der App Kurzbefehle: <b>+</b> → Aktion <b>„Inhalte von URL abrufen“</b> → URL eintragen, bei „Methode“ den Wert unten wählen, unter „Header“ <code>Authorization</code> mit <code>Bearer DEIN-SCHLÜSSEL</code> hinzufügen. Bei POST unter „Haupttext anfordern“ JSON wählen und die Felder eintragen. Den Namen des Kurzbefehls sagst du dann zu Siri.
          </div>
          {RECIPES.map((r) => (
            <div key={r.name} className="card small">
              <div className="hstack between">
                <b>{r.name}</b>
                <span className="muted">{r.say}</span>
              </div>
              <div className="mt">
                <span className="chip">{r.method}</span> <code style={{ wordBreak: "break-all" }}>{base + r.path}</code>
              </div>
              {r.body && (
                <div className="mt">
                  JSON: <code>{r.body}</code>
                </div>
              )}
              <div className="muted mt">{r.hint}</div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
