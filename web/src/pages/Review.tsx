import { useMemo } from "react";
import { useApi } from "../lib/useApi";
import { useLocation, navigate } from "../lib/router";
import { useStore } from "../lib/store";
import { addDays, daysLeftText, dur, hours, longDate, NO_SUBJECT_COLOR, parseYmd, weekdayShort, ymd } from "../lib/format";
import { themed } from "../lib/palette";
import { BarRows, Legend, StackedColumns, TableView, type Series } from "../components/Charts";
import { Empty, ErrorBox, PageHead, Spinner } from "../components/ui";
import { IconBack, IconChevron } from "../components/Icons";

interface WeekReview {
  weekStart: string;
  weekEnd: string;
  isCurrent: boolean;
  totalMinutes: number;
  prevTotalMinutes: number;
  avg4WeeksMinutes: number;
  sessions: number;
  longestSessionMinutes: number;
  streakDays: number;
  bySubject: { subjectId: number | null; code: string; color: string; minutes: number; prevMinutes: number; goalMinutes: number | null }[];
  byDay: { day: string; minutes: number; bySubject: Record<string, number> }[];
  bestDay: { day: string; minutes: number } | null;
  blocks: { total: number; done: number; partial: number; skipped: number; missed: number; open: number };
  tasksDone: { title: string; code: string | null }[];
  topicsDone: { title: string; code: string }[];
  cards?: { reviews: number; cards: number; newCards: number; again: number };
  practice?: { title: string; code: string; pct: number | null }[];
  goals: { met: number; total: number };
  next: { exams: { code: string; title: string; starts_at: string; daysLeft: number }[]; milestones?: { code: string; title: string; date: string; daysLeft: number }[]; plannedMinutes: number; plannedBySubject: { code: string; minutes: number }[]; tasksDue: number };
  headline: string;
}

const short = (s: string) => {
  const d = parseYmd(s);
  return `${d.getDate()}.${d.getMonth() + 1}.`;
};

/** „TGI Klausur WS22-23“ neben dem TGI-Schild: Kürzel weg, „Altklausur“ nur, wenn „Klausur“ fehlt */
function practiceLabel(title: string, code: string) {
  const t = title.replace(new RegExp(`^${code.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:?\\s+`, "i"), "");
  return /klausur/i.test(t) ? t : `Altklausur ${t}`;
}

export function Review() {
  const { query } = useLocation();
  const week = query.get("woche");
  const { data: r, error } = useApi<WeekReview>(`/review/week${week ? `?start=${week}` : ""}`);
  const { subjects } = useStore();

  const series: Series[] = useMemo(() => {
    if (!r) return [];
    const codes = new Set(r.byDay.flatMap((d) => Object.keys(d.bySubject)));
    const list: Series[] = subjects.filter((s) => codes.has(s.code)).map((s) => ({ key: s.code, label: s.code, color: s.color }));
    if (codes.has("Ohne Fach")) list.push({ key: "Ohne Fach", label: "Ohne Fach", color: NO_SUBJECT_COLOR });
    return list;
  }, [r, subjects]);

  const go = (delta: number) => r && navigate(`/rueckblick?woche=${ymd(addDays(parseYmd(r.weekStart), delta * 7))}`, { replace: true });
  const isFuture = r ? addDays(parseYmd(r.weekStart), 7) > new Date() : false;

  return (
    <>
      <PageHead title="Wochenrückblick" sub={r ? `${short(r.weekStart)} bis ${short(r.weekEnd)}${r.isCurrent ? " · diese Woche" : ""}` : undefined} backTo="/zeit">
        <div className="hstack" style={{ gap: 6, flexWrap: "nowrap" }}>
          <button className="icon-btn" aria-label="Woche davor" onClick={() => go(-1)}>
            <IconBack />
          </button>
          <button className="icon-btn" aria-label="Woche danach" disabled={isFuture} style={isFuture ? { opacity: 0.35 } : undefined} onClick={() => go(1)}>
            <IconChevron />
          </button>
        </div>
      </PageHead>
      {error && !r && <ErrorBox error={error} />}
      {!r && !error && <Spinner />}
      {r && (
        <>
          <div className="card hero-line">{r.headline}</div>
          <div className="kpis" style={{ marginBottom: 14 }}>
            <div className="kpi">
              <div className="v">{hours(r.totalMinutes)}</div>
              <div className="l">gelernt · Ø 4 Wochen {hours(r.avg4WeeksMinutes)}</div>
            </div>
            <div className="kpi">
              <div className="v">
                {r.totalMinutes - r.prevTotalMinutes >= 0 ? "+" : "−"}
                {hours(Math.abs(r.totalMinutes - r.prevTotalMinutes))}
              </div>
              <div className="l">zur Vorwoche ({hours(r.prevTotalMinutes)})</div>
            </div>
            <div className="kpi">
              <div className="v">
                {r.blocks.done + r.blocks.partial}/{r.blocks.total - r.blocks.open || 0}
              </div>
              <div className="l">Lernblöcke geschafft{r.blocks.missed ? ` · ${r.blocks.missed} verpasst` : ""}</div>
            </div>
            <div className="kpi">
              <div className="v">{r.goals.total ? `${r.goals.met}/${r.goals.total}` : r.streakDays}</div>
              <div className="l">{r.goals.total ? "Wochenziele erreicht" : `${r.streakDays === 1 ? "Tag" : "Tage"} Serie`}</div>
            </div>
          </div>

          {r.totalMinutes === 0 && r.bySubject.length === 0 ? (
            <div className="card">
              <Empty>In dieser Woche ist keine Zeit erfasst.</Empty>
            </div>
          ) : (
            <div className="grid grid-2" style={{ alignItems: "start" }}>
              <div className="grid">
                <div className="card">
                  <div className="card-title">Pro Fach</div>
                  <BarRows
                    rows={r.bySubject.map((s) => {
                      const color = themed(s.color);
                      const diff = s.minutes - s.prevMinutes;
                      return {
                        key: s.code,
                        label: (
                          <>
                            <span className="dot" style={{ background: color }} />
                            {s.code}
                          </>
                        ),
                        value: s.minutes,
                        valueText: dur(s.minutes),
                        color,
                        marker: s.goalMinutes ?? undefined,
                        markerLabel: s.goalMinutes ? `Ziel ${dur(s.goalMinutes)}` : undefined,
                        meta: `${s.goalMinutes ? `Ziel ${dur(s.goalMinutes)}${s.minutes >= s.goalMinutes ? " erreicht" : ""} · ` : ""}${diff === 0 ? "wie Vorwoche" : `${diff > 0 ? "+" : "−"}${dur(Math.abs(diff))} zur Vorwoche`}`,
                      };
                    })}
                  />
                </div>
                <div className="card">
                  <div className="card-title">Pro Tag</div>
                  <StackedColumns
                    data={r.byDay.map((d) => ({ key: d.day, label: weekdayShort(parseYmd(d.day).getDay()), tipLabel: longDate(d.day), values: d.bySubject }))}
                    series={series}
                    height={170}
                  />
                  <Legend series={series} />
                  <TableView head={["Tag", ...series.map((s) => s.label), "Summe"]} rows={r.byDay.map((d) => [longDate(d.day), ...series.map((s) => dur(d.bySubject[s.key] ?? 0)), dur(d.minutes)])} />
                  <div className="small muted mt">
                    {r.bestDay ? `Stärkster Tag: ${longDate(r.bestDay.day)} mit ${dur(r.bestDay.minutes)}. ` : ""}
                    {r.sessions} Einheiten, die längste {dur(r.longestSessionMinutes)}.
                  </div>
                </div>
              </div>
              <div className="grid">
                <div className="card">
                  <div className="card-title">Geschafft</div>
                  {r.cards && r.cards.reviews > 0 && (
                    <div className="small" style={{ marginBottom: 8 }}>
                      🗂 {r.cards.cards} Karteikarten wiederholt ({r.cards.newCards} neu
                      {r.cards.reviews > 0 ? `, ${Math.round((1 - r.cards.again / r.cards.reviews) * 100)} % gewusst` : ""})
                    </div>
                  )}
                  {r.practice && r.practice.length > 0 && (
                    <div className="stack small" style={{ gap: 4, marginBottom: 8 }}>
                      {r.practice.map((p, i) => (
                        <div key={`p${i}`}>
                          <span className="src-tag">{p.code}</span> {practiceLabel(p.title, p.code)}
                          {p.pct !== null ? <b>{` · ${p.pct.toLocaleString("de-DE", { maximumFractionDigits: 1 })} %`}</b> : ""}
                        </div>
                      ))}
                    </div>
                  )}
                  {r.topicsDone.length === 0 && r.tasksDone.length === 0 ? (
                    <div className="muted small">Keine Themen oder Aufgaben abgehakt.</div>
                  ) : (
                    <div className="stack" style={{ gap: 4 }}>
                      {r.topicsDone.map((t, i) => (
                        <div key={`t${i}`} className="small">
                          <span className="src-tag">{t.code}</span> {t.title}
                        </div>
                      ))}
                      {r.tasksDone.slice(0, 12).map((t, i) => (
                        <div key={`a${i}`} className="small muted">
                          ✓ {t.title}
                          {t.code ? ` (${t.code})` : ""}
                        </div>
                      ))}
                      {r.tasksDone.length > 12 && <div className="small muted">und {r.tasksDone.length - 12} weitere Aufgaben</div>}
                    </div>
                  )}
                </div>
                <div className="card">
                  <div className="card-title">{r.isCurrent ? "Nächste Woche" : "Danach"}</div>
                  <div className="stack" style={{ gap: 6 }}>
                    {r.next.exams.map((e) => (
                      <div key={e.starts_at + e.code} className="hstack between">
                        <span>
                          <b>{e.code}</b> {e.title.replace(/^Klausur\s*/i, "Klausur ")}
                        </span>
                        <span className="num" style={{ fontWeight: 700 }}>
                          {daysLeftText(e.daysLeft)}
                        </span>
                      </div>
                    ))}
                    {(r.next.milestones ?? []).map((m) => (
                      <div key={m.date + m.code + m.title} className="hstack between">
                        <span>
                          <b>{m.code}</b> {m.title}
                        </span>
                        <span className="num" style={{ fontWeight: 700 }}>
                          {daysLeftText(m.daysLeft)}
                        </span>
                      </div>
                    ))}
                    <div className="small">
                      {r.next.plannedMinutes > 0
                        ? `Lernplan: ${hours(r.next.plannedMinutes)} eingeplant (${r.next.plannedBySubject.map((p) => `${p.code} ${hours(p.minutes)}`).join(", ")}).`
                        : "Keine Lernblöcke eingeplant."}
                    </div>
                    <div className="small muted">{r.next.tasksDue ? `${r.next.tasksDue} ${r.next.tasksDue === 1 ? "Aufgabe" : "Aufgaben"} fällig.` : "Keine Aufgaben fällig."}</div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
}
