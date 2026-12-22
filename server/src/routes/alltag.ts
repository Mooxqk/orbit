import { getLectureSettings, lectureWeekdays } from "../services/lectures.js";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { addDays, startOfDay, ymd } from "../lib/time.js";
import { canteenInfo, eatenMeals, filterDay, getMensaDays, getMensaPrefs, isUniDay, logMeal, MensaPrefs, recommendDays, refreshMensa, removeMeal, scoreDay } from "../services/mensa.js";
import { describeCode, getWeather, summarizeWeather } from "../services/weather.js";
import * as google from "../services/google.js";
import { eventsFor } from "../services/briefing.js";
import { addCountdown, deleteCountdown, listCountdowns } from "../services/countdowns.js";
import { addHabit, deleteHabit, listHabits, setHabitDone, updateHabit } from "../services/habits.js";
import { bookingJobs, getLibraryPrefs, getScriptStatus, scriptView, setScriptStatus, seatDays, setBookDecision, setBooked, setLibraryPrefs, slotsProblem } from "../services/library.js";
import { sendPush } from "../services/push.js";
import { body } from "../lib/http.js";
import { ymdSchema } from "./shared.js";
import { HttpError } from "../lib/http.js";
import { annyBookingsView, annyConfigured, annyStatus, autoBookNow, cancelAnnyBooking, removeAnnySession, saveAnnySession } from "../services/bib-run.js";

export function alltagRoutes(db: Db) {
  const api = new Hono();

  // Bib-Platz (anny)
  api.get("/library", async (c) => {
    const now = new Date();
    const prefs = getLibraryPrefs(db);
    const script = scriptView(getScriptStatus(db), now);
    if (!prefs.enabled) return c.json({ prefs, days: [], script, anny: annyStatus(db) });
    const events = (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => eventsFor(db, addDays(now, i), [])))).flat();
    return c.json({ prefs, days: seatDays(db, now, events, 7), script, anny: annyStatus(db) });
  });
  // Für das Buchungsskript (scripts/bib-buchen): was ist noch zu buchen, und welcher Platz soll es sein
  api.get("/library/jobs", async (c) => {
    const now = new Date();
    const prefs = getLibraryPrefs(db);
    // Bucht Orbit selbst (eigene anny-Anmeldung hinterlegt), darf das Skript nicht zusätzlich buchen: zwei Erneuerer entwerten sich gegenseitig die Anmeldung
    if (annyConfigured(db)) return c.json({ ...bookingJobs(prefs, [], now), inApp: true });
    if (!prefs.enabled || !prefs.autoBook) return c.json(bookingJobs(prefs, [], now));
    const events = (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => eventsFor(db, addDays(now, i), [])))).flat();
    return c.json(bookingJobs(prefs, seatDays(db, now, events, 7), now));
  });
  api.put("/library/prefs", async (c) => {
    const patch = await body(
      c,
      z.object({
        enabled: z.boolean().optional(),
        days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
        url: z.string().url().startsWith("https://").max(500).optional(),
        daysAhead: z.number().int().min(0).max(14).optional(),
        remindAt: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
        checkinMin: z.number().int().min(0).max(120).nullable().optional(),
        mergeGapMin: z.number().int().min(0).max(240).optional(),
        autoBook: z.boolean().optional(),
        seats: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
        annyRoom: z
          .string()
          .trim()
          .max(300)
          .transform((v) => {
            // ohne Abfrage und Anker: nur die Seite selbst zählt (und im Aufruf des Skripts stört `&` nicht)
            try {
              const u = new URL(v);
              u.search = "";
              u.hash = "";
              return u.toString();
            } catch {
              return v;
            }
          })
          .refine((v) => {
            if (v === "") return true;
            try {
              return /^https:\/\//.test(v) && /(^|\.)anny\.eu$/.test(new URL(v).hostname);
            } catch {
              return false;
            }
          }, "Der Link muss die Buchungsseite bei anny sein (https://…anny.eu/…)")
          .optional(),
        slots: z
          .array(z.object({ day: z.number().int().min(0).max(6), from: z.string().regex(/^\d{2}:\d{2}$/), to: z.string().regex(/^\d{2}:\d{2}$/) }))
          .max(14)
          .optional(),
      }),
    );
    const problem = patch.slots ? slotsProblem(patch.slots) : null;
    if (problem) return c.json({ error: problem }, 400);
    return c.json(setLibraryPrefs(db, patch));
  });
  // Anmeldung bei anny für das Buchen in Orbit: die Datei sitzung.json aus dem Anmelde-Skript hochladen
  api.put("/library/anny/session", async (c) => {
    const { file } = await body(c, z.object({ file: z.string().min(2).max(400_000) }));
    const r = await saveAnnySession(db, file);
    return c.json({ ...annyStatus(db), bookings: r.bookings });
  });
  // Deine Buchungen bei anny mit Platz, Zeit und Check-in-Code (nur für das eigene Konto)
  api.get("/library/anny/bookings", async (c) => c.json(await annyBookingsView(db)));
  // Eine kommende Buchung bei anny stornieren (dokumentiert: GET /bookings/{id}/cancel). `confirm` und der Beginn schützen vor Versehen:
  // die Oberfläche fragt vorher nach, der Server prüft, dass es genau die gezeigte Buchung ist. Der Tag gilt danach als „abgelehnt“.
  api.post("/library/anny/bookings/:id/cancel", async (c) => {
    const b = await body(c, z.object({ confirm: z.literal(true), start: z.string().datetime({ offset: true }) }));
    return c.json(await cancelAnnyBooking(db, c.req.param("id"), b.start));
  });
  api.delete("/library/anny/session", (c) => {
    removeAnnySession(db);
    return c.json(annyStatus(db));
  });
  // „Jetzt nachsehen“: bucht sofort, was offen und buchbar ist, und sagt, was passiert ist
  api.post("/library/anny/run", async (c) => {
    if (!annyConfigured(db)) throw new HttpError(400, "Die Anmeldung bei anny ist nicht eingerichtet.");
    return c.json(await autoBookNow(db, new Date(), { push: false }));
  });
  api.post("/library/booked", async (c) => {
    const b = await body(c, z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }), booked: z.boolean() }));
    return c.json(setBooked(db, new Date(b.start), new Date(b.end), b.booked));
  });
  // „Wird automatisch gebucht“ bestätigen (yes), ablehnen (no) oder zurücknehmen (null)
  api.put("/library/decision", async (c) => {
    const b = await body(c, z.object({ date: ymdSchema, decision: z.enum(["yes", "no"]).nullable() }));
    return c.json(setBookDecision(db, b.date, b.decision));
  });
  // Das Buchungsskript meldet nach jedem Lauf, was es getan hat und wie lange die Anmeldung gilt
  api.post("/library/status", async (c) => {
    // Das Skript auf dem Server schickt den Ablauf der Anmeldung als `sitzungBis`, Orbit selbst nennt ihn `sessionUntil`: beide Namen gelten
    const datum = z.string().datetime({ offset: true }).nullable();
    const b = await body(
      c,
      z.object({
        booked: z.number().int().min(0).max(99),
        waiting: z.number().int().min(0).max(99),
        skipped: z.number().int().min(0).max(99),
        errors: z.number().int().min(0).max(99),
        sessionUntil: datum.optional(),
        sitzungBis: datum.optional(),
      }),
    );
    const { sitzungBis, sessionUntil, ...rest } = b;
    return c.json(setScriptStatus(db, { ...rest, sessionUntil: sessionUntil ?? sitzungBis ?? null }));
  });
  // Das Buchungsskript meldet ein Problem (Anmeldung abgelaufen, Buchung gescheitert): Push aufs Handy
  api.post("/library/problem", async (c) => {
    const b = await body(c, z.object({ text: z.string().trim().min(1).max(300) }));
    return c.json(await sendPush(db, { title: "Bib-Platz nicht gebucht", body: b.text, url: "/bib", tag: "library-problem" }, { force: true }));
  });

  // Mensa
  api.get("/mensa", async (c) => {
    const res = await getMensaDays(db);
    const prefs = getMensaPrefs(db);
    const canteen = db.getSetting<string>("mensa.canteen", "adenauerring");
    const today = ymd(new Date());
    const open = res.days.filter((d) => d.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const eaten = eatenMeals(db, today, 60);
    const recs = recommendDays(open, prefs, eaten);
    const days = open.map((d) => {
      const scored = scoreDay(d, prefs);
      const r = recs.get(d.date);
      return { ...d, filtered: filterDay(d, prefs), recommendation: r?.recommendation ?? null, note: r?.note ?? null, favorites: scored.filter((s) => s.favorite).map((s) => s.title), uniDay: isUniDay(d.date, prefs) };
    });
    return c.json({ canteen, canteenName: canteenInfo(canteen).name, prefs, days, eaten: eaten.filter((e) => e.date >= ymd(addDays(new Date(), -14))), fetchedAt: res.fetchedAt, error: res.error });
  });
  // Was du gegessen hast: fließt in die Tipps ein (nicht zweimal dasselbe, Oft-Gegessenes etwas höher)
  api.post("/mensa/eaten", async (c) => {
    const b = await body(c, z.object({ date: ymdSchema, title: z.string().trim().min(2).max(120), line: z.string().trim().max(80).nullish() }));
    return c.json(logMeal(db, b), 201);
  });
  api.delete("/mensa/eaten/:id", (c) => c.json({ ok: removeMeal(db, Number(c.req.param("id"))) }));
  api.post("/mensa/refresh", async (c) => {
    const days = await refreshMensa(db);
    return c.json({ ok: true, days: days.length });
  });
  // Vorschlag für die Uni-Tage aus dem Uni-Kalender: zwei Wochen zurück und zwei nach vorn, ohne vorlesungsfreie Zeit
  api.get("/mensa/uni-days", async (c) => {
    const now = new Date();
    try {
      const events = await google.listEvents(db, addDays(startOfDay(now), -14), addDays(startOfDay(now), 15));
      const days = lectureWeekdays(getLectureSettings(db), events);
      return c.json({ suggestion: days.length ? days : null });
    } catch {
      return c.json({ suggestion: null });
    }
  });
  api.put("/mensa/prefs", async (c) => {
    const p = await body(
      c,
      z.object({
        favorites: z.array(z.string()).optional(),
        hiddenLines: z.array(z.string()).optional(),
        avoidTags: z.array(z.enum(["vegan", "vegetarisch", "schwein", "rind", "gefluegel", "fisch", "regional"])).optional(),
        canteen: z.string().optional(),
        uniDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      }),
    );
    const cur = getMensaPrefs(db);
    const next: MensaPrefs = {
      favorites: p.favorites ?? cur.favorites,
      hiddenLines: p.hiddenLines ?? cur.hiddenLines,
      avoidTags: p.avoidTags ?? cur.avoidTags,
      uniDays: p.uniDays ? [...new Set(p.uniDays)].sort() : cur.uniDays,
    };
    db.setSetting("mensa.prefs", next);
    if (p.canteen) db.setSetting("mensa.canteen", p.canteen);
    return c.json(next);
  });

  // Wetter
  api.get("/weather", async (c) => {
    const res = await getWeather(db);
    const today = ymd(new Date());
    return c.json({
      ...res,
      location: config.location.name,
      summary: res.weather ? summarizeWeather(res.weather, today, new Date().getHours()) : null,
      currentText: res.weather ? describeCode(res.weather.current.code) : null,
    });
  });

  // Eigene Countdowns
  api.get("/countdowns", (c) => c.json(listCountdowns(db)));
  api.post("/countdowns", async (c) => {
    const b = await body(c, z.object({ title: z.string().trim().min(1).max(60), date: ymdSchema, emoji: z.string().max(8).nullable().optional() }));
    return c.json(addCountdown(db, b));
  });
  api.delete("/countdowns/:id", (c) => c.json({ ok: deleteCountdown(db, c.req.param("id")) }));

  // Gewohnheiten
  api.get("/habits", (c) => c.json(listHabits(db)));
  api.post("/habits", async (c) => {
    const b = await body(c, z.object({ title: z.string().trim().min(1).max(40), emoji: z.string().max(8).nullable().optional(), perWeek: z.number().int().min(1).max(7) }));
    return c.json(addHabit(db, b));
  });
  api.put("/habits/:id", async (c) => {
    const b = await body(c, z.object({ title: z.string().trim().min(1).max(40).optional(), emoji: z.string().max(8).nullable().optional(), perWeek: z.number().int().min(1).max(7).optional() }));
    const h = updateHabit(db, c.req.param("id"), b);
    return h ? c.json(h) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.delete("/habits/:id", (c) => c.json({ ok: deleteHabit(db, c.req.param("id")) }));
  api.put("/habits/:id/done", async (c) => {
    const b = await body(c, z.object({ done: z.boolean(), date: ymdSchema.optional() }));
    const today = ymd(new Date());
    // Nachtragen geht für die letzten 7 Tage, nicht für die Zukunft
    if (b.date && (b.date > today || b.date < ymd(addDays(new Date(), -6)))) return c.json({ error: "Nur die letzten 7 Tage lassen sich abhaken." }, 400);
    const h = setHabitDone(db, c.req.param("id"), b.date ?? today, b.done);
    return h ? c.json(h) : c.json({ error: "Nicht gefunden" }, 404);
  });

  return api;
}
