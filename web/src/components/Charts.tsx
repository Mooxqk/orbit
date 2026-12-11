import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { themed, heatColor } from "../lib/palette";
import { dur } from "../lib/format";

// ---------- Hilfen ----------

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver((entries) => setW(entries[0].contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Saubere Achsenwerte in Minuten (Stundenraster). */
function minuteTicks(max: number): { top: number; ticks: number[] } {
  const steps = [15, 30, 60, 120, 180, 240, 300, 600, 1200, 1800, 3000, 6000];
  const step = steps.find((s) => max / s <= 4) ?? 12000;
  const top = Math.max(step, Math.ceil(max / step) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= top + 0.001; v += step) ticks.push(v);
  return { top, ticks };
}

function numberTicks(min: number, max: number, count = 4) {
  const span = Math.max(1, max - min);
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 1000; v += step) ticks.push(Math.round(v * 100) / 100);
  return { lo, hi, ticks };
}

const axisMin = (m: number) => (m === 0 ? "0" : m % 60 === 0 ? `${m / 60} h` : `${m} min`);

/** Säule/Balken mit 4px runder Oberkante, unten eckig. */
function colPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h} V${y + rr} Q${x},${y} ${x + rr},${y} H${x + w - rr} Q${x + w},${y} ${x + w},${y + rr} V${y + h} Z`;
}

interface TipState {
  x: number;
  y: number;
  content: ReactNode;
}

function Tip({ tip, width }: { tip: TipState | null; width: number }) {
  if (!tip) return null;
  const left = Math.min(Math.max(tip.x, 70), Math.max(70, width - 70));
  return (
    <div className="tip" style={{ left, top: tip.y }}>
      {tip.content}
    </div>
  );
}

export function TipRow({ color, value, label, line = true }: { color: string; value: string; label: string; line?: boolean }) {
  return (
    <div className="tip-row">
      <span className={line ? "key-line" : "key-box"} style={{ background: color }} />
      <b>{value}</b>
      <span className="muted">{label}</span>
    </div>
  );
}

export interface Series {
  key: string;
  label: string;
  color: string; // gespeicherte Farbe (wird für hell/dunkel umgerechnet)
}

export function Legend({ series, shape = "box" }: { series: Series[]; shape?: "box" | "line" }) {
  if (series.length < 2) return null;
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.key}>
          <i className={shape === "line" ? "key-line" : "key-box"} style={{ background: themed(s.color) }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/** Aufklappbare Tabellenansicht, damit kein Wert nur über Farbe oder Hover erreichbar ist. */
export function TableView({ head, rows }: { head: string[]; rows: (string | number)[][] }) {
  return (
    <details className="table-view">
      <summary>Als Tabelle</summary>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {head.map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

// ---------- Gestapelte Säulen (Minuten pro Tag/Woche nach Fach) ----------

export function StackedColumns({
  data,
  series,
  height = 200,
  capLabels,
}: {
  data: { key: string; label: string; tipLabel?: string; values: Record<string, number> }[];
  series: Series[];
  height?: number;
  capLabels?: boolean;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<TipState | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const totals = data.map((d) => series.reduce((s, x) => s + (d.values[x.key] ?? 0), 0));
  const { top, ticks } = minuteTicks(Math.max(30, ...totals));
  const padL = 40;
  const padB = 22;
  const padT = capLabels ? 18 : 8;
  const plotW = Math.max(10, width - padL - 4);
  const plotH = height - padB - padT;
  const band = plotW / Math.max(1, data.length);
  const barW = Math.max(3, Math.min(24, band * 0.62));
  const y = (m: number) => padT + plotH - (m / top) * plotH;
  const labelEvery = Math.ceil(data.length / Math.max(1, Math.floor(plotW / 34)));
  const show = capLabels ?? data.length <= 7;

  return (
    <div ref={ref} className="chart-wrap" onPointerLeave={() => (setTip(null), setHover(null))}>
      {width > 0 && (
        <svg className="chart" width={width} height={height} role="img" aria-label="Minuten pro Zeitraum nach Fach">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={width} y1={y(t)} y2={y(t)} className="grid" />
              <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="num">
                {axisMin(t)}
              </text>
            </g>
          ))}
          {data.map((d, i) => {
            const cx = padL + band * i + band / 2;
            const x = cx - barW / 2;
            let cursor = y(0);
            const parts = series.filter((s) => (d.values[s.key] ?? 0) > 0);
            const last = parts.length - 1;
            return (
              <g key={d.key} opacity={hover === null || hover === i ? 1 : 0.55}>
                {parts.map((s, j) => {
                  const h = (d.values[s.key] / top) * plotH;
                  const gap = j > 0 ? 2 : 0;
                  const segTop = cursor - h;
                  const el =
                    j === last ? (
                      <path key={s.key} d={colPath(x, segTop, barW, Math.max(0, h - gap))} fill={themed(s.color)} />
                    ) : (
                      <rect key={s.key} x={x} y={segTop} width={barW} height={Math.max(0, h - gap)} fill={themed(s.color)} />
                    );
                  cursor = segTop;
                  return el;
                })}
                {show && totals[i] > 0 && (
                  <text x={cx} y={y(totals[i]) - 5} textAnchor="middle" className="num cap">
                    {dur(totals[i])}
                  </text>
                )}
                {i % labelEvery === 0 && (
                  <text x={cx} y={height - 6} textAnchor="middle">
                    {d.label}
                  </text>
                )}
                <rect
                  x={padL + band * i}
                  y={padT}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${d.tipLabel ?? d.label}: ${dur(totals[i])}`}
                  onPointerEnter={() => setHover(i)}
                  onPointerDown={() => setHover(i)}
                  onPointerMove={() =>
                    setTip({
                      x: cx,
                      y: Math.max(0, y(totals[i]) - 8),
                      content: (
                        <>
                          <div className="tip-head">
                            {d.tipLabel ?? d.label} · <b>{dur(totals[i])}</b>
                          </div>
                          {series
                            .filter((s) => (d.values[s.key] ?? 0) > 0)
                            .map((s) => (
                              <TipRow key={s.key} color={themed(s.color)} value={dur(d.values[s.key])} label={s.label} />
                            ))}
                        </>
                      ),
                    })
                  }
                  onFocus={() => setHover(i)}
                />
              </g>
            );
          })}
          <line x1={padL} x2={width} y1={y(0)} y2={y(0)} className="axis" />
        </svg>
      )}
      <Tip tip={tip} width={width} />
    </div>
  );
}

// ---------- Liniendiagramm (eine Reihe) ----------

export function LineChart({
  points,
  height = 180,
  format,
  axis = "minutes",
  color = "var(--text)",
  area = true,
  dots = false,
  refLine,
}: {
  points: { label: string; tipLabel?: string; value: number }[];
  height?: number;
  format: (v: number) => string;
  axis?: "minutes" | "number" | "percent";
  color?: string;
  area?: boolean;
  /** Jeden Punkt markieren (bei wenigen Werten) */
  dots?: boolean;
  /** Gestrichelte Bezugslinie, z. B. Bestehensgrenze */
  refLine?: { value: number; label: string };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) return null;
  const vals = points.map((p) => p.value);
  const scale =
    axis === "percent"
      ? { lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100] }
      : axis === "minutes"
        ? (() => {
            const m = minuteTicks(Math.max(30, ...vals));
            return { lo: 0, hi: m.top, ticks: m.ticks };
          })()
        : numberTicks(Math.min(...vals), Math.max(...vals));
  const padL = 40;
  const padB = 22;
  const padT = 14;
  const padR = 34;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = height - padB - padT;
  const x = (i: number) => padL + (points.length === 1 ? plotW / 2 : (plotW * i) / (points.length - 1));
  const y = (v: number) => padT + plotH - ((v - scale.lo) / (scale.hi - scale.lo || 1)) * plotH;
  const d = points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.value)}`).join(" ");
  const areaD = `${d} L${x(points.length - 1)},${y(scale.lo)} L${x(0)},${y(scale.lo)} Z`;
  const labelEvery = Math.ceil(points.length / Math.max(1, Math.floor(plotW / 44)));
  const lastI = points.length - 1;
  const hi = hover ?? null;

  return (
    <div ref={ref} className="chart-wrap" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg
          className="chart"
          width={width}
          height={height}
          role="img"
          onPointerMove={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const px = e.clientX - r.left;
            const i = Math.round(((px - padL) / plotW) * (points.length - 1));
            setHover(Math.max(0, Math.min(lastI, i)));
          }}
          onPointerDown={(e) => {
            const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
            const i = Math.round(((e.clientX - r.left - padL) / plotW) * (points.length - 1));
            setHover(Math.max(0, Math.min(lastI, i)));
          }}
        >
          {scale.ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={width - padR} y1={y(t)} y2={y(t)} className="grid" />
              <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="num">
                {axis === "minutes" ? axisMin(t) : axis === "percent" ? `${t} %` : t.toLocaleString("de-DE")}
              </text>
            </g>
          ))}
          {refLine && (
            <g>
              <line x1={padL} x2={width - padR} y1={y(refLine.value)} y2={y(refLine.value)} stroke="var(--text3)" strokeDasharray="4 4" strokeWidth={1} />
              <title>{refLine.label}</title>
            </g>
          )}
          {area && <path d={areaD} fill={color} opacity={0.1} />}
          <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) =>
            i % labelEvery === 0 ? (
              <text key={i} x={x(i)} y={height - 6} textAnchor="middle">
                {p.label}
              </text>
            ) : null,
          )}
          {dots && points.map((p, i) => (i === lastI ? null : <circle key={`d${i}`} cx={x(i)} cy={y(p.value)} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />))}
          {hi !== null && <line x1={x(hi)} x2={x(hi)} y1={padT} y2={y(scale.lo)} className="crosshair" />}
          <circle cx={x(lastI)} cy={y(points[lastI].value)} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />
          <text x={x(lastI) + 7} y={y(points[lastI].value) + 4} className="num cap">
            {format(points[lastI].value)}
          </text>
          {hi !== null && hi !== lastI && <circle cx={x(hi)} cy={y(points[hi].value)} r={4} fill={color} stroke="var(--card)" strokeWidth={2} />}
        </svg>
      )}
      {hi !== null && (
        <Tip
          width={width}
          tip={{
            x: x(hi),
            y: Math.max(0, y(points[hi].value) - 10),
            content: (
              <div className="tip-head">
                {points[hi].tipLabel ?? points[hi].label} · <b>{format(points[hi].value)}</b>
              </div>
            ),
          }}
        />
      )}
    </div>
  );
}

// ---------- Säulen (eine Reihe, z. B. Regenwahrscheinlichkeit) ----------

export function Columns({
  points,
  height = 90,
  format,
  max,
  color = "var(--text2)",
  refLine,
}: {
  points: { label: string; value: number; tipLabel?: string }[];
  height?: number;
  format: (v: number) => string;
  max: number;
  color?: string;
  /** gestrichelte Linie, z. B. „nötig pro Woche“; Beschriftung steht im Tooltip */
  refLine?: { value: number; label: string };
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const padL = 40;
  const padR = 34;
  const padB = 20;
  const plotW = Math.max(10, width - padL - padR);
  const plotH = height - padB - 6;
  const step = points.length > 1 ? plotW / (points.length - 1) : plotW;
  const barW = Math.max(2, Math.min(24, step * 0.6));
  const labelEvery = Math.ceil(points.length / Math.max(1, Math.floor(plotW / 44)));
  return (
    <div ref={ref} className="chart-wrap" onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg className="chart" width={width} height={height} role="img">
          <line x1={padL} x2={width - padR} y1={6 + plotH} y2={6 + plotH} className="axis" />
          <text x={padL - 6} y={10} textAnchor="end" className="num">
            {format(max)}
          </text>
          {refLine && refLine.value > 0 && refLine.value <= max && (
            <line x1={padL} x2={width - padR} y1={6 + plotH - (refLine.value / max) * plotH} y2={6 + plotH - (refLine.value / max) * plotH} stroke="var(--text3)" strokeDasharray="4 4" strokeWidth={1}>
              <title>{`${refLine.label}: ${format(refLine.value)}`}</title>
            </line>
          )}
          {points.map((p, i) => {
            const cx = padL + (points.length === 1 ? plotW / 2 : step * i);
            const h = (Math.min(p.value, max) / max) * plotH;
            return (
              <g key={i}>
                <path d={colPath(cx - barW / 2, 6 + plotH - h, barW, h)} fill={color} opacity={hover === null || hover === i ? 1 : 0.5} />
                {i % labelEvery === 0 && (
                  <text x={cx} y={height - 5} textAnchor="middle">
                    {p.label}
                  </text>
                )}
                <rect x={cx - step / 2} y={0} width={step} height={plotH + 6} fill="transparent" onPointerEnter={() => setHover(i)} onPointerDown={() => setHover(i)} />
              </g>
            );
          })}
        </svg>
      )}
      {hover !== null && (
        <Tip
          width={width}
          tip={{
            x: padL + (points.length === 1 ? plotW / 2 : step * hover),
            y: 0,
            content: (
              <>
                <div className="tip-head">
                  {points[hover].tipLabel ?? points[hover].label} · <b>{format(points[hover].value)}</b>
                </div>
                {refLine && refLine.value > 0 && (
                  <div className="small muted">
                    {refLine.label}: {format(refLine.value)}
                  </div>
                )}
              </>
            ),
          }}
        />
      )}
    </div>
  );
}

// ---------- Balkenzeilen (HTML) ----------

export function BarRows({
  rows,
  max,
  labelWidth = 92,
}: {
  rows: { key: string; label: ReactNode; value: number; valueText: string; color: string; meta?: ReactNode; marker?: number; markerLabel?: string }[];
  max?: number;
  labelWidth?: number;
}) {
  const m = max ?? Math.max(1, ...rows.map((r) => Math.max(r.value, r.marker ?? 0)));
  return (
    <div className="bar-rows">
      {rows.map((r) => (
        <div
          key={r.key}
          className="bar-row"
          style={{ gridTemplateColumns: `${labelWidth}px minmax(0, 1fr) auto` }}
          title={`${typeof r.label === "string" ? r.label : ""} ${r.valueText}${r.markerLabel ? ` · ${r.markerLabel}` : ""}`}
        >
          <div className="bar-label">{r.label}</div>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${Math.max(r.value > 0 ? 1.5 : 0, (r.value / m) * 100)}%`, background: r.color }} />
            {r.marker !== undefined && r.marker > 0 && <div className="bar-marker" style={{ left: `${(r.marker / m) * 100}%` }} aria-label={r.markerLabel} />}
          </div>
          <div className="bar-value num">{r.valueText}</div>
          {r.meta && <div className="bar-meta">{r.meta}</div>}
        </div>
      ))}
    </div>
  );
}

// ---------- Heatmap Wochentag × Stunde ----------

const HEAT_DAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export function Heatmap({ data }: { data: number[][] }) {
  const max = Math.max(1, ...data.flat());
  // nur Stunden 6–23 zeigen, wenn davor nichts passiert
  const early = data.some((row) => row.slice(0, 6).some((v) => v > 0));
  const from = early ? 0 : 6;
  const hoursShown = Array.from({ length: 24 - from }, (_, i) => i + from);
  return (
    <div>
      <div className="heat" style={{ gridTemplateColumns: `22px repeat(${hoursShown.length}, minmax(0, 1fr))` }}>
        <div className="lbl" />
        {hoursShown.map((h) => (
          <div key={h} className="lbl hour">
            {h % 3 === 0 ? h : ""}
          </div>
        ))}
        {data.map((row, d) => (
          <Row key={d} day={HEAT_DAYS[d]} row={row} hours={hoursShown} max={max} />
        ))}
      </div>
      <div className="legend">
        <span>weniger</span>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <i key={t} className="key-box" style={{ background: heatColor(t) }} />
        ))}
        <span>mehr</span>
      </div>
    </div>
  );
}

function Row({ day, row, hours, max }: { day: string; row: number[]; hours: number[]; max: number }) {
  return (
    <>
      <div className="lbl">{day}</div>
      {hours.map((h) => (
        <div key={h} style={{ background: heatColor(row[h] / max) }} title={`${day} ${h}–${h + 1} Uhr: ${dur(row[h])}`} />
      ))}
    </>
  );
}
