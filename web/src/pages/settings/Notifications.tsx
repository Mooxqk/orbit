import { useEffect, useState } from "react";
import type { NotifySettings, Settings } from "../../lib/types";
import { act, errorText, post, put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { currentSubscription, disablePush, enablePush, isIos, isStandalone, pushSupported } from "../../lib/push";
import { Field, PageHead, Spinner, Toggle } from "../../components/ui";

export function Notifications() {
  const { data: settings } = useApi<Settings>("/settings");
  const { data: key, reload: reloadKey } = useApi<{ publicKey: string; count: number }>("/push/key");
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    currentSubscription().then((s) => setSubscribed(Boolean(s)), () => setSubscribed(false));
  }, []);

  const needsInstall = isIos() && !isStandalone();

  return (
    <>
      <PageHead title="Mitteilungen" backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="card-title">Auf diesem Gerät</div>
            {needsInstall && (
              <div className="warn-box small" style={{ marginBottom: 10 }}>
                Auf dem iPhone gibt es Mitteilungen nur für installierte Web-Apps: in Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Danach Orbit vom Home-Bildschirm öffnen und hier aktivieren.
              </div>
            )}
            {subscribed === null ? (
              <Spinner />
            ) : (
              <div className="stack">
                <div>{subscribed ? "Mitteilungen sind aktiv." : pushSupported() ? "Mitteilungen sind aus." : "Dieser Browser kann keine Mitteilungen empfangen."}</div>
                <div className="small muted">{key ? `${key.count} ${key.count === 1 ? "Gerät" : "Geräte"} insgesamt angemeldet.` : ""}</div>
                <div className="hstack">
                  {!subscribed ? (
                    <button
                      className="btn primary"
                      disabled={busy || !pushSupported()}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          await enablePush();
                          setSubscribed(true);
                          void reloadKey();
                          toast("Mitteilungen aktiviert");
                        } catch (e) {
                          toast(errorText(e));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Aktivieren
                    </button>
                  ) : (
                    <>
                      <button className="btn" onClick={() => void act(() => post("/push/test"), "Test gesendet")}>
                        Test senden
                      </button>
                      <button
                        className="btn ghost"
                        onClick={async () => {
                          await disablePush().catch(() => undefined);
                          setSubscribed(false);
                          void reloadKey();
                        }}
                      >
                        Deaktivieren
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
          <div className="card">
            <div className="card-title">Briefing jetzt</div>
            <div className="hstack">
              <button className="btn" onClick={() => void act(() => post("/briefings/run", { kind: "morning", push: true }), "Morgenbriefing gesendet")}>
                Morgenbriefing senden
              </button>
              <button className="btn" onClick={() => void act(() => post("/briefings/run", { kind: "evening", push: true }), "Abendbriefing gesendet")}>
                Abendbriefing senden
              </button>
            </div>
            {settings?.lastPush && <div className="small muted mt">Zuletzt: „{settings.lastPush.title}“ am {new Date(settings.lastPush.at).toLocaleString("de-DE")}</div>}
          </div>
        </div>
        {settings ? <NotifyForm initial={settings.notify} quiet={settings.quiet} /> : <Spinner />}
      </div>
    </>
  );
}

function TimeOpt({ label, value, onChange, def = "07:00" }: { label: string; value: string | null; onChange: (v: string | null) => void; def?: string }) {
  return (
    <div className="hstack between" style={{ flexWrap: "nowrap" }}>
      <span>{label}</span>
      <span className="hstack" style={{ flexWrap: "nowrap" }}>
        {value !== null && <input className="input" type="time" style={{ width: 110 }} value={value} onChange={(e) => onChange(e.target.value)} />}
        <Toggle checked={value !== null} onChange={(v) => onChange(v ? def : null)} label={label} />
      </span>
    </div>
  );
}

function NotifyForm({ initial, quiet }: { initial: NotifySettings; quiet: Settings["quiet"] }) {
  const [n, setN] = useState(initial);
  const [q, setQ] = useState(quiet);
  const set = <K extends keyof NotifySettings>(k: K, v: NotifySettings[K]) => setN((x) => ({ ...x, [k]: v }));
  return (
    <div className="card">
      <div className="card-title">Wann Orbit sich meldet</div>
      <div className="stack" style={{ gap: 14 }}>
        <TimeOpt label="Morgenbriefing (Mo–Fr)" value={n.morningTime} onChange={(v) => set("morningTime", v)} />
        <TimeOpt label="Morgenbriefing (Wochenende)" def="09:30" value={n.weekendMorningTime} onChange={(v) => set("weekendMorningTime", v)} />
        <TimeOpt label="Abendbriefing" def="21:00" value={n.eveningTime} onChange={(v) => set("eveningTime", v)} />
        <TimeOpt label="Mensa-Erinnerung" def="11:15" value={n.mensaReminderTime} onChange={(v) => set("mensaReminderTime", v)} />
        <TimeOpt label="Wochenrückblick (sonntags)" def="19:00" value={n.weeklyReviewTime} onChange={(v) => set("weeklyReviewTime", v)} />
        <TimeOpt label="Lieblingsgericht in der Mensa" def="10:45" value={n.mensaFavoriteTime ?? "10:45"} onChange={(v) => set("mensaFavoriteTime", v)} />
        <div className="hstack between" style={{ flexWrap: "nowrap" }}>
          <span>
            Persönliche Hinweise
            <span className="tiny muted" style={{ display: "block" }}>
              Etwa eine Stunde vor einem Termin, wenn es auf dem Weg oder danach regnet
            </span>
          </span>
          <Toggle checked={n.smartHints !== false} onChange={(v) => set("smartHints", v)} label="Persönliche Hinweise" />
        </div>
        <div className="hstack between">
          <span>Lernblock-Erinnerung</span>
          <span className="hstack" style={{ flexWrap: "nowrap" }}>
            {n.blockReminderMin !== null && (
              <select className="input" style={{ width: 110 }} value={n.blockReminderMin} onChange={(e) => set("blockReminderMin", Number(e.target.value))}>
                {[0, 5, 10, 15, 30].map((m) => (
                  <option key={m} value={m}>
                    {m === 0 ? "zum Start" : `${m} min vorher`}
                  </option>
                ))}
              </select>
            )}
            <Toggle checked={n.blockReminderMin !== null} onChange={(v) => set("blockReminderMin", v ? 10 : null)} />
          </span>
        </div>
        <div className="hstack between">
          <span>Erinnerungen für Aufgaben</span>
          <Toggle checked={n.taskReminders} onChange={(v) => set("taskReminders", v)} />
        </div>
        <div className="hstack between">
          <span>Timer läuft lange (Hinweis nach)</span>
          <span className="hstack" style={{ flexWrap: "nowrap" }}>
            {n.timerNagHours !== null && (
              <select className="input" style={{ width: 110 }} value={n.timerNagHours} onChange={(e) => set("timerNagHours", Number(e.target.value))}>
                {[1, 2, 3, 4, 6].map((h) => (
                  <option key={h} value={h}>
                    {h} h
                  </option>
                ))}
              </select>
            )}
            <Toggle checked={n.timerNagHours !== null} onChange={(v) => set("timerNagHours", v ? 3 : null)} />
          </span>
        </div>
        <div className="hstack between">
          <span>Ruhezeit</span>
          <Toggle checked={q !== null} onChange={(v) => setQ(v ? { start: "22:30", end: "06:45" } : null)} />
        </div>
        {q && (
          <div className="field-row">
            <Field label="von">
              <input className="input" type="time" value={q.start} onChange={(e) => setQ({ ...q, start: e.target.value })} />
            </Field>
            <Field label="bis">
              <input className="input" type="time" value={q.end} onChange={(e) => setQ({ ...q, end: e.target.value })} />
            </Field>
          </div>
        )}
        <div className="small muted">In der Ruhezeit schickt Orbit nichts, außer du löst es selbst aus.</div>
        <button className="btn primary block" onClick={() => void act(() => put("/settings", { notify: n, quiet: q }), "Gespeichert")}>
          Speichern
        </button>
      </div>
    </div>
  );
}
