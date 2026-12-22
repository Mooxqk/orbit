import { useEffect, useState } from "react";
import type { ExamReport, PlanDiff, PlanResult, StudyBlock } from "../lib/types";
import { act, api, post, toast, toastError } from "../lib/api";
import { BusyButton } from "../components/Busy";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { Link, navigate, useLocation } from "../lib/router";
import { addDays, dur, hours, longDate, parseYmd, shortDate, startOfDay, ymd } from "../lib/format";
import { BlockList } from "../components/BlockList";
import { BarRows, Legend, StackedColumns, TableView } from "../components/Charts";
import { Empty, PageHead, Seg, Spinner } from "../components/ui";
import { WeekGrid } from "../components/WeekGrid";
import { IconPlus, IconRefresh, IconSliders, IconX } from "../components/Icons";
import { BlockSheet } from "../components/BlockSheet";
import { DayOffSheet, dayName, setDayOff, setDaysOff } from "../components/DayOff";
import { RescueCard } from "../components/Rescue";

interface Status {
  report: { exams: ExamReport[]; unplaced: PlanResult["unplaced"]; at: string; calendarError?: string } | null;
  lastApplied: { at: string; blocks: number } | null;
  lastSync: { at: string } | null;
}

/** Wochenplan und Planung. `embedded`: als Reiter „Woche“ in Lernen, ohne eigenen Seitenkopf. */
export function Plan({ embedded = false }: { embedded?: boolean }) {
  const { data: status } = useApi<Status>("/plan/status");
  const from = ymd(startOfDay(new Date()));
  const to = ymd(addDays(new Date(), 13));
  const { data: blocks } = useApi<StudyBlock[]>(`/plan/blocks?from=${from}&to=${to}`);
  const [preview, setPreview] = useState<PlanResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "apply" | "sync" | null>(null);
  const [newBlock, setNewBlock] = useState(false);
  const [dayOff, setDayOffAsk] = useState<{ day: string; blocks: number } | null>(null);
  const [view, setView] = useState<"woche" | "liste">(() => (localStorage.getItem("orbit.planView") === "liste" ? "liste" : "woche"));

  const runPreview = async () => {
    setBusy("preview");
    try {
      setPreview(await api<PlanResult>("/plan/preview"));
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(null);
    }
  };
  const apply = async () => {
    setBusy("apply");
    const r = await act(() => post<{ created: number; removed: number; synced: boolean; syncError?: string }>("/plan/apply"));
    setBusy(null);
    if (r) {
      setPreview(null);
      toast(
        r.synced
          ? `${r.created} Lernblöcke geplant und in Google Calendar eingetragen`
          : !r.syncError || /nicht verbunden/i.test(r.syncError)
            ? `${r.created} Lernblöcke geplant. Sobald Google Calendar verbunden ist, stehen sie auch dort.`
            : `${r.created} Lernblöcke geplant. Kalender-Abgleich ging nicht (${r.syncError}), Orbit versucht es später wieder.`,
      );
    }
  };

  // Von „Erste Schritte“: gleich die Vorschau rechnen, damit man nur noch übernehmen muss
  const { query } = useLocation();
  const autoPreview = query.get("vorschau") === "1";
  useEffect(() => {
    if (!autoPreview) return;
    navigate("/lernen/plan", { replace: true });
    void runPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPreview]);

  const report = preview ? { exams: preview.exams, unplaced: preview.unplaced, calendarError: preview.calendarError } : status?.report;
  const showRescue = Boolean(!preview && status?.lastApplied && status.report?.exams.some((e) => e.status === "rueckstand"));

  const stand = status?.lastApplied ? `Zuletzt verteilt: ${shortDate(status.lastApplied.at)} ${new Date(status.lastApplied.at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}` : "Noch kein Plan erstellt";

  return (
    <>
      {!embedded && (
        <PageHead title="Lernplan" sub={stand} backTo="/lernen">
          <Link to="/mehr/lernregeln" className="icon-btn" aria-label="Lernregeln">
            <IconSliders />
          </Link>
        </PageHead>
      )}

      {/* Am Handy zuerst die Woche (das braucht man am häufigsten), am Desktop steht der Stand links daneben */}
      <div className={`grid grid-2 plan-layout${status?.lastApplied ? "" : " plan-empty"}`} style={{ alignItems: "start" }}>
        <div className="plan-main">
          <div className="card-title" style={{ marginTop: 4 }}>
            <Seg
              value={view}
              options={[
                { value: "woche", label: "Kalender" },
                { value: "liste", label: "Liste" },
              ]}
              onChange={(v) => {
                setView(v);
                localStorage.setItem("orbit.planView", v);
              }}
            />
            <button className="btn small" onClick={() => setNewBlock(true)}>
              <IconPlus /> Lernblock
            </button>
            <BusyButton
              className="btn ghost small"
              disabled={busy !== null}
              busy={busy === "sync"}
              op="POST /plan/sync"
              onClick={async () => {
                setBusy("sync");
                const r = await act(() => post<{ ok: boolean; error?: string; created: number }>("/plan/sync"));
                setBusy(null);
                if (r) toast(r.ok ? `Kalender abgeglichen (${r.created} neu)` : r.error ?? "Fehler");
              }}
            >
              <IconRefresh /> Kalender abgleichen
            </BusyButton>
            {embedded && (
              <Link to="/mehr/lernregeln" className="icon-btn" aria-label="Lernregeln">
                <IconSliders />
              </Link>
            )}
          </div>
          {view === "woche" ? (
            <WeekGrid />
          ) : blocks ? (
            <BlockList blocks={blocks} onDayOff={(day, n) => setDayOffAsk({ day, blocks: n })} />
          ) : (
            <Spinner />
          )}
          <BlockSheet open={newBlock} onClose={() => setNewBlock(false)} />
          <DayOffSheet date={dayOff?.day ?? null} blocks={dayOff?.blocks ?? 0} onClose={() => setDayOffAsk(null)} />
        </div>
        <div className="grid plan-side">
          <div className="card">
            <div className="card-title">{preview ? "Vorschau" : "Stand pro Klausur"}</div>
            {embedded && !preview && <div className="tiny muted" style={{ marginTop: -6, marginBottom: 8 }}>{stand}</div>}
            {!report ? (
              <Empty>Erstelle eine Vorschau. Orbit verteilt deine offenen Themen auf freie Zeiten vor den Klausuren und lässt Termine aus Google Calendar frei.</Empty>
            ) : (
              <ReportView exams={report.exams} unplaced={report.unplaced} calendarError={report.calendarError} rescueBelow={showRescue} />
            )}
            <div className="hstack mt">
              {preview ? (
                <>
                  <BusyButton className="btn primary" disabled={busy !== null} busy={busy === "apply"} busyText="Plane …" onClick={() => void apply()}>
                    Übernehmen
                  </BusyButton>
                  <button className="btn ghost" disabled={busy !== null} onClick={() => setPreview(null)}>
                    Verwerfen
                  </button>
                </>
              ) : (
                <BusyButton className="btn primary" disabled={busy !== null} busy={busy === "preview"} busyText="Rechne …" onClick={() => void runPreview()}>
                  {status?.lastApplied ? "Neu planen" : "Plan berechnen"}
                </BusyButton>
              )}
            </div>
            <div className="tiny muted mt">Erledigte, laufende und von dir verschobene Blöcke bleiben. Nur zukünftige, noch offene Blöcke werden neu verteilt und im Kalender „Orbit Lernen“ aktualisiert.</div>
          </div>
          {preview?.diff && preview.hasPlan && <DiffCard diff={preview.diff} />}
          {showRescue && <RescueCard />}
          {preview && preview.blocks.length > 0 && <PreviewChart preview={preview} />}
          <DaysOffCard onAsk={(day) => setDayOffAsk({ day, blocks: (blocks ?? []).filter((b) => b.status === "planned" && ymd(new Date(b.start_at)) === day).length })} />
        </div>
      </div>
    </>
  );
}

/** Alle Tage von bis einschließlich (JJJJ-MM-TT). */
function rangeDays(from: string, to: string): string[] {
  const out: string[] = [];
  const d = parseYmd(from);
  const end = parseYmd(to);
  while (d <= end && out.length <= 121) {
    out.push(ymd(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/** Freigenommene Tage: sehen, zurückgeben, weitere eintragen (auch über die 14 Tage hinaus). */
function DaysOffCard({ onAsk }: { onAsk: (day: string) => void }) {
  const { data } = useApi<{ daysOff: string[]; reasons?: Record<string, string>; extraDays?: string[] }>("/plan/days-off");
  const [date, setDate] = useState("");
  const [until, setUntil] = useState("");
  const [reason, setReason] = useState("");
  const today = ymd(new Date());
  const range = Boolean(date && until && until > date);
  const days = range ? rangeDays(date, until) : date ? [date] : [];
  const list = data?.daysOff ?? [];
  const reasons = data?.reasons ?? {};
  const extra = data?.extraDays ?? [];
  return (
    <div className="card">
      <div className="card-title">Freie Tage</div>
      <div className="small muted">Krank, Familie, Umzug: An freien Tagen plant Orbit nichts und verteilt den Stoff auf die übrigen Tage.</div>
      {list.length > 0 && (
        <div className="hstack mt">
          {list.map((d) => (
            <span key={d} className="chip" style={{ paddingRight: 4 }} title={reasons[d]}>
              {dayName(d)}
              {reasons[d] ? ` · ${reasons[d].split(":")[0]}` : ""}
              <button
                aria-label={`${dayName(d)} wieder einplanen`}
                style={{ background: "none", border: "none", padding: 0, display: "flex", cursor: "pointer", color: "inherit" }}
                onClick={() => void setDayOff(d, false)}
              >
                <IconX width={14} height={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      {extra.length > 0 && (
        <>
          <div className="small muted mt">Zusätzliche Lerntage (sonst frei):</div>
          <div className="hstack" style={{ marginTop: 6 }}>
            {extra.map((d) => (
              <span key={d} className="chip" style={{ paddingRight: 4 }}>
                {dayName(d)}
                <button
                  aria-label={`${dayName(d)} wieder freigeben`}
                  style={{ background: "none", border: "none", padding: 0, display: "flex", cursor: "pointer", color: "inherit" }}
                  onClick={() => void act(() => post("/plan/extra-days", { dates: [d], on: false }), `${dayName(d)} ist wieder frei. Der Plan ist angepasst.`)}
                >
                  <IconX width={14} height={14} />
                </button>
              </span>
            ))}
          </div>
        </>
      )}
      <div className="hstack mt" style={{ flexWrap: "nowrap" }}>
        <input type="date" aria-label="Von" value={date} min={today} onChange={(e) => { setDate(e.target.value); if (until && until < e.target.value) setUntil(""); }} style={{ flex: 1, minWidth: 0 }} />
        <input type="date" aria-label="Bis (optional, für Urlaub)" value={until} min={date || today} onChange={(e) => setUntil(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
      </div>
      <div className="small muted" style={{ marginTop: 4 }}>Ein Tag: nur „Von“. Mehrere Tage am Stück (Urlaub): „Von“ und „Bis“.</div>
      {range && <input className="mt" placeholder="Grund, z. B. Urlaub" aria-label="Grund" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={60} />}
      <div className="hstack mt">
        <button
          className="btn"
          disabled={!date || date < today || (!range && list.includes(date)) || days.length > 120}
          onClick={async () => {
            if (!range) {
              onAsk(date);
              setDate("");
              return;
            }
            const r = await setDaysOff(days, true, reason.trim() || "Urlaub");
            if (r) {
              setDate("");
              setUntil("");
              setReason("");
            }
          }}
        >
          {range ? `${days.length} Tage freinehmen` : "Freinehmen"}
        </button>
      </div>
    </div>
  );
}

const STATUS_WORD = { ok: "Im Plan", knapp: "Knapp", rueckstand: "Rückstand" } as const;
const STATUS_CLASS = { ok: "status-ok", knapp: "status-warn", rueckstand: "status-bad" } as const;

function ReportView({ exams, unplaced, calendarError, rescueBelow }: { exams: ExamReport[]; unplaced: PlanResult["unplaced"]; calendarError?: string; rescueBelow?: boolean }) {
  const { subjects, colorOf } = useStore();
  if (exams.length === 0) return <Empty>Keine anstehenden Klausuren.</Empty>;
  return (
    <div className="stack" style={{ gap: 12 }}>
      {calendarError && <div className="warn-box small">{calendarError}</div>}
      <BarRows
        rows={exams.map((e) => ({
          key: String(e.examId),
          label: (
            <>
              <span className="dot" style={{ background: colorOf(e.subjectId) }} />
              {e.label}
            </>
          ),
          value: e.plannedMinutes,
          valueText: hours(e.plannedMinutes),
          color: colorOf(e.subjectId),
          marker: e.neededMinutes,
          markerLabel: `Bedarf ${hours(e.neededMinutes)}`,
          meta: (
            <span title={`davon ${hours(e.prepMinutes)} Klausurvorbereitung`}>
              <span className={STATUS_CLASS[e.status]}>{STATUS_WORD[e.status]}</span> · Bedarf {hours(e.neededMinutes)} · Stoff durch bis {shortDate(e.learnDeadline)}
            </span>
          ),
        }))}
      />
      <div className="legend">
        <span>
          <i className="key-box" style={{ background: "var(--text2)" }} /> eingeplant
        </span>
        <span>
          <i style={{ width: 0, height: 12, borderLeft: "1.5px dashed var(--text2)" }} /> Bedarf
        </span>
      </div>
      {unplaced.length > 0 && (
        <div className="warn-box small">
          <b>Passt nicht mehr rein ({hours(unplaced.reduce((s, u) => s + u.minutes, 0))}):</b>{" "}
          {unplaced
            .slice(0, 6)
            .map((u) => `${subjects.find((s) => s.id === u.subjectId)?.code ?? "?"}: ${u.title}`)
            .join(", ")}
          {unplaced.length > 6 ? " …" : ""}.{" "}
          {rescueBelow ? (
            "Was helfen würde, steht unter dieser Karte."
          ) : (
            <>
              Mehr Lernzeit pro Tag erlauben, einen freien Tag zurückgeben oder Themen kürzen.{" "}
              <Link to="/mehr/lernregeln" style={{ textDecoration: "underline" }}>
                Lernregeln öffnen
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function PreviewChart({ preview }: { preview: PlanResult }) {
  const { subjects } = useStore();
  const used = subjects.filter((s) => preview.blocks.some((b) => b.subjectId === s.id));
  const byDay = new Map<string, Record<string, number>>();
  for (const b of preview.blocks) {
    const k = ymd(new Date(b.start));
    const rec = byDay.get(k) ?? {};
    const code = subjects.find((s) => s.id === b.subjectId)?.code ?? "?";
    rec[code] = (rec[code] ?? 0) + (new Date(b.end).getTime() - new Date(b.start).getTime()) / 60000;
    byDay.set(k, rec);
  }
  // nach Wochen bündeln, damit der Zeitraum bis Ende März lesbar bleibt
  const weeks = new Map<string, { label: string; values: Record<string, number> }>();
  for (const [day, rec] of [...byDay.entries()].sort()) {
    const d = parseYmd(day);
    const monday = addDays(d, -((d.getDay() + 6) % 7));
    const k = ymd(monday);
    const w = weeks.get(k) ?? { label: `${monday.getDate()}.${monday.getMonth() + 1}.`, values: {} };
    for (const [c, m] of Object.entries(rec)) w.values[c] = (w.values[c] ?? 0) + m;
    weeks.set(k, w);
  }
  const series = used.map((s) => ({ key: s.code, label: s.code, color: s.color }));
  const data = [...weeks.entries()].map(([k, w]) => ({ key: k, label: w.label, tipLabel: `Woche ab ${longDate(k)}`, values: w.values }));
  return (
    <div className="card">
      <div className="card-title">Geplante Lernzeit pro Woche</div>
      <StackedColumns data={data} series={series} />
      <Legend series={series} />
      <TableView head={["Woche ab", ...series.map((s) => s.label), "Summe"]} rows={data.map((d) => [d.label, ...series.map((s) => dur(d.values[s.key] ?? 0)), dur(Object.values(d.values).reduce((a, b) => a + b, 0))])} />
      <div className="tiny muted mt">
        {preview.blocks.length} Blöcke: {preview.blocks.filter((b) => b.kind === "learn").length} für neuen Stoff, der Rest Wiederholungen und Altklausuren. In deinen Lernzeiten wären bis zur letzten Klausur {hours(preview.capacityMinutes, 0)} frei.
      </div>
    </div>
  );
}

const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const whenOf = (start: string, end: string) => `${shortDate(start)} ${timeOf(start)}–${timeOf(end)}`;

/** Was „Übernehmen“ am bestehenden Plan ändert, bevor man es tut. */
function DiffCard({ diff }: { diff: PlanDiff }) {
  const { colorOf } = useStore();
  const [all, setAll] = useState(false);
  const total = diff.added.length + diff.removed.length + diff.moved.length;
  type Row = { key: string; at: string; subjectId: number; text: string; what: "neu" | "weg" | "verschoben" };
  const rows: Row[] = [
    ...diff.added.map((b, i) => ({ key: `a${i}`, at: b.start, subjectId: b.subjectId, text: `${b.title} · ${whenOf(b.start, b.end)}`, what: "neu" as const })),
    ...diff.removed.map((b, i) => ({ key: `r${i}`, at: b.start, subjectId: b.subjectId, text: `${b.title} · ${whenOf(b.start, b.end)}`, what: "weg" as const })),
    ...diff.moved.map((m, i) => ({ key: `m${i}`, at: m.to.start, subjectId: m.subjectId, text: `${m.title} · ${whenOf(m.from.start, m.from.end)} → ${whenOf(m.to.start, m.to.end)}`, what: "verschoben" as const })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const shown = all ? rows : rows.slice(0, 12);
  const label = { neu: "Neu", weg: "Entfällt", verschoben: "Verschoben" } as const;
  return (
    <div className="card">
      <div className="card-title">Was sich ändert</div>
      {total === 0 ? (
        <div className="small muted">Keine Änderungen. Der neue Plan ist derselbe wie der alte.</div>
      ) : (
        <>
          <div className="small">
            {diff.added.length} neu · {diff.removed.length} entfallen · {diff.moved.length} verschoben · {diff.kept} bleiben, wie sie sind
          </div>
          <ul className="stack" style={{ gap: 6, listStyle: "none", padding: 0, margin: "10px 0 0" }}>
            {shown.map((r) => (
              <li key={r.key} className="hstack" style={{ flexWrap: "nowrap", alignItems: "baseline", gap: 8 }}>
                <span aria-hidden style={{ width: 8, height: 8, borderRadius: 4, background: colorOf(r.subjectId), flex: "none" }} />
                <span className="tiny muted" style={{ width: 74, flex: "none" }}>{label[r.what]}</span>
                <span className="small" style={{ minWidth: 0 }}>{r.text}</span>
              </li>
            ))}
          </ul>
          {rows.length > shown.length && (
            <button className="btn ghost small mt" onClick={() => setAll(true)}>
              Alle {rows.length} Änderungen zeigen
            </button>
          )}
        </>
      )}
    </div>
  );
}
