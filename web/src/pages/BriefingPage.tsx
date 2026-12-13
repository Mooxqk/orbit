// Das Briefing zum Lesen (oder Vorlesen): hierhin führt ein Tipp auf die Morgen- oder Abendmitteilung.
import type { Briefing } from "../lib/types";
import { useApi } from "../lib/useApi";
import { Link } from "../lib/router";
import { ymd } from "../lib/format";
import { ErrorBox, PageHead, Spinner } from "../components/ui";
import { MensaCard, TasksCard, Timeline, WeatherBadge } from "../components/BriefingView";
import { FocusCard, ProgressCard, RecapCard, shownStory, SpeakButton, Specials, speakTextOf, StoryParagraphs, WakeCard, WeekCard } from "../components/Story";
import { IconArchive, IconBell, IconCalendar, IconLearn, IconMensa, IconRain, IconSnow, IconSun, IconTasks, IconToday } from "../components/Icons";

/** /briefing: das neueste von heute; /briefing/12: ein bestimmtes (aus der Mitteilung oder dem Archiv) */
export function BriefingPage({ id }: { id?: number }) {
  const latest = useApi<{ id: number | null; briefing: Briefing }>(id ? null : "/briefing/latest");
  const one = useApi<Briefing>(id ? `/briefings/${id}` : null);
  const b = id ? one.data : latest.data?.briefing;
  const error = id ? one.error : latest.error;
  if (!b) return error ? <ErrorBox error={error} onRetry={id ? one.reload : latest.reload} /> : <Spinner />;
  return <BriefingStory b={b} fromArchive={Boolean(id) && b.date !== ymd(new Date())} />;
}

const HINT_ICON = { umbrella: IconRain, frost: IconSnow, cold: IconSnow, heat: IconSun, alarm: IconBell, mensa: IconMensa, exam: IconLearn, task: IconTasks, free: IconCalendar } as const;

export function BriefingStory({ b, fromArchive = false }: { b: Briefing; fromArchive?: boolean }) {
  const evening = b.kind === "evening";
  const story = shownStory(b);
  const used = new Set(b.storyHintIds ?? []);
  const hints = (b.hints ?? []).filter((h) => !used.has(h.id));
  const isToday = b.date === ymd(new Date());
  return (
    <>
      <PageHead title={b.greeting} sub={`${evening ? "Abendbriefing" : "Morgenbriefing"} · ${b.dateLabel}`} backTo={fromArchive ? "/briefing/archiv" : undefined}>
        <div className="hero">
          {isToday && <WeatherBadge w={b.weather} />}
          <SpeakButton text={speakTextOf(b)} />
        </div>
      </PageHead>
      {b.specials && b.specials.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <Specials specials={b.specials} />
        </div>
      )}
      <div className="grid grid-2 grid-2-wide" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <StoryParagraphs sentences={story} />
            {(b.weather || b.sun) && (
              <div className="small muted mt">
                {b.weather ? b.weather.line : ""}
                {b.sun ? `${b.weather ? " · " : ""}Sonne ${b.sun.rise}–${b.sun.set}` : ""}
              </div>
            )}
            {hints.length > 0 && (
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
            )}
          </div>
          {!evening && b.focus && <FocusCard focus={b.focus} />}
          {evening && b.wake && <WakeCard wake={b.wake} />}
          <div className="card">
            <div className="card-title">{evening ? "Heute" : "Dein Tag"}</div>
            <Timeline events={b.events} blocks={b.blocks} live={isToday && !evening} />
          </div>
          {b.tomorrow && (
            <div className="card">
              <div className="card-title">Morgen</div>
              {b.tomorrow.weather && <div className="small muted" style={{ marginBottom: 10 }}>{b.tomorrow.weather.line}</div>}
              <Timeline events={b.tomorrow.events} blocks={b.tomorrow.blocks} live={false} />
            </div>
          )}
          {b.week && <WeekCard week={b.week} />}
        </div>
        <div className="grid">
          {b.recap && <RecapCard recap={b.recap} />}
          {b.progress && b.progress.length > 0 && <ProgressCard progress={b.progress} />}
          <MensaCard mensa={evening && b.tomorrow ? b.tomorrow.mensa : b.mensa} title={evening ? "Mensa morgen" : "Mensa heute"} tomorrow={evening && !!b.tomorrow} />
          {b.tasks.length > 0 && <TasksCard tasks={b.tasks} live={false} />}
          <div className="hstack" style={{ gap: 8 }}>
            {isToday && (
              <Link to="/" className="btn">
                <IconToday /> Zu Heute
              </Link>
            )}
            <Link to="/briefing/archiv" className="btn ghost">
              <IconArchive /> Frühere Briefings
            </Link>
          </div>
        </div>
      </div>
    </>
  );
}
