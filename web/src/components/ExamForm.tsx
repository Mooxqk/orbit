import { useState } from "react";
import type { Exam } from "../lib/types";
import { act, del, post, put } from "../lib/api";
import { fromLocalInput, toLocalInput } from "../lib/format";
import { useStore } from "../lib/store";
import { Field, Sheet } from "./ui";

export function ExamSheet({ open, onClose, exam, subjectId }: { open: boolean; onClose: () => void; exam?: Exam | null; subjectId?: number }) {
  const { subjects } = useStore();
  const [f, setF] = useState(() => ({
    subject_id: exam?.subject_id ?? subjectId ?? subjects[0]?.id ?? 0,
    title: exam?.title ?? "",
    starts_at: toLocalInput(exam?.starts_at ?? null),
    duration_min: String(exam?.duration_min ?? 120),
    review_days: String(exam?.review_days ?? 2),
    effort_hours: exam?.effort_hours != null ? String(exam.effort_hours) : "",
    location: exam?.location ?? "",
    notes: exam?.notes ?? "",
    register_by: exam?.register_by ?? "",
    withdraw_by: exam?.withdraw_by ?? "",
    registered: !!exam?.registered,
  }));
  const set = (k: keyof typeof f, v: string | number | boolean) => setF((x) => ({ ...x, [k]: v }));
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await saveExam();
    } finally {
      setSaving(false);
    }
  };
  const saveExam = async () => {
    const payload = {
      subject_id: Number(f.subject_id),
      title: f.title || `${subjects.find((s) => s.id === Number(f.subject_id))?.code ?? ""} Klausur`,
      starts_at: fromLocalInput(f.starts_at),
      duration_min: Number(f.duration_min) || 120,
      review_days: Number(f.review_days) || 0,
      effort_hours: f.effort_hours ? Number(f.effort_hours.replace(",", ".")) : null,
      location: f.location || null,
      notes: f.notes || null,
      register_by: f.register_by || null,
      withdraw_by: f.withdraw_by || null,
      registered: f.registered,
    };
    const r = await act(() => (exam ? put(`/exams/${exam.id}`, payload) : post("/exams", payload)), "Klausur gespeichert");
    if (r) onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title={exam ? "Klausur bearbeiten" : "Klausur hinzufügen"}>
      <div className="stack" style={{ gap: 12 }}>
        {!subjectId && (
          <Field label="Fach">
            <select className="input" value={f.subject_id} onChange={(e) => set("subject_id", Number(e.target.value))}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} · {s.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Titel">
          <input className="input" value={f.title} placeholder="z. B. TGI Klausur" onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Beginn">
          <input className="input" type="datetime-local" value={f.starts_at} onChange={(e) => set("starts_at", e.target.value)} />
        </Field>
        <div className="field-row">
          <Field label="Dauer (min)">
            <input className="input" inputMode="numeric" value={f.duration_min} onChange={(e) => set("duration_min", e.target.value)} />
          </Field>
          <Field label="Wiederholungstage davor">
            <input className="input" inputMode="numeric" value={f.review_days} onChange={(e) => set("review_days", e.target.value)} />
          </Field>
        </div>
        <div className="field-row">
          <Field label="Aufwand ohne Themen (h)">
            <input className="input" inputMode="decimal" placeholder="z. B. 40" value={f.effort_hours} onChange={(e) => set("effort_hours", e.target.value)} />
          </Field>
          <Field label="Ort">
            <input className="input" value={f.location} placeholder="z. B. Audimax" onChange={(e) => set("location", e.target.value)} />
          </Field>
        </div>
        <Field label="Notizen" hint="Zum Beispiel erlaubte Hilfsmittel. Ort und Notizen stehen am Vorabend und am Klausurtag im Briefing.">
          <input className="input" value={f.notes} placeholder="z. B. ein Blatt A4 handschriftlich, kein Taschenrechner" onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <div className="field-row">
          <Field label="Anmelden bis">
            <input className="input" type="date" value={f.register_by} onChange={(e) => set("register_by", e.target.value)} />
          </Field>
          <Field label="Abmelden bis">
            <input className="input" type="date" value={f.withdraw_by} onChange={(e) => set("withdraw_by", e.target.value)} />
          </Field>
        </div>
        <label className="row" style={{ gap: 8 }}>
          <input type="checkbox" checked={f.registered} onChange={(e) => set("registered", e.target.checked)} />
          <span>Ich bin angemeldet</span>
        </label>
        <div className="small muted">Die Fristen trägst du selbst ein (Campus Management oder Prüfungsamt). Sieben Tage und einen Tag vorher kommt eine Mitteilung: bis zur Anmeldung die zur Anmeldefrist, danach die zur Abmeldefrist.</div>
        <div className="small muted">Der Aufwand wird nur genutzt, solange das Fach keine Themenliste hat.</div>
        <button className="btn primary block" disabled={!f.starts_at || saving} onClick={() => void save()}>
          {saving ? "Speichere…" : "Speichern"}
        </button>
        {exam && (
          <button
            className="btn danger block"
            onClick={async () => {
              if (!confirm(`„${exam.title}“ löschen?`)) return;
              const r = await act(() => del(`/exams/${exam.id}`), "Klausur gelöscht");
              if (r) onClose();
            }}
          >
            Klausur löschen
          </button>
        )}
      </div>
    </Sheet>
  );
}
