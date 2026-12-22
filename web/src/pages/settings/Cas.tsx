import { useState } from "react";
import { act, del, errorText, post, put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Empty, Field, PageHead, Seg, Spinner, Toggle } from "../../components/ui";

interface CasEventView {
  title: string;
  start: string;
  end: string | null;
  location: string | null;
  allDay: boolean;
}
interface Suggestion {
  key: string;
  kind: "abweichend" | "neu";
  title: string;
  subjectCode: string;
  examId: number | null;
  unregistered: boolean;
  text: string;
}
interface CasStatus {
  connected: boolean;
  enabled: boolean;
  host: string;
  linkSavedAt: string | null;
  lastOk: string | null;
  lastTry: string | null;
  error: string | null;
  needsRelink: boolean;
  events: number;
  exams: CasEventView[];
  upcoming: CasEventView[];
  suggestions: Suggestion[];
}
interface PreviewRow {
  key: string;
  code: string | null;
  title: string;
  semester: string | null;
  ects: number | null;
  grade: number | null;
  status: "passed" | "planned" | "failed";
  preliminary: boolean;
  sure: boolean;
  note: string | null;
  action: "neu" | "aktualisieren" | "gleich";
  moduleTitle: string | null;
  changes: string[];
  semesterGuessed: boolean;
  selected: boolean;
  blocked: string | null;
}
interface Preview {
  rows: PreviewRow[];
  ignored: number;
  headerFound: boolean;
  level: string;
  droppedByLevel: number;
  counts: { neu: number; aktualisieren: number; gleich: number };
}
interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
  notes: string[];
}

const when = (e: { start: string; allDay?: boolean }) =>
  new Date(e.start).toLocaleString("de-DE", e.allDay ? { weekday: "short", day: "2-digit", month: "2-digit" } : { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) + (e.allDay ? "" : " Uhr");
const stamp = (iso: string | null) => (iso ? new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) + " Uhr" : "noch nie");
const gradeText = (g: number | null) => (g === null ? "–" : g.toFixed(1).replace(".", ","));
const STATUS = { passed: "bestanden", planned: "offen", failed: "nicht bestanden" } as const;

export function Cas() {
  const { data, reload } = useApi<CasStatus>("/studies/cas");
  if (!data) return <Spinner />;
  return (
    <>
      <PageHead title="Campus Management" sub="Termine, Klausuren und Noten vom KIT" backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <Connection st={data} reload={reload} />
          {data.connected && data.suggestions.length > 0 && <Suggestions list={data.suggestions} reload={reload} />}
          <Transcript />
        </div>
        <div className="grid">
          {data.connected && <Dates st={data} />}
          <Help />
        </div>
      </div>
    </>
  );
}

function Connection({ st, reload }: { st: CasStatus; reload: () => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const showForm = !st.connected || st.needsRelink;
  const save = async () => {
    setBusy(true);
    try {
      await put("/studies/cas/webcal", { url: url.trim() });
      setUrl("");
      toast("Campus-Kalender verbunden");
      reload();
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card">
      <div className="card-title">Campus-Kalender (Internetkalender)</div>
      {st.connected && !st.needsRelink && (
        <div className="stack" style={{ gap: 10 }}>
          <div>
            Verbunden mit {st.host}. {st.events} Termine gelesen.
          </div>
          <div className="small muted">
            Zuletzt abgerufen: {stamp(st.lastOk)}. Der Link hat kein bekanntes Ablaufdatum. Wird er ungültig (zum Beispiel weil du ihn im Portal neu erzeugst), sagt Orbit Bescheid.
          </div>
          {st.error && <div className="small" style={{ color: "var(--bad, #c0392b)" }}>{st.error}</div>}
          <div className="hstack between" style={{ flexWrap: "nowrap", gap: 12 }}>
            <span>
              Automatisch abrufen
              <span className="small muted" style={{ display: "block" }}>Dreimal täglich, mit Mitteilung bei neuen oder verschobenen Prüfungen</span>
            </span>
            <Toggle checked={st.enabled} label="Automatisch abrufen" onChange={(v) => void act(() => put("/studies/cas", { enabled: v }), v ? "Abruf eingeschaltet" : "Abruf ausgeschaltet").then(reload)} />
          </div>
          <div className="hstack">
            <button
              className="btn"
              onClick={async () => {
                try {
                  const r = await post<{ ok: boolean; error?: string; changes?: string[] }>("/studies/cas/sync");
                  toast(r.ok ? (r.changes?.length ? `${r.changes.length} Änderung(en) bei Prüfungen` : "Kalender abgerufen") : (r.error ?? "Abruf nicht möglich"));
                  reload();
                } catch (e) {
                  toast(errorText(e));
                }
              }}
            >
              Jetzt abrufen
            </button>
            <button
              className="btn danger"
              onClick={() => {
                if (confirm("Verbindung trennen? Orbit löscht den Kalender-Link und alle gelesenen Termine. Übernommene Module und Klausuren bleiben.")) void act(() => del("/studies/cas"), "Getrennt").then(reload);
              }}
            >
              Trennen
            </button>
          </div>
        </div>
      )}
      {showForm && (
        <div className="stack" style={{ gap: 10 }}>
          {st.needsRelink && st.error && <div className="small" style={{ color: "var(--bad, #c0392b)" }}>{st.error}</div>}
          <p className="small" style={{ margin: 0 }}>
            Im Campus-Portal erzeugst du einen persönlichen Kalender-Link, den du hier einfügst. Dafür braucht Orbit weder dein KIT-Passwort noch deinen zweiten Faktor. Die Anleitung steht rechts.
          </p>
          <Field label="Link des Internetkalenders" hint="Beginnt mit webcal:// oder https://campus.studium.kit.edu/…">
            <input className="input" type="password" autoComplete="off" spellCheck={false} value={url} placeholder="https://campus.studium.kit.edu/…" onChange={(e) => setUrl(e.target.value)} />
          </Field>
          <button className="btn primary block" disabled={!url.trim() || busy} onClick={() => void save()}>
            {busy ? "Prüfe …" : "Verbinden und prüfen"}
          </button>
          <div className="small muted">Der Link ist wie ein Passwort für deinen Kalender: Er liegt nur in der Datenbank deines Kontos, wird nie wieder angezeigt, steht nicht im Protokoll und nicht in der Sicherung zum Herunterladen.</div>
          {st.connected && (
            <button className="btn danger block" onClick={() => void act(() => del("/studies/cas"), "Getrennt").then(reload)}>
              Verbindung trennen
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Suggestions({ list, reload }: { list: Suggestion[]; reload: () => void }) {
  const [reg, setReg] = useState<Record<string, boolean>>({});
  return (
    <div className="card">
      <div className="card-title">Prüfungen abgleichen</div>
      <div className="stack" style={{ gap: 14 }}>
        {list.map((s) => (
          <div key={s.key} className="stack" style={{ gap: 6 }}>
            <div>
              <b>{s.title}</b>
            </div>
            <div className="small">{s.text}</div>
            {s.unregistered && (
              <label className="small hstack" style={{ gap: 8, flexWrap: "nowrap", alignItems: "flex-start" }}>
                <input type="checkbox" checked={!!reg[s.key]} onChange={(e) => setReg({ ...reg, [s.key]: e.target.checked })} />
                Ich bin angemeldet (die Anmelde-Erinnerung endet, die zur Abmeldung beginnt)
              </label>
            )}
            <div className="hstack">
              <button className="btn primary small" onClick={() => void act(() => post("/studies/cas/suggestions/apply", { key: s.key, markRegistered: !!reg[s.key] }), s.kind === "neu" ? "Klausur angelegt" : "Klausur angepasst").then(reload)}>
                {s.kind === "neu" ? "Klausur anlegen" : "Termin übernehmen"}
              </button>
              <button className="btn ghost small" onClick={() => void act(() => post("/studies/cas/suggestions/dismiss", { key: s.key })).then(reload)}>
                Nein danke
              </button>
            </div>
          </div>
        ))}
        <div className="small muted">Orbit ändert nichts von allein: Du entscheidest, ob ein Termin aus dem Campus-Kalender übernommen wird. Die Fristen zur An- und Abmeldung trägst du weiter bei der Klausur selbst ein, sie stehen nicht im Kalender.</div>
      </div>
    </div>
  );
}

function Dates({ st }: { st: CasStatus }) {
  return (
    <div className="card">
      <div className="card-title">Aus dem Campus-Kalender</div>
      <div className="stack" style={{ gap: 12 }}>
        <div>
          <div className="small muted">Prüfungen</div>
          {st.exams.length === 0 ? (
            <div className="small">Keine kommenden Prüfungen im Kalender. Das Portal nimmt Prüfungen nur auf, wenn du sie in den Favoriten hast.</div>
          ) : (
            st.exams.map((e, i) => (
              <div key={i} className="small">
                {when(e)} · {e.title}
                {e.location ? ` · ${e.location}` : ""}
              </div>
            ))
          )}
        </div>
        <div>
          <div className="small muted">Nächste 14 Tage</div>
          {st.upcoming.length === 0 ? (
            <div className="small">Keine Veranstaltungstermine.</div>
          ) : (
            st.upcoming.map((e, i) => (
              <div key={i} className="small">
                {when(e)} · {e.title}
                {e.location ? ` · ${e.location}` : ""}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function Transcript() {
  const [text, setText] = useState("");
  const [level, setLevel] = useState<"auto" | "modul" | "teilleistung" | "alle">("auto");
  const [prev, setPrev] = useState<Preview | null>(null);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<ImportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const look = async () => {
    setBusy(true);
    setResult(null);
    try {
      const p = await post<Preview>("/studies/cas/transcript/preview", { text, level });
      setPrev(p);
      setPick(new Set(p.rows.filter((r) => r.selected).map((r) => r.key)));
      if (p.rows.length === 0) toast("Orbit hat keine Module erkannt.");
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const apply = async () => {
    setBusy(true);
    try {
      const r = await post<ImportResult>("/studies/cas/transcript/apply", { text, level, keys: [...pick] });
      setResult(r);
      setPrev(null);
      setText("");
      toast(`${r.created} neu, ${r.updated} aktualisiert`);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const toggle = (k: string) => {
    const n = new Set(pick);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setPick(n);
  };

  return (
    <div className="card">
      <div className="card-title">Noten aus dem Notenspiegel</div>
      <div className="stack" style={{ gap: 10 }}>
        <p className="small" style={{ margin: 0 }}>
          Öffne im Campus-Portal <b>Bescheinigungen › Notenspiegel</b>, markiere die Tabelle (oder die ganze Seite), kopiere sie und füge sie hier ein. Orbit zeigt dir zuerst, was es erkannt hat. Erst wenn du bestätigst, ändert sich etwas.
        </p>
        <textarea className="input" rows={6} spellCheck={false} placeholder="Hier einfügen …" value={text} onChange={(e) => { setText(e.target.value); setPrev(null); }} />
        <div className="hstack between">
          <Seg
            value={level}
            onChange={(v) => { setLevel(v); setPrev(null); }}
            options={[
              { value: "auto", label: "Automatisch" },
              { value: "modul", label: "Module" },
              { value: "teilleistung", label: "Teilleistungen" },
            ]}
          />
          <button className="btn primary" disabled={!text.trim() || busy} onClick={() => void look()}>
            Vorschau
          </button>
        </div>
        <div className="small muted">Module (M-…) und ihre Teilleistungen (T-…) stehen oft beide im Auszug. „Automatisch“ nimmt die Module, damit die LP nicht doppelt zählen.</div>

        {prev && (
          <div className="stack" style={{ gap: 10 }}>
            <div className="small">
              {prev.counts.neu} neu, {prev.counts.aktualisieren} geändert, {prev.counts.gleich} schon so in Orbit
              {prev.ignored ? `, ${prev.ignored} Zeilen ohne Modul übersprungen` : ""}
              {prev.droppedByLevel ? `, ${prev.droppedByLevel} Teilleistungen weggelassen` : ""}.
            </div>
            {!prev.headerFound && prev.rows.length > 0 && <div className="small">Ohne Spaltenüberschriften rät Orbit die Spalten. Schau besonders auf LP und Note.</div>}
            {prev.rows.length === 0 ? (
              <Empty>Keine Module erkannt. Prüfe, ob die Tabelle mit LP und Note kopiert wurde.</Empty>
            ) : (
              prev.rows.map((r) => (
                <label key={r.key} className="stack" style={{ gap: 2, opacity: r.action === "gleich" ? 0.6 : 1 }}>
                  <span className="hstack" style={{ gap: 8, flexWrap: "nowrap", alignItems: "flex-start" }}>
                    <input type="checkbox" disabled={!!r.blocked || r.action === "gleich"} checked={pick.has(r.key)} onChange={() => toggle(r.key)} style={{ marginTop: 4 }} />
                    <span style={{ minWidth: 0 }}>
                      <b>{r.title}</b>
                      <span className="small muted" style={{ display: "block" }}>
                        {r.code ? `${r.code} · ` : ""}
                        {r.semester ?? "Semester unbekannt"} · {r.ects ?? "?"} LP · Note {gradeText(r.grade)} · {STATUS[r.status]}
                      </span>
                      <span className="small" style={{ display: "block" }}>
                        {r.action === "neu" && "Neu in Orbit"}
                        {r.action === "aktualisieren" && `Ändert „${r.moduleTitle}“: ${r.changes.join(", ")}`}
                        {r.action === "gleich" && "Schon so in Orbit"}
                      </span>
                      {r.blocked && <span className="small" style={{ display: "block", color: "var(--bad, #c0392b)" }}>{r.blocked}</span>}
                      {!r.blocked && !r.sure && r.action !== "gleich" && <span className="small muted" style={{ display: "block" }}>Nicht sicher erkannt. Bitte mit dem Portal vergleichen.</span>}
                      {r.semesterGuessed && r.action === "neu" && <span className="small muted" style={{ display: "block" }}>Semester stand nicht dabei: Orbit nimmt das aktuelle.</span>}
                      {r.note && <span className="small muted" style={{ display: "block" }}>{r.note}</span>}
                    </span>
                  </span>
                </label>
              ))
            )}
            {prev.rows.length > 0 && (
              <button className="btn primary block" disabled={pick.size === 0 || busy} onClick={() => void apply()}>
                {pick.size} {pick.size === 1 ? "Zeile" : "Zeilen"} übernehmen
              </button>
            )}
          </div>
        )}
        {result && (
          <div className="stack small" style={{ gap: 4 }}>
            <div>
              Übernommen: {result.created} neu, {result.updated} aktualisiert{result.skipped ? `, ${result.skipped} nicht möglich` : ""}.
            </div>
            {result.notes.map((n, i) => (
              <div key={i}>{n}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Help() {
  return (
    <div className="card">
      <div className="card-title">So richtest du es ein</div>
      <ol className="small" style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
        <li>
          Melde dich im Browser am Campus-Portal an: <b>campus.studium.kit.edu</b> (KIT-Konto, bei Bedarf mit zweitem Faktor).
        </li>
        <li>
          Gehe zu <b>Veranstaltungen › Internetkalender (WebCal)</b> und klicke auf <b>Aktivieren</b>.
        </li>
        <li>Kopiere die angezeigte Adresse (URL).</li>
        <li>Füge sie links in Orbit ein und tippe auf „Verbinden und prüfen“.</li>
        <li>
          Damit auch Prüfungen im Kalender erscheinen, füge sie im Portal zu deinen <b>Favoriten</b> hinzu (beim Anmelden zur Prüfung kann das automatisch passieren).
        </li>
      </ol>
      <div className="small muted" style={{ marginTop: 10 }}>
        Die Menünamen stammen aus der Hilfe des Portals. Sie können sich ändern, und was genau im Kalender steht, hängt vom Portal ab. Orbit zeigt dir, was es gelesen hat.
      </div>
      <div className="card-title" style={{ marginTop: 14 }}>Was Orbit nicht tut</div>
      <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
        <li>Orbit fragt nie nach deinem KIT-Passwort und meldet sich nie für dich im Portal an. Die Nutzungsordnung des KIT verbietet, Zugangsdaten weiterzugeben.</li>
        <li>Orbit meldet dich nicht zu Prüfungen an oder ab. Das machst du im Portal.</li>
        <li>Noten holt Orbit nicht von allein ab, dafür gibt es keinen erlaubten Weg. Im Portal gibt es unter „Persönliche Daten“ den Punkt „Benachrichtigungen“; sieh dort nach, ob dich das KIT über neue Ergebnisse selbst informiert (nicht bestätigt). Danach fügst du den Notenspiegel hier ein.</li>
        <li>Zum Trennen löschst du den Link hier. Willst du, dass der Link gar nicht mehr funktioniert, deaktivierst du den Internetkalender im Portal.</li>
      </ul>
    </div>
  );
}
