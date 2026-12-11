import { useState } from "react";
import type { Exam, Settings, Subject } from "../../lib/types";
import { act, post, put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useStore } from "../../lib/store";
import { hm, longDate } from "../../lib/format";
import { PALETTE, themed } from "../../lib/palette";
import { ExamSheet } from "../../components/ExamForm";
import { Field, PageHead, Sheet, Spinner, Toggle } from "../../components/ui";
import { IconChevron, IconPlus } from "../../components/Icons";

export function SubjectsSettings() {
  const { data: subjects } = useApi<Subject[]>("/subjects?all=1");
  const { data: exams } = useApi<Exam[]>("/exams");
  const { data: settings } = useApi<Settings>("/settings");
  const { reloadSubjects } = useStore();
  const [edit, setEdit] = useState<Subject | "new" | null>(null);
  const [exam, setExam] = useState<{ e: Exam | null } | null>(null);
  const [sem, setSem] = useState<string | null>(null);

  return (
    <>
      <PageHead title="Fächer und Klausuren" backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card flat">
            <div className="card-title" style={{ padding: "14px 16px 0" }}>
              Fächer
              <button className="btn ghost small" onClick={() => setEdit("new")}>
                <IconPlus /> Fach
              </button>
            </div>
            {!subjects ? (
              <Spinner />
            ) : (
              <div className="list">
                {subjects.map((s) => (
                  <button key={s.id} className="row tap" style={{ background: "none", border: "none", width: "100%", textAlign: "left", opacity: s.archived ? 0.5 : 1 }} onClick={() => setEdit(s)}>
                    <span className="dot" style={{ background: themed(s.color), width: 12, height: 12 }} />
                    <div className="grow">
                      <div className="title">
                        <b>{s.code}</b> {s.name}
                      </div>
                      <div className="meta">
                        {s.ects !== null ? `${String(s.ects).replace(".", ",")} ECTS` : ectsElsewhere(s, subjects, exams) ?? "ECTS offen"}
                        {s.kind === "project" ? " · Projektfach" : ""}
                        {s.archived ? " · archiviert" : ""}
                      </div>
                    </div>
                    <IconChevron className="chev" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="card">
            <div className="card-title">Semesterbeginn</div>
            <div className="small muted" style={{ marginBottom: 8 }}>
              Ab hier zählt die Semesterstatistik (Stunden pro ECTS).
            </div>
            {settings && (
              <div className="hstack" style={{ flexWrap: "nowrap" }}>
                <input className="input" type="date" value={sem ?? settings.semesterStart ?? ""} onChange={(e) => setSem(e.target.value)} />
                <button className="btn" disabled={!sem} onClick={() => void act(() => put("/settings", { semesterStart: sem }), "Gespeichert")}>
                  Sichern
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="card flat">
          <div className="card-title" style={{ padding: "14px 16px 0" }}>
            Klausuren
            <button className="btn ghost small" onClick={() => setExam({ e: null })}>
              <IconPlus /> Klausur
            </button>
          </div>
          {!exams ? (
            <Spinner />
          ) : (
            <div className="list">
              {exams.map((e) => (
                <button key={e.id} className="row tap" style={{ background: "none", border: "none", width: "100%", textAlign: "left" }} onClick={() => setExam({ e })}>
                  <span className="dot" style={{ background: themed(e.color) }} />
                  <div className="grow">
                    <div className="title">{e.title}</div>
                    <div className="meta">
                      {longDate(e.starts_at)}, {hm(e.starts_at)} Uhr · {e.duration_min} min · {e.review_days} Tage Wiederholung
                    </div>
                  </div>
                  <IconChevron className="chev" />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {edit && (
        <SubjectSheet
          subject={edit === "new" ? null : edit}
          onClose={() => {
            setEdit(null);
            void reloadSubjects();
          }}
        />
      )}
      {exam && <ExamSheet open onClose={() => setExam(null)} exam={exam.e} />}
    </>
  );
}

/** Teilfach (z. B. DT): ECTS stehen beim Fach mit derselben Klausur */
function ectsElsewhere(s: Subject, subjects: Subject[], exams: Exam[] | undefined): string | null {
  const own = exams?.filter((e) => e.subject_id === s.id) ?? [];
  const other = exams?.find((x) => x.subject_id !== s.id && own.some((e) => e.starts_at === x.starts_at));
  const main = other && subjects.find((x) => x.id === other.subject_id);
  return main && main.ects != null ? `ECTS bei ${main.code} (gleiche Klausur)` : null;
}

function SubjectSheet({ subject, onClose }: { subject: Subject | null; onClose: () => void }) {
  const [f, setF] = useState({
    code: subject?.code ?? "",
    name: subject?.name ?? "",
    color: subject?.color ?? PALETTE[5].dark,
    ects: subject?.ects != null ? String(subject.ects).replace(".", ",") : "",
    ilias_match: subject?.ilias_match ?? "",
    archived: Boolean(subject?.archived),
    project: subject?.kind === "project",
  });
  const save = async () => {
    const body = {
      code: f.code.trim(),
      name: f.name.trim() || f.code.trim(),
      color: f.color,
      ects: f.ects ? Number(f.ects.replace(",", ".")) : null,
      ilias_match: f.ilias_match || null,
      archived: f.archived,
      kind: f.project ? "project" : "exam",
    };
    const r = await act(() => (subject ? put(`/subjects/${subject.id}`, body) : post("/subjects", body)), "Gespeichert");
    if (r) onClose();
  };
  return (
    <Sheet open onClose={onClose} title={subject ? `${subject.code} bearbeiten` : "Neues Fach"}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row">
          <Field label="Kürzel">
            <input className="input" value={f.code} maxLength={12} onChange={(e) => setF({ ...f, code: e.target.value })} />
          </Field>
          <Field label="ECTS">
            <input className="input" inputMode="decimal" value={f.ects} onChange={(e) => setF({ ...f, ects: e.target.value })} />
          </Field>
        </div>
        <Field label="Name">
          <input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <div className="field">
          <span className="small muted">Farbe</span>
          <div className="hstack" style={{ marginTop: 6 }}>
            {PALETTE.map((p) => (
              <button
                key={p.dark}
                aria-label={p.name}
                title={p.name}
                onClick={() => setF({ ...f, color: p.dark })}
                style={{ width: 34, height: 34, borderRadius: "50%", background: themed(p.dark), border: f.color.toLowerCase() === p.dark ? "3px solid var(--text)" : "3px solid transparent", cursor: "pointer" }}
              />
            ))}
          </div>
          <span className="tiny muted" style={{ marginTop: 6 }}>
            Die Farben sind so gewählt, dass sie auch bei Farbsehschwäche unterscheidbar bleiben, wenn jedes Fach eine eigene hat.
          </span>
        </div>
        <Field label="ILIAS-Ordner erkennen (Suchmuster)">
          <input className="input" value={f.ilias_match} placeholder="z. B. Betriebssysteme|OS" onChange={(e) => setF({ ...f, ilias_match: e.target.value })} />
        </Field>
        <div className="hstack between">
          <span>
            Projektfach ohne Klausur
            <div className="tiny muted">z. B. PSE: Fristen und Projektzeit statt Lernplan</div>
          </span>
          <Toggle label="Projektfach ohne Klausur" checked={f.project} onChange={(v) => setF({ ...f, project: v })} />
        </div>
        {subject && (
          <div className="hstack between">
            <span>Archiviert (z. B. nach der Klausur)</span>
            <Toggle checked={f.archived} onChange={(v) => setF({ ...f, archived: v })} />
          </div>
        )}
        <button className="btn primary block" disabled={!f.code.trim()} onClick={() => void save()}>
          Speichern
        </button>
        {subject && subject.kind !== "project" && <PartForm parent={subject} onDone={onClose} />}
      </div>
    </Sheet>
  );
}

/** Zweites Fach für dieselbe Klausur anlegen, z. B. Digitaltechnik neben Rechnerorganisation in der TI-Klausur. */
function PartForm({ parent, onDone }: { parent: Subject; onDone: () => void }) {
  const { data: exams } = useApi<Exam[]>("/exams");
  const [open, setOpen] = useState(false);
  const [p, setP] = useState({ code: "", name: "", reviewOnly: false, onlyFreeAndExam: false });
  const exam = exams?.filter((e) => e.subject_id === parent.id && new Date(e.starts_at) > new Date()).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
  if (!exam) return null;
  if (!open)
    return (
      <button className="btn ghost block" onClick={() => setOpen(true)}>
        <IconPlus /> Zweites Fach für dieselbe Klausur
      </button>
    );
  const create = async () => {
    const r = await act(() => post<{ subject: Subject; movedTopics: number }>(`/subjects/${parent.id}/part`, p));
    if (!r || !("subject" in r)) return;
    toast(
      `${r.subject.code} angelegt${r.movedTopics ? `, ${r.movedTopics} ${r.movedTopics === 1 ? "Thema" : "Themen"} von ${parent.code} übernommen` : ""}. Unter Lernen › Plan neu planen.`,
    );
    onDone();
  };
  return (
    <div className="stack" style={{ gap: 10, borderTop: "1px solid var(--line)", paddingTop: 12 }}>
      <div style={{ fontWeight: 600 }}>Zweites Fach für {exam.title}</div>
      <div className="small muted">
        Eigene Themen, Karten und Zeiten, aber dieselbe Klausur am {longDate(exam.starts_at)}. Beide Fächer teilen sich die Fokuswoche. Themen wie „{p.code.trim() || "DT"}: …“ aus{" "}
        {parent.code} ziehen mit um.
      </div>
      <div className="field-row">
        <Field label="Kürzel">
          <input className="input" value={p.code} maxLength={12} placeholder="z. B. DT" onChange={(e) => setP({ ...p, code: e.target.value })} />
        </Field>
        <Field label="Name">
          <input className="input" value={p.name} placeholder="z. B. Digitaltechnik" onChange={(e) => setP({ ...p, name: e.target.value })} />
        </Field>
      </div>
      <div className="hstack between" style={{ flexWrap: "nowrap" }}>
        <span>
          Nur wiederholen
          <span className="tiny muted" style={{ display: "block" }}>
            Stoff kennst du schon, jedes Thema bekommt die halbe Zeit
          </span>
        </span>
        <Toggle label="Nur wiederholen" checked={p.reviewOnly} onChange={(v) => setP({ ...p, reviewOnly: v })} />
      </div>
      <div className="hstack between" style={{ flexWrap: "nowrap" }}>
        <span>
          Nur in den Ferien und 2 Wochen vor der Klausur
          <span className="tiny muted" style={{ display: "block" }}>
            Nimmt die vorlesungsfreien Zeiträume aus den Lernregeln
          </span>
        </span>
        <Toggle label="Nur in den Ferien und 2 Wochen vor der Klausur" checked={p.onlyFreeAndExam} onChange={(v) => setP({ ...p, onlyFreeAndExam: v })} />
      </div>
      <button className="btn block" disabled={!p.code.trim()} onClick={() => void create()}>
        {p.code.trim() || "Fach"} anlegen
      </button>
    </div>
  );
}
