import { getLectureSettings, isLectureCalendar, lectureWeekdays, setLectureSettings } from "../services/lectures.js";
import fs from "node:fs";
import { applyRescue, rescueOptions } from "../services/rescue.js";
import path from "node:path";
import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "../db.js";
import { config } from "../config.js";
import * as auth from "../auth.js";
import { addDays, endOfDay, MINUTE, parseHm, parseYmd, startOfDay, startOfWeek, ymd } from "../lib/time.js";
import { parseQuickAdd } from "../lib/quickadd.js";
import { canteenInfo, filterDay, getMensaDays, getMensaPrefs, isUniDay, MensaPrefs, recommendDays, refreshMensa, scoreDay } from "../services/mensa.js";
import { describeCode, getWeather, summarizeWeather } from "../services/weather.js";
import * as google from "../services/google.js";
import { addTopics, getSubject, lastExamBySubject, listExams, listSubjects, listTopics, parseTopicLines, subjectProgress, upcomingExams } from "../services/subjects.js";
import { bucketOf, completeTask, createTask, deleteTask, getTask, listTasks, reopenTask, updateTask } from "../services/tasks.js";
import * as time from "../services/timetracking.js";
import { widgetData } from "../services/widget.js";
import * as study from "../services/study.js";
import { buildBriefing, eventsFor, getBriefingById, listBriefings, speakText } from "../services/briefing.js";
import { blockReport, explainBlock } from "../services/why.js";
import { addCountdown, deleteCountdown, listCountdowns } from "../services/countdowns.js";
import { addHabit, deleteHabit, listHabits, setHabitDone, updateHabit } from "../services/habits.js";
import { getBriefingPrefs, setBriefingPrefs } from "../services/story.js";
import { getLibraryPrefs, seatDays, setBooked, setLibraryPrefs } from "../services/library.js";
import { removeSubscription, saveSubscription, sendPush, vapidKeys } from "../services/push.js";
import { notifySettings, runBriefing } from "../services/jobs.js";
import { iliasFilePath, listIliasFiles, markIliasRead, reassignIliasFiles, scanIlias, topicSuggestions } from "../services/ilias.js";
import { contentType } from "../static.js";
import { DEFAULT_RULES } from "../services/planner.js";
import { actionTime, body, HttpError, netErrorText, once, unexpectedErrorText } from "../lib/http.js";
import { notionRoutes } from "./notion.js";
import { cardRoutes } from "./cards.js";
import { practiceRoutes } from "./practice.js";
import { sheetRoutes } from "./sheets.js";
import * as projects from "../services/projects.js";
import * as grades from "../services/grades.js";
import { currentAccount, listAccounts } from "../accounts.js";
import type { AccountsApi } from "../multi.js";
import type { SocialHub } from "../social.js";
import { socialRoutes } from "./social.js";
import { profileRoutes, type ProfileOpts } from "./profile.js";
import { addPartSubject } from "../services/parts.js";
import { practiceSummary } from "../services/practice.js";
import { templateView } from "../services/templates.js";
import { cardSummary } from "../services/cards.js";
import * as backup from "../services/backup.js";
import { setupStatus } from "../services/setup.js";
import { applyStartTemplates, startState } from "../services/start.js";
import { buildWeekReview, parseWeekParam } from "../services/review.js";
import { search } from "../services/search.js";
import { buildIcs, checkFeedSecret, feedSecret, feedUrl, newFeedSecret } from "../services/ics.js";
import { forgetTask, notionTopicSuggestions, pushTaskSafe } from "../services/notion.js";

const id = (s: string) => {
  const n = Number(s);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Ungültige ID");
  return n;
};


function range(c: { req: { query: (k: string) => string | undefined } }, defFrom: Date, defTo: Date) {
  const f = c.req.query("from");
  const t = c.req.query("to");
  const from = f ? (/^\d{4}-\d{2}-\d{2}$/.test(f) ? parseYmd(f) : new Date(f)) : defFrom;
  const to = t ? (/^\d{4}-\d{2}-\d{2}$/.test(t) ? endOfDay(parseYmd(t)) : new Date(t)) : defTo;
  if (isNaN(from.getTime()) || isNaN(to.getTime())) throw new HttpError(400, "Ungültiger Zeitraum");
  return { from, to };
}

const isoDate = z.string().refine((s) => !isNaN(new Date(s).getTime()), "kein gültiges Datum");

export function apiRoutes(db: Db, opts: { accounts?: AccountsApi; social?: SocialHub; profile?: ProfileOpts } = {}) {
  const api = new Hono();

  api.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message }, err.status as 400);
    // SQLite-Fehler, die der Nutzer auslösen kann, verständlich melden statt „UNIQUE constraint failed“
    const msg = (err as Error).message ?? "";
    if (/UNIQUE constraint failed/.test(msg)) return c.json({ error: "Das gibt es schon." }, 409);
    if (/FOREIGN KEY constraint failed/.test(msg)) return c.json({ error: "Der verknüpfte Eintrag existiert nicht (mehr)." }, 409);
    console.error("[api]", c.req.method, c.req.path, err);
    return c.json({ error: unexpectedErrorText(err) }, 500);
  });

  // ---------- Öffentlich ----------
  api.get("/health", (c) => c.json({ ok: true, version: "0.1.0", time: new Date().toISOString() }));

  api.get("/auth/status", (c) => {
    const probe = auth.requireAuth(db);
    let ok = false;
    return probe(c, async () => {
      ok = true;
    }).then(() =>
      c.json({
        authenticated: ok,
        passwordConfigured: auth.passwordConfigured(db),
        name: config.userName,
        // Login-Seite: gibt es Freundeskonten, fragt sie nach dem Namen
        accounts: listAccounts(db).length,
        owner: currentAccount()?.owner !== false,
      }),
    );
  });

  api.post("/auth/login", async (c) => {
    const ip = c.req.header("cf-connecting-ip") ?? c.req.header("x-forwarded-for") ?? "local";
    if (!auth.loginAllowed(ip)) return c.json({ error: "Zu viele Versuche. Bitte 15 Minuten warten." }, 429);
    const { password } = await body(c, z.object({ password: z.string().min(1) }));
    const stored = db.getSetting<string | null>("auth.passwordHash", null);
    if (!stored) return c.json({ error: "Kein Passwort eingerichtet. ORBIT_PASSWORD in der .env setzen und neu starten." }, 400);
    if (!auth.verifyPassword(password, stored)) {
      auth.loginFailed(ip);
      return c.json({ error: "Falsches Passwort" }, 401);
    }
    auth.loginSucceeded(ip);
    auth.createSession(db, c);
    return c.json({ ok: true });
  });

  api.post("/auth/logout", (c) => {
    auth.destroySession(db, c);
    return c.json({ ok: true });
  });

  // Google-Rückleitung: State-Prüfung statt Login, da Safari das Cookie beim Redirect manchmal nicht mitschickt
  api.get("/google/callback", async (c) => {
    const state = c.req.query("state");
    const expected = db.getSetting<{ value: string; at: number } | null>("google.oauthState", null);
    if (!state || !expected || expected.value !== state || Date.now() - expected.at > 15 * 60_000) {
      return c.html("<p>Ungültige oder abgelaufene Anmeldung. Bitte in Orbit erneut auf „Mit Google verbinden“ tippen.</p>", 400);
    }
    db.deleteSetting("google.oauthState");
    const err = c.req.query("error");
    if (err) return c.redirect(`/mehr/verbindungen?google=${encodeURIComponent(err)}`);
    const code = c.req.query("code");
    if (!code) return c.redirect("/mehr/verbindungen?google=kein_code");
    try {
      await google.exchangeCode(db, code);
      google.invalidateEventCache(db);
      return c.redirect("/mehr/verbindungen?google=ok");
    } catch (e) {
      return c.redirect(`/mehr/verbindungen?google=${encodeURIComponent((e as Error).message)}`);
    }
  });

  // Kalender-Abo: eigener geheimer Link, der nur diesen Kalender lesen darf
  api.get("/feed/:file", (c) => {
    const secret = c.req.param("file").replace(/\.ics$/, "");
    if (!checkFeedSecret(db, secret)) return c.text("Unbekannter Kalender-Link", 404);
    return c.body(buildIcs(db), 200, { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache" });
  });

  // ---------- Ab hier nur angemeldet ----------
  api.use("*", auth.requireAuth(db));
  api.use("*", once());
  api.get("/calendar/feed", (c) => {
    const s = feedSecret(db);
    return c.json({ url: s ? feedUrl(s) : null });
  });
  api.post("/calendar/feed", (c) => c.json({ url: feedUrl(newFeedSecret(db)) }));
  api.delete("/calendar/feed", (c) => {
    db.deleteSetting("calendar.feedSecret");
    return c.json({ ok: true });
  });
  api.route("/notion", notionRoutes(db));
  api.route("/cards", cardRoutes(db));
  api.route("/practice", practiceRoutes(db));
  api.route("/sheets", sheetRoutes(db));
  // Kompakte Daten für das Homescreen-Widget (Scriptable) und andere Kurzansichten
  api.get("/widget", async (c) => c.json(await widgetData(db)));

  // Freunde: Status, Treffen, Gruppen zwischen den Konten dieses Servers
  if (opts.social) api.route("/social", socialRoutes(opts.social));
  // Profil: Name, Bild, Farbe, Passwort
  if (opts.profile) api.route("/profile", profileRoutes(db, opts.profile));

  // Konten für Freunde (nur im Hauptkonto)
  if (opts.accounts) {
    const accounts = opts.accounts;
    const pw = z.string().min(8, "Das Passwort braucht mindestens 8 Zeichen").max(200);
    api.get("/accounts", (c) => c.json({ accounts: accounts.list(), url: config.publicUrl, googleTestUsers: Boolean(config.google.clientId) }));
    api.post("/accounts", async (c) => {
      const b = await body(c, z.object({ name: z.string().trim().min(1).max(40), password: pw }));
      try {
        return c.json(accounts.create(b.name, b.password), 201);
      } catch (e) {
        throw new HttpError(409, (e as Error).message);
      }
    });
    api.put("/accounts/:id/password", async (c) => {
      const b = await body(c, z.object({ password: pw }));
      return accounts.setPassword(c.req.param("id"), b.password) ? c.json({ ok: true }) : c.json({ error: "Nicht gefunden" }, 404);
    });
    api.delete("/accounts/:id", (c) => (accounts.remove(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "Nicht gefunden" }, 404)));
  }
  api.get("/setup", async (c) => c.json(await setupStatus(db, { probe: c.req.query("probe") === "1" })));

  // Sicherungen
  api.get("/backup", (c) =>
    c.json({ last: db.getSetting<backup.BackupInfo | null>("backup.last", null), files: db.file === ":memory:" ? [] : backup.listBackups(db.file), keep: backup.KEEP_DAILY }),
  );
  api.post("/backup", (c) => {
    if (db.file === ":memory:") throw new HttpError(400, "Diese Datenbank liegt nur im Speicher und lässt sich nicht sichern.");
    return c.json(backup.makeBackup(db, db.file));
  });
  api.get("/backup/download", (c) => {
    const file = backup.exportCopy(db);
    try {
      const data = fs.readFileSync(file);
      return c.body(data, 200, {
        "content-type": "application/vnd.sqlite3",
        "content-disposition": `attachment; filename="orbit-${ymd(new Date())}.db"`,
        "cache-control": "no-store",
      });
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });
  api.get("/search", (c) => c.json(search(db, (c.req.query("q") ?? "").slice(0, 100))));
  api.get("/review/week", (c) => c.json(buildWeekReview(db, parseWeekParam(c.req.query("start")))));

  // Heute / Briefing
  api.get("/today", async (c) => {
    const now = new Date();
    const b = await buildBriefing(db, now.getHours() >= 20 ? "evening" : "morning", now);
    return c.json({ briefing: b, running: time.runningEntry(db) ?? null });
  });

  // Das Briefing zum Lesen: gespeichertes von heute (abends das Abendbriefing), sonst frisch gebaut
  api.get("/briefing/latest", async (c) => {
    const now = new Date();
    const row = db.get<{ id: number; payload: string }>(
      "SELECT id, payload FROM briefings WHERE date = ? ORDER BY CASE kind WHEN 'evening' THEN 0 ELSE 1 END LIMIT 1",
      ymd(now),
    );
    if (row) return c.json({ id: row.id, briefing: JSON.parse(row.payload) });
    const b = await buildBriefing(db, now.getHours() >= 18 ? "evening" : "morning", now);
    return c.json({ id: null, briefing: b });
  });
  // Bib-Platz (anny)
  api.get("/library", async (c) => {
    const now = new Date();
    const prefs = getLibraryPrefs(db);
    if (!prefs.enabled) return c.json({ prefs, days: [] });
    const events = (await Promise.all([0, 1, 2, 3, 4, 5, 6].map((i) => eventsFor(db, addDays(now, i), [])))).flat();
    return c.json({ prefs, days: seatDays(db, now, events, 7) });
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
      }),
    );
    return c.json(setLibraryPrefs(db, patch));
  });
  api.post("/library/booked", async (c) => {
    const b = await body(c, z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }), booked: z.boolean() }));
    return c.json(setBooked(db, new Date(b.start), new Date(b.end), b.booked));
  });
  api.get("/briefing/prefs", (c) => c.json(getBriefingPrefs(db)));
  api.put("/briefing/prefs", async (c) => {
    const patch = await body(
      c,
      z.object({
        commuteMin: z.number().int().min(0).max(240).optional(),
        readyMin: z.number().int().min(0).max(240).optional(),
        sleepHours: z.number().min(4).max(12).optional(),
        leaveReminderMin: z.number().int().min(0).max(120).nullable().optional(),
        rainAlerts: z.boolean().optional(),
        bedReminder: z.boolean().optional(),
        frostEvening: z.boolean().optional(),
        frostScrapeMin: z.number().int().min(0).max(30).optional(),
        birthday: z
          .string()
          .regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/)
          .nullable()
          .optional(),
      }),
    );
    return c.json(setBriefingPrefs(db, patch));
  });
  api.get("/briefings", (c) => c.json(listBriefings(db, Number(c.req.query("limit") ?? 30))));
  api.get("/briefings/:id", (c) => {
    const b = getBriefingById(db, id(c.req.param("id")));
    return b ? c.json(b) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.post("/briefings/run", async (c) => {
    const { kind, push } = await body(c, z.object({ kind: z.enum(["morning", "evening"]).default("morning"), push: z.boolean().default(false) }));
    const b = await runBriefing(db, kind, new Date(), push);
    return c.json(b);
  });

  // Mensa
  api.get("/mensa", async (c) => {
    const res = await getMensaDays(db);
    const prefs = getMensaPrefs(db);
    const canteen = db.getSetting<string>("mensa.canteen", "adenauerring");
    const today = ymd(new Date());
    const open = res.days.filter((d) => d.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    const recs = recommendDays(open, prefs);
    const days = open.map((d) => {
      const scored = scoreDay(d, prefs);
      const r = recs.get(d.date);
      return { ...d, filtered: filterDay(d, prefs), recommendation: r?.recommendation ?? null, note: r?.note ?? null, favorites: scored.filter((s) => s.favorite).map((s) => s.title), uniDay: isUniDay(d.date, prefs) };
    });
    return c.json({ canteen, canteenName: canteenInfo(canteen).name, prefs, days, fetchedAt: res.fetchedAt, error: res.error });
  });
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

  // Fächer
  api.get("/subjects", (c) => {
    const subjects = listSubjects(db, c.req.query("all") === "1");
    const progress = new Map(subjectProgress(db).map((p) => [p.subject_id, p]));
    const exams = upcomingExams(db);
    const semStart = parseYmd(db.getSetting<string>("semester.start", ymd(addDays(new Date(), -90))));
    const stats = time.computeStats(db, semStart, new Date());
    const report = study.examStatus(db);
    const now = new Date();
    const week = time.computeStats(db, addDays(now, -7), now);
    const cards = new Map(cardSummary(db, now).bySubject.map((b) => [b.subjectId, b]));
    const practice = new Map(practiceSummary(db).map((p) => [p.subjectId, p]));
    const lastExam = lastExamBySubject(db);
    return c.json(
      subjects.map((s) => {
        const k = cards.get(s.id);
        const last = lastExam.get(s.id) ?? null;
        return {
          ...s,
          lastExamAt: last,
          /** Alle Klausuren des Fachs sind geschrieben */
          examsOver: last !== null && new Date(last) < now,
          progress: progress.get(s.id) ?? { total: 0, done: 0, minutes_total: 0, minutes_done: 0 },
          nextExam: exams.find((e) => e.subject_id === s.id) ?? null,
          semesterMinutes: stats.bySubject.find((b) => b.subjectId === s.id)?.minutes ?? 0,
          weekMinutes: week.bySubject.find((b) => b.subjectId === s.id)?.minutes ?? 0,
          planStatus: report?.exams.find((e) => e.subjectId === s.id) ?? null,
          cards: k ? { due: k.due, fresh: k.fresh, total: k.total, mature: k.mature, resting: k.resting } : null,
          practice: practice.get(s.id) ?? null,
          nextMilestone: s.kind === "project" ? projects.nextMilestone(db, s.id, now) : null,
        };
      }),
    );
  });
  const subjectSchema = z.object({
    code: z.string().trim().min(1).max(12),
    name: z.string().min(1),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    ects: z.number().nullable().optional(),
    ilias_match: z.string().nullable().optional(),
    archived: z.boolean().optional(),
    position: z.number().int().optional(),
    kind: z.enum(["exam", "project"]).optional(),
  });
  const codeTaken = (code: string, except?: number) => db.get<{ code: string }>("SELECT code FROM subjects WHERE lower(code) = lower(?) AND id != ?", code.trim(), except ?? 0)?.code;
  api.post("/subjects", async (c) => {
    const s = await body(c, subjectSchema);
    const taken = codeTaken(s.code);
    if (taken) throw new HttpError(409, `Ein Fach mit dem Kürzel ${taken} gibt es schon.`);
    const r = db.run(
      "INSERT INTO subjects(code, name, color, ects, ilias_match, position, kind) VALUES(?, ?, ?, ?, ?, ?, ?)",
      s.code,
      s.name,
      s.color,
      s.ects ?? null,
      s.ilias_match ?? s.code,
      s.position ?? 99,
      s.kind ?? "exam",
    );
    return c.json(getSubject(db, r.lastInsertRowid), 201);
  });
  api.put("/subjects/:id", async (c) => {
    const sid = id(c.req.param("id"));
    const cur = getSubject(db, sid);
    if (!cur) return c.json({ error: "Nicht gefunden" }, 404);
    const s = await body(c, subjectSchema.partial());
    const taken = s.code ? codeTaken(s.code, sid) : undefined;
    if (taken) throw new HttpError(409, `Ein Fach mit dem Kürzel ${taken} gibt es schon.`);
    db.run(
      "UPDATE subjects SET code = ?, name = ?, color = ?, ects = ?, ilias_match = ?, archived = ?, position = ?, kind = ? WHERE id = ?",
      s.code ?? cur.code,
      s.name ?? cur.name,
      s.color ?? cur.color,
      s.ects !== undefined ? s.ects : cur.ects,
      s.ilias_match !== undefined ? s.ilias_match : cur.ilias_match,
      s.archived !== undefined ? (s.archived ? 1 : 0) : cur.archived,
      s.position ?? cur.position,
      s.kind ?? cur.kind,
      sid,
    );
    if (s.ilias_match !== undefined && s.ilias_match !== cur.ilias_match) reassignIliasFiles(db);
    return c.json(getSubject(db, sid));
  });
  // Zweites Fach für dieselbe Klausur (z. B. DT neben RO in der TI-Klausur)
  api.post("/subjects/:id/part", async (c) => {
    const b = await body(
      c,
      z.object({
        code: z.string().trim().min(1).max(12),
        name: z.string().trim().max(80).optional(),
        reviewOnly: z.boolean().optional(),
        onlyFreeAndExam: z.boolean().optional(),
      }),
    );
    return c.json(addPartSubject(db, id(c.req.param("id")), { ...b, name: b.name ?? b.code }), 201);
  });

  // Klausuren
  api.get("/exams", (c) => c.json(listExams(db)));
  const examSchema = z.object({
    subject_id: z.number().int(),
    title: z.string().min(1),
    starts_at: isoDate,
    duration_min: z.number().int().positive().optional(),
    location: z.string().nullable().optional(),
    review_days: z.number().int().min(0).max(14).optional(),
    effort_hours: z.number().nullable().optional(),
    notes: z.string().nullable().optional(),
  });
  api.post("/exams", async (c) => {
    const e = await body(c, examSchema);
    const r = db.run(
      "INSERT INTO exams(subject_id, title, starts_at, duration_min, location, review_days, effort_hours, notes) VALUES(?, ?, ?, ?, ?, ?, ?, ?)",
      e.subject_id,
      e.title,
      new Date(e.starts_at).toISOString(),
      e.duration_min ?? 120,
      e.location ?? null,
      e.review_days ?? 2,
      e.effort_hours ?? null,
      e.notes ?? null,
    );
    return c.json(db.get("SELECT * FROM exams WHERE id = ?", r.lastInsertRowid), 201);
  });
  api.put("/exams/:id", async (c) => {
    const eid = id(c.req.param("id"));
    const cur = db.get<Record<string, unknown>>("SELECT * FROM exams WHERE id = ?", eid);
    if (!cur) return c.json({ error: "Nicht gefunden" }, 404);
    const e = await body(c, examSchema.partial());
    const merged = { ...cur, ...e, starts_at: e.starts_at ? new Date(e.starts_at).toISOString() : cur.starts_at };
    db.run(
      "UPDATE exams SET subject_id = ?, title = ?, starts_at = ?, duration_min = ?, location = ?, review_days = ?, effort_hours = ?, notes = ? WHERE id = ?",
      merged.subject_id as number,
      merged.title as string,
      merged.starts_at as string,
      merged.duration_min as number,
      (merged.location ?? null) as string | null,
      merged.review_days as number,
      (merged.effort_hours ?? null) as number | null,
      (merged.notes ?? null) as string | null,
      eid,
    );
    return c.json(db.get("SELECT * FROM exams WHERE id = ?", eid));
  });
  api.delete("/exams/:id", (c) => {
    db.run("DELETE FROM exams WHERE id = ?", id(c.req.param("id")));
    return c.json({ ok: true });
  });

  // Themen
  api.get("/subjects/:id/topics", (c) => c.json(listTopics(db, id(c.req.param("id")))));
  api.post("/subjects/:id/topics", async (c) => {
    const sid = id(c.req.param("id"));
    const b = await body(c, z.object({ text: z.string().optional(), title: z.string().optional(), minutes: z.number().int().positive().optional(), source: z.string().optional() }));
    const items = b.text ? parseTopicLines(b.text, b.minutes ?? 90) : b.title ? [{ title: b.title, minutes: b.minutes ?? 90 }] : [];
    if (items.length === 0) throw new HttpError(400, "Keine Themen übergeben");
    return c.json(addTopics(db, sid, items, b.source ?? "manual"), 201);
  });
  api.get("/subjects/:id/template", (c) => c.json(templateView(db, id(c.req.param("id")))));

  // Erste Schritte: Vorlagen für alle Klausurfächer auf einmal, Stand bis zum ersten Plan
  api.get("/start", (c) => c.json(startState(db)));
  api.post("/start/templates", async (c) => {
    const b = await body(c, z.object({ subjectIds: z.array(z.number().int()).optional(), cards: z.boolean().optional() }));
    return c.json(applyStartTemplates(db, b), 201);
  });

  // Projektfächer: Meilensteine und Projektzeit
  const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT").refine((v) => !isNaN(parseYmd(v).getTime()), "kein gültiges Datum");
  const milestoneSchema = z.object({ title: z.string().trim().min(1).max(120), due_date: ymdSchema.nullable().optional(), note: z.string().max(500).nullable().optional() });
  api.get("/subjects/:id/milestones", (c) => c.json(projects.listMilestones(db, id(c.req.param("id")))));
  api.post("/subjects/:id/milestones", async (c) => {
    const sid = id(c.req.param("id"));
    if (!getSubject(db, sid)) throw new HttpError(404, "Fach nicht gefunden");
    const m = await body(c, milestoneSchema);
    return c.json(projects.addMilestone(db, sid, m), 201);
  });
  api.put("/milestones/:id", async (c) => {
    const m = await body(c, milestoneSchema.partial().extend({ done: z.boolean().optional() }));
    const r = projects.updateMilestone(db, id(c.req.param("id")), m, actionTime(c));
    return r ? c.json(r) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.delete("/milestones/:id", (c) => c.json({ ok: projects.deleteMilestone(db, id(c.req.param("id"))) }));
  // Studium: Module, ECTS und Notenschnitt
  const semesterSchema = z
    .string()
    .trim()
    .min(2)
    .max(20)
    .refine((v) => grades.normalizeSemester(v) !== null, "Semester wie „WS 26/27“ oder „SS 26“");
  const gradeSchema = z
    .number()
    .min(1, "Noten gehen von 1,0 bis 5,0")
    .max(5, "Noten gehen von 1,0 bis 5,0")
    .transform((g) => Math.round(g * 10) / 10);
  const moduleSchema = z.object({
    semester: semesterSchema,
    title: z.string().trim().min(1).max(120),
    ects: z.number().min(0.5).max(60),
    grade: gradeSchema.nullable().optional(),
    status: z.enum(["passed", "planned", "failed"]).optional(),
    counts: z.boolean().optional(),
    subject_id: z.number().int().nullable().optional(),
    note: z.string().max(500).nullable().optional(),
  });
  api.get("/studies", (c) => c.json({ summary: grades.studiesSummary(db), modules: grades.listModules(db) }));
  api.post("/studies/modules", async (c) => {
    const m = await body(c, moduleSchema);
    if (m.subject_id != null && !getSubject(db, m.subject_id)) throw new HttpError(404, "Fach nicht gefunden");
    return c.json(grades.addModule(db, m), 201);
  });
  api.put("/studies/modules/:id", async (c) => {
    const m = await body(c, moduleSchema.partial());
    const r = grades.updateModule(db, id(c.req.param("id")), m);
    return r ? c.json(r) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.delete("/studies/modules/:id", (c) => c.json({ ok: grades.deleteModule(db, id(c.req.param("id"))) }));
  api.post("/studies/import", async (c) => {
    const b = await body(c, z.object({ subjectIds: z.array(z.number().int()).optional() }));
    return c.json(grades.importSubjects(db, b.subjectIds), 201);
  });
  api.put("/studies/settings", async (c) => {
    const b = await body(c, z.object({ targetEcts: z.number().int().min(30).max(400) }));
    db.setSetting("studies.targetEcts", b.targetEcts);
    return c.json(grades.studiesSummary(db));
  });

  api.get("/subjects/:id/project", (c) => {
    const v = projects.projectView(db, id(c.req.param("id")));
    return v ? c.json(v) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.put("/subjects/:id/project", async (c) => {
    const sid = id(c.req.param("id"));
    if (!getSubject(db, sid)) throw new HttpError(404, "Fach nicht gefunden");
    const b = await body(
      c,
      z.object({
        start: ymdSchema.nullable().optional(),
        priorHours: z.number().min(0).max(2000).nullable().optional(),
        weeklyHours: z.number().min(0).max(40).nullable().optional(),
      }),
    );
    projects.setProjectSettings(db, sid, {
      ...(b.start !== undefined ? { start: b.start ?? undefined } : {}),
      ...(b.priorHours !== undefined ? { priorMinutes: b.priorHours === null ? undefined : Math.round(b.priorHours * 60) } : {}),
      ...(b.weeklyHours !== undefined ? { weeklyHours: b.weeklyHours === null ? undefined : b.weeklyHours } : {}),
    });
    return c.json(projects.projectView(db, sid));
  });
  api.get("/subjects/:id/suggestions", (c) => {
    const sid = id(c.req.param("id"));
    const notionList = notionTopicSuggestions(db, sid);
    const seen = new Set(notionList.map((s) => s.title.toLowerCase()));
    return c.json([...notionList, ...topicSuggestions(db, sid).filter((s) => !seen.has(s.title.toLowerCase()))]);
  });
  api.put("/topics/:id", async (c) => {
    const tid = id(c.req.param("id"));
    const cur = db.get<{ title: string; est_minutes: number; done_at: string | null; position: number }>("SELECT * FROM topics WHERE id = ?", tid);
    if (!cur) return c.json({ error: "Nicht gefunden" }, 404);
    const b = await body(c, z.object({ title: z.string().min(1).optional(), est_minutes: z.number().int().positive().optional(), done: z.boolean().optional(), position: z.number().int().optional() }));
    const done = b.done === undefined ? cur.done_at : b.done ? cur.done_at ?? actionTime(c).toISOString() : null;
    db.run("UPDATE topics SET title = ?, est_minutes = ?, done_at = ?, position = ? WHERE id = ?", b.title ?? cur.title, b.est_minutes ?? cur.est_minutes, done, b.position ?? cur.position, tid);
    return c.json(db.get("SELECT * FROM topics WHERE id = ?", tid));
  });
  api.post("/subjects/:id/topics/reorder", async (c) => {
    const { ids } = await body(c, z.object({ ids: z.array(z.number().int()) }));
    db.tx(() => ids.forEach((t, i) => db.run("UPDATE topics SET position = ? WHERE id = ?", i, t)));
    return c.json({ ok: true });
  });
  api.delete("/topics/:id", (c) => {
    db.run("DELETE FROM topics WHERE id = ?", id(c.req.param("id")));
    return c.json({ ok: true });
  });

  // Lernplan
  api.get("/plan/rules", (c) => c.json({ rules: study.getRules(db), defaults: DEFAULT_RULES, autoReplan: db.getSetting<boolean>("planner.autoReplan", true) }));
  api.put("/plan/rules", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const r = await body(
      c,
      z.object({
        dayStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        dayEnd: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        weekendStart: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        blockMinutes: z.number().int().min(25).max(240).optional(),
        minBlockMinutes: z.number().int().min(15).max(120).optional(),
        breakMinutes: z.number().int().min(0).max(120).optional(),
        maxBlocksPerDay: z.number().int().min(1).max(10).optional(),
        maxSameSubjectPerDay: z.number().int().min(1).max(10).optional(),
        freeWeekdays: z.array(z.number().int().min(0).max(6)).optional(),
        bufferMinutes: z.number().int().min(0).max(120).optional(),
        reviewBlocksPerDay: z.number().int().min(0).max(6).optional(),
        spacedReview: z.boolean().optional(),
        examPhaseDays: z.number().int().min(0).max(60).optional(),
        examPhaseMaxBlocksPerDay: z.number().int().min(1).max(10).optional(),
        restOnExamDay: z.boolean().optional(),
        practiceDays: z.number().int().min(0).max(60).optional(),
        spread: z.boolean().optional(),
        lunchBreak: z.boolean().optional(),
        learnDoneDays: z.number().int().min(0).max(60).optional(),
        focusDays: z.number().int().min(0).max(30).optional(),
        effortFactor: z.number().min(0.5).max(3).optional(),
        subjectRules: z
          .record(
            z.string().regex(/^\d+$/),
            z.object({
              only: z.array(z.object({ from: day, to: day })).max(10),
              skip: z.array(z.object({ from: day, to: day })).max(10),
              reviewOnly: z.boolean(),
            }),
          )
          .optional(),
        autoReplan: z.boolean().optional(),
      }),
    );
    const { autoReplan, ...rules } = r;
    const merged = { ...study.getRules(db), ...rules };
    if (parseHm(merged.dayStart) >= parseHm(merged.dayEnd)) throw new HttpError(400, "Der früheste Beginn muss vor dem spätesten Ende liegen.");
    if (parseHm(merged.weekendStart) + merged.minBlockMinutes > parseHm(merged.dayEnd)) throw new HttpError(400, "Am Wochenende passt so kein Block mehr vor das späteste Ende.");
    if (merged.minBlockMinutes > merged.blockMinutes) throw new HttpError(400, "Der kürzeste Block darf nicht länger sein als die normale Blocklänge.");
    if (merged.freeWeekdays.length >= 7) throw new HttpError(400, "Mindestens ein Wochentag muss zum Lernen übrig bleiben.");
    if (parseHm(merged.dayEnd) - parseHm(merged.dayStart) < merged.minBlockMinutes) throw new HttpError(400, "Zwischen Beginn und Ende passt kein einziger Block.");
    if (autoReplan !== undefined) db.setSetting("planner.autoReplan", autoReplan);
    const before = JSON.stringify(study.getRules(db));
    db.setSetting("planner.rules", { ...db.getSetting("planner.rules", {}), ...rules });
    // Geänderte Regeln gleich anwenden, wenn es schon einen Plan gibt (sonst merkt man nichts davon)
    let replanned = false;
    let changes: { added: number; removed: number; moved: number } | undefined;
    if (JSON.stringify(study.getRules(db)) !== before && db.getSetting("planner.lastApplied", null) && upcomingExams(db).length > 0) {
      const r = await study.applyPlan(db);
      replanned = true;
      changes = { added: r.plan.diff.added.length, removed: r.plan.diff.removed.length, moved: r.plan.diff.moved.length };
    }
    return c.json({ rules: study.getRules(db), autoReplan: db.getSetting<boolean>("planner.autoReplan", true), replanned, changes });
  });
  // Vorlesungsfreie Zeit: Uni-Termine zählen dort nicht
  api.get("/lectures", async (c) => {
    const s = getLectureSettings(db);
    let calendars: { id: string; name: string; lecture: boolean }[] = [];
    try {
      if (google.googleStatus(db).connected) calendars = (await google.listCalendars(db)).map((x) => ({ id: x.id, name: x.name, lecture: isLectureCalendar(s, { calendarId: x.id, calendarName: x.name }) }));
    } catch {
      // ohne Google: nur die Zeiträume
    }
    return c.json({ ...s, calendarList: calendars });
  });
  api.put("/lectures", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const b = await body(
      c,
      z.object({
        calendars: z.array(z.string()).nullable().optional(),
        free: z.array(z.object({ from: day, to: day, label: z.string().trim().max(40).optional() })).max(20).optional(),
      }),
    );
    if (b.free?.some((r) => r.from > r.to)) throw new HttpError(400, "Ein Zeitraum endet vor seinem Beginn.");
    const next = setLectureSettings(db, b);
    google.invalidateEventCache(db);
    return c.json(next);
  });
  api.get("/plan/preview", async (c) => c.json(await study.previewPlan(db)));
  api.post("/plan/apply", async (c) => c.json(await study.applyPlan(db)));
  api.get("/plan/status", (c) => c.json({ report: study.examStatus(db), lastApplied: db.getSetting("planner.lastApplied", null), lastSync: db.getSetting("google.lastSync", null) }));
  api.get("/plan/blocks", (c) => {
    const { from, to } = range(c, startOfDay(new Date()), addDays(startOfDay(new Date()), 14));
    return c.json(study.listBlocks(db, from, to));
  });
  api.put("/plan/blocks/:id", async (c) => {
    const { status, minutes } = await body(
      c,
      z.object({ status: z.enum(["planned", "done", "partial", "missed", "skipped"]), minutes: z.number().int().min(1).max(24 * 60).nullable().optional() }),
    );
    const b = await study.updateBlockStatus(db, id(c.req.param("id")), status, new Date(), minutes);
    if (!b) return c.json({ error: "Nicht gefunden" }, 404);
    // Alle Blöcke von heute erledigt? Dann feiert die App kurz.
    const now = new Date();
    const today = study.listBlocks(db, startOfDay(now), addDays(startOfDay(now), 1)).filter((x) => x.status !== "skipped");
    const dayComplete = (status === "done" || status === "partial") && today.length > 0 && today.every((x) => x.status === "done" || x.status === "partial");
    return c.json({ ...b, dayComplete, dayBlocks: today.length });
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

  // Diese Woche pro Fach: erledigte und geplante Blöcke (für die Ringe auf „Heute“)
  api.get("/plan/week", (c) => {
    const now = new Date();
    const monday = startOfDay(addDays(now, -((now.getDay() + 6) % 7)));
    const blocks = study.listBlocks(db, monday, addDays(monday, 7)).filter((x) => x.status !== "skipped");
    const subjects = new Map(listSubjects(db, true).map((s) => [s.id, s]));
    const by = new Map<number, { subjectId: number; code: string; color: string; done: number; total: number; minutesDone: number }>();
    for (const x of blocks) {
      const s = subjects.get(x.subject_id);
      if (!s) continue;
      const cur = by.get(s.id) ?? { subjectId: s.id, code: s.code, color: s.color, done: 0, total: 0, minutesDone: 0 };
      cur.total++;
      const len = (new Date(x.end_at).getTime() - new Date(x.start_at).getTime()) / 60000;
      if (x.status === "done") (cur.done += 1), (cur.minutesDone += len);
      if (x.status === "partial") (cur.done += 0.5), (cur.minutesDone += len / 2);
      by.set(s.id, cur);
    }
    const list = [...by.values()].sort((a, b) => b.total - a.total);
    const total = list.reduce((n, x) => n + x.total, 0);
    const done = list.reduce((n, x) => n + x.done, 0);
    return c.json({ from: ymd(monday), subjects: list, total, done });
  });
  // Wochenplan: Block von Hand verschieben (bleibt dann beim Neuplanen liegen) oder wieder freigeben
  api.put("/plan/blocks/:id/move", async (c) => {
    const { start } = await body(c, z.object({ start: isoDate }));
    return c.json(await study.moveBlock(db, id(c.req.param("id")), new Date(start)));
  });
  api.put("/plan/blocks/:id/pin", async (c) => {
    const { pinned } = await body(c, z.object({ pinned: z.boolean() }));
    const b = study.setPinned(db, id(c.req.param("id")), pinned);
    return b ? c.json(b) : c.json({ error: "Nicht gefunden" }, 404);
  });
  api.get("/plan/days-off", (c) => c.json({ daysOff: study.getDaysOff(db), reasons: study.getDaysOffReasons(db), extraDays: study.getExtraDays(db) }));
  api.post("/plan/extra-days", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const { dates, on } = await body(c, z.object({ dates: z.array(day).min(1).max(31), on: z.boolean() }));
    const extraDays = study.setExtraDays(db, dates, on);
    let replanned = false;
    if (db.getSetting("planner.lastApplied", null)) {
      await study.applyPlan(db);
      replanned = true;
    }
    return c.json({ extraDays, replanned });
  });
  api.get("/plan/rescue", async (c) => c.json(await rescueOptions(db)));
  api.post("/plan/rescue", async (c) => {
    const { keys } = await body(c, z.object({ keys: z.array(z.enum(["extraDays", "moreBlocks", "longerDays"])).min(1) }));
    return c.json(await applyRescue(db, keys));
  });
  api.post("/plan/days-off", async (c) => {
    const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Datum im Format JJJJ-MM-TT");
    const { date, dates, off, reason } = await body(
      c,
      z.object({ date: day.optional(), dates: z.array(day).max(120).optional(), off: z.boolean().default(true), reason: z.string().trim().max(80).optional() }),
    );
    const list = [...new Set([...(dates ?? []), ...(date ? [date] : [])])];
    if (list.length === 0) throw new HttpError(400, "Welcher Tag? Bitte ein Datum angeben.");
    if (off && list.some((d) => d < ymd(new Date()))) throw new HttpError(400, "Vergangene Tage lassen sich nicht mehr freinehmen.");
    return c.json(await study.setDaysOff(db, list, off, reason || undefined));
  });
  api.get("/plan/blocks/:id/why", (c) => {
    const why = explainBlock(db, Number(c.req.param("id")));
    return why ? c.json(why) : c.json({ error: "Block nicht gefunden" }, 404);
  });

  api.get("/plan/blocks/:id/report", async (c) => {
    const text = await blockReport(db, Number(c.req.param("id")));
    return text ? c.json({ text }) : c.json({ error: "Block nicht gefunden" }, 404);
  });

  api.post("/plan/blocks/:id/skip", async (c) => {
    const b = await study.setBlockStatus(db, id(c.req.param("id")), "skipped");
    if (!b) return c.json({ error: "Nicht gefunden" }, 404);
    const r = await study.applyPlan(db);
    return c.json({ block: b, replanned: r.created, unplaced: r.plan.unplaced.length });
  });
  api.post("/plan/sync", async (c) => c.json(await study.syncBlocksToGoogle(db)));

  // Aufgaben
  const taskSchema = z.object({
    title: z.string().min(1),
    notes: z.string().nullable().optional(),
    subject_id: z.number().int().nullable().optional(),
    due_at: isoDate.nullable().optional(),
    all_day: z.boolean().optional(),
    recurrence: z.enum(["daily", "weekly", "biweekly"]).nullable().optional(),
    priority: z.number().int().min(0).max(2).optional(),
  });
  api.get("/tasks", (c) => {
    const now = new Date();
    const tasks = listTasks(db, { includeDone: c.req.query("done") === "1" });
    return c.json(tasks.map((t) => ({ ...t, bucket: t.done_at ? "erledigt" : bucketOf(t, now) })));
  });
  api.post("/tasks/parse", async (c) => {
    const { text } = await body(c, z.object({ text: z.string() }));
    const r = parseQuickAdd(text, listSubjects(db));
    return c.json({ ...r, due: r.due?.toISOString() ?? null });
  });
  api.post("/tasks", async (c) => {
    const raw = await body(c, z.object({ text: z.string().optional() }).passthrough());
    if (raw.text && !("title" in raw)) {
      const subjects = listSubjects(db);
      const r = parseQuickAdd(raw.text, subjects, actionTime(c));
      const t = createTask(db, {
        title: r.title,
        subject_id: subjects.find((s) => s.code === r.subjectCode)?.id ?? null,
        due_at: r.due?.toISOString() ?? null,
        all_day: r.allDay,
        recurrence: r.recurrence ?? null,
      });
      await pushTaskSafe(db, t.id, { create: true });
      return c.json(getTask(db, t.id), 201);
    }
    const parsed = taskSchema.safeParse(raw);
    if (!parsed.success) throw new HttpError(400, parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const t = parsed.data;
    const created = createTask(db, { ...t, due_at: t.due_at ? new Date(t.due_at).toISOString() : null });
    await pushTaskSafe(db, created.id, { create: true });
    return c.json(getTask(db, created.id), 201);
  });
  api.put("/tasks/:id", async (c) => {
    const t = await body(c, taskSchema.partial());
    const r = updateTask(db, id(c.req.param("id")), { ...t, due_at: t.due_at === undefined ? undefined : t.due_at ? new Date(t.due_at).toISOString() : null });
    if (!r) return c.json({ error: "Nicht gefunden" }, 404);
    await pushTaskSafe(db, r.id);
    return c.json(getTask(db, r.id));
  });
  api.post("/tasks/:id/complete", async (c) => {
    const r = completeTask(db, id(c.req.param("id")), actionTime(c));
    if (!r) return c.json({ error: "Nicht gefunden" }, 404);
    await pushTaskSafe(db, r.task.id);
    if (r.next) await pushTaskSafe(db, r.next.id, { create: true });
    return c.json(r);
  });
  api.post("/tasks/:id/reopen", async (c) => {
    const t = reopenTask(db, id(c.req.param("id")));
    if (t) await pushTaskSafe(db, t.id);
    return c.json(t);
  });
  api.delete("/tasks/:id", (c) => {
    const t = getTask(db, id(c.req.param("id")));
    if (t) forgetTask(db, t);
    deleteTask(db, id(c.req.param("id")));
    return c.json({ ok: true });
  });

  // Zeiterfassung
  api.get("/time/activities", (c) => c.json(time.ACTIVITIES));
  api.get("/time/running", (c) => c.json(time.runningEntry(db) ?? null));
  const startSchema = z.object({
    subject_id: z.number().int().nullable().optional(),
    activity: z.string().optional(),
    topic_id: z.number().int().nullable().optional(),
    task_id: z.number().int().nullable().optional(),
    block_id: z.number().int().nullable().optional(),
    note: z.string().nullable().optional(),
    pomodoro: z.number().int().min(0).max(180).optional(),
  });
  api.post("/time/start", async (c) => {
    const s = await body(c, startSchema);
    const at = actionTime(c);
    const before = time.stopRunning(db, at);
    if (before && !discardIfTooShort(db, before)) await settleTimer(db, before.id);
    const e = time.startTimer(db, s, at);
    return c.json(e, 201);
  });
  api.post("/time/stop", async (c) => {
    const run = time.runningEntry(db);
    if (!run) return c.json({ stopped: null });
    const e = time.stopRunning(db, actionTime(c))!;
    if (discardIfTooShort(db, e)) return c.json({ stopped: null, discarded: true });
    const { finishedTopics, settled } = await settleTimer(db, e.id);
    return c.json({ stopped: e, finishedTopics, settled });
  });
  api.get("/time/entries", (c) => {
    const { from, to } = range(c, addDays(startOfDay(new Date()), -7), endOfDay(new Date()));
    return c.json(time.listEntries(db, from, to));
  });
  api.post("/time/entries", async (c) => {
    const e = await body(c, startSchema.extend({ start_at: isoDate, end_at: isoDate }));
    try {
      return c.json(time.addManualEntry(db, e), 201);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });
  api.put("/time/entries/:id", async (c) => {
    const e = await body(c, startSchema.extend({ start_at: isoDate.optional(), end_at: isoDate.nullable().optional() }));
    try {
      const r = time.updateEntry(db, id(c.req.param("id")), e);
      return r ? c.json(r) : c.json({ error: "Nicht gefunden" }, 404);
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });
  api.delete("/time/entries/:id", (c) => {
    time.deleteEntry(db, id(c.req.param("id")));
    return c.json({ ok: true });
  });
  api.get("/time/stats", (c) => {
    const now = new Date();
    const r = c.req.query("range") ?? "week";
    let from: Date;
    let to: Date = endOfDay(now);
    if (r === "week") from = startOfWeek(now);
    else if (r === "7d") from = addDays(startOfDay(now), -6);
    else if (r === "month") from = addDays(startOfDay(now), -29);
    else if (r === "semester") from = parseYmd(db.getSetting<string>("semester.start", ymd(addDays(now, -90))));
    else ({ from, to } = range(c, startOfWeek(now), endOfDay(now)));
    if (r === "week") to = endOfDay(addDays(from, 6));
    // Vergleich mit dem gleichen Abschnitt davor (Woche: Vorwoche bis zur gleichen Uhrzeit)
    let previousMinutes: number | null = null;
    if (r === "week" || r === "7d" || r === "month") {
      const span = r === "week" ? 7 * 86_400_000 : to.getTime() + 1 - from.getTime();
      const until = new Date(Math.min(now.getTime(), to.getTime()));
      previousMinutes = Math.round(time.totalMinutes(db, new Date(from.getTime() - span), new Date(until.getTime() - span), now));
    }
    return c.json({ ...time.computeStats(db, from, to, now), previousMinutes });
  });
  api.get("/time/export.csv", (c) => {
    const { from, to } = range(c, parseYmd(db.getSetting<string>("semester.start", "2026-10-01")), endOfDay(new Date()));
    return c.body(time.toCsv(db, from, to), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="orbit-zeiten-${ymd(from)}-bis-${ymd(to)}.csv"`,
    });
  });
  api.get("/time/goals", (c) => c.json(db.getSetting<Record<string, number>>("time.weeklyGoals", {})));
  api.put("/time/goals", async (c) => {
    const g = await body(c, z.record(z.string(), z.number().int().min(0).max(6000)));
    db.setSetting("time.weeklyGoals", g);
    return c.json(g);
  });
  api.get("/time/forecast", (c) => c.json(study.examForecast(db)));

  // Kalender
  api.get("/google/status", (c) => c.json({ ...google.googleStatus(db), orbitCalendarId: db.getSetting("google.orbitCalendarId", null), lastSync: db.getSetting("google.lastSync", null) }));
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
    if (!google.googleStatus(db).connected) return c.json({ events: [], connected: false });
    try {
      const hide = db.getSetting<string[]>("calendar.hideTitles", ["Schlaf"]).map((s) => s.toLowerCase());
      const events = (await google.listEvents(db, from, to)).filter((e) => !hide.includes(e.title.toLowerCase()));
      return c.json({ events, connected: true });
    } catch (e) {
      return c.json({ events: [], connected: true, error: `Google Calendar nicht erreichbar (${netErrorText(e)})` });
    }
  });

  // Push
  api.get("/push/key", (c) => c.json({ publicKey: vapidKeys(db).publicKey, count: (db.get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions")?.c ?? 0) }));
  api.post("/push/subscribe", async (c) => {
    const sub = await body(c, z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }));
    saveSubscription(db, sub, c.req.header("user-agent"));
    return c.json({ ok: true });
  });
  api.post("/push/unsubscribe", async (c) => {
    const { endpoint } = await body(c, z.object({ endpoint: z.string() }));
    removeSubscription(db, endpoint);
    return c.json({ ok: true });
  });
  api.post("/push/test", async (c) => c.json(await sendPush(db, { title: "Orbit", body: "Test-Benachrichtigung: alles verbunden.", url: "/" }, { force: true })));

  // Einstellungen
  api.get("/settings", (c) =>
    c.json({
      name: config.userName,
      notify: notifySettings(db),
      quiet: db.getSetting("push.quiet", { start: "22:30", end: "06:45" }),
      semesterStart: db.getSetting("semester.start", null),
      hideTitles: db.getSetting("calendar.hideTitles", ["Schlaf"]),
      iliasDir: config.iliasDir ?? null,
      iliasLastScan: db.getSetting("ilias.lastScan", null),
      publicUrl: config.publicUrl,
      lastPush: db.getSetting("push.lastSent", null),
    }),
  );
  api.put("/settings", async (c) => {
    const s = await body(
      c,
      z.object({
        notify: z
          .object({
            morningTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            weekendMorningTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            eveningTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            blockReminderMin: z.number().int().min(0).max(120).nullable().optional(),
            taskReminders: z.boolean().optional(),
            timerNagHours: z.number().min(0).max(24).nullable().optional(),
            mensaReminderTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            weeklyReviewTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
            smartHints: z.boolean().optional(),
            mensaFavoriteTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
          })
          .optional(),
        quiet: z.object({ start: z.string(), end: z.string() }).nullable().optional(),
        semesterStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        hideTitles: z.array(z.string()).optional(),
      }),
    );
    if (s.notify) db.setSetting("notify", { ...db.getSetting("notify", {}), ...s.notify });
    if (s.quiet !== undefined) db.setSetting("push.quiet", s.quiet);
    if (s.semesterStart) db.setSetting("semester.start", s.semesterStart);
    if (s.hideTitles) db.setSetting("calendar.hideTitles", s.hideTitles);
    return c.json({ ok: true });
  });

  // API-Tokens (Kurzbefehle)
  api.get("/tokens", (c) => c.json(db.all("SELECT id, name, created_at, last_used FROM api_tokens ORDER BY id")));
  api.post("/tokens", async (c) => {
    const { name } = await body(c, z.object({ name: z.string().min(1).max(60) }));
    return c.json({ token: auth.createApiToken(db, name) }, 201);
  });
  api.delete("/tokens/:id", (c) => {
    db.run("DELETE FROM api_tokens WHERE id = ?", id(c.req.param("id")));
    return c.json({ ok: true });
  });

  // ILIAS
  api.get("/ilias/files", (c) => c.json({ files: listIliasFiles(db, { unreadOnly: c.req.query("unread") === "1", limit: 300 }), configured: Boolean(config.iliasDir), lastScan: db.getSetting("ilias.lastScan", null) }));
  api.post("/ilias/read", async (c) => {
    const b = await body(c, z.object({ ids: z.array(z.number().int()).optional(), all: z.boolean().optional() }));
    markIliasRead(db, b.all ? "all" : b.ids ?? []);
    return c.json({ ok: true });
  });
  api.post("/ilias/scan", (c) => c.json(scanIlias(db)));
  api.get("/ilias/files/:id/download", (c) => {
    const p = iliasFilePath(db, id(c.req.param("id")));
    if (!p) return c.json({ error: "Datei nicht gefunden" }, 404);
    markIliasRead(db, [id(c.req.param("id"))]);
    return c.body(fs.readFileSync(p), 200, {
      "content-type": contentType(p),
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(path.basename(p))}`,
    });
  });

  // Kurzbefehle / Siri: einfache Textantworten
  api.get("/shortcuts/briefing", async (c) => c.text(speakText(await buildBriefing(db, new Date().getHours() >= 20 ? "evening" : "morning"))));
  api.get("/shortcuts/mensa", async (c) => {
    const b = await buildBriefing(db, "morning");
    if (!b.mensa?.open) return c.text("Heute gibt es keinen Speiseplan.");
    const r = b.mensa.recommendation;
    const alt = b.mensa.alternatives.map((a) => `${a.title} an ${a.line}`).join(", ");
    return c.text(`Mein Tipp: ${r?.title} an ${r?.line}${r?.prices.student ? ` für ${r.prices.student.toFixed(2).replace(".", ",")} Euro` : ""}. ${alt ? `Außerdem: ${alt}.` : ""}`);
  });
  api.post("/shortcuts/timer", async (c) => {
    const b = await body(c, z.object({ subject: z.string().optional(), activity: z.string().optional(), action: z.enum(["start", "stop", "toggle"]).default("toggle") }));
    const run = time.runningEntry(db);
    if (b.action === "stop" || (b.action === "toggle" && run && !b.subject)) {
      if (!run) return c.text("Es läuft kein Timer.");
      const e = time.stopRunning(db)!;
      if (discardIfTooShort(db, e)) return c.text("Timer gestoppt. Unter einer Minute, daher nicht gespeichert.");
      await settleTimer(db, e.id);
      const mins = Math.round((new Date(e.end_at!).getTime() - new Date(e.start_at).getTime()) / MINUTE);
      return c.text(`Timer gestoppt nach ${mins} ${mins === 1 ? "Minute" : "Minuten"}.`);
    }
    // Siri schreibt Kürzel oft gesprochen: „T G I“, „W.T.“; Vergleich ohne Leerzeichen und Punkte
    const said = (b.subject ?? "").toLowerCase().replace(/[\s.\-]/g, "");
    const subj = said ? listSubjects(db).find((s) => s.code.toLowerCase() === said || (said.length >= 4 && s.name.toLowerCase().replace(/\s/g, "").includes(said))) : undefined;
    if (b.subject && !subj) return c.text(`Fach ${b.subject} kenne ich nicht.`);
    const stopped = time.stopRunning(db);
    if (stopped && !discardIfTooShort(db, stopped)) await settleTimer(db, stopped.id);
    time.startTimer(db, { subject_id: subj?.id ?? null, activity: b.activity ?? "Lernen" });
    return c.text(`Timer läuft: ${subj?.code ?? "ohne Fach"}, ${b.activity ?? "Lernen"}.`);
  });
  api.post("/shortcuts/task", async (c) => {
    const { text } = await body(c, z.object({ text: z.string().min(1) }));
    const subjects = listSubjects(db);
    const r = parseQuickAdd(text, subjects);
    const t = createTask(db, { title: r.title, subject_id: subjects.find((s) => s.code === r.subjectCode)?.id ?? null, due_at: r.due?.toISOString() ?? null, all_day: r.allDay, recurrence: r.recurrence ?? null });
    await pushTaskSafe(db, t.id, { create: true });
    const when = r.due ? `, fällig ${r.due.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" })}${r.allDay ? "" : ` um ${r.due.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })} Uhr`}` : "";
    return c.text(`Aufgabe gespeichert: ${r.title}${when}${r.recurrence ? ", wiederholt sich" : ""}.`);
  });
  api.post("/shortcuts/block-done", async (c) => {
    const now = new Date();
    const b = study.listBlocks(db, addDays(now, -1), now).filter((x) => x.status === "planned").pop();
    if (!b) return c.text("Kein offener Lernblock gefunden.");
    const r = await study.setBlockStatus(db, b.id, "done");
    const fin = r?.finishedTopics ?? [];
    return c.text(`Erledigt: ${b.title}.${fin.length === 1 ? ` Das Thema ${fin[0]} ist damit durch.` : fin.length > 1 ? ` ${fin.length} Themen sind damit durch.` : ""}`);
  });

  return api;
}

/** Versehentliche Timer (unter einer Minute) nicht speichern. */
function discardIfTooShort(db: Db, e: time.TimeEntry): boolean {
  if (!e.end_at) return false;
  if (new Date(e.end_at).getTime() - new Date(e.start_at).getTime() >= MINUTE) return false;
  time.deleteEntry(db, e.id);
  return true;
}

/** Nach dem Stoppen: Zeit auf den Lernblock anrechnen. */
async function settleTimer(db: Db, entryId: number): Promise<{ finishedTopics: string[]; settled?: study.SettledBlock }> {
  const e = db.get<time.TimeEntry>("SELECT * FROM time_entries WHERE id = ?", entryId);
  if (!e || !e.block_id) return { finishedTopics: [] };
  const end = e.end_at ? new Date(e.end_at) : new Date();
  const mins = (end.getTime() - new Date(e.start_at).getTime()) / MINUTE;
  return study.settleBlockFromTimer(db, e.block_id, mins);
}
