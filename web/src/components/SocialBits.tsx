// Bausteine für Freunde: Avatar und ein Treffen mit Zu- und Absage (Freunde-Seite und Heute).
import { act, del, post } from "../lib/api";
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
