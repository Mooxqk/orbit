import { useState } from "react";
import type { Exam, NotionNote, NotionStatus, PracticeExam, PracticeFile, SubjectOverview, SubjectTemplate, Topic, TopicSuggestion } from "../lib/types";
import { act, api, del, errorText, post, put, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { dayDiff, daysLeftText, dur, hm, hours, longDate, relDay } from "../lib/format";
import { themed } from "../lib/palette";
import { ExamSheet } from "../components/ExamForm";
import { BlockSheet } from "../components/BlockSheet";
import { LineChart } from "../components/Charts";
import { openPracticeSheet } from "../components/PracticeSheet";
import { SubjectCardsCard } from "./Cards";
import { TemplateOffer } from "../components/TemplateOffer";
import { MilestonesCard, ProjectTasksCard, ProjectTimeCard } from "../components/Project";
import { Empty, ErrorBox, Field, PageHead, Progress, Sheet, Spinner, StatusChip, Toggle } from "../components/ui";
import { IconCheck, IconEdit, IconExternal, IconNote, IconPlay, IconPlus } from "../components/Icons";

export function SubjectDetail({ id }: { id: number }) {
  const { data: subjects, error } = useApi<SubjectOverview[]>("/subjects");
  const { data: topics } = useApi<Topic[]>(`/subjects/${id}/topics`);
  const { data: emptyTemplate } = useApi<SubjectTemplate | null>(topics && topics.length === 0 ? `/subjects/${id}/template` : null);
  const hasTemplate = Boolean(emptyTemplate?.topics.length);
  const { data: exams } = useApi<Exam[]>("/exams");
  const { data: notion } = useApi<NotionStatus>("/notion/status");
  const { startTimer } = useStore();
  const [adding, setAdding] = useState(false);
  const [suggest, setSuggest] = useState(false);
  const [editTopic, setEditTopic] = useState<Topic | null>(null);
  const [planTopic, setPlanTopic] = useState<Topic | null>(null);
  const [examSheet, setExamSheet] = useState<{ exam: Exam | null } | null>(null);

  const s = subjects?.find((x) => x.id === id);
  if (error && !s) return <ErrorBox error={error} />;
  if (!s) return <Spinner />;
  if (s.kind === "project") return <ProjectDetail s={s} notes={Boolean(notion?.notes)} hasTopics={Boolean(topics?.length)} />;
  const color = themed(s.color);
  const subjectExams = (exams ?? []).filter((e) => e.subject_id === id);
  const open = (topics ?? []).filter((t) => !t.done_at);
  const done = (topics ?? []).filter((t) => t.done_at);
  const p = s.progress;

  return (
    <>
      <PageHead title={s.code} sub={s.name} backTo="/lernen">
        <button className="btn small primary" onClick={() => void startTimer({ subject_id: s.id, activity: "Lernen" })}>
          <IconPlay /> Timer
        </button>
      </PageHead>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="card-title">
              Fortschritt
              {s.planStatus && <StatusChip status={s.planStatus.status} />}
            </div>
            <Progress value={p.minutes_total ? p.minutes_done / p.minutes_total : 0} color={color} />
            <div className="small muted" style={{ marginTop: 8 }}>
              {p.total > 0 ? `${p.done} von ${p.total} Themen · ${hours(p.minutes_done)} von ${hours(p.minutes_total)} geschätzt` : "Noch keine Themen angelegt."}
            </div>
            <div className="small muted">Gelernt im Semester: {hours(s.semesterMinutes)}</div>
            {s.planStatus && (
              <div className="small muted">
                Plan: {hours(s.planStatus.plannedMinutes)} eingeplant für {hours(s.planStatus.neededMinutes)} Bedarf · Stoff durch bis {longDate(s.planStatus.learnDeadline)}
              </div>
            )}
          </div>

          <div className="card flat">
            <div className="card-title" style={{ padding: "14px 16px 0" }}>
              Klausur
              <button className="btn ghost small" onClick={() => setExamSheet({ exam: null })}>
                <IconPlus /> Neu
              </button>
            </div>
            {subjectExams.length === 0 ? (
              <div className="muted" style={{ padding: "0 16px 14px" }}>
                Keine Klausur eingetragen.
              </div>
            ) : (
              <div className="list">
                {subjectExams.map((e) => {
                  const d = dayDiff(new Date(e.starts_at), new Date());
                  return (
                    <button key={e.id} className="row tap" style={{ background: "none", border: "none", textAlign: "left", width: "100%" }} onClick={() => setExamSheet({ exam: e })}>
                      <div className="grow">
                        <div className="title">{e.title}</div>
                        <div className="meta">
                          {longDate(e.starts_at)}, {hm(e.starts_at)} Uhr · {e.duration_min} min{e.location ? ` · ${e.location}` : ""} · {e.review_days} Tage Wiederholung
                        </div>
                        {d >= 0 && (e.register_by || e.withdraw_by) && (
                          <div className="meta">
                            {e.registered ? "Angemeldet" : "Noch nicht angemeldet"}
                            {!e.registered && e.register_by ? ` · Anmelden bis ${longDate(e.register_by)}` : ""}
                            {e.withdraw_by ? ` · Abmelden bis ${longDate(e.withdraw_by)}` : ""}
                          </div>
                        )}
                      </div>
                      <div style={{ fontWeight: 700 }}>{d < 0 ? "vorbei" : daysLeftText(d)}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <PracticeCard subjectId={id} color={color} />
          <SubjectCardsCard subjectId={id} />
          {notion?.notes && <NotesCard subjectId={id} />}
        </div>

        <div className="card flat">
          <div className="card-title" style={{ padding: "14px 16px 0" }}>
            Themen · {open.length} offen
          </div>
          <div className="hstack" style={{ padding: "0 12px 8px", gap: 6 }}>
            <button className="btn small" onClick={() => setAdding(true)}>
              <IconPlus /> Hinzufügen
            </button>
            <button className="btn small ghost" onClick={() => setSuggest(true)}>
              {notion?.notes ? "Vorschläge" : "Aus ILIAS vorschlagen"}
            </button>
          </div>
          {!topics ? (
            <Spinner />
          ) : topics.length === 0 ? (
            <Empty>
              {hasTemplate
                ? "Noch keine Themen. Orbit kennt die typischen Kapitel dieser Vorlesung, die du übernehmen und anpassen kannst. Danach verteilt Orbit sie auf deinen Lernplan."
                : "Lege die Themen der Vorlesung an (z. B. aus Notion kopieren). Orbit verteilt sie dann auf deinen Lernplan."}
              <div className="mt">
                <button className="btn primary small" onClick={() => setAdding(true)}>
                  {hasTemplate ? "Typische Themen ansehen" : "Themen eintragen"}
                </button>
              </div>
            </Empty>
          ) : (
            <div className="list">
              {[...open, ...done].map((t) => (
                <div key={t.id} className="row">
                  <button
                    className={`check${t.done_at ? " on" : ""}`}
                    style={t.done_at ? { background: color, borderColor: color } : undefined}
                    aria-label={t.done_at ? "Als offen markieren" : "Als gelernt markieren"}
                    onClick={() => void act(() => put(`/topics/${t.id}`, { done: !t.done_at }))}
                  >
                    {t.done_at && <IconCheck />}
                  </button>
                  <div className="grow" style={{ opacity: t.done_at ? 0.5 : 1 }}>
                    <div className="title">{t.title}</div>
                    <div className="meta">
                      {dur(t.est_minutes)}
                      {t.source === "ilias" ? " · aus ILIAS" : t.source === "notion" ? " · aus Notion" : t.source === "vorlage" ? " · Vorlage" : ""}
                    </div>
                  </div>
                  {!t.done_at && (
                    <button className="btn ghost small" onClick={() => setPlanTopic(t)}>
                      Einplanen
                    </button>
                  )}
                  <button className="icon-btn" aria-label="Bearbeiten" onClick={() => setEditTopic(t)}>
                    <IconEdit />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {adding && <AddTopicsSheet subjectId={id} notion={Boolean(notion?.configured)} onClose={() => setAdding(false)} />}
      {suggest && <SuggestSheet subjectId={id} onClose={() => setSuggest(false)} />}
      {editTopic && <TopicSheet topic={editTopic} onClose={() => setEditTopic(null)} />}
      <BlockSheet open={planTopic !== null} onClose={() => setPlanTopic(null)} subjectId={id} topicId={planTopic?.id ?? null} />
      {examSheet && <ExamSheet open onClose={() => setExamSheet(null)} exam={examSheet.exam} subjectId={id} />}
    </>
  );
}

const pctText = (v: number) => `${v.toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`;
const numText = (v: number) => v.toLocaleString("de-DE", { maximumFractionDigits: 1 });

/** Projektfach (z. B. PSE): Fristen, Projektzeit und Aufgaben statt Klausur, Altklausuren und Themen. */
function ProjectDetail({ s, notes, hasTopics }: { s: SubjectOverview; notes: boolean; hasTopics: boolean }) {
  const { startTimer } = useStore();
  const color = themed(s.color);
  return (
    <>
      <PageHead title={s.code} sub={s.name} backTo="/lernen">
        <button className="btn small primary" onClick={() => void startTimer({ subject_id: s.id, activity: "Programmieren" })}>
          <IconPlay /> Timer
        </button>
      </PageHead>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <ProjectTimeCard subjectId={s.id} color={color} code={s.code} />
        </div>
        <div className="grid">
          <MilestonesCard subjectId={s.id} code={s.code} color={color} />
          <ProjectTasksCard subjectId={s.id} code={s.code} />
          {notes && <NotesCard subjectId={s.id} />}
          {(s.cards?.total ?? 0) > 0 && <SubjectCardsCard subjectId={s.id} />}
          {hasTopics && (
            <div className="small muted" style={{ padding: "0 4px" }}>
              Für {s.code} sind noch Themen angelegt. Projektfächer plant Orbit nicht im Lernplan ein; unter Einstellungen › Fächer und Klausuren lässt sich {s.code} wieder auf „mit Klausur“ stellen.
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function PracticeCard({ subjectId, color }: { subjectId: number; color: string }) {
  const { data: list } = useApi<PracticeExam[]>(`/practice?subject=${subjectId}`);
  const { data: files } = useApi<PracticeFile[]>(`/practice/files?subject=${subjectId}`);
  const scored = (list ?? []).filter((p) => p.pct !== null).reverse();
  const avg = scored.length ? scored.reduce((a, p) => a + p.pct!, 0) / scored.length : null;
  const last = scored[scored.length - 1];
  const prev = scored[scored.length - 2];
  const trend = last && prev ? last.pct! - prev.pct! : null;
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Altklausuren{list && list.length > 0 ? ` · ${list.length}` : ""}
        <button className="btn ghost small" onClick={() => openPracticeSheet({ subjectId })}>
          <IconPlus /> Eintragen
        </button>
      </div>
      {!list ? (
        <Spinner />
      ) : list.length === 0 ? (
        <div className="muted small" style={{ padding: "0 16px 14px" }}>
          Noch keine gerechnet. Ist der Stoff durch, plant Orbit in den Wochen vor der Klausur Zeit für Altklausuren ein. Trag danach deine Punkte ein, dann siehst du hier den Verlauf.
        </div>
      ) : (
        <>
          {avg !== null && (
            <div className="small muted" style={{ padding: "0 16px 6px" }}>
              Ø {pctText(avg)} · zuletzt <b style={{ color: "var(--text)" }}>{pctText(last.pct!)}</b>
              {trend !== null && trend !== 0 && ` (${trend > 0 ? "+" : "−"}${numText(Math.abs(trend))} Prozentpunkte)`}
            </div>
          )}
          {scored.length >= 2 && (
            <div style={{ padding: "0 8px" }}>
              <LineChart
                points={scored.map((p) => ({ label: shortDay(p.done_at), tipLabel: p.title, value: p.pct! }))}
                axis="percent"
                format={pctText}
                color={color}
                area={false}
                dots
                height={150}
                refLine={{ value: 50, label: "50 %" }}
              />
            </div>
          )}
          <div className="list">
            {list.map((p) => (
              <button key={p.id} className="row tap" style={{ background: "none", border: "none", textAlign: "left", width: "100%" }} onClick={() => openPracticeSheet({ subjectId, practice: p })}>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="title ellipsis">{p.title}</div>
                  <div className="meta ellipsis">
                    {relDay(p.done_at)}
                    {p.points != null && p.max_points != null ? ` · ${numText(p.points)} von ${numText(p.max_points)} Punkten` : " · ohne Punkte"}
                    {p.minutes ? ` · ${dur(p.minutes)}` : ""}
                    {p.notes ? ` · ${p.notes}` : ""}
                  </div>
                </div>
                {p.pct !== null && <div style={{ fontWeight: 700, flex: "none" }}>{pctText(p.pct)}</div>}
              </button>
            ))}
          </div>
        </>
      )}
      {files && files.length > 0 && <PracticeFiles subjectId={subjectId} files={files} />}
    </div>
  );
}

/** Altklausuren, die PFERD aus ILIAS geladen hat: öffnen, Lösung öffnen, Ergebnis eintragen. */
function PracticeFiles({ subjectId, files }: { subjectId: number; files: PracticeFile[] }) {
  const open = files.filter((f) => !f.done).length;
  return (
    <>
      <div className="small muted" style={{ padding: "10px 16px 0", fontWeight: 600 }}>
        Im ILIAS-Ordner · {open === 0 ? "alle gerechnet" : `${open} von ${files.length} noch offen`}
      </div>
      <div className="list">
        {files.map((f) => (
          <div key={f.id} className="row" style={{ opacity: f.done ? 0.55 : 1 }}>
            <IconNote style={{ width: 20, height: 20, flex: "none", color: "var(--text2)" }} />
            <div className="grow" style={{ minWidth: 0 }}>
              <div className="title ellipsis">{f.title}</div>
              <div className="meta">
                <a className="inline-link" href={`/api/ilias/files/${f.id}/download`} target="_blank" rel="noreferrer">
                  PDF
                </a>
                {f.solutionId && (
                  <>
                    {" · "}
                    <a className="inline-link" href={`/api/ilias/files/${f.solutionId}/download`} target="_blank" rel="noreferrer">
                      Lösung
                    </a>
                  </>
                )}
                {f.done ? " · gerechnet" : ""}
              </div>
            </div>
            {!f.done && (
              <button className="btn small" style={{ flex: "none" }} onClick={() => openPracticeSheet({ subjectId, title: f.title })}>
                Eintragen
              </button>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

function shortDay(iso: string) {
  const d = new Date(iso);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
}

interface Outline {
  title: string;
  lines: { text: string; depth: number; heading: boolean }[];
}

function NotionImport({ onText }: { onText: (t: string) => void }) {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [outline, setOutline] = useState<Outline | null>(null);
  const [deep, setDeep] = useState(false);
  const fill = (o: Outline, withSub: boolean) =>
    onText(
      o.lines
        .filter((l) => withSub || l.depth === 0)
        .map((l) => `${"  ".repeat(l.depth)}- ${l.text}`)
        .join("\n"),
    );
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="hstack" style={{ flexWrap: "nowrap" }}>
        <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Link zu einer Notion-Seite" inputMode="url" />
        <button
          className="btn"
          disabled={!url.trim() || busy}
          onClick={async () => {
            setBusy(true);
            try {
              const o = await post<Outline>("/notion/outline", { url });
              if (o.lines.length === 0) toast("Auf der Seite stehen keine Überschriften oder Listenpunkte.");
              setOutline(o);
              fill(o, deep);
            } catch (e) {
              toast(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Lädt …" : "Laden"}
        </button>
      </div>
      {outline && (
        <div className="hstack between small">
          <span className="muted">
            „{outline.title}“: {outline.lines.filter((l) => deep || l.depth === 0).length} Zeilen übernommen
          </span>
          {outline.lines.some((l) => l.depth > 0) && (
            <Toggle
              checked={deep}
              label="Unterpunkte"
              onChange={(v) => {
                setDeep(v);
                fill(outline, v);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function AddTopicsSheet({ subjectId, notion, onClose }: { subjectId: number; notion: boolean; onClose: () => void }) {
  const [text, setText] = useState("");
  const [minutes, setMinutes] = useState("90");
  const [source, setSource] = useState<"manual" | "notion" | "vorlage">("manual");
  const { data: template } = useApi<SubjectTemplate | null>(`/subjects/${subjectId}/template`);
  return (
    <Sheet open onClose={onClose} title="Themen hinzufügen">
      <div className="stack" style={{ gap: 12 }}>
        {template && (
          <TemplateOffer
            template={template}
            kind="topics"
            used={source === "vorlage"}
            onUse={(t) => {
              setText((old) => (old.trim() ? `${old.trimEnd()}\n${t}` : t));
              setSource("vorlage");
            }}
          />
        )}
        {notion && (
          <NotionImport
            onText={(t) => {
              setText(t);
              setSource("notion");
            }}
          />
        )}
        <div className="small muted">
          Ein Thema pro Zeile. Aufwand optional dahinter, z. B. <code>Kontextfreie Grammatiken | 2h</code> oder <code>Pumping-Lemma (45)</code>. Aufzählungszeichen aus Notion werden entfernt.
        </div>
        <textarea className="input" rows={9} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Endliche Automaten\nReguläre Ausdrücke | 2h\nPumping-Lemma (60)"} autoFocus />
        <Field label="Standard-Aufwand pro Thema (min)">
          <input className="input" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
        <button
          className="btn primary block"
          disabled={!text.trim()}
          onClick={async () => {
            const r = await act(() => post<Topic[]>(`/subjects/${subjectId}/topics`, { text, minutes: Number(minutes) || 90, source }));
            if (Array.isArray(r)) toast(r.length === 1 ? "1 Thema hinzugefügt" : `${r.length} Themen hinzugefügt`);
            if (r) onClose();
          }}
        >
          Hinzufügen
        </button>
      </div>
    </Sheet>
  );
}

function SuggestSheet({ subjectId, onClose }: { subjectId: number; onClose: () => void }) {
  const { data, error } = useApi<TopicSuggestion[]>(`/subjects/${subjectId}/suggestions`);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  return (
    <Sheet open onClose={onClose} title="Themen vorschlagen">
      {error && <ErrorBox error={error} />}
      {!data && !error && <Spinner />}
      {data && data.length === 0 && (
        <Empty>Keine neuen Vorschläge. Orbit schlägt Vorlesungsfolien aus ILIAS (über PFERD) und Vorlesungsnotizen aus Notion vor, die noch nicht in der Liste stehen.</Empty>
      )}
      {data && data.length > 0 && (
        <>
          <div className="card flat list">
            {data.map((d, i) => (
              <label key={i} className="row tap">
                <input
                  type="checkbox"
                  checked={picked.has(i)}
                  onChange={(e) => {
                    const n = new Set(picked);
                    if (e.target.checked) n.add(i);
                    else n.delete(i);
                    setPicked(n);
                  }}
                />
                <div className="grow">
                  <div className="title">{d.title}</div>
                  <div className="meta ellipsis">
                    <span className="src-tag">{d.source === "notion" ? "Notion" : "ILIAS"}</span> {d.source === "notion" ? d.note : d.file}
                  </div>
                </div>
              </label>
            ))}
          </div>
          <div className="hstack mt">
            <button className="btn small ghost" onClick={() => setPicked(new Set(data.map((_, i) => i)))}>
              Alle wählen
            </button>
            <button
              className="btn primary"
              style={{ marginLeft: "auto" }}
              disabled={picked.size === 0}
              onClick={async () => {
                const chosen = [...picked].sort((a, b) => a - b).map((i) => data[i]);
                const r = await act(async () => {
                  for (const src of ["notion", "ilias"] as const) {
                    const text = chosen
                      .filter((c) => c.source === src)
                      .map((c) => c.title)
                      .join("\n");
                    if (text) await post(`/subjects/${subjectId}/topics`, { text, source: src });
                  }
                  return true;
                }, `${picked.size} Themen übernommen`);
                if (r) onClose();
              }}
            >
              {picked.size} übernehmen
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

function NotesCard({ subjectId }: { subjectId: number }) {
  const { data } = useApi<NotionNote[]>(`/notion/notes?subject=${subjectId}`);
  const [all, setAll] = useState(false);
  const [creating, setCreating] = useState(false);
  const list = data ?? [];
  const shown = all ? list : list.slice(0, 5);
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Notizen in Notion
        <button className="btn ghost small" onClick={() => setCreating(true)}>
          <IconPlus /> Neu
        </button>
      </div>
      {!data ? (
        <Spinner />
      ) : list.length === 0 ? (
        <div className="muted small" style={{ padding: "0 16px 14px" }}>
          Keine Notizen zu diesem Fach gefunden.
        </div>
      ) : (
        <div className="list">
          {shown.map((n) => (
            <a key={n.id} className="row tap note-row" href={n.url} target="_blank" rel="noreferrer">
              <IconNote style={{ width: 20, height: 20, flex: "none", color: "var(--text2)" }} />
              <div className="grow">
                <div className="title ellipsis">{n.title}</div>
                <div className="meta">
                  {n.kind ?? "Notiz"}
                  {n.date ? ` · ${relDay(n.date)}` : ""}
                </div>
              </div>
              <IconExternal style={{ width: 16, height: 16, color: "var(--text3)" }} />
            </a>
          ))}
          {list.length > 5 && (
            <button className="row tap small" style={{ background: "none", border: "none", width: "100%", color: "var(--text2)" }} onClick={() => setAll(!all)}>
              {all ? "Weniger zeigen" : `Alle ${list.length} zeigen`}
            </button>
          )}
        </div>
      )}
      {creating && <NewSummarySheet subjectId={subjectId} onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewSummarySheet({ subjectId, onClose }: { subjectId: number; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  return (
    <Sheet open onClose={onClose} title="Neue Notiz in Notion">
      {url ? (
        <div className="stack" style={{ gap: 12 }}>
          <div>Angelegt. Die Seite steht in deiner Notizen-Datenbank.</div>
          <a className="btn primary block" href={url} target="_blank" rel="noreferrer" onClick={onClose}>
            In Notion öffnen
          </a>
        </div>
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          <Field label="Titel">
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="z. B. Zusammenfassung Kapitel 4" autoFocus />
          </Field>
          <button
            className="btn primary block"
            disabled={!title.trim() || busy}
            onClick={async () => {
              setBusy(true);
              const r = await act(() => post<{ url: string }>("/notion/summary", { title: title.trim(), subjectId }));
              setBusy(false);
              if (r) setUrl(r.url);
            }}
          >
            {busy ? "Wird angelegt …" : "In Notion anlegen"}
          </button>
        </div>
      )}
    </Sheet>
  );
}

function TopicSheet({ topic, onClose }: { topic: Topic; onClose: () => void }) {
  const [title, setTitle] = useState(topic.title);
  const [minutes, setMinutes] = useState(String(topic.est_minutes));
  return (
    <Sheet open onClose={onClose} title="Thema bearbeiten">
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Titel">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <Field label="Geschätzter Aufwand (min)">
          <input className="input" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        </Field>
        <button
          className="btn primary block"
          onClick={async () => {
            const r = await act(() => put(`/topics/${topic.id}`, { title, est_minutes: Number(minutes) || topic.est_minutes }));
            if (r) onClose();
          }}
        >
          Speichern
        </button>
        <button
          className="btn danger block"
          onClick={async () => {
            const r = await act(() => del(`/topics/${topic.id}`), "Thema gelöscht");
            if (r) onClose();
          }}
        >
          Löschen
        </button>
      </div>
    </Sheet>
  );
}

void api;
