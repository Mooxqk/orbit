import { useState } from "react";
import type { CardSummary, SubjectOverview } from "../lib/types";
import { CardsDueCard } from "../components/CardsDueCard";
import { useApi } from "../lib/useApi";
import { Link, navigate } from "../lib/router";
import { daysLeftText, dayDiff, hours, hm, relDay } from "../lib/format";
import { themed } from "../lib/palette";
import { ProjectOverviewCard } from "../components/Project";
import { ErrorBox, PageHead, Progress, Seg, StatusChip } from "../components/ui";
import { PageSkeleton } from "../components/Skeleton";
import { IconCards, IconChevron } from "../components/Icons";
import { Plan } from "./Plan";

type Tab = "woche" | "faecher";
const TAB_KEY = "orbit.lernenTab";

/**
 * Lernen: zwei Reiter. „Woche“ ist der Kalender mit Lernblöcken und der Planung (das Wichtigste, deshalb zuerst),
 * „Fächer“ zeigt Klausuren und Fortschritt je Fach. Der Link /lernen/plan öffnet immer die Woche.
 */
export function Learn({ tab: forced }: { tab?: Tab }) {
  const [saved, setSaved] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) === "faecher" ? "faecher" : "woche"));
  const tab = forced ?? saved;
  const pick = (t: Tab) => {
    setSaved(t);
    localStorage.setItem(TAB_KEY, t);
    if (forced && t !== forced) navigate("/lernen", { replace: true });
  };
  return (
    <>
      <PageHead title="Lernen" sub="Dein Lernplan, Fächer und Klausuren">
        <Link to="/karten" className="btn small">
          <IconCards /> Karten
        </Link>
      </PageHead>
      <div style={{ marginBottom: 14 }}>
        <Seg value={tab} options={[{ value: "woche", label: "Woche" }, { value: "faecher", label: "Fächer" }]} onChange={pick} />
      </div>
      {tab === "woche" ? <Plan embedded /> : <Subjects />}
    </>
  );
}

function Subjects() {
  const { data: subjects, error, reload } = useApi<SubjectOverview[]>("/subjects");
  const { data: cards } = useApi<CardSummary>("/cards/summary");
  const now = new Date();
  const withExam = (subjects ?? []).filter((s) => s.nextExam && s.kind !== "project").sort((a, b) => a.nextExam!.starts_at.localeCompare(b.nextExam!.starts_at));
  const projects = (subjects ?? []).filter((s) => s.kind === "project");
  const without = (subjects ?? []).filter((s) => !s.nextExam && s.kind !== "project");

  return (
    <>
      {error && !subjects && <ErrorBox error={error} onRetry={reload} />}
      {!subjects && !error && <PageSkeleton />}
      {subjects && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="grid">
            {withExam.map((s) => (
              <SubjectCard key={s.id} s={s} now={now} />
            ))}
            {projects.map((s) => (
              <ProjectOverviewCard key={s.id} s={s} />
            ))}
            {without.length > 0 && (
              <div className="card flat list">
                {without.map((s) => (
                  <Link key={s.id} to={`/lernen/fach/${s.id}`} className="row tap">
                    <span className="dot" style={{ background: themed(s.color) }} />
                    <div className="grow">
                      <div className="title">
                        <b>{s.code}</b> <span className="muted">{s.name}</span>
                      </div>
                      <div className="meta">
                        {s.cards?.resting ? "Klausur vorbei" : "Keine Klausur"} · {hours(s.semesterMinutes)} im Semester
                      </div>
                    </div>
                    <IconChevron className="chev" />
                  </Link>
                ))}
              </div>
            )}
          </div>
          <div className="grid">
            {cards && <CardsDueCard due={cards.due} fresh={cards.fresh} />}
          </div>
        </div>
      )}
    </>
  );
}

function SubjectCard({ s, now }: { s: SubjectOverview; now: Date }) {
  const e = s.nextExam!;
  const days = dayDiff(new Date(e.starts_at), now);
  const p = s.progress;
  const share = p.minutes_total > 0 ? p.minutes_done / p.minutes_total : 0;
  return (
    <Link to={`/lernen/fach/${s.id}`} className="card" style={{ display: "block", position: "relative", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          bottom: 0,
          width: 5,
          background: themed(s.color),
        }}
      />
      <div className="hstack between" style={{ alignItems: "flex-start" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 700 }}>{s.code}</div>
          <div className="small muted ellipsis">{s.name}</div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1 }}>{days <= 1 ? daysLeftText(days) : days}</div>
          {days > 1 && <div className="tiny muted">Tage</div>}
        </div>
      </div>
      <div className="small muted mt ellipsis">
        {relDay(e.starts_at, now)}, {hm(e.starts_at)} Uhr · {e.title}
      </div>
      <div className="mt">
        <Progress value={share} color={themed(s.color)} />
        <div className="hstack between tiny muted" style={{ marginTop: 6 }}>
          <span>
            {p.total > 0 ? `${p.done} von ${p.total} Themen · ${hours(p.minutes_done)} von ${hours(p.minutes_total)}` : e.effort_hours ? `Pauschal ${e.effort_hours} h geplant` : "Noch keine Themen"}
          </span>
          {s.planStatus && <StatusChip status={s.planStatus.status} />}
        </div>
      </div>
      <div className="mini-stats mt">
        <div>
          <b>{hours(s.weekMinutes ?? 0)}</b>
          <span>letzte 7 Tage</span>
        </div>
        <div>
          <b>{!s.cards || s.cards.total === 0 ? "–" : s.cards.due > 0 || s.cards.fresh === 0 ? s.cards.due : s.cards.fresh}</b>
          <span>{!s.cards || s.cards.total === 0 ? "keine Karten" : s.cards.due > 0 || s.cards.fresh === 0 ? "Karten fällig" : "neue Karten"}</span>
        </div>
        <div>
          <b>{s.practice ? (s.practice.lastPct !== null ? `${Math.round(s.practice.lastPct)} %` : s.practice.count) : "–"}</b>
          <span>{s.practice ? (s.practice.lastPct !== null ? `Altklausur (${s.practice.count})` : "Altklausuren") : "Altklausuren"}</span>
        </div>
      </div>
    </Link>
  );
}
