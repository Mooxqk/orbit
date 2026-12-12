import { useState, type ChangeEvent } from "react";
import type { PlannerRules } from "../../lib/types";
import { act, put, QUEUED, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Field, PageHead, Seg, Spinner, Toggle } from "../../components/ui";
import { useStore } from "../../lib/store";
import { LectureFreeCard } from "../../components/LectureFree";

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const DAY_LABEL = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

export function PlannerRulesPage() {
  const { data } = useApi<{ rules: PlannerRules; defaults: PlannerRules; autoReplan: boolean }>("/plan/rules");
  return (
    <>
      <PageHead title="Lernregeln" backTo="/lernen/plan" />
      {!data ? <Spinner /> : <RulesForm key={JSON.stringify([data.rules, data.autoReplan])} initial={data.rules} defaults={data.defaults} auto={data.autoReplan} />}
    </>
  );
}

function RulesForm({ initial, defaults, auto }: { initial: PlannerRules; defaults: PlannerRules; auto: boolean }) {
  const [r, setR] = useState(initial);
  const [autoReplan, setAuto] = useState(auto);
  const num = (k: keyof PlannerRules) => (e: ChangeEvent<HTMLInputElement>) => setR({ ...r, [k]: Number(e.target.value) || 0 });
  return (
    <div className="grid grid-2" style={{ alignItems: "start" }}>
      <div className="card">
        <div className="card-title">Lernzeiten</div>
        <div className="stack" style={{ gap: 12 }}>
          <div className="field-row">
            <Field label="Frühester Beginn">
              <input className="input" type="time" value={r.dayStart} onChange={(e) => setR({ ...r, dayStart: e.target.value })} />
            </Field>
            <Field label="Spätestes Ende">
              <input className="input" type="time" value={r.dayEnd} onChange={(e) => setR({ ...r, dayEnd: e.target.value })} />
            </Field>
          </div>
          <Field label="Am Wochenende frühestens ab" hint="Samstags (und sonntags, wenn sie kein freier Tag sind) beginnt der Plan erst dann.">
            <input className="input" type="time" value={r.weekendStart ?? r.dayStart} onChange={(e) => setR({ ...r, weekendStart: e.target.value })} />
          </Field>
          <div className="field">
            <span className="small muted">Freie Tage (kein Lernplan)</span>
            <div style={{ marginTop: 6, display: "grid", gridTemplateColumns: "repeat(7, minmax(0, 1fr))", gap: 6 }}>
              {DAYS.map((d) => {
                const on = r.freeWeekdays.includes(d);
                return (
                  <button
                    key={d}
                    aria-pressed={on}
                    className={`btn small${on ? " primary" : ""}`}
                    style={{ paddingLeft: 0, paddingRight: 0 }}
                    onClick={() => setR({ ...r, freeWeekdays: on ? r.freeWeekdays.filter((x) => x !== d) : [...r.freeWeekdays, d] })}
                  >
                    {DAY_LABEL[d]}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="hstack between" style={{ flexWrap: "nowrap" }}>
            <span>
              Mittagspause freihalten
              <span className="tiny muted" style={{ display: "block" }}>
                45 Minuten zwischen 11:30 und 14 Uhr, wenn der Tag es hergibt
              </span>
            </span>
            <Toggle checked={r.lunchBreak !== false} onChange={(v) => setR({ ...r, lunchBreak: v })} label="Mittagspause freihalten" />
          </div>
          <div className="field">
            <span className="small muted">Stoff verteilen</span>
            <div style={{ marginTop: 6 }}>
              <Seg
                value={r.spread === false ? "early" : "even"}
                options={[
                  { value: "even", label: "Gleichmäßig" },
                  { value: "early", label: "Möglichst früh" },
                ]}
                onChange={(v) => setR({ ...r, spread: v === "even" })}
              />
            </div>
            <div className="tiny muted" style={{ marginTop: 6 }}>
              {r.spread === false
                ? "Orbit füllt ab sofort jede freie Lücke, bis der Stoff durch ist. Danach bleibt bis zum Stoffende Zeit frei."
                : "Orbit verteilt den Stoff gleichmäßig, sodass er ein paar Tage vor dem Stoffende durch ist. Wird es knapp, nutzt Orbit jede Lücke."}
            </div>
          </div>
          <div className="field">
            <span className="small muted">Zeitschätzung der Themen</span>
            <div style={{ marginTop: 6 }}>
              <Seg
                value={String(r.effortFactor ?? 1.5)}
                options={[
                  { value: "1", label: "Wie geschätzt" },
                  { value: "1.25", label: "+25 %" },
                  { value: "1.5", label: "+50 %" },
                  { value: "2", label: "Doppelt" },
                ]}
                onChange={(v) => setR({ ...r, effortFactor: Number(v) })}
              />
            </div>
            <div className="tiny muted" style={{ marginTop: 6 }}>
              Orbit plant für jedes Thema so viel mehr Zeit ein. Die Schätzungen selbst änderst du pro Thema unter Fächer.
            </div>
          </div>
          <div className="field-row">
            <Field label="Blöcke pro Tag (max.)">
              <input className="input" inputMode="numeric" value={r.maxBlocksPerDay} onChange={num("maxBlocksPerDay")} />
            </Field>
            <Field label="Gleiches Fach pro Tag (max.)">
              <input className="input" inputMode="numeric" value={r.maxSameSubjectPerDay} onChange={num("maxSameSubjectPerDay")} />
            </Field>
          </div>
          <Field label="Wiederholungsblöcke pro Tag nach dem Stoffende" hint="In der Fokuswoche bekommt das Fach so viele Blöcke, wie der Tag hergibt.">
            <input className="input" inputMode="numeric" value={r.reviewBlocksPerDay} onChange={num("reviewBlocksPerDay")} />
          </Field>
        </div>
      </div>
      <div className="card">
        <div className="card-title">Klausurphase</div>
        <div className="stack" style={{ gap: 12 }}>
          <div className="field-row">
            <Field label="Stoff durch … Tage vor der Klausur" hint="Danach nur noch Wiederholung und Altklausuren.">
              <input className="input" inputMode="numeric" value={r.learnDoneDays ?? 14} onChange={num("learnDoneDays")} />
            </Field>
            <Field label="Fokus: nur dieses Fach … Tage vorher (0 = aus)" hint="Andere Fächer nur, wenn sie sonst nicht fertig werden.">
              <input className="input" inputMode="numeric" value={r.focusDays ?? 7} onChange={num("focusDays")} />
            </Field>
          </div>
          <div className="field-row">
            <Field label="Beginnt … Tage vor der 1. Klausur (0 = aus)">
              <input className="input" inputMode="numeric" value={r.examPhaseDays} onChange={num("examPhaseDays")} />
            </Field>
            <Field label="Blöcke pro Tag darin">
              <input className="input" inputMode="numeric" value={r.examPhaseMaxBlocksPerDay} onChange={num("examPhaseMaxBlocksPerDay")} />
            </Field>
          </div>
          <Field label="Altklausuren ab Tagen vor der Klausur" hint="Wenn der Stoff eines Fachs durch ist, füllt Orbit freie Zeit davor mit Altklausuren. 0 = aus">
            <input className="input" inputMode="numeric" value={r.practiceDays} onChange={num("practiceDays")} />
          </Field>
          <div className="hstack between">
            <span>Am Klausurtag nichts anderes einplanen</span>
            <Toggle checked={r.restOnExamDay} onChange={(v) => setR({ ...r, restOnExamDay: v })} />
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            In der Klausurphase darf ein Fach, das im Rückstand ist, auch mehr Blöcke am Tag bekommen.
          </p>
        </div>
      </div>
      <SubjectRulesCard rules={r} onChange={(subjectRules) => setR({ ...r, subjectRules })} />
      <LectureFreeCard />
      <div className="card">
        <div className="card-title">Blöcke</div>
        <div className="stack" style={{ gap: 12 }}>
          <div className="field-row">
            <Field label="Blocklänge (min)">
              <input className="input" inputMode="numeric" value={r.blockMinutes} onChange={num("blockMinutes")} />
            </Field>
            <Field label="Kürzester Block (min)">
              <input className="input" inputMode="numeric" value={r.minBlockMinutes} onChange={num("minBlockMinutes")} />
            </Field>
          </div>
          <div className="field-row">
            <Field label="Pause zwischen Blöcken (min)">
              <input className="input" inputMode="numeric" value={r.breakMinutes} onChange={num("breakMinutes")} />
            </Field>
            <Field label="Abstand zu Terminen (min)">
              <input className="input" inputMode="numeric" value={r.bufferMinutes} onChange={num("bufferMinutes")} />
            </Field>
          </div>
          <div className="hstack between">
            <span>Wiederholungen nach 3, 7 und 14 Tagen</span>
            <Toggle checked={r.spacedReview} onChange={(v) => setR({ ...r, spacedReview: v })} />
          </div>
          <div className="hstack between">
            <span>Jede Nacht neu verteilen, wenn etwas liegen geblieben ist</span>
            <Toggle checked={autoReplan} onChange={setAuto} />
          </div>
          <button className="btn primary block" onClick={async () => {
              const res = await act(() => put<{ replanned?: boolean; changes?: { added: number; removed: number; moved: number } }>("/plan/rules", { ...r, subjectRules: cleanSubjectRules(r.subjectRules), autoReplan }));
              if (res && (res as unknown) !== QUEUED)
                toast(
                  res.replanned && res.changes
                    ? `Gespeichert. Lernplan angepasst: ${res.changes.added} neu, ${res.changes.removed} entfallen, ${res.changes.moved} verschoben.`
                    : res.replanned
                      ? "Gespeichert, der Lernplan ist angepasst."
                      : "Gespeichert. Der nächste Lernplan richtet sich danach.",
                );
            }}>
            Speichern
          </button>
          <button className="btn ghost block" onClick={() => setR(defaults)}>
            Standardwerte
          </button>
        </div>
      </div>
    </div>
  );
}

/** Unvollständige Zeiträume (leer oder nur halb ausgefüllt) weglassen, bevor gespeichert wird */
function cleanSubjectRules(rules: PlannerRules["subjectRules"]) {
  const out: Record<string, { only: Range[]; skip: Range[]; reviewOnly: boolean }> = {};
  for (const [id, rule] of Object.entries(rules ?? {})) {
    const full = (x: Range) => Boolean(x.from && x.to);
    out[id] = { only: rule.only.filter(full), skip: rule.skip.filter(full), reviewOnly: rule.reviewOnly };
  }
  return out;
}

type Range = { from: string; to: string };
type SubjRule = { only: Range[]; skip: Range[]; reviewOnly: boolean };

/** Zeitregeln pro Fach: nur in bestimmten Zeiträumen planen, Zeiträume sperren, nur Wiederholung */
function SubjectRulesCard({ rules, onChange }: { rules: PlannerRules; onChange: (next: Record<string, SubjRule>) => void }) {
  const { subjects } = useStore();
  const all = rules.subjectRules ?? {};
  const update = (id: number, patch: Partial<SubjRule>) => {
    const cur: SubjRule = all[String(id)] ?? { only: [], skip: [], reviewOnly: false };
    onChange({ ...all, [String(id)]: { ...cur, ...patch } });
  };
  const ranges = (id: number, key: "only" | "skip") => (all[String(id)]?.[key] ?? []) as Range[];
  const setRanges = (id: number, key: "only" | "skip", list: Range[]) => update(id, { [key]: list } as Partial<SubjRule>);
  return (
    <div className="card">
      <div className="card-title">Zeitregeln pro Fach</div>
      <p className="small muted" style={{ margin: "0 0 12px" }}>
        „Nur in“: Das Fach wird nur an diesen Tagen geplant. Mehrere Zeiträume sind möglich, z. B. Ferien und die letzten zwei Wochen vor der Klausur. „Sperren“: An diesen Tagen wird das Fach nicht geplant. „Nur wiederholen“: Den Stoff kennst du schon, jedes Thema bekommt die halbe Zeit.
      </p>
      <div className="stack" style={{ gap: 16 }}>
        {subjects.map((s) => {
          const rule = all[String(s.id)];
          return (
            <div key={s.id} className="stack" style={{ gap: 8, borderTop: "1px solid var(--line, #2a2a2a)", paddingTop: 10 }}>
              <div className="hstack between" style={{ flexWrap: "nowrap" }}>
                <strong>{s.code}</strong>
                <div className="hstack" style={{ flexWrap: "nowrap", gap: 8 }}>
                  <span>Nur wiederholen</span>
                  <Toggle checked={Boolean(rule?.reviewOnly)} onChange={(v) => update(s.id, { reviewOnly: v })} label={`${s.code} nur wiederholen`} />
                </div>
              </div>
              {(["only", "skip"] as const).map((key) => (
                <div key={key} className="stack" style={{ gap: 6 }}>
                  <span className="small muted">{key === "only" ? "Nur in diesen Zeiträumen" : "Gesperrte Zeiträume"}</span>
                  {ranges(s.id, key).map((rg, i) => (
                    <div key={i} className="hstack" style={{ flexWrap: "nowrap" }}>
                      <input className="input" type="date" aria-label="Von" value={rg.from} onChange={(e) => setRanges(s.id, key, ranges(s.id, key).map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} />
                      <input className="input" type="date" aria-label="Bis" value={rg.to} onChange={(e) => setRanges(s.id, key, ranges(s.id, key).map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} />
                      <button className="btn ghost small" aria-label="Zeitraum entfernen" onClick={() => setRanges(s.id, key, ranges(s.id, key).filter((_, j) => j !== i))}>✕</button>
                    </div>
                  ))}
                  <button className="btn ghost small" onClick={() => setRanges(s.id, key, [...ranges(s.id, key), { from: "", to: "" }])}>+ Zeitraum</button>
                </div>
              ))}
            </div>
          );
        })}
        <p className="tiny muted" style={{ margin: 0 }}>Leere Zeiträume werden ignoriert. Änderungen gelten nach „Speichern“ oben.</p>
      </div>
    </div>
  );
}
