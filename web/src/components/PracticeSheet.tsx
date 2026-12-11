import { useEffect, useState } from "react";
import type { PracticeExam } from "../lib/types";
import { type PracticeSheetRequest } from "../lib/practice";
export { isPracticeBlock, openPracticeSheet } from "../lib/practice";
import { act, api, del, post, put, QUEUED } from "../lib/api";
import { useStore } from "../lib/store";
import { parseYmd, ymd } from "../lib/format";
import { Field, Sheet } from "./ui";

/** Einmal in der App eingebunden, zeigt das Fenster bei Bedarf. */
export function PracticeSheetHost() {
  const [req, setReq] = useState<PracticeSheetRequest | null>(null);
  useEffect(() => {
    const h = (e: Event) => setReq((e as CustomEvent<PracticeSheetRequest>).detail);
    window.addEventListener("orbit:practice", h);
    return () => window.removeEventListener("orbit:practice", h);
  }, []);
  if (!req) return null;
  return <PracticeSheet key={`${req.subjectId}-${req.blockId ?? ""}-${req.practice?.id ?? ""}-${req.title ?? ""}`} req={req} onClose={() => setReq(null)} />;
}

/** "22,5" → 22.5; leer → null; Unsinn → NaN */
export function parseNumber(s: string): number | null {
  const t = s.trim().replace(",", ".");
  if (!t) return null;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

function fmtNumber(n: number | null | undefined): string {
  return n == null ? "" : String(n).replace(".", ",");
}

function PracticeSheet({ req, onClose }: { req: PracticeSheetRequest; onClose: () => void }) {
  const { subjects } = useStore();
  const p = req.practice;
  const [subjectId, setSubjectId] = useState(p?.subject_id ?? req.subjectId);
  const [title, setTitle] = useState(p?.title ?? req.title ?? "");
  const [day, setDay] = useState(ymd(p ? new Date(p.done_at) : new Date()));
  const [points, setPoints] = useState(fmtNumber(p?.points));
  const [max, setMax] = useState(fmtNumber(p?.max_points));
  const [minutes, setMinutes] = useState(p?.minutes ? String(p.minutes) : req.minutes ? String(Math.round(req.minutes)) : "");
  const [notes, setNotes] = useState(p?.notes ?? "");
  const [busy, setBusy] = useState(false);

  // Neue Einträge: Titel vorschlagen und Maximalpunkte der letzten Altklausur übernehmen
  useEffect(() => {
    if (p) return;
    let alive = true;
    api<{ title: string }>(`/practice/suggest?subject=${subjectId}`)
      .then((r) => alive && setTitle((t) => t || r.title))
      .catch(() => undefined);
    api<PracticeExam[]>(`/practice?subject=${subjectId}`)
      .then((list) => {
        const last = list.find((x) => x.max_points);
        if (alive && last) setMax((m) => m || fmtNumber(last.max_points));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [p, subjectId]);

  const pts = parseNumber(points);
  const mx = parseNumber(max);
  const problem =
    Number.isNaN(pts) || Number.isNaN(mx)
      ? "Punkte bitte als Zahl, z. B. 42 oder 42,5."
      : mx === 0
        ? "Die Maximalpunkte müssen größer als 0 sein."
        : pts != null && mx != null && pts > mx
          ? "Mehr Punkte als die Klausur hat?"
          : null;
  const pct = pts != null && mx && !problem ? Math.round((pts / mx) * 100) : null;
  const mins = minutes.trim() ? Number(minutes) : null;
  const minutesBad = mins != null && (!Number.isInteger(mins) || mins <= 0 || mins > 600);

  const save = async () => {
    setBusy(true);
    const today = ymd(new Date()) === day;
    const at =
      today && !p
        ? new Date()
        : (() => {
            const d = parseYmd(day);
            d.setHours(12, 0, 0, 0);
            return d;
          })();
    const payload = {
      subject_id: subjectId,
      title: title.trim(),
      done_at: at.toISOString(),
      points: pts,
      max_points: mx,
      minutes: mins,
      notes: notes.trim() || null,
    };
    const r = await act(
      () => (p ? put(`/practice/${p.id}`, payload) : post("/practice", { ...payload, block_id: req.blockId ?? null })),
      p ? "Gespeichert" : pct != null ? `Eingetragen: ${pct} %` : "Eingetragen",
    );
    setBusy(false);
    if (r || r === QUEUED) onClose();
  };

  return (
    <Sheet open onClose={onClose} title={p ? "Altklausur bearbeiten" : "Altklausur eintragen"}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row">
          <Field label="Fach">
            <select className="input" value={subjectId} onChange={(e) => setSubjectId(Number(e.target.value))} disabled={Boolean(req.blockId)}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Gerechnet am">
            <input className="input" type="date" value={day} max={ymd(new Date())} onChange={(e) => setDay(e.target.value || ymd(new Date()))} />
          </Field>
        </div>
        <Field label="Welche Klausur?">
          <input className="input" value={title} placeholder="z. B. WS 23/24" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="field-row">
          <Field label="Punkte">
            <input className="input" inputMode="decimal" value={points} placeholder="leer = ohne Wertung" onChange={(e) => setPoints(e.target.value)} />
          </Field>
          <Field label="von maximal">
            <input className="input" inputMode="decimal" value={max} onChange={(e) => setMax(e.target.value)} />
          </Field>
        </div>
        {(problem || pct != null) && (
          <div className={`small ${problem ? "status-bad" : "muted"}`} role={problem ? "alert" : undefined}>
            {problem ?? `Das sind ${pct} %.`}
          </div>
        )}
        <Field label="Gebraucht (Minuten)" hint={minutesBad ? "Bitte eine ganze Zahl zwischen 1 und 600." : undefined}>
          <input className="input" inputMode="numeric" value={minutes} placeholder="optional" onChange={(e) => setMinutes(e.target.value)} />
        </Field>
        <Field label="Notizen">
          <textarea className="input" rows={3} value={notes} placeholder="Was lief schief, was wiederholen?" onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <button className="btn primary block" disabled={busy || !title.trim() || Boolean(problem) || minutesBad} onClick={() => void save()}>
          {p ? "Speichern" : "Eintragen"}
        </button>
        {req.blockId && !p && (
          <button
            className="btn block"
            disabled={busy}
            onClick={async () => {
              const r = await act(() => put(`/plan/blocks/${req.blockId}`, { status: "done" }), "Erledigt");
              if (r || r === QUEUED) onClose();
            }}
          >
            Nur abhaken, ohne Ergebnis
          </button>
        )}
        {p && (
          <button
            className="btn ghost block danger"
            disabled={busy}
            onClick={async () => {
              if (!confirm(`„${p.title}“ löschen?`)) return;
              const r = await act(() => del(`/practice/${p.id}`), "Gelöscht");
              if (r) onClose();
            }}
          >
            Löschen
          </button>
        )}
      </div>
    </Sheet>
  );
}
