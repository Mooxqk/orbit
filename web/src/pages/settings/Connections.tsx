import { useEffect, useState } from "react";
import type { NotionStatus, Settings } from "../../lib/types";
import { act, api, errorText, post, put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { navigate, useLocation, Link } from "../../lib/router";
import { Empty, PageHead, Spinner, Toggle } from "../../components/ui";
import { isOwner } from "../../components/nav";

interface GStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
  redirectUri: string;
  orbitCalendarId: string | null;
  lastSync: { at: string; created: number } | null;
  meetupSync?: boolean;
}
interface Cal {
  id: string;
  name: string;
  color?: string;
  primary: boolean;
  selected: boolean;
  accessRole: string;
}

export function Connections() {
  const { query } = useLocation();
  const { data: st } = useApi<GStatus>("/google/status");
  const { data: settings } = useApi<Settings>("/settings");

  useEffect(() => {
    const g = query.get("google");
    if (!g) return;
    toast(g === "ok" ? "Google Calendar verbunden" : `Google: ${g}`);
    navigate("/mehr/verbindungen", { replace: true });
  }, [query]);

  return (
    <>
      <PageHead title="Verbindungen" backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="card-title">Google Calendar</div>
            {!st ? (
              <Spinner />
            ) : !st.configured ? (
              <div className="stack small">
                <div>Noch nicht eingerichtet. Lege in der Google Cloud Console einen OAuth-Client (Webanwendung) an und trage ihn in die <code>.env</code> auf dem Server ein:</div>
                <code>GOOGLE_CLIENT_ID=…</code>
                <code>GOOGLE_CLIENT_SECRET=…</code>
                <div>Autorisierte Weiterleitungs-URI:</div>
                <code style={{ wordBreak: "break-all" }}>{st.redirectUri}</code>
                <div className="muted">Die Schritt-für-Schritt-Anleitung steht in docs/EINRICHTUNG.md.</div>
              </div>
            ) : st.connected ? (
              <div className="stack">
                <div>
                  Verbunden{st.email ? ` als ${st.email}` : ""}. Lernblöcke landen im eigenen Kalender „Orbit Lernen“.
                </div>
                {st.lastSync && <div className="small muted">Zuletzt abgeglichen: {new Date(st.lastSync.at).toLocaleString("de-DE")}</div>}
                <div className="hstack between">
                  <div>
                    <div>Treffen in Google Kalender eintragen</div>
                    <div className="small muted">Zugesagte Treffen mit Freunden stehen mit Ort und Namen in „Orbit Lernen“. Sie folgen, wenn ein Treffen verschoben oder abgesagt wird.</div>
                  </div>
                  <Toggle checked={st.meetupSync !== false} onChange={(v) => void act(() => put("/google/meetup-sync", { enabled: v }), v ? "Treffen werden eingetragen" : "Treffen werden aus Google entfernt")} label="Treffen in Google Kalender eintragen" />
                </div>
                <button
                  className="btn danger"
                  onClick={() => {
                    if (confirm("Google-Verbindung trennen? Bereits eingetragene Lernblöcke bleiben im Kalender.")) void act(() => post("/google/disconnect"), "Getrennt");
                  }}
                >
                  Verbindung trennen
                </button>
              </div>
            ) : (
              <div className="stack">
                <div>Orbit liest deine Termine, damit der Lernplan nicht mit Vorlesungen kollidiert, und trägt Lernblöcke in einen eigenen Kalender ein.</div>
                <button
                  className="btn primary"
                  onClick={async () => {
                    try {
                      const r = await api<{ url: string }>("/google/connect");
                      location.href = r.url;
                    } catch (e) {
                      toast(errorText(e));
                    }
                  }}
                >
                  Mit Google verbinden
                </button>
              </div>
            )}
          </div>
          {st?.connected && <CalendarPicker />}
        </div>
        <div className="grid">
          {settings && <HideTitles initial={settings.hideTitles} />}
          {isOwner() && (
          <div className="card">
            <div className="card-title">ILIAS (PFERD)</div>
            <div className="small">
              {settings?.iliasDir ? (
                <>
                  Ordner: <code>{settings.iliasDir}</code>
                  <br />
                  {settings.iliasLastScan ? `Zuletzt geprüft: ${new Date(settings.iliasLastScan.at).toLocaleString("de-DE")}` : "Noch nicht geprüft."}
                  <div className="mt">
                    <Link to="/mehr/ilias" className="btn small">
                      Dateien ansehen
                    </Link>
                  </div>
                </>
              ) : (
                <>Kein ILIAS-Ordner eingebunden. PFERD läuft auf dem Server und schreibt in einen Ordner, den Orbit liest (ORBIT_ILIAS_DIR). Siehe Einrichtung.</>
              )}
            </div>
          </div>
          )}
          {isOwner() && <NotionCard />}
          <FeedCard googleConnected={Boolean(st?.connected)} />
        </div>
      </div>
    </>
  );
}

function FeedCard({ googleConnected }: { googleConnected: boolean }) {
  const { data } = useApi<{ url: string | null }>("/calendar/feed");
  const url = data?.url ?? null;
  return (
    <div className="card">
      <div className="card-title">Kalender-Abo</div>
      <div className="small stack" style={{ gap: 8 }}>
        <div>
          Lernblöcke, Klausuren und fällige Aufgaben als abonnierbarer Kalender, z. B. für den Apple-Kalender und dessen Widgets.
          {googleConnected ? " Da Google verbunden ist, stehen die Lernblöcke schon in „Orbit Lernen“. Das Abo brauchst du nur zusätzlich." : " Praktisch, solange Google Calendar nicht verbunden ist."}
        </div>
        {url ? (
          <>
            <code style={{ wordBreak: "break-all" }}>{url}</code>
            <div className="hstack">
              <a className="btn small primary" href={url.replace(/^https?:/, "webcal:")}>
                Im Kalender abonnieren
              </a>
              <button className="btn small" onClick={() => void navigator.clipboard?.writeText(url).then(() => toast("Link kopiert"))}>
                Kopieren
              </button>
              <button
                className="btn small ghost"
                onClick={() => {
                  if (confirm("Neuen Link erzeugen? Der alte Link funktioniert dann nicht mehr.")) void act(() => post("/calendar/feed"), "Neuer Link erstellt");
                }}
              >
                Neuer Link
              </button>
            </div>
            <div className="muted">Wer den Link kennt, sieht deinen Lernplan. Nicht weitergeben.</div>
          </>
        ) : (
          <div>
            <button className="btn small" onClick={() => void act(() => post("/calendar/feed"), "Abo-Link erstellt")}>
              Abo-Link erstellen
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function NotionCard() {
  const { data } = useApi<NotionStatus>("/notion/status");
  return (
    <div className="card">
      <div className="card-title">Notion</div>
      <div className="small stack" style={{ gap: 6 }}>
        {!data ? (
          <Spinner />
        ) : !data.configured ? (
          <div>Noch nicht verbunden. Orbit kann deine Notizen pro Fach zeigen, Stofflisten aus Notion übernehmen, Zusammenfassungen anlegen und Aufgaben abgleichen.</div>
        ) : (
          <div>
            Verbunden{data.bot?.workspace ? ` mit „${data.bot.workspace}“` : ""}. {data.notes ? `Notizen aus „${data.notes.sourceName}“ (${data.noteCount}).` : "Noch keine Notizen-Datenbank gewählt."}
            {data.tasks ? ` Aufgaben aus „${data.tasks.sourceName}“.` : ""}
          </div>
        )}
        <div>
          <Link to="/mehr/notion" className="btn small">
            {data?.configured ? "Einstellungen" : "Einrichten"}
          </Link>
        </div>
      </div>
    </div>
  );
}

function CalendarPicker() {
  const { data, error } = useApi<Cal[]>("/google/calendars");
  const [sel, setSel] = useState<Set<string> | null>(null);
  const selected = sel ?? new Set((data ?? []).filter((c) => c.selected).map((c) => c.id));
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Diese Kalender berücksichtigen
      </div>
      {error && <div className="warn-box small" style={{ margin: 12 }}>{error}</div>}
      {!data && !error && <Spinner />}
      {data && data.length === 0 && <Empty>Keine Kalender gefunden.</Empty>}
      {data && (
        <div className="list">
          {data
            .filter((c) => c.name !== "Orbit Lernen")
            .map((c) => (
              <div key={c.id} className="row">
                <span className="dot" style={{ background: c.color ?? "var(--text3)" }} />
                <div className="grow title">{c.name}</div>
                <Toggle
                  checked={selected.has(c.id)}
                  onChange={(v) => {
                    const n = new Set(selected);
                    if (v) n.add(c.id);
                    else n.delete(c.id);
                    setSel(n);
                  }}
                />
              </div>
            ))}
        </div>
      )}
      {sel && (
        <div style={{ padding: 12 }}>
          <button className="btn primary block" onClick={() => void act(() => put("/google/calendars", { ids: [...sel] }), "Gespeichert").then(() => setSel(null))}>
            Speichern
          </button>
        </div>
      )}
    </div>
  );
}

function HideTitles({ initial }: { initial: string[] }) {
  const [text, setText] = useState(initial.join(", "));
  return (
    <div className="card">
      <div className="card-title">Termine ausblenden</div>
      <div className="small muted" style={{ marginBottom: 8 }}>
        Diese Termine erscheinen nicht im Briefing (z. B. dein Block „Schlaf“). Für den Lernplan zählen sie trotzdem als belegt.
      </div>
      <div className="hstack" style={{ flexWrap: "nowrap" }}>
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Schlaf, Pendeln" />
        <button
          className="btn"
          onClick={() =>
            void act(
              () =>
                put("/settings", {
                  hideTitles: text
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                }),
              "Gespeichert",
            )
          }
        >
          Sichern
        </button>
      </div>
    </div>
  );
}
