// Bausteine für Freunde: Avatar und ein Treffen mit Zu- und Absage (Freunde-Seite und Heute).
import { useState } from "react";
import { act, del, post } from "../lib/api";
import { useApi } from "../lib/useApi";
import { ymd } from "../lib/format";
import type { MensaResponse } from "../lib/types";
import { avatarColor, meetupWhen, type FriendStatus, type Meetup, type Person } from "../lib/social";
import { IconCheck, IconEdit, IconTrash, IconX } from "./Icons";

export function Avatar({ person, status, size = 36 }: { person: Person; status?: FriendStatus; size?: number }) {
  const dot = status?.source === "live" ? "live" : status?.source === "set" ? "set" : null;
  return (
    <span className="avatar" style={{ width: size, height: size, background: person.color ?? avatarColor(person.id), fontSize: size * 0.42 }} aria-hidden>
      {person.avatar ? <img className="avatar-img" src={person.avatar} alt="" loading="lazy" decoding="async" /> : person.name.trim().charAt(0).toUpperCase() || "?"}
      {dot && <span className={`avatar-dot ${dot}`} />}
    </span>
  );
}

/** Wer kommt: Namen mit ✓, ✗ oder ? */
function People({ m }: { m: Meetup }) {
  return (
    <div className="people">
      {m.people.map((p) => (
        <span key={p.id} className={`person-chip ${p.response ?? "open"}`} title={p.response === "yes" ? "dabei" : p.response === "no" ? "kann nicht" : "noch keine Antwort"}>
          <Avatar person={p} size={18} />
          {p.response === "yes" ? "✓" : p.response === "no" ? "✗" : "?"} {p.name}
        </span>
      ))}
    </div>
  );
}

/** Linien des Mensa-Plans an dem Tag, an dem das Treffen ist (nach Name gruppiert, geschlossene weggelassen) */
function LinePicker({ m, vote }: { m: Meetup; vote: (line: string) => void }) {
  const { data } = useApi<MensaResponse>("/mensa");
  const [text, setText] = useState("");
  const day = data?.days.find((d) => d.date === ymd(new Date(m.start)));
  const names = [...new Set((day?.filtered.lines ?? []).filter((l) => !l.closed && l.meals.length > 0).map((l) => l.name))];
  const send = (line: string) => {
    if (!line.trim()) return;
    vote(line.trim());
    setText("");
  };
  return (
    <div className="stack" style={{ gap: 8, marginTop: 8 }}>
      {names.length > 0 && (
        <div className="people">
          {names.map((n) => (
            <button key={n} className="chip" onClick={() => send(n)}>
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="hstack" style={{ gap: 8, flexWrap: "nowrap" }}>
        <input className="input" style={{ minWidth: 0 }} value={text} maxLength={80} placeholder="Andere Linie, z. B. Linie 3" aria-label="Linie vorschlagen" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && send(text)} />
        <button className="btn small primary" style={{ flex: "none" }} disabled={!text.trim()} onClick={() => send(text)}>
          Vorschlagen
        </button>
      </div>
    </div>
  );
}

/** Mensa-Treffen: sich auf eine Linie einigen (Vorschläge antippen = dafür, nochmal = zurücknehmen) */
function MeetupLine({ m }: { m: Meetup }) {
  const [picking, setPicking] = useState(false);
  const vote = (line: string | null) => {
    void act(() => post(`/social/meetups/${m.id}/line`, { line }), line === null ? "Stimme zurückgenommen" : "Vorschlag eingetragen");
    setPicking(false);
  };
  const same = (a: string | null, b: string) => a !== null && a.toLowerCase() === b.toLowerCase();
  return (
    <div className="meetup-line">
      <div className="hstack" style={{ gap: 6 }}>
        <span className="tiny muted">Linie</span>
        {m.agreedLine && <span className="chip eaten-chip">Einig: {m.agreedLine}</span>}
      </div>
      <div className="people">
        {m.lines.map((l) => {
          const mine = same(m.myLine, l.line);
          return (
            <button key={l.line} className={`chip${mine ? " on" : ""}`} aria-pressed={mine} title={mine ? "Stimme zurücknehmen" : "Dafür"} onClick={() => vote(mine ? null : l.line)}>
              {l.line} · {l.names.join(", ")}
            </button>
          );
        })}
        <button className="chip" aria-expanded={picking} onClick={() => setPicking(!picking)}>
          {picking ? "Schließen" : "Linie vorschlagen"}
        </button>
      </div>
      {picking && <LinePicker m={m} vote={vote} />}
    </div>
  );
}

export function MeetupItem({ m, compact = false, onEdit }: { m: Meetup; compact?: boolean; onEdit?: () => void }) {
  const respond = (response: "yes" | "no") => void act(() => post(`/social/meetups/${m.id}/respond`, { response }), response === "yes" ? "Zugesagt" : "Abgesagt");
  const cancel = () => {
    if (!confirm(`„${m.title}“ absagen? Alle, die zugesagt haben, bekommen eine Mitteilung.`)) return;
    void act(() => del(`/social/meetups/${m.id}`), "Treffen abgesagt");
  };
  const open = !m.mine && m.myResponse === null;
  return (
    <div className={`meetup${open ? " open" : ""}${m.myResponse === "no" ? " declined" : ""}`}>
      <div className="meetup-emoji" aria-hidden>
        {m.emoji}
      </div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="title">
          {m.title}
          {m.group && <span className="muted"> · {m.group.name}</span>}
        </div>
        <div className="meta">
          {meetupWhen(m)}
          {m.place ? ` · ${m.place}` : ""}
          {!m.mine && ` · von ${m.creator.name}`}
        </div>
        {!compact && m.note && <div className="small" style={{ marginTop: 4 }}>{m.note}</div>}
        {!compact && <People m={m} />}
        {!compact && m.kind === "mensa" && m.myResponse !== "no" && <MeetupLine m={m} />}
        {compact && <div className="tiny muted" style={{ marginTop: 2 }}>{m.people.filter((p) => p.response === "yes").map((p) => p.name).join(", ")} dabei</div>}
      </div>
      <div className="meetup-actions">
        {!m.mine && (
          <>
            <button className={`btn small${m.myResponse === "yes" ? " primary" : ""}`} aria-pressed={m.myResponse === "yes"} onClick={() => respond("yes")}>
              <IconCheck /> Dabei
            </button>
            <button className={`btn small${m.myResponse === "no" ? " danger" : ""}`} aria-pressed={m.myResponse === "no"} onClick={() => respond("no")} aria-label="Kann nicht">
              <IconX />
              {!compact && " Kann nicht"}
            </button>
          </>
        )}
        {m.mine && !compact && onEdit && (
          <button className="btn small ghost" onClick={onEdit} aria-label="Treffen ändern">
            <IconEdit /> Ändern
          </button>
        )}
        {m.mine && !compact && (
          <button className="btn small ghost" onClick={cancel} aria-label="Treffen absagen">
            <IconTrash /> Absagen
          </button>
        )}
      </div>
    </div>
  );
}
