// Lernblock von Hand: neu anlegen (Fach, Thema, Zeit, Dauer) oder Thema und Dauer eines Blocks ändern.
import { useState } from "react";
import type { StudyBlock, Topic } from "../lib/types";
import { act, del, post, put, toast } from "../lib/api";
import { addDays, dur, fromLocalInput, hm, shortDate, startOfDay, toLocalInput } from "../lib/format";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { Field, Sheet } from "./ui";

const QUICK_MINUTES = [30, 45, 60, 90, 120];

/** Nächste volle Stunde, nach 21 Uhr morgen früh um 9. */
export function defaultBlockStart(now = new Date()): Date {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  d.setHours(d.getHours() + 1);
  if (d.getHours() >= 21 || d.getHours() < 7) {
    const next = addDays(startOfDay(d), d.getHours() >= 21 ? 1 : 0);
    next.setHours(9, 0, 0, 0);
    return next;
  }
  return d;
}

export function BlockSheet({ open, onClose, block, start, subjectId, topicId }: { open: boolean; onClose: () => void; block?: StudyBlock | null; start?: Date | null; subjectId?: number; topicId?: number | null }) {
  return (
    <Sheet open={open} onClose={onClose} title={block ? "Lernblock ändern" : "Lernblock anlegen"}>
      {open && <BlockForm block={block ?? null} start={start ?? null} subjectId={subjectId} topicId={topicId ?? null} onClose={onClose} />}
    </Sheet>
  );
}

function BlockForm({ block, start, subjectId, topicId: firstTopic, onClose }: { block: StudyBlock | null; start: Date | null; subjectId?: number; topicId: number | null; onClose: () => void }) {
  const { subjects, subject } = useStore();
  const [sid, setSid] = useState(block?.subject_id ?? subjectId ?? subjects[0]?.id ?? 0);
  const [topicId, setTopicId] = useState<number | null>(block ? block.topic_id : firstTopic);
  const [when, setWhen] = useState(() => toLocalInput(start ?? defaultBlockStart()));
  const [minutes, setMinutes] = useState(() => (block ? String(Math.round((Date.parse(block.end_at) - Date.parse(block.start_at)) / 60_000)) : "90"));
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const { data: topics } = useApi<Topic[]>(sid ? `/subjects/${sid}/topics` : null);

  const changeSubject = (id: number) => {
    setSid(id);
    setTopicId(null);
  };
  const mins = Number(minutes.replace(",", "."));
  const valid = Number.isInteger(mins) && mins >= 15 && mins <= 480 && (block !== null || Boolean(when));

  const save = async () => {
    if (!valid) {
      toast("Die Dauer muss zwischen 15 Minuten und 8 Stunden liegen.");
      return;
    }
    setSaving(true);
    const r = await act(
      () =>
        block
          ? put<{ block: StudyBlock; conflicts: string[] }>(`/plan/blocks/${block.id}/details`, { topicId, minutes: mins })
          : post<{ block: StudyBlock; conflicts: string[] }>("/plan/blocks", { subjectId: sid, topicId, start: fromLocalInput(when), minutes: mins, title: title.trim() || undefined }),
    );
    setSaving(false);
    if (!r) return;
    const b = "block" in r ? r.block : undefined;
    const conflicts = "conflicts" in r ? r.conflicts : [];
    const wann = b ? `${shortDate(b.start_at)}, ${hm(b.start_at)}` : "";
    toast(
      conflicts.length
        ? `Gespeichert${wann ? ` für ${wann}` : ""}. Achtung, da ist auch „${conflicts[0]}“.`
        : `Gespeichert${wann ? ` für ${wann}` : ""}. Bleibt beim Neuplanen dort.`,
    );
    onClose();
  };

  const remove = async () => {
    if (!block || !confirm(`„${block.title}“ löschen?`)) return;
    const r = await act(() => del(`/plan/blocks/${block.id}`), "Gelöscht, der Stoff kommt beim nächsten Planen wieder in den Plan");
    if (r) onClose();
  };

  return (
    <div className="stack" style={{ gap: 12 }}>
      {block ? (
        <div className="small muted">
          {subject(block.subject_id)?.name ?? ""} · {shortDate(block.start_at)}, {hm(block.start_at)}
        </div>
      ) : (
        <Field label="Fach">
          <select className="input" value={sid} onChange={(e) => changeSubject(Number(e.target.value))}>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} · {s.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Thema" hint={topics && topics.length === 0 ? "Zu diesem Fach gibt es noch keine Themen. Du kannst sie im Fach anlegen." : undefined}>
        <select className="input" value={topicId ?? ""} onChange={(e) => setTopicId(e.target.value ? Number(e.target.value) : null)}>
          <option value="">Freies Lernen, kein bestimmtes Thema</option>
          {(topics ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.title} · {dur(t.est_minutes)}
              {t.done_at ? " · fertig" : ""}
            </option>
          ))}
        </select>
      </Field>
      {!block && (
        <Field label="Beginn">
          <input className="input" type="datetime-local" step={900} value={when} onChange={(e) => setWhen(e.target.value)} />
        </Field>
      )}
      <Field label="Dauer (Minuten)">
        <input className="input" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
        <div className="hstack" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
          {QUICK_MINUTES.map((m) => (
            <button key={m} type="button" className={`btn small ${mins === m ? "primary" : "ghost"}`} onClick={() => setMinutes(String(m))}>
              {dur(m)}
            </button>
          ))}
        </div>
      </Field>
      {!block && (
        <Field label="Titel (leer lassen für „Fach: Thema“)">
          <input className="input" value={title} placeholder="z. B. Übungsblatt 5 rechnen" onChange={(e) => setTitle(e.target.value)} />
        </Field>
      )}
      <div className="small muted">Der Block bleibt beim Neuplanen an dieser Stelle. Das Thema zählt im Plan als schon verplant.</div>
      <div className="hstack between">
        {block?.pinned ? (
          <button className="btn ghost" onClick={() => void remove()}>
            Löschen
          </button>
        ) : (
          <span />
        )}
        <button className="btn primary" disabled={saving || !valid} onClick={() => void save()}>
          Speichern
        </button>
      </div>
    </div>
  );
}
