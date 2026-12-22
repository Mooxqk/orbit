import { useState, type ReactNode } from "react";
import type { Briefing, BriefingBlock, BriefingEvent } from "../lib/types";
import { act, post, put } from "../lib/api";
import { Link } from "../lib/router";
import { markBlockDone } from "../lib/blocks";
import { useStore } from "../lib/store";
import { useNow } from "../lib/useApi";
import { dayWord, daysLeftText, dur, euro, hm, relDay, ymd } from "../lib/format";
import { themed } from "../lib/palette";
import { Empty, SubjectChip } from "./ui";
import { SetupHints } from "./SetupHints";
import { CardsDueCard } from "../components/CardsDueCard";
import { SetupBanner } from "../pages/settings/Setup";
import { IconBell, IconCalendar, IconCheck, IconChevron, IconLearn, IconMensa, IconPlay, IconRain, IconSkip, IconSnow, IconStar, IconSun, IconTasks, WeatherIcon } from "./Icons";
import { isPracticeBlock, openPracticeSheet } from "./PracticeSheet";
import { EveningCheck } from "./EveningCheck";
import { TodayDayOff } from "./DayOff";
import { ExamDoneCard } from "./ExamDone";
import { StartCard } from "./StartCard";
import { AwayCard } from "./AwayCard";
import { RescueCard } from "./Rescue";
import { ForgottenTimerCard } from "./ForgottenTimer";
import { WeekRings } from "./WeekRings";
import { EverydayCard } from "./EverydayCard";
import { FriendsCard } from "./FriendsCard";
import { SheetsDueCard } from "./SheetsDueCard";
import { SeatCard, shownStory, Specials, StoryTeaser, TEASER_SENTENCES } from "./Story";

type Item =
  | { type: "event"; start: Date; end: Date; title: string; meta?: string; color: string }
  | { type: "block"; start: Date; end: Date; title: string; meta?: string; color: string; block: BriefingBlock };

function itemsOf(events: BriefingEvent[], blocks: BriefingBlock[]): Item[] {
  const items: Item[] = [
    ...events.filter((e) => !e.allDay).map((e) => ({ type: "event" as const, start: new Date(e.start), end: new Date(e.end), title: e.title, meta: e.location, color: "var(--text3)" })),
    ...blocks
      .filter((b) => b.status !== "skipped" && b.status !== "cancelled")
      .map((b) => ({ type: "block" as const, start: new Date(b.start_at), end: new Date(b.end_at), title: b.title, meta: blockKind(b.kind), color: themed(b.color), block: b })),
  ];
  return items.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export function blockKind(kind: string) {
  return kind === "review" ? "Wiederholung" : kind === "exam_prep" ? "Klausurvorbereitung" : kind === "project" ? "Projektarbeit" : kind === "sheet" ? "Übungsblatt" : "Lernblock";
}

export function activityForBlock(kind: string) {
  return kind === "review" ? "Wiederholung" : kind === "exam_prep" ? "Altklausur" : kind === "project" ? "Programmieren" : kind === "sheet" ? "Übungsblatt" : "Lernen";
}

const STATUS_MARK: Record<string, string> = { done: "✓ ", partial: "◐ ", missed: "✗ " };

export function NextCard({ b }: { b: Briefing }) {
  const now = useNow(30_000);
  const { startTimer, running } = useStore();
  const items = itemsOf(b.events, b.blocks).filter((i) => i.end > now && !(i.type === "block" && i.block.status !== "planned"));
  const next = items[0];
  if (!next) return null;
  const isNow = next.start <= now;
  const mins = Math.round((next.start.getTime() - now.getTime()) / 60000);
  const label = isNow ? "Jetzt" : mins < 60 ? `In ${mins} min` : `Als Nächstes · ${relDay(next.start, now)}`;
  const timerOnThis = next.type === "block" && running?.block_id === next.block.id;
  return (
    <div className="next-card">
      <div className="bar" style={{ background: next.color }} />
      <div className="label">{label}</div>
      <div className="what">{next.title}</div>
      <div className="when">
        {hm(next.start)}–{hm(next.end)}
        {next.meta ? ` · ${next.meta}` : ""}
      </div>
      {next.type === "block" && (
        <div className="hstack mt">
          {!timerOnThis && (
            <button className="btn primary small" onClick={() => void startTimer({ subject_id: next.block.subject_id, block_id: next.block.id, activity: activityForBlock(next.block.kind) })}>
              <IconPlay /> Timer starten
            </button>
          )}
          {isPracticeBlock(next.block) ? (
            <button className="btn small" onClick={() => openPracticeSheet({ subjectId: next.block.subject_id, blockId: next.block.id })}>
              <IconCheck /> Ergebnis eintragen
            </button>
          ) : (
            <button className="btn small" onClick={() => void markBlockDone(next.block.id, "Als erledigt markiert")}>
              <IconCheck /> Erledigt
            </button>
          )}
          <button
            className="btn small ghost"
            onClick={() =>
              void act(async () => {
                const r = await post<{ replanned: number; unplaced: number }>(`/plan/blocks/${next.block.id}/skip`);
                return r;
              }, "Verschoben, Plan wurde neu verteilt")
            }
          >
            <IconSkip /> Verschieben
          </button>
        </div>
      )}
    </div>
  );
}

export function Timeline({ events, blocks, live = true }: { events: BriefingEvent[]; blocks: BriefingBlock[]; live?: boolean }) {
  const now = useNow(60_000);
  const items = itemsOf(events, blocks);
  const allDay = events.filter((e) => e.allDay);
  if (items.length === 0 && allDay.length === 0) return <Empty>Keine Termine und keine Lernblöcke.</Empty>;
  let nowShown = !live;
  const out: ReactNode[] = [];
  items.forEach((it, i) => {
    if (!nowShown && it.start > now) {
      nowShown = true;
      out.push(<NowLine key="now" now={now} />);
    }
    const past = live && it.end <= now;
    // Läuft der Termin gerade, wandert die rote Linie darin nach unten, statt hinter den Termin zu springen.
    const running = !nowShown && it.start <= now && now < it.end;
    if (running) nowShown = true;
    const progress = running ? runningProgress(it.start, it.end, now) : 0;
    const mark = it.type === "block" ? (STATUS_MARK[it.block.status] ?? "") : "";
    out.push(
      <div key={i} className={`tl-item${past ? " past" : ""}${running ? " running" : ""}`}>
        {running && (
          <div className="tl-live" style={{ top: `${progress}%` }} aria-hidden="true">
            <span className="tl-time">{hm(now)}</span>
            <span className="line" />
          </div>
        )}
        <div className="tl-time">{hm(it.start)}</div>
        <div className="tl-bar" style={{ background: it.color }} />
        <div className="tl-body">
          <div className="t">
            {mark}
            {it.title}
          </div>
          <div className="m">
            {hm(it.start)}–{hm(it.end)}
            {it.meta ? ` · ${it.meta}` : ""}
          </div>
        </div>
      </div>,
    );
  });
  if (!nowShown && items.length > 0) out.push(<NowLine key="now" now={now} />);
  return (
    <div className="timeline">
      {allDay.length > 0 && (
        <div className="hstack" style={{ marginBottom: 4 }}>
          {allDay.map((e, i) => (
            <span key={i} className="chip">
              {e.title}
            </span>
          ))}
        </div>
      )}
      {out}
    </div>
  );
}

/** Wie weit ein laufender Termin ist, in Prozent der Höhe; bleibt zwischen 8 und 92, damit die Linie sichtbar im Kasten liegt. */
export function runningProgress(start: Date, end: Date, now: Date): number {
  const total = end.getTime() - start.getTime();
  if (total <= 0) return 8;
  const p = ((now.getTime() - start.getTime()) / total) * 100;
  return Math.min(92, Math.max(8, p));
}

function NowLine({ now }: { now: Date }) {
  return (
    <div className="tl-now">
      <div className="tl-time">{hm(now)}</div>
      <div className="line" />
    </div>
  );
}

/** Kein Essen an dem Tag: sagt, warum, und nennt den nächsten Tag mit Speiseplan. */
function MensaClosed({ mensa, tomorrow }: { mensa: Briefing["mensa"]; tomorrow: boolean }) {
  const day = tomorrow ? "Morgen" : "Heute";
  const why = !mensa
    ? "Der Speiseplan ist noch nicht geladen."
    : mensa.closed === "weekend"
      ? "Am Wochenende hat die Mensa zu."
      : mensa.closed === "away"
        ? `${day} bist du nicht an der Uni.`
        : `${day} gibt es keinen Speiseplan, die Mensa hat wohl zu.`;
  const next = mensa?.next;
  if (!next) return <div className="muted">{why}</div>;
  const when = dayWord(next.date);
  return (
    <div className="stack">
      <div className="muted">{why}</div>
      <div className="meal small">
        <div>
          <div>
            {when[0].toUpperCase() + when.slice(1)}: {next.title}
          </div>
          <div className="tiny muted">{next.line}</div>
        </div>
      </div>
    </div>
  );
}

export function MensaCard({ mensa, title = "Mensa", tomorrow = false }: { mensa: Briefing["mensa"]; title?: string; tomorrow?: boolean }) {
  // Titel des Tipps, den man gerade als gegessen eingetragen hat (die Karte weiß sonst nicht, was schon eingetragen ist)
  const [eatenTitle, setEatenTitle] = useState<string | null>(null);
  const tip = mensa?.recommendation ?? null;
  const eat = async () => {
    if (!tip) return;
    const r = await act(() => post("/mensa/eaten", { date: ymd(new Date()), title: tip.title, line: tip.line }), "Eingetragen, Orbit passt die Tipps an");
    if (r !== undefined) setEatenTitle(tip.title);
  };
  return (
    <div className="card">
      <div className="card-title">
        {title}
        <Link to="/mensa">
          Alle Linien <IconChevron style={{ width: 12, height: 12, verticalAlign: -1 }} />
        </Link>
      </div>
      {!mensa || !mensa.open ? (
        <MensaClosed mensa={mensa} tomorrow={tomorrow} />
      ) : (
        <div className="stack">
          {mensa.recommendation && (
            <div className="meal">
              {mensa.recommendation.favorite && <IconStar className="fav" width={16} height={16} style={{ marginTop: 3, flex: "none" }} />}
              <div>
                <div style={{ fontWeight: 600 }}>{mensa.recommendation.title}</div>
                <div className="small muted">{mensa.recommendation.line}</div>
                {!tomorrow &&
                  (eatenTitle === mensa.recommendation.title ? (
                    <span className="chip eaten-chip" style={{ marginTop: 6 }}>Eingetragen</span>
                  ) : (
                    <button className="btn small ghost eat-btn" onClick={() => void eat()}>
                      Hab ich gegessen
                    </button>
                  ))}
              </div>
              <div className="price">{euro(mensa.recommendation.prices.student)}</div>
            </div>
          )}
          {mensa.note && <div className="tiny muted">{mensa.note}</div>}
          {mensa.alternatives.map((m, i) => (
            <div key={i} className="meal small">
              {m.favorite && <IconStar className="fav" width={14} height={14} style={{ marginTop: 2, flex: "none" }} />}
              <div>
                <div>{m.title}</div>
                <div className="tiny muted">{m.line}</div>
              </div>
              <div className="price">{euro(m.prices.student)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function TasksCard({ tasks, live = true }: { tasks: Briefing["tasks"]; live?: boolean }) {
  const { subjects } = useStore();
  const color = (code?: string) => themed(subjects.find((s) => s.code === code)?.color ?? "#8e8e93");
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Fällig
        <Link to="/aufgaben">Alle</Link>
      </div>
      {tasks.length === 0 ? (
        <div className="muted" style={{ padding: "0 16px 14px" }}>
          Nichts fällig. Stark.
        </div>
      ) : (
        <div className="list">
          {tasks.map((t) => (
            <div key={t.id} className="row">
              {live && <button className="check" aria-label={`Erledigt: ${t.title}`} onClick={() => void act(() => post(`/tasks/${t.id}/complete`), "Erledigt")} />}
              <div className="grow">
                <div className="title">{t.title}</div>
                <div className="meta">
                  {t.bucket === "ueberfaellig" ? <span className="status-bad">überfällig · </span> : null}
                  {t.due_at ? (t.all_day ? relDay(t.due_at) : `${relDay(t.due_at)} ${hm(t.due_at)}`) : ""}
                </div>
              </div>
              {t.code && <SubjectChip code={t.code} color={color(t.code)} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Gemeinsame Klausur zweier Fächer (z. B. RO und DT in TI): eine Zeile mit beiden Farben */
function joinSameTime(exams: Briefing["exams"]) {
  const out: { e: Briefing["exams"][number]; colors: string[] }[] = [];
  for (const e of exams) {
    const same = out.find((x) => x.e.startsAt === e.startsAt);
    if (same) same.colors.push(e.color);
    else out.push({ e, colors: [e.color] });
  }
  return out;
}

export function ExamsCard({ exams, milestones = [] }: { exams: Briefing["exams"]; milestones?: NonNullable<Briefing["milestones"]> }) {
  if (exams.length === 0 && milestones.length === 0) return null;
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        {milestones.length ? (exams.length ? "Klausuren und Fristen" : "Fristen") : "Klausuren"}
        <Link to="/lernen">Lernen</Link>
      </div>
      <div className="list">
        {milestones.map((m) => (
          <div key={`m${m.id}`} className="row">
            <span className="dot" style={{ background: themed(m.color) }} />
            <div className="grow">
              <div className="title">
                {m.code}: {m.title}
              </div>
              <div className="meta">{relDay(m.date)}</div>
            </div>
            <div className="num" style={{ fontWeight: 700 }}>
              {m.daysLeft <= 1 ? daysLeftText(m.daysLeft) : `${m.daysLeft} Tage`}
            </div>
          </div>
        ))}
        {joinSameTime(exams).map(({ e, colors }) => (
          <div key={e.id} className="row">
            <span className="hstack" style={{ gap: 3, flexWrap: "nowrap", flex: "none" }}>
              {colors.map((c, i) => (
                <span key={i} className="dot" style={{ background: themed(c) }} />
              ))}
            </span>
            <div className="grow">
              <div className="title">{e.title}</div>
              <div className="meta">
                {relDay(e.startsAt)}, {hm(e.startsAt)} Uhr{e.location ? ` · ${e.location}` : ""}
              </div>
              {e.daysLeft <= 1 && e.notes && <div className="small" style={{ marginTop: 2 }}>{e.notes}</div>}
            </div>
            <div className="num" style={{ fontWeight: 700 }}>
              {e.daysLeft <= 1 ? daysLeftText(e.daysLeft) : `${e.daysLeft} Tage`}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TimeCard({ time }: { time: Briefing["time"] }) {
  const { subjects } = useStore();
  return (
    <Link to="/zeit" className="card" style={{ display: "block" }}>
      <div className="card-title">Lernzeit heute</div>
      <div className="hstack between">
        <div className="big num">{dur(time.todayMinutes)}</div>
        <div className="small muted">
          gestern {dur(time.yesterdayMinutes)}
          {time.streak > 0 ? ` · ${time.streak} ${time.streak === 1 ? "Tag" : "Tage"} am Stück` : ""}
        </div>
      </div>
      {time.bySubjectToday.length > 0 && (
        <div className="hstack mt">
          {time.bySubjectToday.map((s) => (
            <span key={s.code} className="chip">
              <span className="dot" style={{ background: themed(subjects.find((x) => x.code === s.code)?.color ?? "#8e8e93") }} />
              {s.code} {dur(s.minutes)}
            </span>
          ))}
        </div>
      )}
    </Link>
  );
}

export function IliasCard({ ilias }: { ilias: Briefing["ilias"] }) {
  if (ilias.count === 0) return null;
  return (
    <Link to="/mehr/ilias" className="card" style={{ display: "block" }}>
      <div className="card-title">Neu in ILIAS · {ilias.count}</div>
      <div className="stack small">
        {ilias.files.slice(0, 4).map((f) => (
          <div key={f.id} className="ellipsis">
            <span className="muted">{f.course}:</span> {f.name}
          </div>
        ))}
      </div>
    </Link>
  );
}

export function WeatherBadge({ w }: { w: Briefing["weather"] }) {
  if (!w) return null;
  return (
    <Link to="/mehr/wetter" className="weather" aria-label={`Wetter: ${w.line}`}>
      <WeatherIcon name={w.icon} />
      <span className="num">{Math.round(w.temp)}°</span>
    </Link>
  );
}

export function BriefingBody({ b, live }: { b: Briefing; live: boolean }) {
  return (
    <div className="grid grid-2 grid-2-wide" style={{ alignItems: "start" }}>
      <div className="grid">
        {b.warnings.length > 0 && (
          <div className="warn-box">
            {b.warnings.map((w, i) => (
              <div key={i}>
                {w}
                {live && /kalender|google/i.test(w) && (
                  <>
                    {" "}
                    <Link to="/mehr/verbindungen" style={{ textDecoration: "underline" }}>
                      Einrichten
                    </Link>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
        {live && <ForgottenTimerCard />}
        {live && <AwayCard b={b} />}
        {live && b.behind && b.behind.length > 0 && <RescueCard dismissible />}
        {live && b.noPlan && <StartCard />}
        {live && <SetupBanner fallback={<SetupHints />} />}
        {live && <ExamDoneCard b={b} />}
        {live && <NextCard b={b} />}
        {live && <SeatCard />}
        <div className="card">
          {b.specials && b.specials.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <Specials specials={b.specials} />
            </div>
          )}
          <StoryTeaser b={b} />
          {b.weather && (
            <div className="small muted mt">
              {b.weather.line}
              {b.weather.advice.length > 0 ? ` · ${b.weather.advice.join(" · ")}` : ""}
            </div>
          )}
          {(() => {
            // Hinweise, die schon im sichtbaren Anfang des Texts stehen, nicht doppelt zeigen
            const shown = shownStory(b).slice(0, TEASER_SENTENCES);
            const rest = (b.hints ?? []).filter((h) => !shown.includes(h.text));
            return rest.length > 0 ? <Hints hints={rest} /> : null;
          })()}
        </div>
        {live && b.kind === "evening" && <EveningCheck b={b} />}
        <div className="card">
          <div className="card-title">{b.kind === "evening" ? "Heute" : "Tagesablauf"}</div>
          <Timeline events={b.events} blocks={b.blocks} live={live} />
          {live && <TodayDayOff b={b} />}
        </div>
        {b.tomorrow && (
          <div className="card">
            <div className="card-title">Morgen</div>
            {b.tomorrow.weather && (
              <div className="small muted" style={{ marginBottom: 10 }}>
                {b.tomorrow.weather.line}
                {b.tomorrow.weather.advice.length > 0 ? ` · ${b.tomorrow.weather.advice.join(" · ")}` : ""}
              </div>
            )}
            <Timeline events={b.tomorrow.events} blocks={b.tomorrow.blocks} live={false} />
          </div>
        )}
      </div>
      <div className="grid">
        {live && <FriendsCard />}
        <TasksCard tasks={b.tasks} live={live} />
        {live && <SheetsDueCard />}
        {live && <EverydayCard />}
        {live && b.kind === "morning" && b.cards && <CardsDueCard due={b.cards.due} fresh={b.cards.fresh} />}
        <MensaCard
          mensa={b.kind === "evening" && b.tomorrow ? b.tomorrow.mensa : b.mensa}
          title={b.kind === "evening" ? "Mensa morgen" : "Mensa heute"}
          tomorrow={b.kind === "evening" && !!b.tomorrow}
        />
        <TimeCard time={b.time} />
        {live && <WeekRings />}
        <ExamsCard exams={b.exams} milestones={b.milestones} />
        <IliasCard ilias={b.ilias} />
      </div>
    </div>
  );
}

const HINT_ICON = {
  umbrella: IconRain,
  frost: IconSnow,
  cold: IconSnow,
  heat: IconSun,
  alarm: IconBell,
  mensa: IconMensa,
  exam: IconLearn,
  task: IconTasks,
  free: IconCalendar,
} as const;

/** Persönliche Hinweise: Schirm, Frost, Fokuswoche, Lieblingsgericht … */
function Hints({ hints }: { hints: NonNullable<Briefing["hints"]> }) {
  return (
    <ul className="stack" style={{ gap: 8, listStyle: "none", padding: 0, margin: "12px 0 0" }}>
      {hints.map((h) => {
        const Icon = HINT_ICON[h.icon] ?? IconBell;
        return (
          <li key={h.id} className="hstack" style={{ flexWrap: "nowrap", alignItems: "flex-start", gap: 10 }}>
            <span aria-hidden style={{ flex: "none", marginTop: 1, opacity: 0.85 }}>
              <Icon width={18} height={18} />
            </span>
            <span className="small">{h.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
