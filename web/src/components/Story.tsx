// Bausteine der Briefing-Seite: Text mit Vorlesen, besondere Tage, das Wichtigste, Wecker-Tipp,
// Rückblick, Klausur-Fortschritt und Wochenvorschau.
import { useEffect, useState } from "react";
import type { Briefing, BriefingRecap, ExamProgress, WakeTip, WeekPreview } from "../lib/types";
import { Link } from "../lib/router";
import { dur, hm, parseYmd, plural, shortDate, ymd } from "../lib/format";
import { themed } from "../lib/palette";
import { canSpeak, loadVoices, pauseSpeaking, resumeSpeaking, speak, stopSpeaking } from "../lib/speak";
import { useApi } from "../lib/useApi";
import { AutoBookAsk, SeatRow, type SeatDay } from "../pages/Library";
import { IconAlarm, IconChevron, IconFlame, IconPlay, IconSeat, IconSparkle, IconSpeaker, IconStop, IconTarget } from "./Icons";

/** Der Text des Briefings; ältere Briefings ohne Text zeigen die Zusammenfassung. */
export function storyOf(b: Briefing): string[] {
  return b.story?.length ? b.story : [b.summary];
}

/** Für die Anzeige: ohne die Sätze, die schon als Banner oben stehen (Geburtstag, Ferienbeginn …). */
export function shownStory(b: Briefing): string[] {
  const banner = new Set((b.specials ?? []).map((s) => s.text));
  return storyOf(b).filter((x) => !banner.has(x));
}

/** Je zwei Sätze ein Absatz, damit der Text auf dem Handy nicht als Block dasteht. */
export function StoryParagraphs({ sentences, className = "story" }: { sentences: string[]; className?: string }) {
  const paras: string[] = [];
  for (let i = 0; i < sentences.length; i += 2) paras.push(sentences.slice(i, i + 2).join(" "));
  return (
    <div className="stack" style={{ gap: 10 }}>
      {paras.map((p, i) => (
        <p key={i} className={className}>
          {p}
        </p>
      ))}
    </div>
  );
}

export function speakTextOf(b: Briefing): string {
  // Zeilenumbrüche: Absätze bekommen beim Vorlesen eine längere Pause
  return [`${b.greeting}.`, ...storyOf(b)].join("\n");
}

/** Vorlesen per Knopf (mit Pause); stoppt beim Verlassen der Seite. */
export function SpeakButton({ text, label = "Vorlesen" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "speaking" | "paused">("idle");
  useEffect(() => {
    // Stimmen schon laden, damit der Fingertipp sofort spricht (iOS erlaubt Sprechen nur direkt nach einem Tipp)
    void loadVoices();
    return () => stopSpeaking();
  }, []);
  if (!canSpeak()) return null;
  return (
    <>
      <button
        className="btn small"
        aria-pressed={state !== "idle"}
        onClick={() => {
          if (state !== "idle") {
            stopSpeaking();
            setState("idle");
          } else {
            setState("speaking");
            speak(text, () => setState("idle"));
          }
        }}
      >
        {state !== "idle" ? <IconStop /> : <IconSpeaker />} {state !== "idle" ? "Stopp" : label}
      </button>
      {state !== "idle" && (
        <button
          className="btn small"
          onClick={() => {
            if (state === "paused") {
              resumeSpeaking();
              setState("speaking");
            } else {
              pauseSpeaking();
              setState("paused");
            }
          }}
        >
          {state === "paused" ? (
            <>
              <IconPlay /> Weiter
            </>
          ) : (
            "Pause"
          )}
        </button>
      )}
    </>
  );
}

export function Specials({ specials }: { specials: NonNullable<Briefing["specials"]> }) {
  if (!specials.length) return null;
  return (
    <div className="stack" style={{ gap: 8 }}>
      {specials.map((s) => (
        <div key={s.id} className={`special special-${s.tone}`}>
          {s.tone === "milestone" ? <IconFlame aria-hidden /> : <IconSparkle aria-hidden />}
          <span>{s.text}</span>
        </div>
      ))}
    </div>
  );
}

export function FocusCard({ focus }: { focus: NonNullable<Briefing["focus"]> }) {
  return (
    <Link to={focus.url} className="next-card tap" style={{ display: "block", color: "inherit", textDecoration: "none" }}>
      <div className="bar" style={{ background: focus.color ? themed(focus.color) : "var(--text)" }} />
      <div className="label hstack" style={{ gap: 6 }}>
        <IconTarget width={15} height={15} aria-hidden /> Das Wichtigste heute
      </div>
      <div className="what" style={{ fontSize: 21 }}>
        {focus.text}
      </div>
    </Link>
  );
}

export function WakeCard({ wake }: { wake: WakeTip }) {
  const first = new Date(wake.first.at);
  return (
    <div className="card">
      <div className="card-title">
        <span className="hstack" style={{ gap: 6 }}>
          <IconAlarm width={15} height={15} aria-hidden /> Wecker für morgen
        </span>
        <Link to="/mehr/benachrichtigungen">Anpassen</Link>
      </div>
      {wake.late ? (
        <>
          <div className="big-time">Ausschlafen</div>
          <div className="muted">
            Los geht's erst um {hm(first)} mit „{wake.first.title}“.
          </div>
        </>
      ) : (
        <>
          <div className="big-time">{wake.wake}</div>
          <div className="wake-facts">
            {wake.leave && (
              <span>
                Los um <b>{wake.leave}</b>
              </span>
            )}
            {wake.bed && (
              <span>
                Ins Bett um <b>{wake.bed}</b>
              </span>
            )}
          </div>
          <div className="small muted mt">
            Erster Termin: „{wake.first.title}“ um {hm(first)}
            {wake.first.out ? "" : " (zu Hause)"}.
          </div>
        </>
      )}
    </div>
  );
}

/** Balken pro Fach (Minuten), Werte stehen daneben. */
function SubjectBars({ rows }: { rows: { code: string; color: string; minutes: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.minutes));
  return (
    <div className="bar-rows">
      {rows.map((r) => (
        <div key={r.code} className="bar-row">
          <div className="bar-label">{r.code}</div>
          <div className="bar-track">
            <div className="bar-fill" style={{ width: `${Math.max(2, (r.minutes / max) * 100)}%`, background: themed(r.color) }} />
          </div>
          <div className="bar-value">{dur(r.minutes)}</div>
        </div>
      ))}
    </div>
  );
}

export function RecapCard({ recap }: { recap: BriefingRecap }) {
  const { blocks } = recap;
  const diff = recap.avgMinutes > 0 ? Math.round(((recap.minutes - recap.avgMinutes) / recap.avgMinutes) * 100) : null;
  return (
    <div className="card">
      <div className="card-title">{recap.day === "gestern" ? "Gestern" : "Heute geschafft"}</div>
      <div className="recap-head">
        <div>
          <div className="recap-num">{recap.minutes > 0 ? dur(recap.minutes) : "0 min"}</div>
          <div className="small muted">
            gelernt
            {diff !== null && recap.minutes > 0 && Math.abs(diff) >= 10 ? ` · ${diff > 0 ? "+" : ""}${diff} % zum Schnitt (${dur(recap.avgMinutes)})` : recap.avgMinutes > 0 ? ` · Schnitt ${dur(recap.avgMinutes)}` : ""}
          </div>
        </div>
        {blocks.total > 0 && (
          <div>
            <div className="recap-num">
              {blocks.done + blocks.partial}/{blocks.total}
            </div>
            <div className="small muted">Blöcke</div>
          </div>
        )}
        <div>
          <div className="recap-num hstack" style={{ gap: 4, flexWrap: "nowrap" }}>
            <IconFlame width={20} height={20} aria-hidden /> {recap.streak}
          </div>
          <div className="small muted">{recap.streak === 1 ? "Tag" : "Tage"} in Folge</div>
        </div>
      </div>
      {recap.bestStreak > 0 && (
        <div className="small muted" style={{ marginTop: 8 }}>
          {recap.streak > 0 && recap.streak >= recap.bestStreak ? "Deine längste Serie bisher." : `Rekord: ${plural(recap.bestStreak, "Tag", "Tage")}.`}
        </div>
      )}
      {recap.bySubject.length > 0 && (
        <div style={{ marginTop: 12 }}>
          <SubjectBars rows={recap.bySubject} />
        </div>
      )}
    </div>
  );
}

const STATUS_TEXT: Record<ExamProgress["status"], string> = {
  fertig: "Stoff durch, jetzt wiederholen",
  im_plan: "im Plan",
  hinterher: "Rückstand",
  ohne_themen: "noch keine Themen",
};

export function ProgressCard({ progress }: { progress: ExamProgress[] }) {
  if (!progress.length) return null;
  return (
    <div className="card">
      <div className="card-title">
        Klausuren
        <Link to="/lernen">Lernplan</Link>
      </div>
      <div className="bar-rows">
        {progress.map((p) => (
          <Link key={p.examId} to={`/lernen/fach/${p.subjectId}`} className="bar-row tap" style={{ color: "inherit", textDecoration: "none" }}>
            <div className="bar-label">{p.code}</div>
            <div className="bar-track progress-track" role="progressbar" aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${p.code}: ${p.percent} Prozent`}>
              <div className="bar-fill" style={{ width: `${p.status === "ohne_themen" ? 0 : Math.max(2, p.percent)}%`, background: themed(p.color) }} />
            </div>
            <div className="bar-value">{p.status === "ohne_themen" ? "–" : `${p.percent} %`}</div>
            <div className="bar-meta">
              {p.daysLeft <= 0 ? "heute" : p.daysLeft === 1 ? "morgen" : `noch ${p.daysLeft} Tage`}
              {" · "}
              <span className={p.status === "hinterher" ? "status-warn" : undefined}>
                {STATUS_TEXT[p.status]}
                {p.status === "hinterher" && p.behindMinutes ? `: ${dur(p.behindMinutes)} passen nicht in den Plan` : ""}
              </span>
              {p.status === "im_plan" && p.learnDoneBy ? ` · Stoff bis ${shortDate(p.learnDoneBy)}` : ""}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}

export function WeekCard({ week }: { week: WeekPreview }) {
  const from = parseYmd(week.from);
  return (
    <div className="card">
      <div className="card-title">
        {week.label}
        <span className="small muted" style={{ textTransform: "none", letterSpacing: 0, fontWeight: 500 }}>
          {shortDate(from)} – {shortDate(week.to)}
        </span>
      </div>
      <div className="recap-head" style={{ marginBottom: 12 }}>
        <div>
          <div className="recap-num">{week.blocks}</div>
          <div className="small muted">{week.blocks === 1 ? "Lernblock" : "Lernblöcke"}</div>
        </div>
        <div>
          <div className="recap-num">{dur(week.minutes)}</div>
          <div className="small muted">geplant</div>
        </div>
        {week.daysOff > 0 && (
          <div>
            <div className="recap-num">{week.daysOff}</div>
            <div className="small muted">{week.daysOff === 1 ? "freier Tag" : "freie Tage"}</div>
          </div>
        )}
      </div>
      {week.bySubject.length > 0 && <SubjectBars rows={week.bySubject} />}
      {(week.exams.length > 0 || week.deadlines.length > 0) && (
        <div className="list" style={{ marginTop: 12 }}>
          {week.exams.map((e) => (
            <div key={e.startsAt} className="row">
              <div className="grow">
                <div className="title">{e.code}-Klausur</div>
                <div className="meta">
                  {shortDate(e.startsAt)}, {hm(e.startsAt)} Uhr
                </div>
              </div>
            </div>
          ))}
          {week.deadlines.map((d, i) => (
            <div key={`${d.date}-${i}`} className="row">
              <div className="grow">
                <div className="title">{d.title}</div>
                <div className="meta">
                  {d.code ? `${d.code} · ` : ""}fällig {shortDate(d.date)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const TEASER_SENTENCES = 3;

/** Kurzfassung auf Heute: die ersten Sätze und der Weg zum ganzen Briefing. */
export function StoryTeaser({ b, sentences = TEASER_SENTENCES }: { b: Briefing; sentences?: number }) {
  const story = shownStory(b);
  const more = story.length > sentences;
  return (
    <>
      <p className="summary" style={{ margin: 0 }}>
        {story.slice(0, sentences).join(" ")}
      </p>
      <div className="hstack mt" style={{ gap: 8 }}>
        <Link to="/briefing" className="btn small">
          {more ? "Ganzes Briefing" : "Briefing öffnen"} <IconChevron width={14} height={14} />
        </Link>
        <SpeakButton text={speakTextOf(b)} />
      </div>
    </>
  );
}

/** Auf Heute: Bib-Platz von heute (Check-in) oder der nächste noch offene, der schon buchbar ist. */
export function SeatCard() {
  const { data, reload } = useApi<{ prefs: { enabled: boolean; autoBook?: boolean; url: string; annyRoom?: string }; days: SeatDay[] }>("/library");
  if (!data?.prefs.enabled) return null;
  const today = ymd(new Date());
  const todays = data.days.find((d) => d.date === today)?.ranges.filter((r) => new Date(r.end) > new Date()) ?? [];
  // Zuerst der Tag, der heute buchbar wird (Plätze sind schnell weg), dann der Rest
  const open = [...data.days]
    .filter((d) => d.bookable)
    .sort((a, b) => Number(Boolean(b.opensToday)) - Number(Boolean(a.opensToday)))
    .flatMap((d) => d.ranges.filter((r) => r.status !== "booked").map((r) => ({ r, d })));
  const booked = todays.find((r) => r.status === "booked");
  const show = booked ? { r: booked, d: data.days.find((d) => d.date === today)! } : open[0];
  if (!show) return null;
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        <span className="hstack" style={{ gap: 6 }}>
          <IconSeat width={15} height={15} aria-hidden /> {!data.prefs.autoBook && show.d.opensToday && show.r.status !== "booked" ? `Heute buchen: ${shortDate(show.d.date)}` : `Bib-Platz ${show.d.date === today ? "heute" : shortDate(show.d.date)}`}
        </span>
        <Link to="/bib">{open.length > 1 ? `noch ${open.length} zu buchen` : "Alle"}</Link>
      </div>
      {booked && (
        <div className="small muted" style={{ padding: "0 16px" }}>
          Check-in am Terminal im Erdgeschoss bis {hm(new Date(new Date(booked.start).getTime() + 15 * 60_000))}.
        </div>
      )}
      {data.prefs.autoBook && !booked && <AutoBookAsk d={show.d} onChange={() => void reload()} />}
      <div className="list">
        <SeatRow r={show.r} bookable={show.d.bookable} auto={data.prefs.autoBook ? { decision: show.d.decision } : undefined} url={data.prefs.annyRoom || data.prefs.url} onChange={() => void reload()} />
      </div>
    </div>
  );
}
