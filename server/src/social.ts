// Freunde: Konten auf demselben Orbit-Server können sich befreunden, sehen gegenseitig ihren Status
// (selbst gesetzt oder live vom Timer), verabreden sich zu Treffen (Mensa, zusammen lernen, Gruppenarbeit)
// und bilden Gruppen (z. B. das PSE-Team). Alles liegt in der Hauptdatenbank, weil sie alle Konten kennt.
// Wer eine Anfrage stellt, steht im AsyncLocalStorage des Kontos (currentAccount).

import type { Db } from "./db.js";
import { currentAccount, MAIN_ID } from "./accounts.js";
import { runningEntry } from "./services/timetracking.js";
import { lastSeen } from "./services/presence.js";
import type { PushPayload } from "./services/push.js";
import { ProfileStore } from "./profile.js";

export interface SocialAccount {
  id: string;
  name: string;
  /** Adresse des Profilbilds (null: Anfangsbuchstabe) und gewählte Farbe */
  avatar?: string | null;
  color?: string | null;
}

export interface SocialTenant extends SocialAccount {
  db: Db;
}

export type MeetupKind = "mensa" | "lernen" | "gruppe" | "sonst";

export const MEETUP_KINDS: Record<MeetupKind, { emoji: string; label: string; minutes: number }> = {
  mensa: { emoji: "🍽️", label: "Mensa", minutes: 45 },
  lernen: { emoji: "📚", label: "Zusammen lernen", minutes: 120 },
  gruppe: { emoji: "👥", label: "Gruppenarbeit", minutes: 120 },
  sonst: { emoji: "✨", label: "Treffen", minutes: 60 },
};

export interface StatusPreset {
  emoji: string | null;
  text: string;
}

export interface SocialPrefs {
  /** Laufender Timer erscheint bei Freunden als „lernt gerade …“ */
  shareTimer: boolean;
  /** Zugesagte Treffen hält der Lernplan frei und sie stehen im Tagesablauf */
  meetupsInPlan: boolean;
  /** eigene Status-Vorlagen (null: die eingebauten) */
  presets: StatusPreset[] | null;
  /** zuletzt gewählte Dauer und Ort pro Art (Vorschlag fürs nächste Treffen) */
  meetupDefaults: Partial<Record<MeetupKind, { minutes: number; place: string | null }>>;
}

export const DEFAULT_SOCIAL_PREFS: SocialPrefs = { shareTimer: true, meetupsInPlan: true, presets: null, meetupDefaults: {} };

export interface MeetupPatch {
  title?: string | null;
  emoji?: string | null;
  place?: string | null;
  start?: string;
  end?: string | null;
  note?: string | null;
  /** zusätzlich einladen */
  invite?: string[];
}

export interface FriendStatus {
  emoji: string | null;
  text: string;
  /** live: vom Timer; set: selbst gesetzt; seen: nur „zuletzt aktiv“ */
  source: "live" | "set" | "seen" | "none";
  since?: string;
  until?: string | null;
}

export interface MeetupView {
  id: number;
  kind: MeetupKind;
  emoji: string;
  title: string;
  place: string | null;
  start: string;
  end: string;
  note: string | null;
  creator: SocialAccount;
  mine: boolean;
  group: { id: number; name: string } | null;
  myResponse: "yes" | "no" | null;
  people: (SocialAccount & { response: "yes" | "no" | null })[];
  /** Vorgeschlagene Mensa-Linien: wer welche Linie will (Konto-IDs und Namen) */
  lines: { line: string; people: string[]; names: string[] }[];
  /** Meine Stimme */
  myLine: string | null;
  /** Linie, auf die sich alle Zugesagten (mindestens zwei) geeinigt haben */
  agreedLine: string | null;
}

interface MeetupRow {
  id: number;
  creator: string;
  kind: MeetupKind;
  title: string;
  place: string | null;
  starts_at: string;
  ends_at: string;
  note: string | null;
  emoji: string | null;
  group_id: number | null;
  cancelled: number;
}

export class SocialError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 = 400,
  ) {
    super(message);
  }
}

const pair = (x: string, y: string): [string, string] => (x < y ? [x, y] : [y, x]);
const hmText = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function whenText(start: Date, now = new Date()): string {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const day = sameDay(start, now) ? "heute" : sameDay(start, tomorrow) ? "morgen" : `${["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][start.getDay()]} ${start.getDate()}.${start.getMonth() + 1}.`;
  return `${day} um ${hmText(start)}`;
}

export class SocialHub {
  readonly profiles: ProfileStore;

  constructor(
    private readonly main: Db,
    private readonly opts: {
      /** alle Konten des Servers, Hauptkonto zuerst */
      tenants: () => SocialTenant[];
      /** Mitteilung an ein Konto (im Kontext des Kontos) */
      notify?: (accountId: string, payload: PushPayload) => void;
      /** Termine eines Kontos haben sich geändert (Lernplan prüfen) */
      changed?: (accountId: string) => void;
    },
  ) {
    this.profiles = new ProfileStore(main);
  }

  /** Wer fragt gerade? */
  me(): string {
    return currentAccount()?.id ?? MAIN_ID;
  }

  private tenant(id: string): SocialTenant | undefined {
    return this.opts.tenants().find((t) => t.id === id);
  }

  private account(id: string): SocialAccount {
    const t = this.tenant(id);
    return { id, name: t?.name ?? "Unbekannt", ...this.profiles.public(id) };
  }

  private notify(id: string, payload: PushPayload) {
    if (id === this.me()) return;
    try {
      this.opts.notify?.(id, payload);
    } catch (e) {
      console.warn("[freunde] Mitteilung:", (e as Error).message);
    }
  }

  private changed(ids: string[]) {
    for (const id of new Set(ids)) {
      try {
        this.opts.changed?.(id);
      } catch (e) {
        console.warn("[freunde] Lernplan:", (e as Error).message);
      }
    }
  }

  prefs(id = this.me()): SocialPrefs {
    const t = this.tenant(id);
    return { ...DEFAULT_SOCIAL_PREFS, ...(t?.db.getSetting<Partial<SocialPrefs>>("social.prefs", {}) ?? {}) };
  }

  setPrefs(patch: Partial<SocialPrefs>): SocialPrefs {
    const t = this.tenant(this.me());
    if (!t) throw new SocialError("Konto nicht gefunden", 404);
    const next = { ...this.prefs(), ...patch };
    t.db.setSetting("social.prefs", next);
    this.changed([t.id]);
    return next;
  }

  /* ------------------------------------------------------------ Freundschaften */

  friends(id = this.me()): string[] {
    return this.main
      .all<{ a: string; b: string }>("SELECT a, b FROM friendships WHERE status = 'accepted' AND (a = ? OR b = ?)", id, id)
      .map((r) => (r.a === id ? r.b : r.a))
      .filter((f) => this.tenant(f));
  }

  areFriends(x: string, y: string): boolean {
    const [a, b] = pair(x, y);
    return !!this.main.get("SELECT 1 FROM friendships WHERE a = ? AND b = ? AND status = 'accepted'", a, b);
  }

  request(to: string, now = new Date()) {
    const me = this.me();
    if (to === me) throw new SocialError("Mit dir selbst bist du schon befreundet.");
    const target = this.tenant(to);
    if (!target) throw new SocialError("Dieses Konto gibt es nicht.", 404);
    const [a, b] = pair(me, to);
    const row = this.main.get<{ status: string; requested_by: string }>("SELECT status, requested_by FROM friendships WHERE a = ? AND b = ?", a, b);
    if (row?.status === "accepted") return { status: "accepted" as const };
    // Hat der andere schon gefragt: annehmen statt doppelt fragen
    if (row && row.requested_by === to) return this.accept(to, now);
    this.main.run(
      "INSERT INTO friendships (a, b, status, requested_by, created_at) VALUES (?, ?, 'pending', ?, ?) ON CONFLICT(a, b) DO UPDATE SET status = 'pending', requested_by = excluded.requested_by, created_at = excluded.created_at",
      a,
      b,
      me,
      now.toISOString(),
    );
    this.notify(to, { title: "Neue Freundschaftsanfrage", body: `${this.account(me).name} möchte sich in Orbit mit dir befreunden.`, url: "/freunde", tag: `friend-${me}` });
    return { status: "pending" as const };
  }

  accept(from: string, now = new Date()) {
    const me = this.me();
    const [a, b] = pair(me, from);
    const r = this.main.run("UPDATE friendships SET status = 'accepted', accepted_at = ? WHERE a = ? AND b = ? AND status = 'pending' AND requested_by = ?", now.toISOString(), a, b, from);
    if (!r.changes) throw new SocialError("Keine offene Anfrage von diesem Konto.", 404);
    this.notify(from, { title: "Ihr seid jetzt befreundet", body: `${this.account(me).name} hat deine Anfrage angenommen.`, url: "/freunde", tag: `friend-${me}` });
    return { status: "accepted" as const };
  }

  /** Anfrage ablehnen, zurückziehen oder Freundschaft beenden; gemeinsame Gruppen bleiben bestehen */
  remove(other: string) {
    const [a, b] = pair(this.me(), other);
    return this.main.run("DELETE FROM friendships WHERE a = ? AND b = ?", a, b).changes > 0;
  }

  /* ------------------------------------------------------------ Status */

  setStatus(s: { emoji?: string | null; text: string; until?: string | null }, now = new Date()) {
    const text = s.text.trim().slice(0, 80);
    if (!text) return this.clearStatus();
    this.main.run(
      "INSERT INTO social_status (account, emoji, text, until, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(account) DO UPDATE SET emoji = excluded.emoji, text = excluded.text, until = excluded.until, updated_at = excluded.updated_at",
      this.me(),
      s.emoji?.trim() || null,
      text,
      s.until ?? null,
      now.toISOString(),
    );
    return this.statusOf(this.me(), now, true);
  }

  clearStatus() {
    this.main.run("DELETE FROM social_status WHERE account = ?", this.me());
    return { emoji: null, text: "", source: "none" } as FriendStatus;
  }

  /** Was macht das Konto gerade? Laufender Timer (wenn geteilt) vor selbst gesetztem Status vor „zuletzt aktiv“. */
  statusOf(id: string, now = new Date(), self = false): FriendStatus {
    const t = this.tenant(id);
    const set = this.main.get<{ emoji: string | null; text: string; until: string | null; updated_at: string }>("SELECT emoji, text, until, updated_at FROM social_status WHERE account = ?", id);
    const setValid = set && (!set.until || new Date(set.until) > now);
    if (t && (self || this.prefs(id).shareTimer)) {
      const run = runningEntry(t.db);
      if (run && now.getTime() - new Date(run.start_at).getTime() < 16 * 3_600_000) {
        const code = run.subject_id ? t.db.get<{ code: string }>("SELECT code FROM subjects WHERE id = ?", run.subject_id)?.code : undefined;
        const mins = Math.max(1, Math.round((now.getTime() - new Date(run.start_at).getTime()) / 60_000));
        const dur = mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60 ? `${mins % 60} min` : ""}`.trim();
        const what = activityText(run.activity, code);
        return { emoji: setValid ? set!.emoji : "⏱️", text: `${what} seit ${dur}${setValid ? ` · ${set!.text}` : ""}`, source: "live", since: run.start_at };
      }
    }
    if (setValid) return { emoji: set!.emoji, text: set!.text, source: "set", since: set!.updated_at, until: set!.until };
    const seen = t ? lastSeen(t.db) : null;
    if (seen) return { emoji: null, text: seenText(seen, now), source: "seen", since: seen.toISOString() };
    return { emoji: null, text: "noch nicht in Orbit gewesen", source: "none" };
  }

  /* ------------------------------------------------------------ Gruppen */

  groupsOf(id = this.me()) {
    const rows = this.main.all<{ id: number; name: string; emoji: string | null; note: string | null; created_by: string }>(
      "SELECT g.id, g.name, g.emoji, g.note, g.created_by FROM friend_groups g JOIN friend_group_members m ON m.group_id = g.id WHERE m.account = ? ORDER BY g.name",
      id,
    );
    return rows.map((g) => ({
      ...g,
      members: this.main
        .all<{ account: string }>("SELECT account FROM friend_group_members WHERE group_id = ?", g.id)
        .map((m) => this.account(m.account))
        .filter((m) => this.tenant(m.id)),
    }));
  }

  private requireMember(groupId: number) {
    if (!this.main.get("SELECT 1 FROM friend_group_members WHERE group_id = ? AND account = ?", groupId, this.me())) throw new SocialError("Du bist nicht in dieser Gruppe.", 403);
  }

  createGroup(g: { name: string; emoji?: string | null; members: string[] }, now = new Date()) {
    const me = this.me();
    const name = g.name.trim().slice(0, 40);
    if (!name) throw new SocialError("Wie heißt die Gruppe?");
    const bad = g.members.filter((m) => m !== me && !this.areFriends(me, m));
    if (bad.length) throw new SocialError("In eine Gruppe kannst du nur Freunde holen.");
    const id = this.main.run("INSERT INTO friend_groups (name, emoji, created_by, created_at) VALUES (?, ?, ?, ?)", name, g.emoji?.trim() || null, me, now.toISOString()).lastInsertRowid;
    for (const m of new Set([me, ...g.members])) this.main.run("INSERT OR IGNORE INTO friend_group_members (group_id, account) VALUES (?, ?)", id, m);
    for (const m of g.members) this.notify(m, { title: `Neue Gruppe: ${name}`, body: `${this.account(me).name} hat dich in die Gruppe „${name}“ geholt.`, url: "/freunde", tag: `group-${id}` });
    return this.groupsOf().find((x) => x.id === id)!;
  }

  updateGroup(groupId: number, patch: { name?: string; emoji?: string | null; note?: string | null; add?: string[] }) {
    this.requireMember(groupId);
    const me = this.me();
    if (patch.name !== undefined && patch.name.trim()) this.main.run("UPDATE friend_groups SET name = ? WHERE id = ?", patch.name.trim().slice(0, 40), groupId);
    if (patch.emoji !== undefined) this.main.run("UPDATE friend_groups SET emoji = ? WHERE id = ?", patch.emoji?.trim() || null, groupId);
    if (patch.note !== undefined) this.main.run("UPDATE friend_groups SET note = ? WHERE id = ?", patch.note?.slice(0, 2000) || null, groupId);
    for (const m of patch.add ?? []) {
      if (!this.areFriends(me, m)) throw new SocialError("In eine Gruppe kannst du nur Freunde holen.");
      this.main.run("INSERT OR IGNORE INTO friend_group_members (group_id, account) VALUES (?, ?)", groupId, m);
    }
    return this.groupsOf().find((x) => x.id === groupId)!;
  }

  leaveGroup(groupId: number) {
    this.requireMember(groupId);
    this.main.run("DELETE FROM friend_group_members WHERE group_id = ? AND account = ?", groupId, this.me());
    // Leere Gruppen räumen sich selbst weg
    if (!this.main.get("SELECT 1 FROM friend_group_members WHERE group_id = ?", groupId)) this.main.run("DELETE FROM friend_groups WHERE id = ?", groupId);
    return true;
  }

  /* ------------------------------------------------------------ Treffen */

  createMeetup(
    m: { kind: MeetupKind; title?: string | null; emoji?: string | null; place?: string | null; start: string; end?: string | null; note?: string | null; invite?: string[]; groupId?: number | null },
    now = new Date(),
  ): MeetupView {
    const me = this.me();
    const kind = MEETUP_KINDS[m.kind] ? m.kind : "sonst";
    const start = new Date(m.start);
    if (Number.isNaN(start.getTime())) throw new SocialError("Wann soll das Treffen sein?");
    if (start.getTime() < now.getTime() - 15 * 60_000) throw new SocialError("Das Treffen liegt in der Vergangenheit.");
    const end = m.end ? new Date(m.end) : new Date(start.getTime() + MEETUP_KINDS[kind].minutes * 60_000);
    if (!(end > start)) throw new SocialError("Das Ende muss nach dem Anfang liegen.");
    let invite = [...new Set(m.invite ?? [])].filter((x) => x !== me);
    let groupId: number | null = null;
    if (m.groupId) {
      this.requireMember(m.groupId);
      groupId = m.groupId;
      invite = [...new Set([...invite, ...this.main.all<{ account: string }>("SELECT account FROM friend_group_members WHERE group_id = ?", m.groupId).map((r) => r.account)])].filter((x) => x !== me);
    } else {
      const bad = invite.filter((x) => !this.areFriends(me, x));
      if (bad.length) throw new SocialError("Einladen kannst du nur Freunde.");
    }
    if (!invite.length) throw new SocialError("Wen willst du einladen?");
    const title = (m.title?.trim() || MEETUP_KINDS[kind].label).slice(0, 60);
    const place = m.place?.trim().slice(0, 80) || null;
    const id = this.main.run(
      "INSERT INTO meetups (creator, kind, title, emoji, place, starts_at, ends_at, note, group_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      me,
      kind,
      title,
      m.emoji?.trim().slice(0, 16) || null,
      place,
      start.toISOString(),
      end.toISOString(),
      m.note?.trim().slice(0, 300) || null,
      groupId,
      now.toISOString(),
    ).lastInsertRowid;
    for (const x of invite) this.main.run("INSERT INTO meetup_invites (meetup_id, account) VALUES (?, ?)", id, x);
    const view = this.meetup(id, now)!;
    this.inviteNotify(view, invite, now);
    // Dauer und Ort merken: nächstes Mal derselbe Vorschlag
    const t = this.tenant(me);
    if (t) {
      const prefs = this.prefs(me);
      t.db.setSetting("social.prefs", { ...prefs, meetupDefaults: { ...prefs.meetupDefaults, [kind]: { minutes: Math.round((end.getTime() - start.getTime()) / 60_000), place } } });
    }
    this.changed([me]);
    return view;
  }

  private inviteNotify(view: MeetupView, to: string[], now: Date) {
    const who = view.creator.name;
    for (const x of to) {
      this.notify(x, {
        title: `${view.emoji} ${view.title} ${whenText(new Date(view.start), now)}?`,
        body: `${who} fragt${view.group ? ` in „${view.group.name}“` : ""}${view.place ? `: ${view.place}` : ""}. Tippe zum Zu- oder Absagen.`,
        url: "/freunde",
        tag: `meetup-${view.id}`,
      });
    }
  }

  /** Treffen nachträglich ändern (nur wer eingeladen hat). Wer nicht abgesagt hat, bekommt eine Mitteilung, wenn sich Zeit oder Ort ändern. */
  updateMeetup(meetupId: number, patch: MeetupPatch, now = new Date()): MeetupView {
    const me = this.me();
    const row = this.main.get<MeetupRow>("SELECT * FROM meetups WHERE id = ?", meetupId);
    if (!row || row.cancelled) throw new SocialError("Dieses Treffen gibt es nicht mehr.", 404);
    if (row.creator !== me) throw new SocialError("Ändern kann nur, wer eingeladen hat.", 403);
    const start = patch.start !== undefined ? new Date(patch.start) : new Date(row.starts_at);
    if (Number.isNaN(start.getTime())) throw new SocialError("Wann soll das Treffen sein?");
    const oldDur = new Date(row.ends_at).getTime() - new Date(row.starts_at).getTime();
    const end = patch.end ? new Date(patch.end) : patch.start !== undefined ? new Date(start.getTime() + oldDur) : new Date(row.ends_at);
    if (!(end > start)) throw new SocialError("Das Ende muss nach dem Anfang liegen.");
    if (patch.start !== undefined && start.getTime() !== new Date(row.starts_at).getTime() && start.getTime() < now.getTime() - 15 * 60_000) throw new SocialError("Das Treffen liegt in der Vergangenheit.");
    const kindInfo = MEETUP_KINDS[row.kind] ?? MEETUP_KINDS.sonst;
    const next = {
      title: patch.title !== undefined ? (patch.title?.trim() || kindInfo.label).slice(0, 60) : row.title,
      emoji: patch.emoji !== undefined ? patch.emoji?.trim().slice(0, 16) || null : row.emoji,
      place: patch.place !== undefined ? patch.place?.trim().slice(0, 80) || null : row.place,
      note: patch.note !== undefined ? patch.note?.trim().slice(0, 300) || null : row.note,
    };
    this.main.run(
      "UPDATE meetups SET title = ?, emoji = ?, place = ?, note = ?, starts_at = ?, ends_at = ? WHERE id = ?",
      next.title,
      next.emoji,
      next.place,
      next.note,
      start.toISOString(),
      end.toISOString(),
      meetupId,
    );
    const invited = this.main.all<{ account: string; response: string | null }>("SELECT account, response FROM meetup_invites WHERE meetup_id = ?", meetupId);
    const add = [...new Set(patch.invite ?? [])].filter((x) => x !== me && !invited.some((i) => i.account === x));
    const bad = add.filter((x) => !this.areFriends(me, x) && !(row.group_id && this.main.get("SELECT 1 FROM friend_group_members WHERE group_id = ? AND account = ?", row.group_id, x)));
    if (bad.length) throw new SocialError("Einladen kannst du nur Freunde.");
    for (const x of add) this.main.run("INSERT INTO meetup_invites (meetup_id, account) VALUES (?, ?)", meetupId, x);
    const view = this.meetup(meetupId, now)!;
    const moved = start.toISOString() !== row.starts_at || end.toISOString() !== row.ends_at || next.place !== row.place;
    if (moved) {
      const what = [start.toISOString() !== row.starts_at || end.toISOString() !== row.ends_at ? `jetzt ${whenText(start, now)}` : null, next.place !== row.place ? (next.place ? `in ${next.place}` : "ohne Ort") : null].filter(Boolean).join(", ");
      for (const i of invited.filter((x) => x.response !== "no")) {
        this.notify(i.account, { title: "Treffen geändert", body: `${view.emoji} ${view.title}: ${what}.`, url: "/freunde", tag: `meetup-${meetupId}` });
      }
    }
    this.inviteNotify(view, add, now);
    this.changed([me, ...invited.filter((i) => i.response === "yes").map((i) => i.account)]);
    return view;
  }

  respond(meetupId: number, response: "yes" | "no", now = new Date()): MeetupView {
    const me = this.me();
    const row = this.main.get<MeetupRow>("SELECT * FROM meetups WHERE id = ?", meetupId);
    if (!row || row.cancelled) throw new SocialError("Dieses Treffen gibt es nicht mehr.", 404);
    const r = this.main.run("UPDATE meetup_invites SET response = ?, responded_at = ? WHERE meetup_id = ? AND account = ?", response, now.toISOString(), meetupId, me);
    if (!r.changes) throw new SocialError("Du bist zu diesem Treffen nicht eingeladen.", 403);
    const start = new Date(row.starts_at);
    this.notify(row.creator, {
      title: response === "yes" ? `${this.account(me).name} ist dabei` : `${this.account(me).name} kann nicht`,
      body: `${row.emoji || (MEETUP_KINDS[row.kind]?.emoji ?? "✨")} ${row.title} ${whenText(start, now)}`,
      url: "/freunde",
      tag: `meetup-${meetupId}-${me}`,
    });
    // Der Ersteller sieht im Kalender, wer dabei ist („mit Lena“)
    this.changed([me, row.creator]);
    return this.meetup(meetupId, now)!;
  }

  /** Linie fürs Mensa-Treffen vorschlagen oder die eigene Stimme zurücknehmen (`null`). Einigen sich alle Zugesagten, bekommen alle Bescheid. */
  voteLine(meetupId: number, line: string | null, now = new Date()): MeetupView {
    const me = this.me();
    const row = this.main.get<MeetupRow>("SELECT * FROM meetups WHERE id = ?", meetupId);
    if (!row || row.cancelled) throw new SocialError("Dieses Treffen gibt es nicht mehr.", 404);
    const invites = this.main.all<{ account: string; response: "yes" | "no" | null }>("SELECT account, response FROM meetup_invites WHERE meetup_id = ?", meetupId);
    const mine = invites.find((i) => i.account === me);
    if (row.creator !== me && (!mine || mine.response === "no")) throw new SocialError("Du bist zu diesem Treffen nicht eingeladen.", 403);
    const text = line === null ? null : line.trim();
    if (text !== null && (text.length < 1 || text.length > 80)) throw new SocialError("Die Linie braucht einen Namen mit höchstens 80 Zeichen.");
    const before = this.agreedLineOf(row, invites);
    if (text === null) this.main.run("DELETE FROM meetup_lines WHERE meetup_id = ? AND account = ?", meetupId, me);
    else this.main.run("INSERT INTO meetup_lines (meetup_id, account, line) VALUES (?, ?, ?) ON CONFLICT (meetup_id, account) DO UPDATE SET line = excluded.line", meetupId, me, text);
    const emoji = row.emoji || (MEETUP_KINDS[row.kind]?.emoji ?? "✨");
    const others = [row.creator, ...invites.filter((i) => i.response !== "no").map((i) => i.account)].filter((x, i, a) => x !== me && a.indexOf(x) === i);
    const after = this.agreedLineOf(row, invites);
    const when = whenText(new Date(row.starts_at), now);
    if (after && after !== before) {
      for (const x of others) this.notify(x, { title: `Einigung: ${after}`, body: `${emoji} ${row.title} ${when}: ihr trefft euch bei ${after}.`, url: "/freunde", tag: `meetup-${meetupId}-line` });
    } else if (text !== null) {
      for (const x of others) this.notify(x, { title: `Linie für ${row.title}`, body: `${this.account(me).name} schlägt ${text} vor.`, url: "/freunde", tag: `meetup-${meetupId}-line` });
    }
    this.changed([...new Set([me, row.creator, ...invites.filter((i) => i.response === "yes").map((i) => i.account)])]);
    return this.meetup(meetupId, now)!;
  }

  /** Haben sich Ersteller und alle Zugesagten (mindestens zwei Personen) auf dieselbe Linie festgelegt? */
  private agreedLineOf(row: MeetupRow, invites: { account: string; response: "yes" | "no" | null }[]): string | null {
    const people = [row.creator, ...invites.filter((i) => i.response === "yes").map((i) => i.account)];
    if (people.length < 2) return null;
    const votes = this.main.all<{ account: string; line: string }>("SELECT account, line FROM meetup_lines WHERE meetup_id = ?", row.id);
    const lines = people.map((p) => votes.find((v) => v.account === p)?.line.toLowerCase() ?? null);
    if (lines.some((l) => !l) || new Set(lines).size !== 1) return null;
    return votes.find((v) => v.account === people[0])!.line;
  }

  cancelMeetup(meetupId: number, now = new Date()) {
    const row = this.main.get<MeetupRow>("SELECT * FROM meetups WHERE id = ?", meetupId);
    if (!row || row.cancelled) throw new SocialError("Dieses Treffen gibt es nicht mehr.", 404);
    if (row.creator !== this.me()) throw new SocialError("Absagen kann nur, wer eingeladen hat.", 403);
    this.main.run("UPDATE meetups SET cancelled = 1 WHERE id = ?", meetupId);
    const yes = this.main.all<{ account: string }>("SELECT account FROM meetup_invites WHERE meetup_id = ? AND response = 'yes'", meetupId).map((r) => r.account);
    for (const x of yes) this.notify(x, { title: "Treffen abgesagt", body: `${row.emoji || (MEETUP_KINDS[row.kind]?.emoji ?? "✨")} ${row.title} ${whenText(new Date(row.starts_at), now)} fällt aus.`, url: "/freunde", tag: `meetup-${meetupId}` });
    this.changed([row.creator, ...yes]);
    return true;
  }

  private meetup(id: number, now = new Date()): MeetupView | null {
    const row = this.main.get<MeetupRow>("SELECT * FROM meetups WHERE id = ?", id);
    return row ? this.view(row, now) : null;
  }

  private view(row: MeetupRow, _now: Date, me = this.me()): MeetupView {
    const invites = this.main.all<{ account: string; response: "yes" | "no" | null }>("SELECT account, response FROM meetup_invites WHERE meetup_id = ? ORDER BY rowid", row.id);
    const group = row.group_id ? this.main.get<{ id: number; name: string }>("SELECT id, name FROM friend_groups WHERE id = ?", row.group_id) ?? null : null;
    const kind = MEETUP_KINDS[row.kind] ? row.kind : "sonst";
    const votes = this.main.all<{ account: string; line: string }>("SELECT account, line FROM meetup_lines WHERE meetup_id = ? ORDER BY rowid", row.id).filter((v) => this.tenant(v.account));
    const lines: MeetupView["lines"] = [];
    for (const v of votes) {
      const entry = lines.find((l) => l.line.toLowerCase() === v.line.toLowerCase());
      if (entry) {
        entry.people.push(v.account);
        entry.names.push(this.account(v.account).name);
      } else lines.push({ line: v.line, people: [v.account], names: [this.account(v.account).name] });
    }
    return {
      id: row.id,
      kind,
      emoji: row.emoji || MEETUP_KINDS[kind].emoji,
      title: row.title,
      place: row.place,
      start: row.starts_at,
      end: row.ends_at,
      note: row.note,
      creator: this.account(row.creator),
      mine: row.creator === me,
      group,
      myResponse: row.creator === me ? "yes" : (invites.find((i) => i.account === me)?.response ?? null),
      people: [{ ...this.account(row.creator), response: "yes" as const }, ...invites.filter((i) => this.tenant(i.account)).map((i) => ({ ...this.account(i.account), response: i.response }))],
      lines,
      myLine: votes.find((v) => v.account === me)?.line ?? null,
      agreedLine: this.agreedLineOf(row, invites),
    };
  }

  /** Treffen, bei denen das Konto eingeladen hat oder eingeladen ist, ab jetzt (laufende zählen mit) */
  meetups(from = new Date(), to: Date | null = null, id = this.me()): MeetupView[] {
    const rows = this.main.all<MeetupRow>(
      `SELECT DISTINCT m.* FROM meetups m LEFT JOIN meetup_invites i ON i.meetup_id = m.id
       WHERE m.cancelled = 0 AND m.ends_at > ? ${to ? "AND m.starts_at < ?" : ""} AND (m.creator = ? OR i.account = ?)
       ORDER BY m.starts_at`,
      ...(to ? [from.toISOString(), to.toISOString(), id, id] : [from.toISOString(), id, id]),
    );
    return rows.map((r) => this.view(r, from, id));
  }

  /** Zugesagte Treffen eines Kontos (für Lernplan und Tagesablauf) */
  accepted(id: string, from: Date, to: Date): MeetupView[] {
    if (!this.prefs(id).meetupsInPlan) return [];
    return this.meetups(from, to, id).filter((m) => m.myResponse === "yes" && new Date(m.start) < to);
  }

  /** Treffen, bei denen das Konto dabei ist (Ersteller oder zugesagt), ab jetzt. Unabhängig vom Schalter „Treffen im Lernplan“. */
  confirmed(id: string, from: Date): MeetupView[] {
    return this.meetups(from, null, id).filter((m) => m.myResponse === "yes");
  }

  /** Konto gelöscht: Freundschaften, Status, Einladungen und Mitgliedschaften weg, eigene Treffen abgesagt */
  forgetAccount(id: string) {
    // Wessen Kalender betrifft das? Zusagende bei Treffen dieses Kontos und Ersteller von Treffen, bei denen es zugesagt hatte
    const affected = [
      ...this.main.all<{ account: string }>("SELECT i.account FROM meetup_invites i JOIN meetups m ON m.id = i.meetup_id WHERE m.creator = ? AND m.cancelled = 0", id).map((r) => r.account),
      ...this.main.all<{ creator: string }>("SELECT m.creator FROM meetups m JOIN meetup_invites i ON i.meetup_id = m.id WHERE i.account = ? AND m.cancelled = 0", id).map((r) => r.creator),
    ].filter((x) => x !== id);
    this.profiles.forget(id);
    this.main.run("DELETE FROM friendships WHERE a = ? OR b = ?", id, id);
    this.main.run("DELETE FROM social_status WHERE account = ?", id);
    this.main.run("DELETE FROM meetup_invites WHERE account = ?", id);
    this.main.run("UPDATE meetups SET cancelled = 1 WHERE creator = ?", id);
    this.main.run("DELETE FROM friend_group_members WHERE account = ?", id);
    this.main.run("DELETE FROM friend_groups WHERE id NOT IN (SELECT group_id FROM friend_group_members)");
    this.changed(affected);
  }

  /** Zu welchem Konto gehört diese Datenbank? (Jobs und Lernplan kennen nur die Datenbank) */
  accountOf(db: Db): string | null {
    return this.opts.tenants().find((t) => t.db === db)?.id ?? null;
  }

  /* ------------------------------------------------------------ Überblick */

  overview(now = new Date()) {
    const me = this.me();
    const rel = this.main.all<{ a: string; b: string; status: string; requested_by: string; created_at: string }>("SELECT * FROM friendships WHERE a = ? OR b = ?", me, me);
    const other = (r: { a: string; b: string }) => (r.a === me ? r.b : r.a);
    const friendIds = rel.filter((r) => r.status === "accepted").map(other).filter((x) => this.tenant(x));
    const known = new Set(rel.map(other));
    return {
      me: { ...this.account(me), status: this.statusOf(me, now, true) },
      prefs: this.prefs(),
      friends: friendIds
        .map((id) => ({ ...this.account(id), status: this.statusOf(id, now) }))
        .sort((a, b) => rank(a.status) - rank(b.status) || a.name.localeCompare(b.name, "de")),
      incoming: rel.filter((r) => r.status === "pending" && r.requested_by !== me && this.tenant(other(r))).map((r) => ({ ...this.account(other(r)), at: r.created_at })),
      outgoing: rel.filter((r) => r.status === "pending" && r.requested_by === me && this.tenant(other(r))).map((r) => ({ ...this.account(other(r)), at: r.created_at })),
      others: this.opts
        .tenants()
        .filter((t) => t.id !== me && !known.has(t.id))
        .map((t) => this.account(t.id)),
      groups: this.groupsOf(),
      meetups: this.meetups(now, new Date(now.getTime() + 14 * 86_400_000)),
      places: this.recentPlaces(me),
    };
  }

  /** Orte der letzten eigenen und angenommenen Treffen, neueste zuerst (Vorschläge im Formular) */
  recentPlaces(id = this.me()): string[] {
    return this.main
      .all<{ place: string }>(
        `SELECT m.place, MAX(m.starts_at) AS last FROM meetups m LEFT JOIN meetup_invites i ON i.meetup_id = m.id
         WHERE m.place IS NOT NULL AND (m.creator = ? OR (i.account = ? AND i.response = 'yes'))
         GROUP BY m.place ORDER BY last DESC LIMIT 8`,
        id,
        id,
      )
      .map((r) => r.place);
  }
}

const rank = (s: FriendStatus) => ({ live: 0, set: 1, seen: 2, none: 3 })[s.source];

function activityText(activity: string, code?: string): string {
  const a = activity.toLowerCase();
  const c = code ? ` ${code}` : "";
  if (a === "vorlesung") return `in der Vorlesung${c}`;
  if (a === "übung" || a === "uebung") return `in der Übung${c}`;
  if (a === "programmieren") return `programmiert${c}`;
  if (a === "meeting") return `im Meeting${c}`;
  if (a === "übungsblatt") return `sitzt am Übungsblatt${c}`;
  if (a === "altklausur") return `rechnet eine Altklausur${c}`;
  if (a === "wiederholung") return `wiederholt${c}`;
  if (a === "sonstiges") return code ? `arbeitet an${c}` : "ist beschäftigt";
  return code ? `lernt${c}` : "lernt";
}

function seenText(seen: Date, now: Date): string {
  const mins = Math.round((now.getTime() - seen.getTime()) / 60_000);
  if (mins < 10) return "gerade in Orbit";
  if (mins < 60) return `vor ${mins} min in Orbit`;
  if (sameDay(seen, now)) return `heute um ${hmText(seen)} in Orbit`;
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(seen).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 1 ? "gestern in Orbit" : `vor ${days} Tagen in Orbit`;
}

/* ------------------------------------------------------------ globaler Zugriff für Lernplan und Briefing */

let hub: SocialHub | null = null;

export function setSocialHub(h: SocialHub | null) {
  hub = h;
}

export function socialHub(): SocialHub | null {
  return hub;
}

/** Titel im Kalender: „🍽️ Mensa mit Lena und Tom“ (nur wer zugesagt hat; bei mehr als zwei „und 2 weiteren“) */
export function meetupTitle(m: MeetupView, me: string): string {
  const others = m.people.filter((p) => p.id !== me && p.response === "yes").map((p) => p.name);
  const withText = others.length ? ` mit ${others.length > 2 ? `${others.slice(0, 2).join(", ")} und ${others.length - 2} weiteren` : others.join(" und ")}` : "";
  return `${m.emoji} ${m.title}${withText}`;
}

/** Zugesagte Treffen des Kontos dieser Datenbank als Termine (für Tagesablauf und Lernplan) */
export function meetupEvents(db: Db, from: Date, to: Date): { title: string; start: string; end: string; allDay: false; location?: string; meetupId: number }[] {
  const me = hub?.accountOf(db);
  if (!hub || !me) return [];
  return hub.accepted(me, from, to).map((m) => ({ title: meetupTitle(m, me), start: m.start, end: m.end, allDay: false as const, ...(m.place ? { location: m.place } : {}), meetupId: m.id }));
}
