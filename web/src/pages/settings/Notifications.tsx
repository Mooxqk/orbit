import { useEffect, useState, type ReactNode } from "react";
import type { BriefingPrefs, NotifySettings, Settings } from "../../lib/types";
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
        <div className="grid">
          {settings ? <NotifyForm key={JSON.stringify([settings.notify, settings.quiet])} initial={settings.notify} quiet={settings.quiet} /> : <Spinner />}
          <BriefingPrefsCard />
        </div>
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

function PrefRow({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="hstack between" style={{ flexWrap: "nowrap" }}>
      <span>
        {title}
        <span className="small muted" style={{ display: "block" }}>
          {hint}
        </span>
      </span>
      <span className="hstack" style={{ flexWrap: "nowrap" }}>
        {children}
      </span>
    </div>
  );
}

/** Persönliches fürs Briefing: Wecker-Tipp (Weg, Fertigmachen, Schlaf) und Geburtstag */
function BriefingPrefsCard() {
  const { data } = useApi<BriefingPrefs>("/briefing/prefs");
  if (!data) return null;
  return <BriefingPrefsForm key={JSON.stringify(data)} initial={data} />;
}

function BriefingPrefsForm({ initial }: { initial: BriefingPrefs }) {
  const [p, setP] = useState(initial);
  const [bday, setBday] = useState(() => {
    if (!initial.birthday) return "";
    const [m, d] = initial.birthday.split("-");
    return `${Number(d)}.${Number(m)}.`;
  });
  const parseBday = (s: string): string | null | undefined => {
    if (!s.trim()) return null;
    const m = s.trim().match(/^(\d{1,2})\.\s*(\d{1,2})\.?$/);
    if (!m) return undefined;
    const d = Number(m[1]);
    const mo = Number(m[2]);
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return undefined;
    return `${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  };
  const num = (k: "commuteMin" | "readyMin" | "sleepHours", v: string) => setP((x) => ({ ...x, [k]: Number(v.replace(",", ".")) || 0 }));
  return (
    <div className="card" id="briefing">
      <div className="card-title">Briefing</div>
      <div className="small muted" style={{ marginBottom: 12 }}>
        Daraus rechnet das Abendbriefing deinen Wecker: erster Termin minus Weg minus Fertigmachen. Den Weg hält auch der Lernplan frei: vor der ersten und nach der letzten Vorlesung eines Tages liegt kein Lernblock zu Hause.
      </div>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row">
          <Field label="Weg zur Uni (min)">
            <input className="input" inputMode="numeric" value={p.commuteMin} onChange={(e) => num("commuteMin", e.target.value)} />
          </Field>
          <Field label="Fertigmachen (min)">
            <input className="input" inputMode="numeric" value={p.readyMin} onChange={(e) => num("readyMin", e.target.value)} />
          </Field>
        </div>
        <div className="field-row">
          <Field label="Schlaf (Stunden)">
            <input className="input" inputMode="decimal" value={String(p.sleepHours).replace(".", ",")} onChange={(e) => num("sleepHours", e.target.value)} />
          </Field>
          <Field label="Geburtstag (optional)" hint="z. B. 14.3.">
            <input className="input" placeholder="TT.MM." value={bday} onChange={(e) => setBday(e.target.value)} />
          </Field>
        </div>
        <PrefRow title="Erinnerung zum Losgehen" hint="Mitteilung vor der Abfahrt zur ersten Vorlesung (an Bib-Tagen zum ersten Lernblock)">
          <Toggle checked={p.leaveReminderMin != null} onChange={(v) => setP((x) => ({ ...x, leaveReminderMin: v ? 10 : null }))} label="Erinnerung zum Losgehen" />
        </PrefRow>
        {p.leaveReminderMin != null && (
          <PrefRow title="Wie früh" hint="vor der Abfahrt">
            <select className="input" style={{ width: "auto" }} value={p.leaveReminderMin} onChange={(e) => setP((x) => ({ ...x, leaveReminderMin: Number(e.target.value) }))} aria-label="Wie früh vor der Abfahrt">
              {[0, 5, 10, 15, 20, 30].map((m) => (
                <option key={m} value={m}>
                  {m === 0 ? "pünktlich" : `${m} min vorher`}
                </option>
              ))}
            </select>
          </PrefRow>
        )}
        <PrefRow title="Regenwarnung" hint="Mitteilung, kurz bevor es anfängt zu regnen (7 bis 21 Uhr, höchstens alle 3 Stunden)">
          <Toggle checked={p.rainAlerts !== false} onChange={(v) => setP((x) => ({ ...x, rainAlerts: v }))} label="Regenwarnung" />
        </PrefRow>
        <PrefRow title="Frostwarnung am Vorabend" hint="Um 20 Uhr, wenn es nachts friert und du morgen vormittags losmusst: Abdeckung auf die Scheibe">
          <Toggle checked={p.frostEvening !== false} onChange={(v) => setP((x) => ({ ...x, frostEvening: v }))} label="Frostwarnung am Vorabend" />
        </PrefRow>
        <PrefRow title="Zeit zum Scheibenkratzen" hint="Bei Frost so viel früher los (Wecker und Losgeh-Erinnerung)">
          <select className="input" style={{ width: "auto" }} value={p.frostScrapeMin ?? 0} onChange={(e) => setP((x) => ({ ...x, frostScrapeMin: Number(e.target.value) }))} aria-label="Zeit zum Scheibenkratzen">
            {[0, 5, 10, 15].map((m) => (
              <option key={m} value={m}>
                {m === 0 ? "keine" : `${m} min`}
              </option>
            ))}
          </select>
        </PrefRow>
        <PrefRow title="Gute-Nacht-Erinnerung" hint="Vor frühen Tagen 30 Minuten vor der Schlafenszeit, damit du auf deinen Schlaf kommst">
          <Toggle checked={p.bedReminder !== false} onChange={(v) => setP((x) => ({ ...x, bedReminder: v }))} label="Gute-Nacht-Erinnerung" />
        </PrefRow>
        <button
          className="btn primary block"
          onClick={() => {
            const birthday = parseBday(bday);
            if (birthday === undefined) {
              toast("Geburtstag bitte als Tag.Monat, z. B. 14.3.");
              return;
            }
            const sleepHours = Math.min(12, Math.max(4, p.sleepHours || 7.5));
            void act(() => put("/briefing/prefs", { commuteMin: Math.round(p.commuteMin), readyMin: Math.round(p.readyMin), sleepHours, birthday, leaveReminderMin: p.leaveReminderMin ?? null, rainAlerts: p.rainAlerts !== false, bedReminder: p.bedReminder !== false, frostEvening: p.frostEvening !== false, frostScrapeMin: p.frostScrapeMin ?? 0 }), "Gespeichert");
          }}
        >
          Speichern
        </button>
      </div>
    </div>
  );
}
