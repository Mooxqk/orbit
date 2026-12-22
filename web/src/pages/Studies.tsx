import { useEffect, useRef, useState } from "react";
import type { ModuleStatus, StudiesSummary, StudyModule } from "../lib/types";
import { act, del, post, put } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { Link, useLocation } from "../lib/router";
import { themed } from "../lib/palette";
import { Empty, ErrorBox, Field, PageHead, Seg, Sheet, Spinner, Toggle } from "../components/ui";
import { IconChevron, IconPlus } from "../components/Icons";

interface StudiesData {
  summary: StudiesSummary;
  modules: StudyModule[];
}

const comma = (n: number, digits = 1) => n.toFixed(digits).replace(".", ",");
const ects = (n: number) => (Number.isInteger(n) ? String(n) : comma(n));
const WHAT_IF = [1.3, 1.7, 2.0, 2.3, 2.7, 3.0];

/** Studium: ECTS-Fortschritt, Notenschnitt und Module aller Semester. */
export function Studies() {
  const { data, error, reload } = useApi<StudiesData>("/studies");
  const { query } = useLocation();
  const [edit, setEdit] = useState<StudyModule | "new" | null>(null);
  const [whatIf, setWhatIf] = useState(2.0);
  const forSubject = Number(query.get("fach")) || null;
  const opened = useRef(false);

  // Aus der Karte „… ist geschrieben“: gleich das Modul zum Fach öffnen (nur einmal)
  useEffect(() => {
    if (!data || !forSubject || opened.current) return;
    opened.current = true;
    const m = data.modules.find((x) => x.subject_id === forSubject && x.status !== "passed") ?? data.modules.find((x) => x.subject_id === forSubject);
    setEdit(m ?? "new");
  }, [data, forSubject]);

  if (error && !data) return <ErrorBox error={error} onRetry={reload} />;
  if (!data) return <Spinner />;
  const { summary: s, modules } = data;
  const bySem = s.semesters.map((x) => ({ ...x, list: modules.filter((m) => m.semester === x.semester) }));
  const openCounted = modules.filter((m) => m.status === "planned" && m.counts).reduce((a, m) => a + m.ects, 0);
  const projected =
    openCounted > 0 ? ((s.average ?? 0) * s.gradedEcts + whatIf * openCounted) / (s.gradedEcts + openCounted) : null;
  const done = Math.min(1, s.passedEcts / s.targetEcts);
  const running = Math.min(1 - done, s.plannedEcts / s.targetEcts);

  return (
    <>
      <PageHead title="Noten und ECTS">
        <Link to="/mehr/campus" className="btn ghost small">
          Aus dem Campus
        </Link>
        <button className="btn ghost small" onClick={() => setEdit("new")}>
          <IconPlus /> Modul
        </button>
      </PageHead>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="hstack between" style={{ alignItems: "flex-end" }}>
              <div>
                <div className="small muted">Notenschnitt</div>
                <div className="hero-num num">{s.average !== null ? comma(s.average, 2) : "–"}</div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div className="small muted">ECTS</div>
                <div className="big num">
                  {ects(s.passedEcts)} <span className="muted" style={{ fontWeight: 400 }}>von {s.targetEcts}</span>
                </div>
              </div>
            </div>
            <div className="small muted" style={{ marginTop: 6 }}>
              {s.average !== null
                ? `Zählt nach KIT-Regel als ${comma(s.averageTruncated!)}, aus ${ects(s.gradedEcts)} benoteten ECTS.`
                : "Noch keine Note eingetragen."}
            </div>
            <div
              className="progress"
              style={{ marginTop: 12, display: "flex" }}
              role="img"
              aria-label={`${ects(s.passedEcts)} von ${s.targetEcts} ECTS bestanden, ${ects(s.plannedEcts)} laufen`}
            >
              <div style={{ width: `${done * 100}%`, background: "var(--text)" }} />
              <div style={{ width: `${running * 100}%`, background: "var(--text3, var(--text2))", opacity: 0.45, marginLeft: done > 0 && running > 0 ? 2 : 0 }} />
            </div>
            <div className="small" style={{ marginTop: 8 }}>
              {paceText(s)}
            </div>
            {s.failed > 0 && <div className="small status-warn" style={{ marginTop: 4 }}>{s.failed === 1 ? "Ein Modul ist noch nicht bestanden." : `${s.failed} Module sind noch nicht bestanden.`}</div>}
          </div>

          {s.missing.length > 0 && <ImportCard s={s} />}

          {projected !== null && (
            <div className="card">
              <div className="card-title">Was wäre wenn</div>
              <div className="small muted" style={{ marginBottom: 8 }}>
                Note in allen offenen Modulen ({ects(openCounted)} ECTS)
              </div>
              <Seg value={String(whatIf)} options={WHAT_IF.map((g) => ({ value: String(g), label: comma(g) }))} onChange={(v) => setWhatIf(Number(v))} />
              <div style={{ marginTop: 10 }}>
                Dann liegt dein Schnitt bei <b className="num">{comma(projected, 2)}</b> (zählt als {comma(Math.floor(projected * 10 + 1e-9) / 10)}).
                {s.average !== null && Math.abs(projected - s.average) >= 0.01 && (
                  <span className="muted"> {projected < s.average ? "Besser" : "Schlechter"} als jetzt.</span>
                )}
              </div>
            </div>
          )}

          <TargetCard target={s.targetEcts} />
        </div>

        <div className="grid">
          {bySem.length === 0 && (
            <div className="card">
              <Empty>Trag deine bisherigen Module mit Note ein, dann rechnet Orbit Schnitt und ECTS für dich aus.</Empty>
            </div>
          )}
          {bySem.map((sem) => (
            <div key={sem.semester} className="card flat">
              <div className="card-title" style={{ padding: "14px 16px 0" }}>
                <span>
                  {sem.semester}
                  {sem.semester === s.current && <span className="muted" style={{ fontWeight: 400 }}> · läuft</span>}
                </span>
                <span className="small muted num" style={{ fontWeight: 400, whiteSpace: "nowrap" }}>
                  {semStats(sem)}
                </span>
              </div>
              <div className="list">
                {sem.list.map((m) => (
                  <ModuleRow key={m.id} m={m} onOpen={() => setEdit(m)} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {edit && <ModuleSheet module={edit === "new" ? null : edit} summary={s} subjectId={edit === "new" ? forSubject : null} onClose={() => setEdit(null)} />}
    </>
  );
}

function semStats(sem: StudiesSummary["semesters"][number]): string {
  const parts = sem.average !== null ? [`Ø ${comma(sem.average, 2)}`] : [];
  if (sem.passedEcts > 0) parts.push(`${ects(sem.passedEcts)} ECTS`);
  if (sem.plannedEcts > 0) parts.push(sem.passedEcts > 0 ? `${ects(sem.plannedEcts)} offen` : `${ects(sem.plannedEcts)} ECTS offen`);
  return parts.join(" · ");
}

function paceText(s: StudiesSummary): string {
  const left = s.targetEcts - s.passedEcts;
  if (left <= 0) return "Alle ECTS beisammen. Glückwunsch!";
  const running = s.plannedEcts ? ` ${ects(s.plannedEcts)} laufen gerade.` : "";
  if (!s.pace) return `Noch ${ects(left)} ECTS bis zum Abschluss.${running}`;
  const per = `Im Schnitt ${ects(s.pace.ectsPerSemester)} ECTS pro Semester.`;
  if (s.pace.semestersLeft === null) return `${per}${running}`;
  if (s.pace.semestersLeft === 0) return `${per}${running} Damit bist du nach diesem Semester durch.`;
  return `${per}${running} Danach noch etwa ${s.pace.semestersLeft} Semester in diesem Tempo.`;
}

function ModuleRow({ m, onOpen }: { m: StudyModule; onOpen: () => void }) {
  const { subjects } = useStore();
  const subj = subjects.find((x) => x.id === m.subject_id);
  const meta = [
    `${ects(m.ects)} ECTS`,
    m.status === "planned" ? "offen" : m.status === "failed" ? "nicht bestanden" : m.grade === null ? "unbenotet" : null,
    !m.counts ? "zählt nicht zum Schnitt" : null,
    m.note,
  ].filter(Boolean);
  return (
    <button className="row tap" style={{ background: "none", border: "none", width: "100%", textAlign: "left" }} onClick={onOpen}>
      {subj && <span className="dot" style={{ background: themed(subj.color) }} />}
      <div className="grow">
        <div className="title">{m.title}</div>
        <div className="meta">{meta.join(" · ")}</div>
      </div>
      <span className={`big num ${m.status === "failed" ? "status-bad" : m.grade === null ? "muted" : ""}`} style={{ fontSize: 19 }}>
        {m.grade !== null ? comma(m.grade) : m.status === "passed" ? "✓" : "–"}
      </span>
      <IconChevron className="chev" />
    </button>
  );
}

function ImportCard({ s }: { s: StudiesSummary }) {
  const total = s.missing.reduce((a, x) => a + x.ects, 0);
  const names = s.missing.map((x) => x.code);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} und ${names[names.length - 1]}` : names[0];
  return (
    <div className="card">
      <div className="card-title">Dieses Semester eintragen</div>
      <div className="small" style={{ marginBottom: 10 }}>
        {list} {names.length > 1 ? "stehen" : "steht"} noch nicht in der Liste. Soll ich {names.length > 1 ? "sie" : "es"} mit {ects(total)} ECTS als offene Module für {s.current}{" "}
        anlegen? Die Note trägst du nach der Klausur ein.
      </div>
      <button className="btn" onClick={() => void act(() => post("/studies/import", {}), names.length > 1 ? "Module angelegt" : "Modul angelegt")}>
        Übernehmen
      </button>
    </div>
  );
}

function TargetCard({ target }: { target: number }) {
  const [v, setV] = useState(String(target));
  useEffect(() => setV(String(target)), [target]);
  const n = Number(v);
  const ok = Number.isInteger(n) && n >= 30 && n <= 400;
  return (
    <div className="card">
      <div className="card-title">Ziel</div>
      <div className="hstack" style={{ flexWrap: "nowrap" }}>
        <input className="input" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} aria-label="ECTS bis zum Abschluss" />
        <button className="btn" disabled={!ok || n === target} onClick={() => void act(() => put("/studies/settings", { targetEcts: n }), "Gespeichert")}>
          Sichern
        </button>
      </div>
      <div className="tiny muted" style={{ marginTop: 6 }}>
        ECTS bis zum Abschluss. Bachelor 180, Master 120.
      </div>
    </div>
  );
}

function parseGrade(v: string): number | null | "bad" {
  const t = v.trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 1 || n > 5) return "bad";
  return Math.round(n * 10) / 10;
}

function ModuleSheet({ module, summary, subjectId, onClose }: { module: StudyModule | null; summary: StudiesSummary; subjectId: number | null; onClose: () => void }) {
  const { subjects } = useStore();
  const fromSubject = subjectId ? subjects.find((x) => x.id === subjectId) : undefined;
  const [f, setF] = useState({
    semester: module?.semester ?? summary.current,
    title: module?.title ?? fromSubject?.name ?? "",
    ects: module ? ects(module.ects) : fromSubject?.ects != null ? ects(fromSubject.ects) : "",
    grade: module?.grade != null ? comma(module.grade) : "",
    status: (module?.status ?? (fromSubject ? "planned" : "passed")) as ModuleStatus,
    counts: module?.counts ?? true,
    subject_id: module?.subject_id ?? fromSubject?.id ?? null,
    note: module?.note ?? "",
  });
  const grade = parseGrade(f.grade);
  const ectsNum = Number(f.ects.replace(",", "."));
  const valid = f.title.trim() && ectsNum >= 0.5 && ectsNum <= 60 && grade !== "bad";
  const semesters = [...new Set([...summary.semesterOptions, ...summary.semesters.map((x) => x.semester), f.semester])];
  const failing = typeof grade === "number" && grade > 4;
  // Mit Note ist ein offenes Modul bestanden, über 4,0 nicht bestanden
  const shownStatus: ModuleStatus = failing ? "failed" : typeof grade === "number" && f.status === "planned" ? "passed" : f.status;

  const save = async () => {
    if (!valid) return;
    const body = {
      semester: f.semester,
      title: f.title.trim(),
      ects: ectsNum,
      grade: grade as number | null,
      // eine Note ab 4,1 heißt nicht bestanden, das macht der Server selbst
      status: shownStatus,
      counts: f.counts,
      subject_id: f.subject_id,
      note: f.note.trim() || null,
    };
    const r = await act(() => (module ? put(`/studies/modules/${module.id}`, body) : post("/studies/modules", body)), "Gespeichert");
    if (r) onClose();
  };

  return (
    <Sheet open onClose={onClose} title={module ? module.title : fromSubject ? `Note für ${fromSubject.code}` : "Neues Modul"}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Modul">
          <input className="input" value={f.title} maxLength={120} placeholder="z. B. Algorithmen I" onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <div className="field-row">
          <Field label="Semester">
            <select className="input" value={f.semester} onChange={(e) => setF({ ...f, semester: e.target.value })}>
              {semesters.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </Field>
          <Field label="ECTS">
            <input className="input" inputMode="decimal" value={f.ects} onChange={(e) => setF({ ...f, ects: e.target.value })} />
          </Field>
        </div>
        <Field label="Note" hint={grade === "bad" ? "Noten gehen von 1,0 bis 5,0." : failing ? "Über 4,0 heißt nicht bestanden." : "Leer lassen, wenn das Modul unbenotet oder noch offen ist."}>
          <input className="input" inputMode="decimal" value={f.grade} placeholder="z. B. 1,7" onChange={(e) => setF({ ...f, grade: e.target.value })} />
        </Field>
        <div className="field">
          <span className="small muted">Stand</span>
          <div style={{ marginTop: 6 }}>
            <Seg
              value={shownStatus}
              options={[
                { value: "passed", label: "Bestanden" },
                { value: "planned", label: "Offen" },
                { value: "failed", label: "Nicht bestanden" },
              ]}
              onChange={(v) => setF({ ...f, status: v })}
            />
          </div>
        </div>
        <div className="hstack between" style={{ flexWrap: "nowrap" }}>
          <span>
            Zählt für den Schnitt
            <span className="tiny muted" style={{ display: "block" }}>
              Aus bei Mehrleistungen oder Modulen, die nicht in die Endnote gehen
            </span>
          </span>
          <Toggle checked={f.counts} onChange={(v) => setF({ ...f, counts: v })} label="Zählt für den Schnitt" />
        </div>
        <Field label="Fach in Orbit">
          <select className="input" value={f.subject_id ?? ""} onChange={(e) => setF({ ...f, subject_id: e.target.value ? Number(e.target.value) : null })}>
            <option value="">keins</option>
            {subjects.map((x) => (
              <option key={x.id} value={x.id}>
                {x.code} {x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Notiz">
          <input className="input" value={f.note} maxLength={500} placeholder="z. B. Zweitversuch, Bonus aus Übungen" onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        <button className="btn primary" disabled={!valid} onClick={() => void save()}>
          Sichern
        </button>
        {module && (
          <button
            className="btn ghost"
            style={{ color: "var(--bad)" }}
            onClick={async () => {
              if (await act(() => del(`/studies/modules/${module.id}`), "Modul gelöscht")) onClose();
            }}
          >
            Modul löschen
          </button>
        )}
      </div>
    </Sheet>
  );
}
