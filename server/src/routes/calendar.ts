import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import * as auth from "../auth.js";
import { addDays, endOfDay, startOfDay } from "../lib/time.js";
import * as google from "../services/google.js";
import { body, netErrorText } from "../lib/http.js";
import { feedSecret, feedUrl, newFeedSecret } from "../services/ics.js";
import { meetupSyncEnabled, setMeetupSync, syncMeetupsToGoogle } from "../services/meetup-sync.js";
import { meetupEvents } from "../social.js";
import { range } from "./shared.js";

export function calendarRoutes(db: Db) {
  const api = new Hono();

  api.get("/calendar/feed", (c) => {
    const s = feedSecret(db);
    return c.json({ url: s ? feedUrl(s) : null });
  });
  api.post("/calendar/feed", (c) => c.json({ url: feedUrl(newFeedSecret(db)) }));
  api.delete("/calendar/feed", (c) => {
    db.deleteSetting("calendar.feedSecret");
    return c.json({ ok: true });
  });

  // Kalender
  api.get("/google/status", (c) => c.json({ ...google.googleStatus(db), orbitCalendarId: db.getSetting("google.orbitCalendarId", null), lastSync: db.getSetting("google.lastSync", null), meetupSync: meetupSyncEnabled(db) }));
  // Treffen mit Freunden auch in den eigenen Google Kalender eintragen (Standard: an, sobald Google verbunden ist)
  api.put("/google/meetup-sync", async (c) => {
    const { enabled } = await body(c, z.object({ enabled: z.boolean() }));
    setMeetupSync(db, enabled);
    const sync = google.googleStatus(db).connected ? await syncMeetupsToGoogle(db, { scanOrphans: true }) : null;
    return c.json({ enabled, sync });
  });
  api.get("/google/connect", (c) => {
    if (!google.googleConfigured()) return c.json({ error: "GOOGLE_CLIENT_ID und GOOGLE_CLIENT_SECRET fehlen in der .env" }, 400);
    const state = auth.randomToken(16);
    db.setSetting("google.oauthState", { value: state, at: Date.now() });
    return c.json({ url: google.authUrl(state) });
  });
  api.post("/google/disconnect", (c) => {
    google.disconnectGoogle(db);
    return c.json({ ok: true });
  });
  api.get("/google/calendars", async (c) => c.json(await google.listCalendars(db)));
  api.put("/google/calendars", async (c) => {
    const { ids } = await body(c, z.object({ ids: z.array(z.string()) }));
    db.setSetting("google.readCalendars", ids);
    google.invalidateEventCache(db);
    return c.json({ ok: true });
  });
  api.get("/calendar/events", async (c) => {
    const { from, to } = range(c, startOfDay(new Date()), endOfDay(addDays(new Date(), 6)));
    // Zugesagte Treffen mit Freunden stehen auch ohne Google im Kalender
    const meetups = meetupEvents(db, from, to).map((m) => ({ id: `treffen-${m.meetupId}`, calendarId: "freunde", calendarName: "Freunde", title: m.title, start: m.start, end: m.end, allDay: false, ...(m.location ? { location: m.location } : {}) }));
    if (!google.googleStatus(db).connected) return c.json({ events: meetups, connected: false });
    try {
      const hide = db.getSetting<string[]>("calendar.hideTitles", ["Schlaf"]).map((s) => s.toLowerCase());
      const events = (await google.listEvents(db, from, to)).filter((e) => !hide.includes(e.title.toLowerCase()));
      return c.json({ events: [...events, ...meetups].sort((a, b) => a.start.localeCompare(b.start)), connected: true });
    } catch (e) {
      return c.json({ events: meetups, connected: true, error: `Google Calendar nicht erreichbar (${netErrorText(e)})` });
    }
  });

  return api;
}
