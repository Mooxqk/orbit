// Heute: offene Einladungen, Freundschaftsanfragen und wer gerade was macht. Ohne Freunde unsichtbar.
import { Link } from "../lib/router";
import { useApi } from "../lib/useApi";
import { openInvites, statusLine, type SocialOverview } from "../lib/social";
import { Avatar, MeetupItem } from "./SocialBits";

export function FriendsCard() {
  const o = useApi<SocialOverview>("/social").data;
  if (!o) return null;
  const invites = openInvites(o);
  const active = o.friends.filter((f) => f.status.source === "live" || f.status.source === "set").slice(0, 4);
  if (!invites.length && !o.incoming.length && !active.length) return null;
  return (
    <div className="card">
      <div className="card-title">
        Freunde
        <Link to="/freunde" className="small muted">
          {o.incoming.length ? `${o.incoming.length} ${o.incoming.length === 1 ? "Anfrage" : "Anfragen"}` : "Alle"}
        </Link>
      </div>
      <div className="friends-today">
        {invites.map((m) => (
          <MeetupItem key={m.id} m={m} compact />
        ))}
        {active.map((f) => (
          <Link key={f.id} to="/freunde" className="friend-mini">
            <Avatar person={f} status={f.status} size={28} />
            <span className="txt">
              <b>{f.name}</b> <span className="muted">{f.status.emoji ? `${f.status.emoji} ` : ""}{statusLine(f.status)}</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
