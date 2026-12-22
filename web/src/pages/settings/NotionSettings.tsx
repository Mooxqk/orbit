import { useState } from "react";
import type { NotesMapping, NotionProp, NotionSource, NotionStatus, TasksMapping } from "../../lib/types";
import { act, api, errorText, post, put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Empty, ErrorBox, Field, PageHead, Spinner, Toggle } from "../../components/ui";
import { IconRefresh } from "../../components/Icons";
import { BusyButton } from "../../components/Busy";

const when = (iso: string) => new Date(iso).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

export function NotionSettings() {
  const { data: st, error } = useApi<NotionStatus>("/notion/status");
  return (
    <>
      <PageHead title="Notion" sub={st?.bot ? `Verbunden mit ${st.bot.workspace ?? st.bot.name}` : st && !st.configured ? "Nicht verbunden" : undefined}>
        {st?.configured && (
          <BusyButton className="icon-btn" op="POST /notion/sync" aria-label="Jetzt abgleichen" onClick={() => void act(() => post("/notion/sync"), "Mit Notion abgeglichen")}>
            <IconRefresh />
          </BusyButton>
        )}
      </PageHead>
      {error && !st && <ErrorBox error={error} />}
      {!st && !error && <Spinner />}
      {st && !st.configured && <SetupCard />}
      {st?.configured && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="grid">
            <StatusCard st={st} />
            <NotesCard current={st.notes} />
          </div>
          <div className="grid">
            <TasksCard current={st.tasks} />
            <div className="card small muted">
              Orbit gleicht alle 10 Minuten ab. Änderungen an Aufgaben in Orbit gehen sofort nach Notion. Wird eine verknüpfte Aufgabe in Orbit gelöscht, bleibt sie in Notion stehen und wird nicht wieder importiert.
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function SetupCard() {
  return (
    <div className="card stack" style={{ maxWidth: 720 }}>
      <div className="card-title">So verbindest du Notion</div>
      <ol className="steps">
        <li>
          Im Notion-Entwicklerportal (<code>app.notion.com/developers/connections</code>) unter „Developer connections“ auf „New connection“ tippen. Name „Orbit“, Authentifizierung „API token“.
        </li>
        <li>Im Tab „Configuration“ den API-Token kopieren.</li>
        <li>
          Auf dem Server in die <code>.env</code> eintragen: <code>NOTION_TOKEN=…</code> und danach <code>docker compose up -d</code> ausführen.
        </li>
        <li>
          In Notion deine Notizen-Datenbank öffnen, oben rechts <b>•••</b> &gt; „Verbindungen“ &gt; „Verbindung hinzufügen“ &gt; Orbit. Genauso für eine Aufgaben-Datenbank, falls du eine hast.
        </li>
      </ol>
      <div className="small muted">Danach erscheinen hier deine Datenbanken. Orbit sieht nur, was du mit der Verbindung teilst.</div>
    </div>
  );
}

function StatusCard({ st }: { st: NotionStatus }) {
  return (
    <div className="card stack" style={{ gap: 6 }}>
      <div className="card-title">Status</div>
      {st.error ? (
        <div className="warn-box small">{st.error}</div>
      ) : (
        <div>
          Verbunden als <b>{st.bot?.name}</b>
          {st.bot?.workspace ? ` in „${st.bot.workspace}“` : ""}.
        </div>
      )}
      <div className="small muted">
        {st.noteCount} Notizen · {st.linkedTasks} offene verknüpfte Aufgaben
      </div>
      {st.lastSync && (
        <div className="small muted">
          Zuletzt abgeglichen {when(st.lastSync.at)}
          {st.lastSync.tasks ? ` · ${st.lastSync.tasks.imported} neu, ${st.lastSync.tasks.completed} erledigt` : ""}
        </div>
      )}
      {st.lastError && (!st.lastSync || st.lastError.at >= st.lastSync.at) && <div className="warn-box small">Letzter Fehler ({when(st.lastError.at)}): {st.lastError.message}</div>}
    </div>
  );
}

function SourcePicker({ onPick, busy }: { onPick: (s: NotionSource) => void; busy: boolean }) {
  const { data, error } = useApi<NotionSource[]>("/notion/sources");
  if (error) return <div className="warn-box small">{error}</div>;
  if (!data) return <Spinner />;
  if (data.length === 0) return <Empty>Keine Datenbank sichtbar. Teile sie in Notion über ••• &gt; Verbindungen mit Orbit.</Empty>;
  return (
    <Field label="Datenbank">
      <select className="input" defaultValue="" disabled={busy} onChange={(e) => {
        const s = data.find((x) => x.id === e.target.value);
        if (s) onPick(s);
      }}>
        <option value="" disabled>
          Wählen …
        </option>
        {data.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
    </Field>
  );
}

function PropSelect({ label, props, types, value, onChange, none = "keine" }: { label: string; props: NotionProp[]; types: string[]; value: string | null; onChange: (v: string | null) => void; none?: string | false }) {
  const list = props.filter((p) => types.includes(p.type));
  return (
    <Field label={label}>
      <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        {none !== false && <option value="">{none}</option>}
        {list.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
    </Field>
  );
}

function OptionSelect({ label, options, value, onChange, none }: { label: string; options: string[]; value: string | null; onChange: (v: string | null) => void; none: string }) {
  return (
    <Field label={label}>
      <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{none}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </Field>
  );
}

interface Suggest {
  source: NotionSource;
  notes: NotesMapping;
  tasks: TasksMapping | null;
  templates: { id: string; name: string; isDefault: boolean }[];
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="hstack between small" style={{ padding: "3px 0" }}>
      <span className="muted">{k}</span>
      <span style={{ textAlign: "right" }}>{v}</span>
    </div>
  );
}

function NotesCard({ current }: { current: NotesMapping | null }) {
  const [draft, setDraft] = useState<NotesMapping | null>(null);
  const [templates, setTemplates] = useState<Suggest["templates"]>([]);
  const [busy, setBusy] = useState(false);
  const editing = draft !== null || !current;

  const pick = async (s: NotionSource, keep?: NotesMapping) => {
    setBusy(true);
    try {
      const r = await api<Suggest>(`/notion/sources/${s.id}/suggest`);
      setDraft(keep ? { ...keep, sourceName: r.source.title, props: r.source.properties } : r.notes);
      setTemplates(r.templates);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!editing && current) {
    return (
      <div className="card">
        <div className="card-title">Notizen</div>
        <Row k="Datenbank" v={current.sourceName} />
        <Row k="Fach" v={current.subject ?? "–"} />
        <Row k="Typ" v={current.kind ?? "–"} />
        <Row k="Datum" v={current.date ?? "–"} />
        <Row k="Neue Zusammenfassung" v={`${current.summaryKind ? `Typ „${current.summaryKind}“, ` : ""}${current.template ? `Vorlage „${current.template.name}“` : "Orbit-Gliederung"}`} />
        {Object.entries(current.defaults).map(([k, v]) => (
          <Row key={k} k={k} v={v} />
        ))}
        <div className="hstack mt">
          <button className="btn small" onClick={() => void pick({ id: current.sourceId, title: current.sourceName, properties: [] }, current)}>
            Ändern
          </button>
          <button className="btn small ghost" onClick={() => void act(() => put("/notion/notes", { mapping: null }), "Notizen getrennt")}>
            Trennen
          </button>
        </div>
      </div>
    );
  }

  const props = draft?.props ?? [];
  const otherSelects = props.filter((p) => ["select", "multi_select", "status"].includes(p.type) && p.name !== draft?.subject && p.name !== draft?.kind);
  const kindOptions = props.find((p) => p.name === draft?.kind)?.options ?? [];
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="card-title">Notizen</div>
      <div className="small muted">Deine Vorlesungsnotizen und Zusammenfassungen. Orbit zeigt sie beim Fach, schlägt daraus Themen vor und legt neue Zusammenfassungen dort an.</div>
      {!draft && <SourcePicker onPick={(s) => void pick(s)} busy={busy} />}
      {busy && <Spinner />}
      {draft && (
        <>
          <div className="small">
            Datenbank: <b>{draft.sourceName}</b>
          </div>
          <PropSelect label="Fach steht in" props={props} types={["select", "multi_select", "rich_text", "status"]} value={draft.subject} onChange={(v) => setDraft({ ...draft, subject: v })} />
          <PropSelect label="Art der Notiz steht in" props={props} types={["select", "multi_select", "status"]} value={draft.kind} onChange={(v) => setDraft({ ...draft, kind: v, summaryKind: null })} />
          <PropSelect label="Datum steht in" props={props} types={["date"]} value={draft.date} onChange={(v) => setDraft({ ...draft, date: v })} />
          {draft.kind && <OptionSelect label="Art für neue Zusammenfassungen" options={kindOptions} value={draft.summaryKind} onChange={(v) => setDraft({ ...draft, summaryKind: v })} none="nicht setzen" />}
          <Field label="Inhalt neuer Zusammenfassungen">
            <select
              className="input"
              value={draft.template?.id ?? ""}
              onChange={(e) => {
                const t = templates.find((x) => x.id === e.target.value);
                setDraft({ ...draft, template: t ? { id: t.id, name: t.name } : null });
              }}
            >
              <option value="">Orbit-Gliederung (Kernaussagen, Definitionen, Beispiele, Fragen)</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Notion-Vorlage „{t.name}“
                </option>
              ))}
            </select>
          </Field>
          {otherSelects.map((p) => (
            <OptionSelect
              key={p.name}
              label={`Fester Wert für „${p.name}“`}
              options={p.options ?? []}
              value={draft.defaults[p.name] ?? null}
              none="nicht setzen"
              onChange={(v) => {
                const d = { ...draft.defaults };
                if (v) d[p.name] = v;
                else delete d[p.name];
                setDraft({ ...draft, defaults: d });
              }}
            />
          ))}
          <div className="hstack">
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const r = await act(() => put<{ notes: number }>("/notion/notes", { mapping: draft }));
                setBusy(false);
                if (r) {
                  toast(`${r.notes} Notizen übernommen`);
                  setDraft(null);
                }
              }}
            >
              Speichern
            </button>
            <button className="btn ghost" onClick={() => setDraft(null)}>
              Abbrechen
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function TasksCard({ current }: { current: TasksMapping | null }) {
  const [draft, setDraft] = useState<TasksMapping | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const pick = async (s: NotionSource, keep?: TasksMapping) => {
    setBusy(true);
    try {
      const r = await api<Suggest>(`/notion/sources/${s.id}/suggest`);
      if (keep) setDraft({ ...keep, sourceName: r.source.title, props: r.source.properties });
      else if (!r.tasks) toast("Diese Datenbank hat keine Checkbox- oder Status-Eigenschaft für „erledigt“.");
      else setDraft(r.tasks);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!draft && current) {
    return (
      <div className="card">
        <div className="card-title">Aufgaben</div>
        <Row k="Datenbank" v={current.sourceName} />
        <Row k="Erledigt" v={current.doneType === "checkbox" ? current.done : `${current.done}: ${current.doneOptions.join(", ")}`} />
        <Row k="Fällig" v={current.due ?? "–"} />
        <Row k="Fach" v={current.subject ?? "–"} />
        <Row k="Neue Orbit-Aufgaben" v={current.pushNew ? "auch in Notion anlegen" : "nur in Orbit"} />
        <div className="hstack mt">
          <button className="btn small" onClick={() => void pick({ id: current.sourceId, title: current.sourceName, properties: [] }, current)}>
            Ändern
          </button>
          <button className="btn small ghost" onClick={() => void act(() => put("/notion/tasks", { mapping: null }), "Aufgaben getrennt")}>
            Trennen
          </button>
        </div>
      </div>
    );
  }

  if (!draft && !open) {
    return (
      <div className="card stack">
        <div className="card-title">Aufgaben (optional)</div>
        <div className="small muted">Hast du eine Aufgaben-Datenbank in Notion? Dann erscheinen offene Aufgaben in Orbit, und ein Haken in Orbit hakt sie auch in Notion ab.</div>
        <div>
          <button className="btn small" onClick={() => setOpen(true)}>
            Aufgaben-Datenbank wählen
          </button>
        </div>
      </div>
    );
  }

  const props = draft?.props ?? [];
  const doneProp = props.find((p) => p.name === draft?.done);
  const statusOptions = doneProp?.type === "status" ? (doneProp.options ?? []) : [];
  return (
    <div className="card stack" style={{ gap: 12 }}>
      <div className="card-title">Aufgaben</div>
      {!draft && <SourcePicker onPick={(s) => void pick(s)} busy={busy} />}
      {busy && <Spinner />}
      {draft && (
        <>
          <div className="small">
            Datenbank: <b>{draft.sourceName}</b>
          </div>
          <PropSelect
            label="Erledigt steht in"
            props={props}
            types={["checkbox", "status"]}
            value={draft.done}
            none={false}
            onChange={(v) => {
              const p = props.find((x) => x.name === v);
              if (!p) return;
              const doneOptions = p.type === "status" ? (p.groups?.[p.groups.length - 1]?.options ?? []) : [];
              setDraft({ ...draft, done: p.name, doneType: p.type as "checkbox" | "status", doneOptions, doneOption: doneOptions[0] ?? null, openOption: (p.options ?? []).find((o) => !doneOptions.includes(o)) ?? null });
            }}
          />
          {draft.doneType === "status" && (
            <>
              <Field label="Diese Status zählen als erledigt">
                <div className="hstack" style={{ flexWrap: "wrap", gap: 6 }}>
                  {statusOptions.map((o) => {
                    const on = draft.doneOptions.includes(o);
                    return (
                      <button
                        key={o}
                        className={`chip${on ? " on" : ""}`}
                        style={on ? { background: "var(--text)", color: "var(--bg)" } : undefined}
                        onClick={() => {
                          const next = on ? draft.doneOptions.filter((x) => x !== o) : [...draft.doneOptions, o];
                          setDraft({ ...draft, doneOptions: next, doneOption: next.includes(draft.doneOption ?? "") ? draft.doneOption : (next[0] ?? null) });
                        }}
                      >
                        {o}
                      </button>
                    );
                  })}
                </div>
              </Field>
              <OptionSelect label="Status für offene Aufgaben" options={statusOptions.filter((o) => !draft.doneOptions.includes(o))} value={draft.openOption} onChange={(v) => setDraft({ ...draft, openOption: v })} none="nicht setzen" />
            </>
          )}
          <PropSelect label="Fälligkeit steht in" props={props} types={["date"]} value={draft.due} onChange={(v) => setDraft({ ...draft, due: v })} />
          <PropSelect label="Fach steht in" props={props} types={["select", "multi_select", "rich_text", "status"]} value={draft.subject} onChange={(v) => setDraft({ ...draft, subject: v })} />
          <div className="hstack between">
            <span>Neue Orbit-Aufgaben auch in Notion anlegen</span>
            <Toggle checked={draft.pushNew} onChange={(v) => setDraft({ ...draft, pushNew: v })} />
          </div>
          <div className="hstack">
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const r = await act(() => put<{ tasks: { imported: number } | null }>("/notion/tasks", { mapping: draft }));
                setBusy(false);
                if (r) {
                  toast(`Verbunden. ${r.tasks?.imported ?? 0} Aufgaben übernommen.`);
                  setDraft(null);
                  setOpen(false);
                }
              }}
            >
              Speichern
            </button>
            <button
              className="btn ghost"
              onClick={() => {
                setDraft(null);
                setOpen(false);
              }}
            >
              Abbrechen
            </button>
          </div>
        </>
      )}
    </div>
  );
}
