import { useMemo, useState } from "react";
import type { Forecast, TimeEntry, TimeStats } from "../lib/types";
import { act, del, post, put } from "../lib/api";
import { useApi, useMedia, useNow } from "../lib/useApi";
import { useStore } from "../lib/store";
import { addDays, clock, dur, fromLocalInput, hm, hours, longDate, NO_SUBJECT_COLOR, parseYmd, relDay, startOfDay, toLocalInput, weekdayShort, ymd } from "../lib/format";
import { themed } from "../lib/palette";
import { Link } from "../lib/router";
import { BarRows, Heatmap, Legend, LineChart, StackedColumns, TableView, type Series } from "../components/Charts";
import { Empty, Field, PageHead, Progress, Seg, Sheet, Spinner } from "../components/ui";
import { IconDownload, IconEdit, IconPlay, IconPlus, IconStop } from "../components/Icons";

type Range = "week" | "7d" | "month" | "semester";

export function Time() {
  const [range, setRange] = useState<Range>("week");
  const { data: stats } = useApi<TimeStats>(`/time/stats?range=${range}`);
  const [goalsOpen, setGoalsOpen] = useState(false);
  const wide = useMedia("(min-width: 820px)");
  return (
    <>
      <PageHead title="Zeit" sub="Timer und Statistiken">
        <Link to="/rueckblick" className="btn small">
          Wochenrückblick
        </Link>
      </PageHead>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <TimerCard />
          {wide && <Entries />}
        </div>
        <div className="grid">
          <div className="hstack">
            <Seg<Range>
              value={range}
              onChange={setRange}
              options={[
                { value: "week", label: "Woche" },
                { value: "7d", label: "7 Tage" },
                { value: "month", label: "30 Tage" },
                { value: "semester", label: "Semester" },
              ]}
            />
          </div>
          {!stats ? <Spinner /> : <StatsView stats={stats} range={range} onEditGoals={() => setGoalsOpen(true)} />}
          {!wide && <Entries />}
        </div>
      </div>
      {goalsOpen && <GoalsSheet onClose={() => setGoalsOpen(false)} />}
    </>
  );
}

// ---------- Timer ----------

function TimerCard() {
  const { running, subjects, activities, startTimer, stopTimer, subject, colorOf } = useStore();
  const now = useNow(1000);
  const [chosen, setSid] = useState<number | null | undefined>(() => {
    const v = localStorage.getItem("orbit.timer.subject");
    return v === null ? undefined : Number(v) || null;
  });
  // Fächer mit noch anstehender Klausur zuerst; nach der Klausur rutscht ein Fach nach hinten
  const ordered = useMemo(() => [...subjects].sort((a, b) => Number(!!a.examsOver) - Number(!!b.examsOver)), [subjects]);
  // Ein gemerktes Fach, das es nicht mehr gibt (gelöscht, archiviert), zählt als nicht gewählt
  const remembered = chosen === undefined || (chosen !== null && (!subject(chosen) || subject(chosen)?.examsOver)) ? undefined : chosen;
  const sid = remembered === undefined ? ordered[0]?.id ?? null : remembered;
  const [activity, setActivity] = useState(() => localStorage.getItem("orbit.timer.activity") ?? "Lernen");
  const [pomodoro, setPomodoro] = useState(() => Number(localStorage.getItem("orbit.timer.pomodoro") ?? 0));
  const remember = (k: string, v: string) => localStorage.setItem(`orbit.timer.${k}`, v);

  if (running) {
    const elapsed = now.getTime() - new Date(running.start_at).getTime();
    const s = subject(running.subject_id);
    const pomoLeft = running.pomodoro > 0 ? running.pomodoro * 60000 - elapsed : null;
    return (
      <div className="card big-timer" style={{ borderTop: `4px solid ${colorOf(running.subject_id)}` }}>
        <div className="clock">{clock(elapsed)}</div>
        <div className="what">
          {s ? `${s.code} · ${s.name}` : "Ohne Fach"} · {running.activity}
        </div>
        {pomoLeft !== null && (
          <div className="small muted" style={{ marginTop: 6 }}>
            {pomoLeft > 0 ? `Pomodoro: noch ${clock(pomoLeft)}` : "Pomodoro vorbei. Zeit für eine Pause."}
          </div>
        )}
        <div className="small muted" style={{ marginTop: 4 }}>
          seit {hm(running.start_at)} Uhr
        </div>
        <button className="play stop" aria-label="Timer stoppen" onClick={() => void stopTimer()}>
          <IconStop />
        </button>
      </div>
    );
  }

  return (
    <div className="card big-timer">
      <div className="clock" style={{ color: "var(--text3)" }}>
        00:00
      </div>
      <div className="subject-picker mt">
        {ordered.map((s) => (
          <button
            key={s.id}
            className={sid === s.id ? "on" : ""}
            onClick={() => {
              setSid(s.id);
              remember("subject", String(s.id));
            }}
          >
            <span className="dot" style={{ background: themed(s.color) }} />
            {s.code}
          </button>
        ))}
        <button
          className={sid === null ? "on" : ""}
          onClick={() => {
            setSid(null);
            remember("subject", "");
          }}
        >
          <span className="dot" style={{ background: NO_SUBJECT_COLOR }} />
          Ohne
        </button>
      </div>
      <div className="activity-picker">
        {activities.map((a) => (
          <button
            key={a}
            className={activity === a ? "on" : ""}
            onClick={() => {
              setActivity(a);
              remember("activity", a);
            }}
          >
            {a}
          </button>
        ))}
      </div>
      <div className="hstack mt" style={{ justifyContent: "center" }}>
        <span className="small muted">Pomodoro</span>
        <Seg<string>
          value={String(pomodoro)}
          onChange={(v) => {
            setPomodoro(Number(v));
            remember("pomodoro", v);
          }}
          options={[
            { value: "0", label: "Aus" },
            { value: "25", label: "25" },
            { value: "50", label: "50" },
          ]}
        />
      </div>
      <button className="play" aria-label="Timer starten" onClick={() => void startTimer({ subject_id: sid, activity, pomodoro })}>
        <IconPlay />
      </button>
    </div>
  );
}

// ---------- Statistiken ----------

function StatsView({ stats, range, onEditGoals }: { stats: TimeStats; range: Range; onEditGoals: () => void }) {
  const { subjects } = useStore();
  const { data: forecast } = useApi<Forecast[]>("/time/forecast");
  const series: Series[] = useMemo(() => {
    const codes = new Set(stats.bySubject.map((b) => b.code));
    const list: Series[] = subjects.filter((s) => codes.has(s.code)).map((s) => ({ key: s.code, label: s.code, color: s.color }));
    if (codes.has("Ohne Fach")) list.push({ key: "Ohne Fach", label: "Ohne Fach", color: NO_SUBJECT_COLOR });
    return list;
  }, [stats, subjects]);

  const useWeeks = range === "semester";
  const columns = useWeeks
    ? stats.byWeek.map((w) => ({ key: w.week, label: `${parseYmd(w.week).getDate()}.${parseYmd(w.week).getMonth() + 1}.`, tipLabel: `Woche ab ${longDate(w.week)}`, values: w.bySubject }))
    : stats.byDay.map((d) => {
        const dt = parseYmd(d.day);
        return { key: d.day, label: stats.byDay.length <= 7 ? weekdayShort(dt.getDay()) : `${dt.getDate()}.`, tipLabel: `${longDate(d.day)}${relDay(dt) === "heute" ? " (heute)" : ""}`, values: d.bySubject };
      });
  const daysInRange = Math.max(1, stats.byDay.filter((d) => parseYmd(d.day) <= new Date()).length);
  // Anteil jedes aktiven Fachs an den ECTS, für den Vergleich „Zeit gegen Gewicht“
  const ectsShare = useMemo(() => {
    // Fächer, deren Klausur schon vor dem Zeitraum lag, bekommen keinen Anteil mehr
    const withEcts = subjects.filter((x) => !x.archived && x.ects && !(x.lastExamAt && x.lastExamAt < stats.range.from));
    const sum = withEcts.reduce((a, x) => a + (x.ects ?? 0), 0);
    return new Map(sum > 0 ? withEcts.map((x) => [x.id, (x.ects ?? 0) / sum] as const) : []);
  }, [subjects, stats.range.from]);

  if (stats.totalMinutes === 0)
    return (
      <div className="card">
        <Empty>In diesem Zeitraum ist noch keine Zeit erfasst. Starte links den Timer oder trage eine Einheit nach.</Empty>
      </div>
    );

  return (
    <>
      <div className="kpis">
        <div className="kpi">
          <div className="v">{hours(stats.totalMinutes)}</div>
          <div className="l">
            gesamt · Ø {dur(stats.totalMinutes / daysInRange)} pro Tag
            {stats.previousMinutes != null && (stats.previousMinutes > 0 || stats.totalMinutes > 0) && (
              <>
                {" · "}
                <span className={stats.totalMinutes >= stats.previousMinutes ? "status-ok" : undefined}>
                  {stats.totalMinutes >= stats.previousMinutes ? "+" : "−"}
                  {hours(Math.abs(stats.totalMinutes - stats.previousMinutes))}
                </span>{" "}
                <span title={range === "week" ? "Verglichen mit der Vorwoche bis zur gleichen Uhrzeit" : "Verglichen mit dem gleich langen Zeitraum davor"}>{range === "week" ? "zur Vorwoche" : "zum Zeitraum davor"}</span>
              </>
            )}
          </div>
        </div>
        <div className="kpi">
          <div className="v">{stats.sessions}</div>
          <div className="l">Einheiten</div>
        </div>
        <div className="kpi">
          <div className="v">{dur(stats.avgSessionMinutes)}</div>
          <div className="l">Ø Einheit · längste {dur(stats.longestSessionMinutes)}</div>
        </div>
        <div className="kpi">
          <div className="v">{stats.streakDays}</div>
          <div className="l">{stats.streakDays === 1 ? "Tag" : "Tage"} Serie (≥ 15 min)</div>
        </div>
      </div>

      <div className="card">
        <div className="card-title">Pro Fach</div>
        <BarRows
          rows={[
            ...stats.bySubject,
            // Fächer ohne Zeit im Zeitraum, aber mit ECTS: gerade die fallen sonst unter den Tisch
            ...subjects
              .filter((x) => ectsShare.has(x.id) && !stats.bySubject.some((b) => b.subjectId === x.id))
              .map((x) => ({ subjectId: x.id, code: x.code, color: x.color, minutes: 0, ects: x.ects, minutesPerEcts: 0 })),
          ].map((b) => {
            const share = ectsShare.get(b.subjectId ?? -1);
            return {
              key: b.code,
              label: (
                <>
                  <span className="dot" style={{ background: themed(b.color) }} />
                  {b.code}
                </>
              ),
              value: b.minutes,
              valueText: dur(b.minutes),
              color: themed(b.color),
              marker: share !== undefined ? share * stats.totalMinutes : undefined,
              markerLabel: share !== undefined ? `nach ECTS gewichtet: ${dur(share * stats.totalMinutes)}` : undefined,
              meta: `${Math.round((b.minutes / stats.totalMinutes) * 100)} % der Zeit${share !== undefined ? ` · ${Math.round(share * 100)} % der ECTS` : ""}`,
            };
          })}
        />
        {ectsShare.size > 0 && <div className="tiny muted mt">Strich: so viel wäre es, wenn sich deine Zeit nach ECTS auf die Fächer verteilen würde.</div>}
      </div>

      <div className="card">
        <div className="card-title">{useWeeks ? "Pro Woche" : "Pro Tag"}</div>
        <StackedColumns data={columns} series={series} />
        <Legend series={series} />
        <TableView
          head={[useWeeks ? "Woche ab" : "Tag", ...series.map((s) => s.label), "Summe"]}
          rows={columns.map((c) => [c.tipLabel ?? c.label, ...series.map((s) => dur(c.values[s.key] ?? 0)), dur(Object.values(c.values).reduce((a, b) => a + b, 0))])}
        />
      </div>

      {useWeeks && stats.byWeek.length > 1 && (
        <div className="card">
          <div className="card-title">Verlauf im Semester</div>
          <LineChart points={stats.byWeek.map((w) => ({ label: `${parseYmd(w.week).getDate()}.${parseYmd(w.week).getMonth() + 1}.`, tipLabel: `Woche ab ${longDate(w.week)}`, value: w.minutes }))} format={(v) => hours(v)} />
        </div>
      )}

      <div className="card">
        <div className="card-title">Tätigkeiten</div>
        <BarRows
          labelWidth={118}
          rows={stats.byActivity.map((a) => ({
            key: a.activity,
            label: a.activity,
            value: a.minutes,
            valueText: dur(a.minutes),
            color: "var(--text2)",
            meta: Object.entries(a.bySubject)
              .sort((x, y) => y[1] - x[1])
              .slice(0, 3)
              .map(([c, m]) => `${c} ${dur(m)}`)
              .join(" · "),
          }))}
        />
      </div>

      {stats.planVsActual.some((p) => p.plannedMinutes > 0) && (
        <div className="card">
          <div className="card-title">Plan und Ist</div>
          <BarRows
            rows={stats.planVsActual.filter((p) => p.plannedMinutes > 0).map((p) => {
              const color = themed(subjects.find((s) => s.id === p.subjectId)?.color ?? NO_SUBJECT_COLOR);
              return {
                key: p.code,
                label: (
                  <>
                    <span className="dot" style={{ background: color }} />
                    {p.code}
                  </>
                ),
                value: p.actualMinutes,
                valueText: dur(p.actualMinutes),
                color,
                marker: p.plannedMinutes,
                markerLabel: `geplant ${dur(p.plannedMinutes)}`,
                meta: `geplant ${dur(p.plannedMinutes)} · ${p.plannedMinutes ? Math.round((p.actualMinutes / p.plannedMinutes) * 100) : 0} % geschafft`,
              };
            })}
          />
          <div className="legend">
            <span>
              <i className="key-box" style={{ background: "var(--text2)" }} /> gelernt
            </span>
            <span>
              <i style={{ width: 0, height: 12, borderLeft: "1.5px dashed var(--text2)" }} /> geplant
            </span>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-title">Wann du lernst</div>
        <Heatmap data={stats.heatmap} />
      </div>

      <div className="card">
        <div className="card-title">
          Wochenziele
          <button className="btn ghost small" onClick={onEditGoals}>
            <IconEdit /> Ziele
          </button>
        </div>
        {stats.goals.length === 0 ? (
          <div className="muted small">Noch keine Ziele. Lege fest, wie viele Stunden du pro Woche und Fach lernen willst.</div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            {stats.goals.map((g) => {
              const color = themed(subjects.find((s) => s.id === g.subjectId)?.color ?? NO_SUBJECT_COLOR);
              const share = g.weekMinutes / g.goalMinutes;
              return (
                <div key={g.code}>
                  <div className="hstack between small" style={{ marginBottom: 5 }}>
                    <span style={{ fontWeight: 600 }}>
                      <span className="dot" style={{ background: color, display: "inline-block", marginRight: 6 }} />
                      {g.code}
                    </span>
                    <span className="num">
                      {hours(g.weekMinutes)} von {hours(g.goalMinutes, 0)} {share >= 1 ? "✓" : ""}
                    </span>
                  </div>
                  <Progress value={share} color={color} />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {forecast && forecast.length > 0 && (
        <div className="card">
          <div className="card-title">Prognose bis zur Klausur</div>
          <div className="stack" style={{ gap: 10 }}>
            {forecast.map((f) => {
              // Ohne erfasste Zeit ist „reicht nicht“ zu hart: es ist schlicht noch nichts passiert
              const idle = f.status === "zu_wenig" && f.avgDailyMinutes === 0;
              const label = idle ? "noch nichts erfasst" : { ok: "reicht", knapp: "knapp", zu_wenig: "reicht nicht", fertig: "Stoff durch" }[f.status];
              const cls = f.status === "ok" || f.status === "fertig" ? "status-ok" : f.status === "knapp" || idle ? "status-warn" : "status-bad";
              return (
                <div key={f.examId} className="small">
                  <div className="hstack between">
                    <b>
                      <span className="dot" style={{ background: themed(f.color), display: "inline-block", marginRight: 6 }} />
                      {f.code}
                    </b>
                    <span className={cls}>{label}</span>
                  </div>
                  <div className="muted">
                    {f.status === "fertig"
                      ? `Alle Themen sind durch. Bis zur Klausur in ${f.daysLeft} Tagen bleibt Zeit für Wiederholung und Altklausuren.`
                      : f.avgDailyMinutes === 0
                        ? `In den letzten 2 Wochen keine Zeit für ${f.code} erfasst. Offener Stoff: ${hours(f.remainingMinutes, 0)}, das sind Ø ${dur(f.neededDailyMinutes)} pro Tag bis zur Klausur in ${f.daysLeft} Tagen.`
                        : `Im Tempo der letzten 2 Wochen (Ø ${dur(f.avgDailyMinutes)} pro Tag, ohne Vorlesungen) kommen bis zur Klausur in ${f.daysLeft} Tagen etwa ${hours(f.projectedMinutes, 0)} zusammen. Offener Stoff: ${hours(f.remainingMinutes, 0)}${
                            f.status === "zu_wenig" ? `, dafür bräuchte es Ø ${dur(f.neededDailyMinutes)} pro Tag` : ""
                          }.`}
                  </div>
                </div>
              );
            })}
            <div className="tiny muted">Offener Stoff zählt die Themenliste, erledigte Lernblöcke sind anteilig abgezogen. Wiederholung und Altklausuren kommen noch dazu. Abgehakte Lernblöcke zählen auch ohne Timer als Zeit.</div>
          </div>
        </div>
      )}

      {range === "semester" && stats.semester.bySubject.length > 0 && (
        <div className="card">
          <div className="card-title">Stunden pro ECTS im Semester</div>
          <BarRows
            rows={stats.semester.bySubject
              .filter((b) => b.hoursPerEcts !== null)
              .map((b) => {
                const color = themed(subjects.find((s) => s.code === b.code)?.color ?? NO_SUBJECT_COLOR);
                return {
                  key: b.code,
                  label: (
                    <>
                      <span className="dot" style={{ background: color }} />
                      {b.code}
                    </>
                  ),
                  value: b.hoursPerEcts ?? 0,
                  valueText: `${(b.hoursPerEcts ?? 0).toFixed(1).replace(".", ",")} h`,
                  color,
                  meta: `${hours(b.minutes, 0)} bei ${String(b.ects).replace(".", ",")} ECTS`,
                };
              })}
          />
          <div className="tiny muted mt">1 ECTS entspricht etwa 30 Stunden Arbeitsaufwand im ganzen Semester.</div>
        </div>
      )}
    </>
  );
}

// ---------- Einträge ----------

function Entries() {
  const from = ymd(addDays(startOfDay(new Date()), -13));
  const { data } = useApi<TimeEntry[]>(`/time/entries?from=${from}`);
  const { subject, colorOf } = useStore();
  const [edit, setEdit] = useState<TimeEntry | "new" | null>(null);
  const [all, setAll] = useState(false);
  const done = (data ?? []).filter((e) => e.end_at);
  const byDay = new Map<string, TimeEntry[]>();
  for (const e of done) {
    const k = ymd(new Date(e.start_at));
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  return (
    <div>
      <div className="card-title" style={{ marginTop: 4 }}>
        Einträge
        <span className="hstack" style={{ gap: 2 }}>
          <a className="btn ghost small" href="/api/time/export.csv" download>
            <IconDownload /> CSV
          </a>
          <button className="btn ghost small" onClick={() => setEdit("new")}>
            <IconPlus /> Nachtragen
          </button>
        </span>
      </div>
      {!data ? (
        <Spinner />
      ) : done.length === 0 ? (
        <div className="card">
          <Empty>Noch keine Einträge in den letzten 14 Tagen.</Empty>
        </div>
      ) : (
        <div className="stack" style={{ gap: 14 }}>
          {[...byDay.entries()].slice(0, all ? undefined : 4).map(([day, list]) => (
            <div key={day}>
              <div className="hstack between small muted" style={{ fontWeight: 600, margin: "0 4px 6px" }}>
                <span>{longDate(day)}</span>
                <span className="num">{dur(list.reduce((s, e) => s + (new Date(e.end_at!).getTime() - new Date(e.start_at).getTime()) / 60000, 0))}</span>
              </div>
              <div className="card flat list">
                {list.map((e) => {
                  const mins = (new Date(e.end_at!).getTime() - new Date(e.start_at).getTime()) / 60000;
                  return (
                    <button key={e.id} className="row tap" style={{ background: "none", border: "none", width: "100%", textAlign: "left" }} onClick={() => setEdit(e)}>
                      <span className="dot" style={{ background: colorOf(e.subject_id) }} />
                      <div className="grow">
                        <div className="title">
                          {subject(e.subject_id)?.code ?? "Ohne Fach"} · {e.activity}
                        </div>
                        <div className="meta">
                          {hm(e.start_at)}–{hm(e.end_at!)}
                          {e.note ? ` · ${e.note}` : ""}
                          {e.source === "manuell" || e.source === "manual" ? " · nachgetragen" : e.source === "plan" ? " · Block abgehakt" : ""}
                        </div>
                      </div>
                      <div className="num" style={{ fontWeight: 600 }}>
                        {dur(mins)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          {!all && byDay.size > 4 && (
            <button className="btn ghost block" onClick={() => setAll(true)}>
              Ältere Einträge zeigen
            </button>
          )}
        </div>
      )}
      {edit && <EntrySheet entry={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function EntrySheet({ entry, onClose }: { entry: TimeEntry | null; onClose: () => void }) {
  const { subjects, activities } = useStore();
  const defStart = new Date(Date.now() - 90 * 60000);
  const [f, setF] = useState({
    subject_id: (entry ? entry.subject_id : subjects[0]?.id ?? null) as number | null,
    activity: entry?.activity ?? "Lernen",
    start: toLocalInput(entry?.start_at ?? defStart),
    end: toLocalInput(entry?.end_at ?? new Date()),
    note: entry?.note ?? "",
  });
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await saveEntry();
    } finally {
      setSaving(false);
    }
  };
  const saveEntry = async () => {
    const body = { subject_id: f.subject_id, activity: f.activity, start_at: fromLocalInput(f.start), end_at: fromLocalInput(f.end), note: f.note || null };
    const r = await act(() => (entry ? put(`/time/entries/${entry.id}`, body) : post("/time/entries", body)), "Gespeichert");
    if (r) onClose();
  };
  return (
    <Sheet open onClose={onClose} title={entry ? "Eintrag bearbeiten" : "Zeit nachtragen"}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row">
          <Field label="Fach">
            <select className="input" value={f.subject_id ?? ""} onChange={(e) => setF({ ...f, subject_id: e.target.value ? Number(e.target.value) : null })}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code}
                </option>
              ))}
              <option value="">Ohne Fach</option>
            </select>
          </Field>
          <Field label="Tätigkeit">
            <select className="input" value={f.activity} onChange={(e) => setF({ ...f, activity: e.target.value })}>
              {activities.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Beginn">
          <input className="input" type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} />
        </Field>
        <Field label="Ende">
          <input className="input" type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} />
        </Field>
        <Field label="Notiz">
          <input className="input" value={f.note} placeholder="z. B. Übungsblatt 7" onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        <button className="btn primary block" disabled={saving} onClick={() => void save()}>
          {saving ? "Speichere…" : "Speichern"}
        </button>
        {entry && (
          <button
            className="btn danger block"
            onClick={async () => {
              const r = await act(() => del(`/time/entries/${entry.id}`), "Eintrag gelöscht");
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

function GoalsSheet({ onClose }: { onClose: () => void }) {
  const { subjects } = useStore();
  const { data } = useApi<Record<string, number>>("/time/goals");
  const [vals, setVals] = useState<Record<string, string> | null>(null);
  const v = vals ?? Object.fromEntries(subjects.map((s) => [s.code, data?.[s.code] ? String(data[s.code] / 60).replace(".", ",") : ""]));
  return (
    <Sheet open onClose={onClose} title="Wochenziele (Stunden)">
      {!data ? (
        <Spinner />
      ) : (
        <div className="stack" style={{ gap: 12 }}>
          {subjects.map((s) => (
            <div key={s.id} className="hstack between">
              <span style={{ fontWeight: 600 }}>
                <span className="dot" style={{ background: themed(s.color), display: "inline-block", marginRight: 8 }} />
                {s.code}
              </span>
              <input className="input" style={{ width: 110 }} inputMode="decimal" placeholder="–" value={v[s.code] ?? ""} onChange={(e) => setVals({ ...v, [s.code]: e.target.value })} />
            </div>
          ))}
          <button
            className="btn primary block"
            onClick={async () => {
              const out: Record<string, number> = {};
              for (const [k, x] of Object.entries(v)) {
                const n = Number(String(x).replace(",", "."));
                if (n > 0) out[k] = Math.round(n * 60);
              }
              const r = await act(() => put("/time/goals", out), "Ziele gespeichert");
              if (r) onClose();
            }}
          >
            Speichern
          </button>
        </div>
      )}
    </Sheet>
  );
}
