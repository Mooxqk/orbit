import { useState, type ChangeEvent } from "react";
import type { PlannerRules } from "../../lib/types";
import { act, put, QUEUED, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Field, PageHead, Seg, Spinner, Toggle } from "../../components/ui";

const DAYS = [1, 2, 3, 4, 5, 6, 0];
const DAY_LABEL = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

export function PlannerRulesPage() {
  const { data } = useApi<{ rules: PlannerRules; defaults: PlannerRules; autoReplan: boolean }>("/plan/rules");
  return (
    <>
      <PageHead title="Lernregeln" backTo="/lernen/plan" />
      {!data ? <Spinner /> : <RulesForm initial={data.rules} defaults={data.defaults} auto={data.autoReplan} />}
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
              const res = await act(() => put<{ replanned?: boolean }>("/plan/rules", { ...r, autoReplan }));
              if (res && (res as unknown) !== QUEUED) toast(res.replanned ? "Gespeichert, der Lernplan ist angepasst." : "Gespeichert. Der nächste Lernplan richtet sich danach.");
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
