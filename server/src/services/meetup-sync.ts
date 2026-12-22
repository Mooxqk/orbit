// Treffen mit Freunden im Google Kalender des jeweiligen Kontos (Kalender „Orbit Lernen“, wie die Lernblöcke).
// Jedes Konto trägt nur seine eigenen Treffen in sein eigenes Google ein: Die Datenbank des Kontos hält
// die Zugangsdaten, den Schalter und die Zuordnung Treffen → Kalendereintrag (`google.meetupEvents`).
// Der Abgleich vergleicht den Soll-Stand (Treffen, bei denen das Konto dabei ist) mit der Zuordnung:
// neu → anlegen, geändert → anpassen, abgesagt / abgelehnt / Schalter aus → löschen.

import type { Db } from "../db.js";
import * as google from "./google.js";
import { meetupTitle, socialHub, type MeetupView } from "../social.js";
import { serialized } from "./study.js";

interface Entry {
  eventId: string;
  /** Inhalt beim letzten Abgleich: nur wenn er sich ändert, geht ein Aufruf an Google */
  sig: string;
  /** Ende des Treffens: ist es vorbei, bleibt der Eintrag als Erinnerung im Kalender stehen */
  end: string;
}

export interface MeetupSyncResult {
  ok: boolean;
  error?: string;
  created: number;
  updated: number;
  removed: number;
}

export function meetupSyncEnabled(db: Db): boolean {
  return db.getSetting<boolean>("google.meetupSync", true);
}

export function setMeetupSync(db: Db, on: boolean) {
  db.setSetting("google.meetupSync", on);
}

/** Text im Eintrag: wer dabei ist, wer noch offen ist, Linie und Notiz */
function description(m: MeetupView, me: string): string {
  const yes = m.people.filter((p) => p.id !== me && p.response === "yes").map((p) => p.name);
  const open = m.people.filter((p) => p.id !== me && p.response === null).map((p) => p.name);
  const lines = [
    m.creator.id === me ? "Treffen mit Freunden, von dir eingeladen." : `Treffen mit Freunden, eingeladen von ${m.creator.name}${m.group ? ` in „${m.group.name}“` : ""}.`,
    yes.length ? `Dabei: ${yes.join(", ")}` : "",
    open.length ? `Noch offen: ${open.join(", ")}` : "",
    m.agreedLine ? `Linie: ${m.agreedLine}` : "",
    m.note ? `Notiz: ${m.note}` : "",
    "Geplant mit Orbit. Zu- oder absagen in der App unter Freunde.",
  ];
  return lines.filter(Boolean).join("\n");
}

const isGone = (e: unknown) => {
  const s = (e as { status?: number }).status;
  return s === 404 || s === 410;
};

/**
 * Gleicht die Treffen dieses Kontos mit seinem Google Kalender ab. Läuft hinter dem Lernplan-Abgleich in
 * derselben Warteschlange (nie parallel, sonst entstehen doppelte Einträge). Wirft nie: Fehler stehen im Ergebnis
 * und werden beim nächsten Lauf nachgeholt. `scanOrphans` sucht zusätzlich nach Treffen-Einträgen ohne Zuordnung.
 */
export function syncMeetupsToGoogle(db: Db, opts: { now?: Date; scanOrphans?: boolean } = {}): Promise<MeetupSyncResult> {
  return serialized(() => syncNow(db, opts.now ?? new Date(), Boolean(opts.scanOrphans)));
}

async function syncNow(db: Db, now: Date, scanOrphans: boolean): Promise<MeetupSyncResult> {
  const res: MeetupSyncResult = { ok: true, created: 0, updated: 0, removed: 0 };
  if (!google.googleStatus(db).connected) return { ...res, ok: false, error: "Google Calendar ist nicht verbunden" };
  if (google.isDemo()) return res;
  const hub = socialHub();
  const me = hub?.accountOf(db);
  if (!hub || !me) return res;

  const map: Record<string, Entry> = { ...db.getSetting<Record<string, Entry>>("google.meetupEvents", {}) };
  const enabled = meetupSyncEnabled(db);
  const want = enabled ? hub.confirmed(me, now) : [];
  // Nichts zu tun und nichts zu räumen: Google gar nicht anfragen (und den Kalender nicht grundlos anlegen)
  if (want.length === 0 && Object.keys(map).length === 0 && !scanOrphans) return res;

  try {
    const calId = await google.ensureOrbitCalendar(db);
    const wantIds = new Set(want.map((m) => String(m.id)));

    // Abgesagt, abgelehnt, Schalter aus: Eintrag löschen. Vorbei: Eintrag bleibt, nur die Zuordnung fällt weg.
    for (const [id, entry] of Object.entries(map)) {
      if (wantIds.has(id)) continue;
      if (new Date(entry.end) > now) {
        await google.deleteOrbitEvent(db, calId, entry.eventId);
        res.removed++;
      }
      delete map[id];
      db.setSetting("google.meetupEvents", map);
    }

    for (const m of want) {
      const input = { title: meetupTitle(m, me), description: description(m, me), location: m.place ?? "", start: new Date(m.start), end: new Date(m.end) };
      const sig = JSON.stringify([input.title, input.description, input.location, m.start, m.end]);
      const entry = map[String(m.id)];
      if (entry?.sig === sig) continue;
      if (entry) {
        try {
          await google.patchOrbitEvent(db, calId, entry.eventId, input);
          map[String(m.id)] = { eventId: entry.eventId, sig, end: m.end };
          res.updated++;
          db.setSetting("google.meetupEvents", map);
          continue;
        } catch (e) {
          if (!isGone(e)) throw e;
          // Eintrag wurde in Google gelöscht: neu anlegen
        }
      }
      const eventId = await google.insertOrbitEvent(db, calId, { ...input, location: m.place ?? undefined, meetupId: m.id });
      map[String(m.id)] = { eventId, sig, end: m.end };
      res.created++;
      db.setSetting("google.meetupEvents", map);
    }

    if (scanOrphans) {
      const known = new Set(Object.values(map).map((e) => e.eventId));
      for (const id of await google.listFutureOrbitEventIds(db, calId, now, "meetup")) {
        if (known.has(id)) continue;
        await google.deleteOrbitEvent(db, calId, id);
        res.removed++;
      }
    }
    return res;
  } catch (e) {
    return { ...res, ok: false, error: (e as Error).message };
  } finally {
    db.setSetting("google.meetupEvents", map);
  }
}
