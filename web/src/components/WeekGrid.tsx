import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { CalendarEvent, PlannerRules, StudyBlock } from "../lib/types";
import { act, put, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { useStore } from "../lib/store";
import { Link } from "../lib/router";
import { addDays, hm, shortDate, startOfDay, ymd } from "../lib/format";
import { Spinner } from "./ui";
import { WhySheet } from "./WhySheet";
import { BlockSheet } from "./BlockSheet";
import { IconBack, IconChevron } from "./Icons";
import { markBlock } from "../lib/blocks";

const HOUR_PX = 44;
const SNAP_MIN = 15;
const GUTTER = 30;
const DRAG_START_PX = 6;

function mondayOf(d: Date): Date {
  const x = startOfDay(d);
  return addDays(x, -((x.getDay() + 6) % 7));
}

const minutesOfDay = (d: Date) => d.getHours() * 60 + d.getMinutes();
const hourOf = (hhmm: string) => Number(hhmm.split(":")[0]);

interface Drag {
  id: number;
  pointerId: number;
  x0: number;
  y0: number;
  dayIdx: number;
  startMin: number;
  dur: number;
  dDays: number;
  dMin: number;
  active: boolean;
}

/**
 * Wochenplan: Lernblöcke als Raster Mo–So, Termine grau dahinter. Offene Blöcke lassen sich
 * mit Finger oder Maus verschieben (auch auf einen anderen Tag); sie bleiben dann beim Neuplanen liegen.
 */
export function WeekGrid() {
  const [offset, setOffset] = useState(0);
  const monday = addDays(mondayOf(new Date()), offset * 7);
  const from = ymd(monday);
  const to = ymd(addDays(monday, 6));
  const { data: blocks, setData: setBlocks } = useApi<StudyBlock[]>(`/plan/blocks?from=${from}&to=${to}`);
  const { data: cal } = useApi<{ events: CalendarEvent[]; connected: boolean }>(`/calendar/events?from=${from}&to=${to}`);
  const { data: rulesData } = useApi<{ rules: PlannerRules }>("/plan/rules");
  const { subject, colorOf } = useStore();
  const gridRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [why, setWhy] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState<{ block: StudyBlock | null; start: Date | null } | null>(null);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(monday, i)), [monday.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = (blocks ?? []).filter((b) => b.status !== "cancelled" && b.status !== "skipped");
  const events = (cal?.events ?? []).filter((e) => !e.allDay);

  // Sichtbarer Bereich: Lernzeiten aus den Regeln, erweitert um frühere oder spätere Einträge
  const [h0, h1] = useMemo(() => {
    let a = Math.min(8, rulesData ? hourOf(rulesData.rules.dayStart) : 8);
    let b = Math.max(21, rulesData ? Math.ceil(minutesOfDayStr(rulesData.rules.dayEnd) / 60) : 21);
    for (const x of [...visible.map((v) => [v.start_at, v.end_at]), ...events.map((e) => [e.start, e.end])]) {
      const s = new Date(x[0]);
      const e = new Date(x[1]);
      a = Math.min(a, s.getHours());
      b = Math.max(b, e.getHours() + (e.getMinutes() > 0 ? 1 : 0) || 24);
    }
    return [Math.max(0, a), Math.min(24, b)];
  }, [visible, events, rulesData]);

  const colWidth = () => ((gridRef.current?.clientWidth ?? 350) - GUTTER) / 7;
  const top = (min: number) => ((min - h0 * 60) / 60) * HOUR_PX;
  const dayIdxOf = (d: Date) => Math.round((startOfDay(d).getTime() - monday.getTime()) / 86_400_000);
  const now = new Date();

  const onDown = (e: ReactPointerEvent, b: StudyBlock) => {
    const s = new Date(b.start_at);
    const movable = b.status === "planned" && s > now;
    setSelected(b.id);
    if (!movable) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({
      id: b.id,
      pointerId: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      dayIdx: dayIdxOf(s),
      startMin: minutesOfDay(s),
      dur: (new Date(b.end_at).getTime() - s.getTime()) / 60_000,
      dDays: 0,
      dMin: 0,
      active: false,
    });
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.x0;
    const dy = e.clientY - drag.y0;
    const active = drag.active || Math.hypot(dx, dy) > DRAG_START_PX;
    if (!active) return;
    const dDays = Math.max(-drag.dayIdx, Math.min(6 - drag.dayIdx, Math.round(dx / colWidth())));
    let dMin = Math.round(((dy / HOUR_PX) * 60) / SNAP_MIN) * SNAP_MIN;
    dMin = Math.max(h0 * 60 - drag.startMin, Math.min(h1 * 60 - drag.dur - drag.startMin, dMin));
    if (dDays !== drag.dDays || dMin !== drag.dMin || active !== drag.active) setDrag({ ...drag, dDays, dMin, active });
  };
  const onUp = async (e: ReactPointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    setDrag(null);
    if (!d.active || (d.dDays === 0 && d.dMin === 0)) return;
    const start = addDays(monday, d.dayIdx + d.dDays);
    start.setHours(0, d.startMin + d.dMin, 0, 0);
    const end = new Date(start.getTime() + d.dur * 60_000);
    if (start <= new Date()) {
      toast("Das liegt schon in der Vergangenheit.");
      return;
    }
    // gleich anzeigen, der Server bestätigt
    const before = blocks;
    setBlocks((blocks ?? []).map((b) => (b.id === d.id ? { ...b, start_at: start.toISOString(), end_at: end.toISOString(), pinned: 1 } : b)));
    setSaving(true);
    const r = await act(() => put<{ block: StudyBlock; conflicts: string[] }>(`/plan/blocks/${d.id}/move`, { start: start.toISOString() }));
    setSaving(false);
    if (!r || !("block" in r)) {
      setBlocks(before);
      return;
    }
    const when = `${shortDate(start)}, ${hm(start)}`;
    toast(
      r.conflicts.length
        ? `Auf ${when} verschoben. Achtung, da ist auch „${r.conflicts[0]}“.`
        : `Auf ${when} verschoben. Bleibt beim Neuplanen dort.`,
    );
  };

  // Auf eine freie Stelle tippen: Lernblock dort anlegen (auf Blöcke tippen wählt sie nur aus)
  const onGridClick = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest('[role="button"]') || !gridRef.current) return;
    const rect = gridRef.current.getBoundingClientRect();
    const x = e.clientX - rect.left - GUTTER;
    if (x < 0) return;
    const di = Math.min(6, Math.floor(x / colWidth()));
    const min = h0 * 60 + Math.floor((((e.clientY - rect.top) / HOUR_PX) * 60) / 30) * 30;
    const s = addDays(monday, di);
    s.setHours(0, min, 0, 0);
    if (s <= new Date()) {
      toast("Das liegt schon in der Vergangenheit.");
      return;
    }
    setSheet({ block: null, start: s });
  };

  const sel = visible.find((b) => b.id === selected);
  const hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i);
  const todayIdx = dayIdxOf(now);

  return (
    <div className="card flat" style={{ padding: "10px 8px 12px" }}>
      <div className="hstack between" style={{ flexWrap: "nowrap", padding: "0 4px 8px" }}>
        <button className="icon-btn" aria-label="Woche davor" onClick={() => setOffset(offset - 1)} disabled={offset <= 0}>
          <IconBack />
        </button>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontWeight: 600 }}>{offset === 0 ? "Diese Woche" : offset === 1 ? "Nächste Woche" : `In ${offset} Wochen`}</div>
          <div className="tiny muted">
            {shortDate(monday)} bis {shortDate(addDays(monday, 6))}
            {saving ? " · speichere…" : ""}
          </div>
        </div>
        <button className="icon-btn" aria-label="Nächste Woche" onClick={() => setOffset(offset + 1)}>
          <IconChevron />
        </button>
      </div>

      {/* Kopfzeile mit Wochentagen */}
      <div style={{ display: "grid", gridTemplateColumns: `${GUTTER}px repeat(7, 1fr)`, fontSize: 11, textAlign: "center" }} className="muted">
        <span />
        {days.map((d, i) => (
          <span key={i} style={{ fontWeight: i === todayIdx ? 700 : 500, color: i === todayIdx ? "var(--text)" : undefined, paddingBottom: 4 }}>
            {shortDate(d).split(" ")[0]}
            <br />
            {d.getDate()}.
          </span>
        ))}
      </div>

      {!blocks ? (
        <Spinner />
      ) : (
        <div
          ref={gridRef}
          style={{ position: "relative", height: (h1 - h0) * HOUR_PX, userSelect: "none" }}
          onPointerMove={onMove}
          onPointerUp={(e) => void onUp(e)}
          onPointerCancel={() => setDrag(null)}
          onClick={onGridClick}
        >
          {hours.map((h) => (
            <div key={h} style={{ position: "absolute", left: 0, right: 0, top: (h - h0) * HOUR_PX, borderTop: "1px solid var(--line)", height: HOUR_PX }}>
              <span className="tiny muted" style={{ position: "absolute", left: 0, top: -7, width: GUTTER - 4, textAlign: "right", background: "var(--card)", fontSize: 10 }}>
                {h}
              </span>
            </div>
          ))}
          {days.map((_, i) => (
            <div
              key={i}
              style={{
                position: "absolute",
                top: 0,
                bottom: 0,
                left: `calc(${GUTTER}px + (100% - ${GUTTER}px) * ${i} / 7)`,
                width: `calc((100% - ${GUTTER}px) / 7)`,
                borderLeft: "1px solid var(--line)",
                background: i === todayIdx ? "color-mix(in oklab, var(--text) 4%, transparent)" : undefined,
              }}
            />
          ))}
          {/* Jetzt-Linie */}
          {todayIdx >= 0 && todayIdx < 7 && minutesOfDay(now) >= h0 * 60 && minutesOfDay(now) <= h1 * 60 && (
            <div
              style={{
                position: "absolute",
                top: top(minutesOfDay(now)),
                left: `calc(${GUTTER}px + (100% - ${GUTTER}px) * ${todayIdx} / 7)`,
                width: `calc((100% - ${GUTTER}px) / 7)`,
                borderTop: "2px solid var(--bad)",
                zIndex: 3,
              }}
            />
          )}
          {events.map((ev) => {
            const s = new Date(ev.start);
            const e = new Date(ev.end);
            const di = dayIdxOf(s);
            if (di < 0 || di > 6) return null;
            const endMin = ymd(e) === ymd(s) ? minutesOfDay(e) : 24 * 60;
            return (
              <div
                key={`${ev.id}-${ev.start}`}
                title={`${ev.title} ${hm(s)}–${hm(e)}`}
                style={{
                  position: "absolute",
                  top: top(minutesOfDay(s)),
                  height: Math.max(10, top(endMin) - top(minutesOfDay(s))),
                  left: `calc(${GUTTER}px + (100% - ${GUTTER}px) * ${di} / 7 + 1px)`,
                  width: `calc((100% - ${GUTTER}px) / 7 - 3px)`,
                  background: "var(--card2)",
                  borderRadius: 4,
                  fontSize: 9.5,
                  lineHeight: 1.15,
                  padding: "1px 2px",
                  overflow: "hidden",
                  color: "var(--text2)",
                  pointerEvents: "none",
                }}
              >
                {ev.title}
              </div>
            );
          })}
          {visible.map((b) => {
            const s = new Date(b.start_at);
            const e = new Date(b.end_at);
            let di = dayIdxOf(s);
            let sm = minutesOfDay(s);
            const dur = (e.getTime() - s.getTime()) / 60_000;
            const dragging = drag?.id === b.id && drag.active;
            if (dragging) {
              di += drag.dDays;
              sm += drag.dMin;
            }
            if (di < 0 || di > 6) return null;
            const subj = subject(b.subject_id);
            const color = colorOf(b.subject_id);
            const past = b.status !== "planned" || s <= now;
            const pinned = Boolean(b.pinned);
            const shownStart = new Date(addDays(monday, di).getTime() + sm * 60_000);
            return (
              <div
                key={b.id}
                role="button"
                aria-label={`${b.title}, ${shortDate(s)} ${hm(s)}${past ? "" : ", verschiebbar"}`}
                onPointerDown={(ev) => onDown(ev, b)}
                style={{
                  position: "absolute",
                  top: top(sm) + 1,
                  height: Math.max(14, (dur / 60) * HOUR_PX - 2),
                  left: `calc(${GUTTER}px + (100% - ${GUTTER}px) * ${di} / 7 + 2px)`,
                  width: `calc((100% - ${GUTTER}px) / 7 - 4px)`,
                  background: `color-mix(in oklab, ${color} ${past ? 35 : 85}%, var(--card))`,
                  color: past ? "var(--text2)" : textOn(color),
                  borderRadius: 6,
                  padding: "2px 3px",
                  fontSize: 10.5,
                  fontWeight: 600,
                  lineHeight: 1.15,
                  overflow: "hidden",
                  cursor: past ? "default" : dragging ? "grabbing" : "grab",
                  touchAction: past ? "auto" : "none",
                  zIndex: dragging ? 5 : 2,
                  boxShadow: dragging ? "0 6px 18px rgba(0,0,0,.35)" : selected === b.id ? "0 0 0 2px var(--text)" : undefined,
                  outline: pinned ? "1.5px dashed rgba(255,255,255,.8)" : undefined,
                  outlineOffset: -3,
                  textDecoration: b.status === "missed" ? "line-through" : undefined,
                }}
              >
                {subj?.code ?? ""}
                {dur >= 60 && <div style={{ fontWeight: 400, opacity: 0.9 }}>{hm(shownStart)}</div>}
              </div>
            );
          })}
        </div>
      )}

      <WhySheet blockId={why} onClose={() => setWhy(null)} />
      <BlockSheet open={sheet !== null} onClose={() => setSheet(null)} block={sheet?.block} start={sheet?.start} />
      <div className="small" style={{ padding: "10px 6px 0", minHeight: 40 }}>
        {sel ? (
          <div className="hstack between" style={{ flexWrap: "nowrap", gap: 8 }}>
            <div className="grow" style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 600 }}>{sel.title}</div>
              <div className="tiny muted">
                {shortDate(sel.start_at)}, {hm(sel.start_at)}–{hm(sel.end_at)}
                {sel.pinned ? " · von dir festgelegt, bleibt beim Neuplanen" : ""}
                {sel.status === "partial" ? ` · teilweise${sel.done_minutes ? ` (${sel.done_minutes} min)` : ""}, Rest kommt in den Plan` : ""}
              </div>
            </div>
            {sel.status === "planned" && sel.kind === "learn" && new Date(sel.start_at) > now && (
              <button className="btn ghost small" onClick={() => setSheet({ block: sel, start: null })}>
                Ändern
              </button>
            )}
            {sel.kind === "sheet" && sel.sheet_id && (
              <Link className="btn ghost small" to={`/blaetter?blatt=${sel.sheet_id}`}>
                Blatt
              </Link>
            )}
            <button className="btn ghost small" onClick={() => setWhy(sel.id)}>
              Warum?
            </button>
            {sel.status === "partial" && (
              <button className="btn ghost small" onClick={() => void markBlock(sel.id, "done", "Als fertig abgehakt, der Rest fällt weg")}>
                Doch fertig
              </button>
            )}
            {sel.pinned ? (
              <button
                className="btn ghost small"
                onClick={() => void act(() => put(`/plan/blocks/${sel.id}/pin`, { pinned: false }), "Freigegeben, Orbit darf ihn beim Neuplanen wieder verschieben")}
              >
                Freigeben
              </button>
            ) : null}
          </div>
        ) : (
          <span className="tiny muted">
            Freie Stelle antippen, um einen Lernblock anzulegen. Block antippen für Details und „Warum?“, mit dem Finger auf eine andere Zeit oder einen anderen Tag ziehen. Graue Flächen sind Termine aus dem Kalender.
          </span>
        )}
      </div>
    </div>
  );
}

function minutesOfDayStr(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + (m || 0);
}

/** Gut lesbare Schrift auf der Fachfarbe (dunkel auf Gelb und Türkis, sonst weiß) */
function textOn(hex: string): string {
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return "#fff";
  const lin = (v: string) => {
    const c = parseInt(v, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin(m[1]) + 0.7152 * lin(m[2]) + 0.0722 * lin(m[3]);
  // Kontrast gegen Weiß und gegen fast Schwarz vergleichen
  return (1.05) / (l + 0.05) >= (l + 0.05) / 0.06 ? "#fff" : "#111";
}
