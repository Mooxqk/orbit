import type { Briefing, BriefingBlock } from "../lib/types";
import { Link } from "../lib/router";
import { markBlock } from "../lib/blocks";
import { useStore } from "../lib/store";
import { useNow } from "../lib/useApi";
import { dur, hm, plural } from "../lib/format";
import { themed } from "../lib/palette";
import { IconCheck, IconChevron, IconStop, IconX } from "./Icons";
import { isPracticeBlock, openPracticeSheet } from "./PracticeSheet";

/**
 * Abendcheck: was von heute noch offen ist.
 * Wichtig, weil der Nachtlauf offene Blöcke als verpasst wertet und neu einplant,
 * auch wenn sie ohne Timer doch gemacht wurden. Ein Haken hier verhindert doppelte Arbeit.
 */
export function EveningCheck({ b }: { b: Briefing }) {
  const now = useNow(60_000);
  const { running, stopTimer, subjects } = useStore();
  const blocks = b.blocks.filter(
    (x) =>
      (x.status === "planned" || x.status === "missed") &&
      new Date(x.start_at) <= now,
  );
  const anyOpen = blocks.some((x) => x.status === "planned");
  const examTomorrow = b.exams.find((e) => e.daysLeft === 1);
  const tasksOpen = b.tasks.filter(
    (t) => t.bucket === "heute" || t.bucket === "ueberfaellig",
  ).length;
  const cards = b.cards?.due ?? 0;
  const runSubject = running
    ? subjects.find((s) => s.id === running.subject_id)
    : undefined;
  const runMinutes = running
    ? Math.max(
        0,
        (now.getTime() - new Date(running.start_at).getTime()) / 60000,
      )
    : 0;
  const allClear =
    !running && blocks.length === 0 && tasksOpen === 0 && cards === 0;

  return (
    <div className="card flat" aria-label="Abendcheck">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        Abendcheck
      </div>
      {allClear ? (
        <div className="muted" style={{ padding: "0 16px 14px" }}>
          Alles abgehakt. Schönen Abend!
        </div>
      ) : (
        <div className="list">
          {running && (
            <div className="row">
              <span
                className="dot"
                style={{ background: themed(runSubject?.color ?? "#8e8e93") }}
              />
              <div className="grow">
                <div className="title">Timer läuft noch</div>
                <div className="meta">
                  {runSubject?.code ?? "Ohne Fach"} · {running.activity} · seit{" "}
                  {hm(running.start_at)} ({dur(runMinutes)})
                </div>
              </div>
              <button className="btn small" onClick={() => void stopTimer()}>
                <IconStop /> Stoppen
              </button>
            </div>
          )}
          {blocks.map((x) => (
            <CheckRow key={x.id} block={x} replanAt={b.replanAt ?? null} />
          ))}
          {tasksOpen > 0 && (
            <Link to="/aufgaben" className="row tap">
              <div className="grow">
                <div className="title">
                  {plural(tasksOpen, "Aufgabe", "Aufgaben")} für heute offen
                </div>
                <div className="meta">Abhaken oder auf morgen schieben</div>
              </div>
              <IconChevron className="chev" />
            </Link>
          )}
          {cards > 0 && (
            <Link to="/karten/lernen" className="row tap">
              <div className="grow">
                <div className="title">
                  {plural(cards, "Karteikarte", "Karteikarten")} fällig
                </div>
                <div className="meta">Ein paar Minuten reichen</div>
              </div>
              <IconChevron className="chev" />
            </Link>
          )}
        </div>
      )}
      {blocks.length > 0 && (
        <div className="tiny muted" style={{ padding: "0 16px 14px" }}>
          {anyOpen &&
          examTomorrow &&
          blocks.every((x) => x.code === examTomorrow.code)
            ? `Ohne Timer gelernt? Kurz abhaken. Morgen ist die ${examTomorrow.code}-Klausur, offene Blöcke plant Orbit nicht mehr ein. Jetzt lieber ausruhen.`
            : anyOpen
              ? b.replanAt
                ? `Ohne Timer gelernt? Kurz abhaken. Was offen bleibt, gilt um ${b.replanAt} als verpasst und wird neu eingeplant.`
                : "Ohne Timer gelernt? Kurz abhaken. Was offen bleibt, gilt heute Nacht als verpasst."
              : "Doch gemacht? Abhaken, dann nimmt Orbit den Block wieder aus dem Plan."}
        </div>
      )}
    </div>
  );
}

function CheckRow({
  block,
  replanAt,
}: {
  block: BriefingBlock;
  replanAt: string | null;
}) {
  const missed = block.status === "missed";
  const practice = isPracticeBlock(block);
  return (
    <div className="row" style={{ alignItems: "flex-start" }}>
      <span
        className="dot"
        style={{ background: themed(block.color), marginTop: 7 }}
      />
      <div className="grow">
        <div className="title">{block.title}</div>
        <div className="meta">
          {hm(block.start_at)}–{hm(block.end_at)}
          {missed ? " · als verpasst gewertet" : ""}
        </div>
        <div className="hstack" style={{ marginTop: 8 }}>
          {practice ? (
            <button
              className="btn small primary"
              onClick={() =>
                openPracticeSheet({
                  subjectId: block.subject_id,
                  blockId: block.id,
                })
              }
            >
              <IconCheck /> Ergebnis eintragen
            </button>
          ) : (
            <button
              className="btn small primary"
              onClick={() =>
                void markBlock(
                  block.id,
                  "done",
                  missed ? "Doch erledigt" : "Erledigt",
                )
              }
            >
              <IconCheck /> Geschafft
            </button>
          )}
          {!practice && (
            <button
              className="btn small"
              onClick={() =>
                void markBlock(
                  block.id,
                  "partial",
                  "Teilweise erledigt. Den Rest plant Orbit heute Nacht für die nächsten Tage ein.",
                )
              }
            >
              ◐ Teilweise
            </button>
          )}
          {!missed && (
            <button
              className="btn small ghost"
              onClick={() =>
                void markBlock(
                  block.id,
                  "missed",
                  replanAt
                    ? `Okay. Orbit plant das um ${replanAt} neu ein.`
                    : "Als nicht geschafft markiert",
                )
              }
            >
              <IconX /> Nicht geschafft
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
