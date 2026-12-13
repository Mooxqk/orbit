// Freunde: Status teilen, Treffen ausmachen (Mensa, zusammen lernen, PSE-Gruppenarbeit), Gruppen mit gemeinsamer Notiz.
// Alle Konten liegen auf demselben Orbit-Server; befreunden kann man sich nur mit Konten dort.
import { useState } from "react";
import { act, del, post, put, toast } from "../lib/api";
import { useApi } from "../lib/useApi";
import { fromLocalInput, plural, toLocalInput } from "../lib/format";
import {
  avatarColor,
  defaultStart,
  DURATIONS,
  kindDefaults,
  KINDS,
  openInvites,
  PLACES,
  STATUS_PRESETS,
  statusLine,
  untilFor,
  type Group,
  type Meetup,
  type MeetupKind,
  type SocialOverview,
  type StatusDuration,
  type StatusPreset,
} from "../lib/social";
import { Link } from "../lib/router";
import { isOwner } from "../components/nav";
import { Empty, ErrorBox, Field, PageHead, Seg, Sheet, Spinner, Toggle } from "../components/ui";
import { IconEdit, IconPlus, IconTrash, IconX } from "../components/Icons";
import { Avatar, MeetupItem } from "../components/SocialBits";

function StatusCard({ o }: { o: SocialOverview }) {
  const [dur, setDur] = useState<StatusDuration>("3h");
  const [untilTime, setUntilTime] = useState("18:00");
  const [text, setText] = useState("");
  const [emoji, setEmoji] = useState("");
  const [editing, setEditing] = useState(false);
  const s = o.me.status;
  const presets = o.prefs.presets ?? STATUS_PRESETS;
  const set = (e: string | null, t: string) => {
    if (!t.trim()) return toast("Was machst du gerade?");
    if (dur === "until" && !untilTime) return toast("Bis wann?");
    void act(() => put("/social/status", { emoji: e, text: t.trim(), until: untilFor(dur, new Date(), untilTime) }), "Status gesetzt").then((r) => {
      if (r) {
        setText("");
        setEmoji("");
      }
    });
  };
  const savePresets = (list: StatusPreset[] | null, ok?: string) => void act(() => put("/social/prefs", { presets: list }), ok);
  const addPreset = () => {
    if (!text.trim()) return toast("Erst oben einen Status eintippen.");
    if (presets.some((p) => p.text === text.trim())) return toast("Diese Vorlage gibt es schon.");
    savePresets([...presets, { emoji: emoji.trim() || null, text: text.trim() }], "Als Vorlage gespeichert");
  };
  const current = s.source === "set" || s.source === "live";
  return (
    <div className="card">
      <div className="card-title">
        Dein Status
        <button className="btn small ghost" onClick={() => setEditing(!editing)} aria-pressed={editing}>
          {editing ? "Fertig" : <><IconEdit /> Vorlagen</>}
        </button>
      </div>
      <div className="hstack" style={{ flexWrap: "nowrap", gap: 12 }}>
        <Link to="/mehr/profil" className="me-link" aria-label="Profil und Profilbild bearbeiten">
          <Avatar person={o.me} status={s} size={44} />
        </Link>
        <div className="grow" style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{current ? `${s.emoji ? `${s.emoji} ` : ""}${statusLine(s)}` : "Kein Status"}</div>
          <div className="small muted">
            {s.source === "live"
              ? o.prefs.shareTimer
                ? "Kommt von deinem Timer. Deine Freunde sehen das gerade."
                : "Kommt von deinem Timer. Deine Freunde sehen ihn nicht."
              : s.source === "set"
                ? "Sehen alle deine Freunde."
                : "Setz einen, damit deine Freunde wissen, was du machst."}
          </div>
        </div>
        {s.source === "set" && (
          <button className="btn small ghost" onClick={() => void act(() => del("/social/status"), "Status gelöscht")} aria-label="Status löschen">
            <IconX />
          </button>
        )}
      </div>
      <div className="status-presets">
        {presets.map((p, i) =>
          editing ? (
            <span key={`${p.text}-${i}`} className="btn small preset-edit">
              {p.emoji ? `${p.emoji} ` : ""}
              {p.text}
              <button type="button" className="preset-x" aria-label={`Vorlage „${p.text}“ entfernen`} onClick={() => savePresets(presets.filter((_, j) => j !== i))}>
                <IconX />
              </button>
            </span>
          ) : (
            <button key={`${p.text}-${i}`} className="btn small" onClick={() => set(p.emoji, p.text)}>
              {p.emoji ? `${p.emoji} ` : ""}
              {p.text}
            </button>
          ),
        )}
        {presets.length === 0 && <span className="small muted">Keine Vorlagen.</span>}
      </div>
      {editing && (
        <div className="small muted" style={{ marginTop: 8 }}>
          Neue Vorlage: unten Emoji und Text eintippen, dann ☆ drücken.{" "}
          {o.prefs.presets && (
            <button className="link-btn" onClick={() => savePresets(null, "Vorlagen zurückgesetzt")}>
              Standard wiederherstellen
            </button>
          )}
        </div>
      )}
      <div className="status-form">
        <Field label="Emoji">
          <input className="input" value={emoji} maxLength={4} placeholder="💬" onChange={(e) => setEmoji(e.target.value)} />
        </Field>
        <Field label="Eigener Status">
          <input className="input" value={text} maxLength={80} placeholder="z. B. Wer hat OS-Blatt 9, Aufgabe 3?" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && set(emoji || null, text)} />
        </Field>
        <button className="btn" onClick={() => set(emoji || null, text)} disabled={!text.trim()}>
          Setzen
        </button>
        <button className="btn ghost" onClick={addPreset} disabled={!text.trim()} aria-label="Als Vorlage speichern">
          ☆
        </button>
      </div>
      <div className="hstack mt small status-dur">
        <span className="muted">Gilt</span>
        <Seg value={dur} options={DURATIONS} onChange={setDur} />
        {dur === "until" && <input className="input until-time" type="time" value={untilTime} aria-label="Bis wann" onChange={(e) => setUntilTime(e.target.value)} />}
      </div>
    </div>
  );
}

interface Preset {
  kind?: MeetupKind;
  invite?: string[];
  groupId?: number | null;
  /** vorhandenes Treffen ändern */
  edit?: Meetup;
}

const EMOJIS = ["🍽️", "📚", "👥", "✨", "☕", "🍕", "🏓", "🎮", "💻", "🧠"];

function MeetupSheet({ o, preset, onClose }: { o: SocialOverview; preset: Preset | null; onClose: () => void }) {
  const edit = preset?.edit ?? null;
  const initialKind = edit?.kind ?? preset?.kind ?? (preset?.groupId ? "gruppe" : "mensa");
  const initial = kindDefaults(initialKind, o.prefs);
  const [kind, setKind] = useState<MeetupKind>(initialKind);
  const [start, setStart] = useState(() => toLocalInput(edit ? new Date(edit.start) : defaultStart(initialKind)));
  const [minutes, setMinutes] = useState(edit ? Math.round((new Date(edit.end).getTime() - new Date(edit.start).getTime()) / 60_000) : initial.minutes);
  const [title, setTitle] = useState(edit?.title ?? "");
  const [emoji, setEmoji] = useState(edit?.emoji ?? "");
  const [place, setPlace] = useState(edit ? (edit.place ?? "") : initial.place);
  const [note, setNote] = useState(edit?.note ?? "");
  const [groupId, setGroupId] = useState<number | null>(edit?.group?.id ?? preset?.groupId ?? null);
  const [invite, setInvite] = useState<string[]>(edit ? [] : (preset?.invite ?? (o.friends.length === 1 ? [o.friends[0].id] : [])));
  const [busy, setBusy] = useState(false);
  const kindEmoji = (k: MeetupKind) => KINDS.find((x) => x.value === k)!.emoji;

  const pickKind = (k: MeetupKind) => {
    const info = kindDefaults(k, o.prefs);
    const prev = kindDefaults(kind, o.prefs);
    setKind(k);
    setMinutes(info.minutes);
    if (!place || place === prev.place) setPlace(info.place);
    if (emoji === kindEmoji(kind)) setEmoji("");
    if (toLocalInput(defaultStart(kind)) === start) setStart(toLocalInput(defaultStart(k)));
  };
  const group = o.groups.find((g) => g.id === groupId) ?? null;
  const already = new Set(edit?.people.map((p) => p.id) ?? []);
  const places = [...new Set([...(o.places ?? []), ...PLACES])];
  const save = async () => {
    const s = fromLocalInput(start);
    if (!s) return toast("Wann soll es sein?");
    if (!edit && !group && invite.length === 0) return toast("Wen willst du einladen?");
    setBusy(true);
    const end = new Date(new Date(s).getTime() + Math.max(15, minutes) * 60_000).toISOString();
    const common = { title: title.trim() || null, emoji: emoji.trim() || null, place: place.trim() || null, start: s, end, note: note.trim() || null };
    const ok = edit
      ? await act(() => put(`/social/meetups/${edit.id}`, { ...common, invite }), "Treffen geändert")
      : await act(() => post("/social/meetups", { ...common, kind, invite: group ? [] : invite, groupId: group?.id ?? null }), "Einladung verschickt");
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Sheet open onClose={onClose} title={edit ? "Treffen ändern" : "Treffen vorschlagen"}>
      <div className="stack" style={{ gap: 12 }}>
        {!edit && (
          <div className="kind-pick" role="group" aria-label="Art">
            {KINDS.map((k) => (
              <button key={k.value} type="button" className={`btn small${kind === k.value ? " primary" : ""}`} aria-pressed={kind === k.value} onClick={() => pickKind(k.value)}>
                {k.emoji} {k.label}
              </button>
            ))}
          </div>
        )}
        <div className="field-row">
          <Field label="Wann">
            <input className="input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="Dauer (min)">
            <input className="input" type="number" min={15} max={600} step={15} value={minutes} onChange={(e) => setMinutes(Number(e.target.value) || 60)} />
          </Field>
        </div>
        <Field label="Wo">
          <input className="input" list="meetup-places" value={place} placeholder="Ort (optional)" onChange={(e) => setPlace(e.target.value)} />
          <datalist id="meetup-places">
            {places.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Field>
        <div className="field-row" style={{ gridTemplateColumns: "88px 1fr" }}>
          <Field label="Emoji">
            <input className="input" value={emoji} maxLength={4} placeholder={kindEmoji(kind)} onChange={(e) => setEmoji(e.target.value)} />
          </Field>
          <Field label="Titel (optional)">
            <input className="input" value={title} maxLength={60} placeholder={kind === "gruppe" ? "z. B. PSE: Entwurf besprechen" : KINDS.find((k) => k.value === kind)!.label} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </div>
        <div className="kind-pick emoji-pick" aria-label="Emoji wählen">
          {EMOJIS.map((e) => (
            <button key={e} type="button" className={`btn small${(emoji || kindEmoji(kind)) === e ? " primary" : ""}`} onClick={() => setEmoji(e === kindEmoji(kind) ? "" : e)} aria-label={`Emoji ${e}`}>
              {e}
            </button>
          ))}
        </div>
        <div>
          <div className="field-label small muted">{edit ? "Dazu einladen" : "Wer"}</div>
          {!edit && o.groups.length > 0 && (
            <div className="kind-pick" style={{ marginBottom: 8 }}>
              <button type="button" className={`btn small${!group ? " primary" : ""}`} aria-pressed={!group} onClick={() => setGroupId(null)}>
                Freunde wählen
              </button>
              {o.groups.map((g) => (
                <button key={g.id} type="button" className={`btn small${groupId === g.id ? " primary" : ""}`} aria-pressed={groupId === g.id} onClick={() => setGroupId(g.id)}>
                  {g.emoji ?? "👥"} {g.name}
                </button>
              ))}
            </div>
          )}
          {!edit && group ? (
            <div className="small muted">Eingeladen werden alle aus „{group.name}“: {group.members.filter((m) => m.id !== o.me.id).map((m) => m.name).join(", ") || "noch niemand außer dir"}.</div>
          ) : (
            <div className="kind-pick">
              {o.friends.map((f) => {
                if (already.has(f.id)) return null;
                const on = invite.includes(f.id);
                return (
                  <button key={f.id} type="button" className={`btn small${on ? " primary" : ""}`} aria-pressed={on} onClick={() => setInvite(on ? invite.filter((x) => x !== f.id) : [...invite, f.id])}>
                    {f.name}
                  </button>
                );
              })}
              {edit && o.friends.every((f) => already.has(f.id)) && <span className="small muted">Alle Freunde sind schon eingeladen.</span>}
            </div>
          )}
        </div>
        <Field label="Notiz (optional)">
          <input className="input" value={note} maxLength={300} placeholder={kind === "mensa" ? "z. B. Treffpunkt vor Linie 6" : "z. B. Laptop mitbringen"} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <div className="small muted">
          {edit
            ? "Ändern sich Zeit oder Ort, bekommen alle, die nicht abgesagt haben, eine Mitteilung."
            : "Deine Freunde bekommen eine Mitteilung. Wer zusagt, dem hält Orbit die Zeit im Lernplan frei. Dauer und Ort merkt sich Orbit fürs nächste Mal."}
        </div>
        <button className="btn primary block" disabled={busy} onClick={() => void save()}>
          {edit ? "Speichern" : "Einladen"}
        </button>
      </div>
    </Sheet>
  );
}

function GroupSheet({ o, group, onClose }: { o: SocialOverview; group: Group | null; onClose: () => void }) {
  const [name, setName] = useState(group?.name ?? "");
  const [emoji, setEmoji] = useState(group?.emoji ?? "👥");
  const [members, setMembers] = useState<string[]>([]);
  const inGroup = new Set(group?.members.map((m) => m.id) ?? []);
  const candidates = o.friends.filter((f) => !inGroup.has(f.id));
  const save = async () => {
    if (!name.trim()) return toast("Wie heißt die Gruppe?");
    const ok = group
      ? await act(() => put(`/social/groups/${group.id}`, { name: name.trim(), emoji: emoji.trim() || null, add: members }), "Gespeichert")
      : await act(() => post("/social/groups", { name: name.trim(), emoji: emoji.trim() || null, members }), "Gruppe angelegt");
    if (ok) onClose();
  };
  return (
    <Sheet open onClose={onClose} title={group ? "Gruppe bearbeiten" : "Neue Gruppe"}>
      <div className="stack" style={{ gap: 12 }}>
        <div className="field-row" style={{ gridTemplateColumns: "72px 1fr" }}>
          <Field label="Emoji">
            <input className="input" value={emoji} maxLength={4} onChange={(e) => setEmoji(e.target.value)} />
          </Field>
          <Field label="Name">
            <input className="input" value={name} maxLength={40} placeholder="z. B. PSE-Team" autoFocus={!group} onChange={(e) => setName(e.target.value)} />
          </Field>
        </div>
        <div>
          <div className="field-label small muted">{group ? "Dazuholen" : "Wer ist dabei"}</div>
          {candidates.length === 0 ? (
            <div className="small muted">{o.friends.length ? "Alle deine Freunde sind schon drin." : "Erst Freunde hinzufügen, dann kannst du sie in Gruppen holen."}</div>
          ) : (
            <div className="kind-pick">
              {candidates.map((f) => {
                const on = members.includes(f.id);
                return (
                  <button key={f.id} type="button" className={`btn small${on ? " primary" : ""}`} aria-pressed={on} onClick={() => setMembers(on ? members.filter((x) => x !== f.id) : [...members, f.id])}>
                    {f.name}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <button className="btn primary block" onClick={() => void save()}>
          {group ? "Speichern" : "Gruppe anlegen"}
        </button>
        {group && (
          <button
            className="btn danger block"
            onClick={() => {
              if (!confirm(`„${group.name}“ verlassen?`)) return;
              void act(() => post(`/social/groups/${group.id}/leave`), "Gruppe verlassen").then((r) => r && onClose());
            }}
          >
            Gruppe verlassen
          </button>
        )}
      </div>
    </Sheet>
  );
}

function GroupCard({ g, me, onEdit, onMeet }: { g: Group; me: string; onEdit: () => void; onMeet: () => void }) {
  const [note, setNote] = useState(g.note ?? "");
  const dirty = note !== (g.note ?? "");
  return (
    <div className="group-card">
      <div className="hstack between" style={{ flexWrap: "nowrap" }}>
        <div style={{ fontWeight: 600, minWidth: 0 }}>
          {g.emoji ?? "👥"} {g.name}
        </div>
        <div className="hstack" style={{ flexWrap: "nowrap", gap: 4 }}>
          <button className="btn small" onClick={onMeet}>
            Treffen
          </button>
          <button className="btn small ghost" onClick={onEdit} aria-label={`${g.name} bearbeiten`}>
            <IconEdit />
          </button>
        </div>
      </div>
      <div className="hstack small muted" style={{ marginTop: 4, gap: 8, flexWrap: "nowrap" }}>
        <span className="avatar-stack" aria-hidden>
          {g.members.slice(0, 5).map((m) => (
            <Avatar key={m.id} person={m} size={22} />
          ))}
        </span>
        <span>{g.members.map((m) => (m.id === me ? "du" : m.name)).join(", ")}</span>
      </div>
      <textarea
        className="input group-note"
        rows={2}
        value={note}
        maxLength={2000}
        placeholder="Gemeinsame Notiz: Repo-Link, nächste Abgabe, wer macht was …"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => dirty && void act(() => put(`/social/groups/${g.id}`, { note }), "Notiz gespeichert")}
      />
    </div>
  );
}

export function Friends() {
  const { data: o, error, reload } = useApi<SocialOverview>("/social");
  const [meet, setMeet] = useState<Preset | null>(null);
  const [groupEdit, setGroupEdit] = useState<Group | "new" | null>(null);

  if (error && !o) return <><PageHead title="Freunde" /><ErrorBox error={error} onRetry={reload} /></>;
  if (!o) return <><PageHead title="Freunde" /><Spinner /></>;

  const invites = openInvites(o);
  const upcoming = o.meetups.filter((m) => m.mine || m.myResponse !== null);
  const active = o.friends.filter((f) => f.status.source === "live" || f.status.source === "set").length;
  const sub = o.friends.length
    ? `${plural(o.friends.length, "Freund", "Freunde")}${active ? `, ${active} gerade aktiv` : ""}`
    : "Status teilen und zusammen in die Mensa";

  return (
    <>
      <PageHead title="Freunde" sub={sub}>
        {o.friends.length > 0 && (
          <button className="btn primary small" onClick={() => setMeet({})}>
            <IconPlus /> Treffen
          </button>
        )}
      </PageHead>

      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="stack" style={{ gap: 14 }}>
          {invites.length > 0 && (
            <div className="card invite-card">
              <div className="card-title">{invites.length === 1 ? "Einladung" : `${invites.length} Einladungen`}</div>
              <div className="stack" style={{ gap: 10 }}>
                {invites.map((m) => (
                  <MeetupItem key={m.id} m={m} />
                ))}
              </div>
            </div>
          )}

          <StatusCard o={o} />

          <div className="card">
            <div className="card-title">
              Treffen
              {o.friends.length > 0 && (
                <button className="btn small ghost" onClick={() => setMeet({})}>
                  <IconPlus /> Vorschlagen
                </button>
              )}
            </div>
            {upcoming.length === 0 ? (
              <Empty>
                {o.friends.length
                  ? "Nichts ausgemacht. Schlag deinen Freunden Mensa, Lernen oder Gruppenarbeit vor."
                  : "Sobald du Freunde hast, kannst du hier Treffen ausmachen."}
              </Empty>
            ) : (
              <div className="stack" style={{ gap: 10 }}>
                {upcoming.map((m) => (
                  <MeetupItem key={m.id} m={m} onEdit={() => setMeet({ edit: m })} />
                ))}
              </div>
            )}
            {o.friends.length > 0 && (
              <div className="quick-meet">
                {KINDS.slice(0, 3).map((k) => (
                  <button key={k.value} className="btn small" onClick={() => setMeet({ kind: k.value })}>
                    {k.emoji} {k.value === "mensa" ? "Mensa?" : k.value === "lernen" ? "Zusammen lernen?" : "Gruppenarbeit?"}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="stack" style={{ gap: 14 }}>
          <div className="card flat">
            <div className="card-title" style={{ padding: "16px 16px 0" }}>
              Freunde
            </div>
            {o.friends.length === 0 ? (
              <div style={{ padding: "0 16px 16px" }}>
                <Empty>Noch keine Freunde in Orbit. Schick unten jemandem eine Anfrage.</Empty>
              </div>
            ) : (
              <div className="list">
                {o.friends.map((f) => (
                  <div key={f.id} className="row">
                    <Avatar person={f} status={f.status} />
                    <div className="grow">
                      <div className="title">{f.name}</div>
                      <div className="meta">
                        {f.status.emoji ? `${f.status.emoji} ` : ""}
                        {statusLine(f.status)}
                      </div>
                    </div>
                    <button className="btn small" onClick={() => setMeet({ invite: [f.id], kind: f.status.emoji === "🍽️" ? "mensa" : undefined })} aria-label={`${f.name} einladen`}>
                      Einladen
                    </button>
                    <button
                      className="btn small ghost"
                      aria-label={`Freundschaft mit ${f.name} beenden`}
                      onClick={() => confirm(`Freundschaft mit ${f.name} beenden? Ihr seht dann gegenseitig keinen Status mehr.`) && void act(() => del(`/social/friends/${f.id}`), "Freundschaft beendet")}
                    >
                      <IconTrash />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {(o.incoming.length > 0 || o.outgoing.length > 0 || o.others.length > 0) && (
            <div className="card flat">
              {o.incoming.length > 0 && (
                <>
                  <div className="card-title" style={{ padding: "16px 16px 0" }}>
                    Anfragen an dich
                  </div>
                  <div className="list">
                    {o.incoming.map((p) => (
                      <div key={p.id} className="row">
                        <Avatar person={p} />
                        <div className="grow title">{p.name}</div>
                        <button className="btn small primary" onClick={() => void act(() => post(`/social/requests/${p.id}/accept`), `Du bist jetzt mit ${p.name} befreundet`)}>
                          Annehmen
                        </button>
                        <button className="btn small ghost" aria-label={`Anfrage von ${p.name} ablehnen`} onClick={() => void act(() => del(`/social/friends/${p.id}`), "Abgelehnt")}>
                          <IconX />
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {o.outgoing.length > 0 && (
                <>
                  <div className="card-title" style={{ padding: "16px 16px 0" }}>
                    Gesendet
                  </div>
                  <div className="list">
                    {o.outgoing.map((p) => (
                      <div key={p.id} className="row">
                        <Avatar person={p} />
                        <div className="grow">
                          <div className="title">{p.name}</div>
                          <div className="meta">wartet auf Antwort</div>
                        </div>
                        <button className="btn small ghost" onClick={() => void act(() => del(`/social/friends/${p.id}`), "Zurückgezogen")}>
                          Zurückziehen
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {o.others.length > 0 && (
                <>
                  <div className="card-title" style={{ padding: "16px 16px 0" }}>
                    Auch auf diesem Orbit
                  </div>
                  <div className="list">
                    {o.others.map((p) => (
                      <div key={p.id} className="row">
                        <Avatar person={p} />
                        <div className="grow title">{p.name}</div>
                        <button className="btn small" onClick={() => void act(() => post("/social/requests", { to: p.id }), "Anfrage gesendet")}>
                          <IconPlus /> Anfrage
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {o.others.length === 0 && o.friends.length === 0 && o.incoming.length === 0 && o.outgoing.length === 0 && (
            <div className="card">
              <div className="card-title">So kommen Freunde dazu</div>
              <div className="small">
                {isOwner() ? (
                  <>
                    Freunde brauchen ein eigenes Konto auf deinem Orbit. Leg es unter <Link to="/mehr/konten">Einstellungen › Konten für Freunde</Link> an. Danach erscheinen sie hier und du kannst ihnen eine Anfrage schicken.
                  </>
                ) : (
                  "Außer dir hat noch niemand ein Konto auf diesem Orbit. Wer den Server betreibt, kann weitere Konten anlegen."
                )}
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-title">
              Gruppen
              {o.friends.length > 0 && (
                <button className="btn small ghost" onClick={() => setGroupEdit("new")}>
                  <IconPlus /> Neue Gruppe
                </button>
              )}
            </div>
            {o.groups.length === 0 ? (
              <Empty>Für dein PSE-Team oder die Lerngruppe: gemeinsame Notiz und Treffen für alle mit einem Tipp.</Empty>
            ) : (
              <div className="stack" style={{ gap: 12 }}>
                {o.groups.map((g) => (
                  <GroupCard key={`${g.id}:${g.note ?? ""}`} g={g} me={o.me.id} onEdit={() => setGroupEdit(g)} onMeet={() => setMeet({ groupId: g.id, kind: "gruppe" })} />
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">Teilen</div>
            <div className="stack" style={{ gap: 12 }}>
              <div className="hstack between">
                <div>
                  <div>Timer zeigen</div>
                  <div className="small muted">Läuft dein Timer, sehen Freunde zum Beispiel „lernt OS seit 40 min“.</div>
                </div>
                <Toggle checked={o.prefs.shareTimer} onChange={(v) => void act(() => put("/social/prefs", { shareTimer: v }))} label="Timer zeigen" />
              </div>
              <div className="hstack between">
                <div>
                  <div>Treffen im Lernplan</div>
                  <div className="small muted">Zugesagte Treffen hält der Lernplan frei und sie stehen in deinem Tagesablauf.</div>
                </div>
                <Toggle checked={o.prefs.meetupsInPlan} onChange={(v) => void act(() => put("/social/prefs", { meetupsInPlan: v }))} label="Treffen im Lernplan" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {meet && <MeetupSheet o={o} preset={meet} onClose={() => setMeet(null)} />}
      {groupEdit && <GroupSheet o={o} group={groupEdit === "new" ? null : groupEdit} onClose={() => setGroupEdit(null)} />}
    </>
  );
}
