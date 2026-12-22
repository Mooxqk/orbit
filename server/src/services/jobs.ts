import { isIdle } from "./presence.js";
import { frostSentence, getBriefingPrefs, leaveInfo, leaveText, wakeTip } from "./story.js";
import { frostAt, frostNight, getWeather, rainSoon, rainSoonText } from "./weather.js";
import { campusDays } from "./travel.js";
import { Cron } from "croner";
import type { Db } from "../db.js";
import { config } from "../config.js";
import { addDays, hm, startOfDay, ymd } from "../lib/time.js";
import { buildBriefing, eventsFor, pushText, saveBriefing } from "./briefing.js";
import { lunchWindow, rainHints } from "./hints.js";
import { inQuietHours, sendPush } from "./push.js";
import { refreshMensa, shortTitle } from "./mensa.js";
import { processIlias, syncIlias, watchPferd } from "./ilias-sync.js";
import { syncMeetupsToGoogle } from "./meetup-sync.js";
import { applyPlan, hasPlanWork, markMissed, NIGHTLY_AT, replanAfterSheetChange, replanIfCalendarChanged, StudyBlock } from "./study.js";
import { runningEntry } from "./timetracking.js";
import { Task } from "./tasks.js";
import { dueDeadlineReminders, listSubjects, markDeadlineReminderSent, upcomingExams } from "./subjects.js";
import { notionConfigured, syncNotion } from "./notion.js";
import { buildWeekReview, reviewPushText } from "./review.js";
import { makeBackup } from "./backup.js";
import { aiEnabled } from "./ai.js";
import { annyConfigured, autoBookNow, dueRunTime } from "./bib-run.js";
import { casJob } from "./cas.js";
import { writeAiStory } from "./ai-briefing.js";
import { bookingReminderText, checkinsDue, getLibraryPrefs, getScriptStatus, scriptView, seatDays } from "./library.js";

export interface NotifySettings {
  morningTime: string | null;
  weekendMorningTime: string | null;
  eveningTime: string | null;
  blockReminderMin: number | null;
  taskReminders: boolean;
  timerNagHours: number | null;
  mensaReminderTime: string | null;
  /** Sonntags: Wochenrückblick als Mitteilung. */
  weeklyReviewTime: string | null;
  /** Persönliche Hinweise vor Terminen, z. B. Schirm, wenn es auf dem Weg oder danach regnet */
  smartHints: boolean;
  /** Mitteilung, wenn es ein Lieblingsgericht gibt (Uhrzeit, null = aus) */
  mensaFavoriteTime: string | null;
}

export const DEFAULT_NOTIFY: NotifySettings = {
  morningTime: "07:00",
  weekendMorningTime: "09:30",
  eveningTime: "21:00",
  blockReminderMin: 10,
  taskReminders: true,
  timerNagHours: 3,
  mensaReminderTime: null,
  weeklyReviewTime: "19:00",
  smartHints: true,
  mensaFavoriteTime: "10:45",
};

export function notifySettings(db: Db): NotifySettings {
  return { ...DEFAULT_NOTIFY, ...db.getSetting<Partial<NotifySettings>>("notify", {}) };
}

function once(db: Db, key: string, value: string): boolean {
  const k = `jobs.${key}`;
  if (db.getSetting<string | null>(k, null) === value) return false;
  db.setSetting(k, value);
  return true;
}

/**
 * Wie `once` plus Ausführen: Der Merker steht vor der Aktion (sonst liefe sie bei jedem Takt doppelt). Wirft die Aktion,
 * wird er zurückgenommen und der nächste Takt versucht es erneut, bis zu `maxTries` Mal pro Wert (Tag). Danach bleibt der Tag
 * verbraucht, damit ein dauerhafter Fehler nicht jede Minute neu läuft. Nur für Aktionen, die vor ihrer Wirkung scheitern.
 */
export async function tryOnce(db: Db, key: string, value: string, name: string, fn: () => Promise<unknown> | unknown, maxTries = 3) {
  if (!once(db, key, value)) return;
  try {
    await fn();
  } catch (e) {
    const failKey = `jobs.${key}.fails`;
    const f = db.getSetting<{ v: string; n: number }>(failKey, { v: "", n: 0 });
    const n = f.v === value ? f.n + 1 : 1;
    db.setSetting(failKey, { v: value, n });
    if (n < maxTries) db.deleteSetting(`jobs.${key}`);
    console.warn(`[jobs] ${name} (Versuch ${n} von ${maxTries}):`, (e as Error).message);
  }
}

async function safe(name: string, fn: () => Promise<unknown> | unknown) {
  try {
    await fn();
  } catch (e) {
    console.warn(`[jobs] ${name}:`, (e as Error).message);
  }
}

export async function runBriefing(db: Db, kind: "morning" | "evening", now = new Date(), push = true) {
  const b = await buildBriefing(db, kind, now);
  // Auf Wunsch in frischen Worten (ein kurzer KI-Aufruf pro Briefing); bei Fehlern bleibt der Originaltext
  if (aiEnabled(db, "briefing")) await safe("KI-Briefing", () => writeAiStory(db, b, now));
  const id = saveBriefing(db, b);
  if (push) {
    const t = pushText(b);
    const badge = b.tasks.filter((x) => x.bucket === "ueberfaellig" || x.bucket === "heute").length;
    // Tippen auf die Mitteilung öffnet genau dieses Briefing
    await sendPush(db, { title: t.title, body: t.body, url: `/briefing/${id}`, tag: `briefing-${kind}`, badge }, { force: true });
  }
  return { ...b, id };
}

/** Frostwarnung am Vorabend ab dieser Uhrzeit */
export const FROST_EVENING_AT = "20:00";

/** Wird jede Minute aufgerufen. */
export async function tick(db: Db, now = new Date()) {
  const s = notifySettings(db);
  const today = ymd(now);
  const time = hm(now);
  const weekend = now.getDay() === 0 || now.getDay() === 6;

  const morning = weekend ? s.weekendMorningTime : s.morningTime;
  if (morning && time >= morning && time < "12:00") {
    await tryOnce(db, "morning", today, "Morgenbriefing", () => runBriefing(db, "morning", now));
  }
  if (s.eveningTime && time >= s.eveningTime) {
    // Seit Tagen nicht in Orbit (Urlaub, krank): abends nicht nachbohren, das Morgenbriefing reicht
    await tryOnce(db, "evening", today, "Abendbriefing", () => runBriefing(db, "evening", now, !isIdle(db, now)));
  }

  // Erinnerung vor Lernblöcken
  if (s.blockReminderMin) {
    const soon = new Date(now.getTime() + s.blockReminderMin * 60_000).toISOString();
    const blocks = db.all<StudyBlock>("SELECT * FROM study_blocks WHERE status = 'planned' AND reminded = 0 AND start_at > ? AND start_at <= ?", now.toISOString(), soon);
    for (const b of blocks) {
      db.run("UPDATE study_blocks SET reminded = 1 WHERE id = ?", b.id);
      await safe("Block-Erinnerung", () =>
        sendPush(db, { title: `Um ${hm(new Date(b.start_at))}: Lernblock`, body: `${b.title} (bis ${hm(new Date(b.end_at))}). Tippe, um den Timer zu starten.`, url: `/?block=${b.id}`, tag: `block-${b.id}` }),
      );
    }
  }

  // Losgehen zur Uni: kurz vor der Abfahrt eine Mitteilung (Weg aus den Briefing-Einstellungen), bei Frost ggf. mit Kratzzeit
  const bp = getBriefingPrefs(db);
  const awake = !isIdle(db, now);
  if (bp.leaveReminderMin !== null && time >= "05:00" && time < "20:00" && awake && db.getSetting<string | null>("jobs.leave.sent", null) !== today) {
    await safe("Losgeh-Erinnerung", async () => {
      const todayBlocks = db.all<StudyBlock>("SELECT * FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at < ?", startOfDay(now).toISOString(), addDays(startOfDay(now), 1).toISOString());
      const events = await eventsFor(db, now, []);
      const campus = campusDays(db).includes(now.getDay());
      let l = leaveInfo(events, todayBlocks, bp, campus);
      if (!l || l.at <= now) return;
      const { weather } = await getWeather(db);
      const frost = weather ? frostAt(weather, l.leave) : null;
      const scrape = frost !== null ? bp.frostScrapeMin : 0;
      if (scrape) l = leaveInfo(events, todayBlocks, bp, campus, scrape)!;
      const notifyAt = l.leave.getTime() - bp.leaveReminderMin! * 60_000;
      if (now.getTime() >= notifyAt && once(db, "leave.sent", today)) {
        const deg = frost !== null ? `${frost < 0 ? "−" : ""}${Math.abs(frost)} °C` : "";
        const extra = frost === null ? "" : scrape ? ` Es hat ${deg}, plan Zeit zum Scheibenkratzen ein.` : ` Es hat ${deg}, auf der Straße kann es glatt sein.`;
        await sendPush(db, { title: scrape ? "Gleich los, Scheiben kratzen" : "Gleich los zur Uni", body: leaveText(l, now) + extra, url: "/", tag: "leave" });
      }
    });
  }

  // Regenwarnung: es ist trocken, in 10 bis 45 Minuten regnet es. Nur tagsüber, höchstens alle 3 Stunden
  if (bp.rainAlerts && time >= "07:00" && time < "21:00" && awake) {
    await safe("Regenwarnung", async () => {
      const last = db.getSetting<string | null>("jobs.rain.last", null);
      if (last && now.getTime() - new Date(last).getTime() < 3 * 3_600_000) return;
      const { weather } = await getWeather(db);
      const r = weather ? rainSoon(weather, now) : null;
      if (!r) return;
      db.setSetting("jobs.rain.last", now.toISOString());
      await sendPush(db, { title: r.heavy ? "Gleich gibt's Starkregen" : "Gleich regnet es", body: rainSoonText(r, now), url: "/mehr/wetter", tag: "rain" });
    });
  }

  // Gute Nacht: wenn es morgen früh losgeht, 30 Minuten vor der Schlafenszeit eine Erinnerung
  if (bp.bedReminder && time >= "20:00" && awake && db.getSetting<string | null>("jobs.bed.sent", null) !== today) {
    await safe("Gute-Nacht-Erinnerung", async () => {
      const tomorrow = addDays(startOfDay(now), 1);
      const blocks = db.all<StudyBlock>("SELECT * FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at < ?", tomorrow.toISOString(), addDays(tomorrow, 1).toISOString());
      const w = wakeTip(await eventsFor(db, tomorrow, []), blocks, bp, campusDays(db).includes(tomorrow.getDay()));
      if (!w?.wake || !w.bed || Number(w.wake.slice(0, 2)) >= 8) return;
      // Schlafenszeit vor Mitternacht liegt heute, danach morgen
      const [bh, bm] = w.bed.split(":").map(Number);
      const bed = new Date(bh >= 12 ? startOfDay(now) : tomorrow);
      bed.setHours(bh, bm, 0, 0);
      // Liegt die Schlafenszeit nach Mitternacht, wäre „30 Minuten vorher“ schon morgen: dann um 23:50 erinnern, sonst kommt sie nie
      const remindAt = Math.min(bed.getTime() - 30 * 60_000, startOfDay(now).getTime() + (23 * 60 + 50) * 60_000);
      if (now.getTime() >= remindAt && once(db, "bed.sent", today)) {
        const first = w.first.title;
        await sendPush(db, {
          title: "Zeit, runterzufahren",
          body: `Morgen klingelt der Wecker um ${w.wake.replace(/^0/, "")} („${first}“). Wenn du um ${w.bed.replace(/^0/, "")} schläfst, kommst du auf ${String(bp.sleepHours).replace(".", ",")} h Schlaf. Gute Nacht!`,
          url: "/briefing",
          tag: "bed",
        });
      }
    });
  }

  // Frost heute Nacht: am Vorabend daran erinnern, die Abdeckung auf die Scheibe zu legen (nur wenn es morgen vormittags losgeht)
  if (bp.frostEvening && time >= FROST_EVENING_AT && time < "23:00" && awake && db.getSetting<string | null>("jobs.frost.sent", null) !== today) {
    await safe("Frostwarnung", async () => {
      const tomorrow = addDays(startOfDay(now), 1);
      const blocks = db.all<StudyBlock>("SELECT * FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at < ?", tomorrow.toISOString(), addDays(tomorrow, 1).toISOString());
      const l = leaveInfo(await eventsFor(db, tomorrow, []), blocks, bp, campusDays(db).includes(tomorrow.getDay()));
      if (!l || l.leave.getHours() >= 12) return;
      const { weather } = await getWeather(db);
      const t = weather ? frostNight(weather, l.leave) : null;
      if (t === null || !once(db, "frost.sent", today)) return;
      await sendPush(db, {
        title: t <= 0 ? "Frost heute Nacht" : "Heute Nacht wird's knapp",
        body: `${frostSentence(t)} Morgen geht's um ${hm(l.leave).replace(/^0/, "")} los („${l.title}“).`,
        url: "/briefing",
        tag: "frost",
      });
    });
  }

  // Bib-Platz: Erinnerung zum Buchen (sobald die Tage buchbar sind) und zum Check-in
  const lib = getLibraryPrefs(db);
  if (lib.enabled) {
    if (lib.remindAt && time >= lib.remindAt && time < "21:00") {
      await tryOnce(db, "library-remind", today, "Bib-Erinnerung", async () => {
        const events = await eventsFor(db, now, []);
        const days = seatDays(db, now, [...events, ...(await eventsFor(db, addDays(now, 1), [])), ...(await eventsFor(db, addDays(now, 2), [])), ...(await eventsFor(db, addDays(now, 3), []))], lib.daysAhead + 1);
        const text = bookingReminderText(days, now, lib.enabled && lib.autoBook);
        if (text) await sendPush(db, { title: "Bib-Platz buchen", body: text, url: "/bib", tag: "library-book" });
      });
    }
    // Automatisch buchen in Orbit (eigene anny-Anmeldung des Kontos): morgens und rund um 20 Uhr nachsehen
    if (lib.autoBook && annyConfigured(db)) {
      const t = dueRunTime(time, (x) => db.getSetting<string | null>(`jobs.anny-${x}`, null) === today);
      if (t) await tryOnce(db, `anny-${t}`, today, "Bib-Buchung", () => autoBookNow(db, now));
    }
    // Buchungsskript: seit über einem Tag stumm oder Anmeldung läuft bald ab, einmal am Tag ab 9 Uhr (mit der Meldung, nicht erst beim Scheitern)
    const script = lib.autoBook ? scriptView(getScriptStatus(db), now) : null;
    if (script?.warnings.length && time >= "09:00" && time < "21:00" && once(db, "library-script-warn", today)) {
      await safe("Skript-Warnung", () => sendPush(db, { title: "Bib-Buchungsskript", body: script.warnings[0], url: "/bib", tag: "library-script" }));
    }
    if (lib.checkinMin) {
      await safe("Check-in-Erinnerung", async () => {
        const due = checkinsDue(db, now, await eventsFor(db, now, []), lib.checkinMin!);
        for (const b of due) {
          if (!once(db, `checkin-${b.start}`, "1")) continue;
          const start = new Date(b.start);
          const late = new Date(start.getTime() + 15 * 60_000);
          await sendPush(db, {
            title: `Bib-Platz ab ${hm(start)}`,
            body: `Check-in am Terminal im Erdgeschoss (Neubau) mit dem QR-Code aus der anny-Mail, spätestens ${hm(late)}. Sonst verfällt der Platz.`,
            url: "/bib",
            tag: "library-checkin",
          });
        }
      });
    }
  }

  // Deadline-Erinnerungen
  if (s.taskReminders) {
    const tasks = db.all<Task>("SELECT * FROM tasks WHERE done_at IS NULL AND due_at IS NOT NULL AND due_at > ? AND due_at <= ?", now.toISOString(), addDays(now, 2).toISOString());
    for (const t of tasks) {
      const due = new Date(t.due_at!);
      const sent = new Set(t.reminders_sent.split(",").filter(Boolean));
      let key: string | null = null;
      let body = "";
      if (t.all_day) {
        if (ymd(due) === ymd(addDays(now, 1)) && time >= "18:00" && !sent.has("1d")) {
          key = "1d";
          body = `Morgen fällig: ${t.title}`;
        }
      } else {
        const h = (due.getTime() - now.getTime()) / 3_600_000;
        if (h <= 2 && !sent.has("2h")) {
          key = "2h";
          body = `Um ${hm(due)} fällig: ${t.title}`;
        } else if (h <= 24 && !sent.has("24h") && !sent.has("2h")) {
          key = "24h";
          body = `Fällig ${ymd(due) === today ? "heute" : "morgen"} um ${hm(due)}: ${t.title}`;
        }
      }
      if (key) {
        sent.add(key);
        db.run("UPDATE tasks SET reminders_sent = ? WHERE id = ?", [...sent].join(","), t.id);
        await safe("Aufgaben-Erinnerung", () => sendPush(db, { title: "Deadline", body, url: "/aufgaben", tag: `task-${t.id}` }));
      }
    }
  }

  // Prüfungsfristen: Anmeldung und Abmeldung, 7 Tage und 1 Tag vorher, ab 9 Uhr
  if (time >= "09:00" && time < "20:00") {
    for (const r of dueDeadlineReminders(db, now)) {
      markDeadlineReminderSent(db, r);
      await safe("Fristen-Erinnerung", () => sendPush(db, { title: r.key.startsWith("reg") ? "Prüfung anmelden" : "Prüfung abmelden", body: r.body, url: "/lernen", tag: `exam-deadline-${r.examId}` }));
    }
  }

  // Timer: Pomodoro-Ende und vergessene Timer
  const run = runningEntry(db);
  if (run) {
    const mins = (now.getTime() - new Date(run.start_at).getTime()) / 60_000;
    if (run.pomodoro > 0 && mins >= run.pomodoro && run.nag_sent === 0) {
      db.run("UPDATE time_entries SET nag_sent = 1 WHERE id = ?", run.id);
      await safe("Pomodoro", () => sendPush(db, { title: "Pause!", body: `${run.pomodoro} Minuten geschafft. Zeit für eine kurze Pause.`, url: "/zeit", tag: "pomodoro" }, { force: true }));
    }
    if (s.timerNagHours && mins >= s.timerNagHours * 60 && run.nag_sent < 2) {
      db.run("UPDATE time_entries SET nag_sent = 2 WHERE id = ?", run.id);
      await safe("Timer-Hinweis", () => sendPush(db, { title: "Timer läuft noch", body: `Der Timer läuft seit ${Math.floor(mins / 60)} Stunden. Vergessen zu stoppen?`, url: "/zeit", tag: "timer-nag" }, { force: true }));
    }
  }

  if (s.mensaReminderTime && !weekend && time >= s.mensaReminderTime && once(db, "mensaReminder", today)) {
    await safe("Mensa-Erinnerung", async () => {
      const b = await buildBriefing(db, "morning", now);
      if (b.mensa?.recommendation) await sendPush(db, { title: "Mensa", body: `${shortTitle(b.mensa.recommendation.title)} (${b.mensa.recommendation.line})`, url: "/mensa", tag: "mensa" });
    });
  }

  // Schirm-Hinweis etwa eine Stunde vor einem Termin, wenn es auf dem Weg oder danach regnet
  if (s.smartHints && time >= "06:00" && time <= "22:00" && now.getMinutes() % 5 === 0) {
    await safe("Hinweise", async () => {
      const { weather } = await getWeather(db);
      if (!weather) return;
      const events = await eventsFor(db, now, []);
      const soon = events.filter((e) => {
        const min = (new Date(e.start).getTime() - now.getTime()) / 60_000;
        return min >= 40 && min <= 75;
      });
      const sent = db.getSetting<{ date: string; ids: string[] }>("jobs.hintsSent", { date: today, ids: [] });
      const ids = sent.date === today ? sent.ids : [];
      for (const h of rainHints(weather, soon, now)) {
        if (ids.includes(h.id)) continue;
        ids.push(h.id);
        db.setSetting("jobs.hintsSent", { date: today, ids });
        await sendPush(db, { title: "Schirm nicht vergessen", body: h.text, url: "/", tag: h.id });
      }
    });
  }

  // Lieblingsgericht in der Mensa: kurz vor Mittag Bescheid geben, mit freier Zeit
  if (s.mensaFavoriteTime && !weekend && time >= s.mensaFavoriteTime && time < "13:30" && once(db, "mensaFavorite", today)) {
    await safe("Mensa-Lieblingsgericht", async () => {
      const b = await buildBriefing(db, "morning", now);
      const rec = b.mensa?.recommendation;
      if (!rec?.favorite) return;
      const w = lunchWindow(b.events, b.blocks, now);
      const free = w ? ` Zeit: ${hm(w.from)}–${hm(w.to)}.` : "";
      await sendPush(db, { title: "Heute in der Mensa", body: `${shortTitle(rec.title)} (${rec.line}).${free}`, url: "/mensa", tag: "mensa-fav" });
    });
  }

  if (s.weeklyReviewTime && now.getDay() === 0 && time >= s.weeklyReviewTime && once(db, "weeklyReview", today)) {
    await safe("Wochenrückblick", async () => {
      const r = buildWeekReview(db, now, now);
      // Woche ohne Lernzeit und ohne Orbit (Ferien): keine „0 h“-Mitteilung
      if (r.totalMinutes === 0 && isIdle(db, now)) return;
      const t = reviewPushText(r);
      await sendPush(db, { title: t.title, body: t.body, url: `/rueckblick?woche=${r.weekStart}`, tag: "review" });
    });
  }

  // Jede Nacht eine Sicherung der Datenbank (backups/ neben der Datenbank, 14 Tage)
  if (time >= "03:30" && db.file !== ":memory:") {
    await tryOnce(db, "backup", today, "Sicherung", () => makeBackup(db, db.file, now), 5);
  }

  // Nachts: verpasste Blöcke markieren und neu planen
  if (time >= NIGHTLY_AT && once(db, "nightly", today)) {
    await safe("Treffen in Google", () => syncMeetupsToGoogle(db, { now, scanOrphans: true }));
    await safe("Nachtlauf", async () => {
      const missed = markMissed(db, now);
      const auto = db.getSetting<boolean>("planner.autoReplan", true);
      if (auto && hasPlanWork(db, now) && db.getSetting("planner.lastApplied", null)) {
        const r = await applyPlan(db, now);
        if (missed > 0 && !inQuietHours(db, now)) {
          await sendPush(db, { title: "Lernplan angepasst", body: `${missed} verpasste Blöcke neu eingeplant. ${r.plan.unplaced.length ? "Achtung: nicht alles passt mehr." : "Der Plan geht noch auf."}`, url: "/lernen" });
        }
      }
    });
  }
}

/** Notion abgleichen. Haben sich dabei Übungsblätter geändert, passt Orbit den Lernplan gleich an. */
async function syncNotionAndPlan(db: Db) {
  const r = await syncNotion(db);
  const s = r.sheets;
  if (s && s.imported + s.updated + s.removed > 0) await replanAfterSheetChange(db);
  return r;
}

/**
 * Kalender alle 15 Minuten prüfen: Fällt ein Termin weg oder kommt einer dazu, plant Orbit sofort neu
 * (statt erst nachts) und sagt Bescheid, wenn sich heute oder morgen etwas ändert.
 */
export async function calendarWatch(db: Db, now = new Date()) {
  if (isIdle(db, now)) return;
  // Treffen mit Freunden nachholen, falls ein früherer Abgleich mit Google gescheitert ist (ohne Aufruf, wenn nichts zu tun ist)
  const sync = await syncMeetupsToGoogle(db, { now });
  if (!sync.ok && !/nicht verbunden/.test(sync.error ?? "")) console.warn("[jobs] Treffen in Google:", sync.error);
  const r = await replanIfCalendarChanged(db, now);
  if (!r.changed || !r.result) return;
  const text = calendarChangeText(db, r, now);
  if (text) await sendPush(db, { title: "Lernplan angepasst", body: text, url: "/lernen/plan", tag: "plan-calendar" });
}

export function calendarChangeText(db: Db, r: { added: number; removed: number; result?: { plan: { diff: { added: { subjectId: number; start: string }[]; moved: { subjectId: number; to: { start: string } }[] } } } }, now: Date): string | null {
  const diff = r.result?.plan.diff;
  if (!diff) return null;
  const soonEnd = addDays(startOfDay(now), 2).getTime();
  const codes = new Map(listSubjects(db, true).map((s) => [s.id, s.code]));
  const soon = [...diff.added.map((a) => ({ subjectId: a.subjectId, start: a.start })), ...diff.moved.map((m) => ({ subjectId: m.subjectId, start: m.to.start }))]
    .filter((x) => new Date(x.start).getTime() < soonEnd && new Date(x.start) > now)
    .sort((a, b) => a.start.localeCompare(b.start));
  if (soon.length === 0) return null;
  const reason =
    r.added > 0 && r.removed > 0
      ? "Dein Kalender hat sich geändert"
      : r.removed > 0
        ? r.removed === 1
          ? "Ein Termin ist weggefallen"
          : `${r.removed} Termine sind weggefallen`
        : r.added === 1
          ? "Ein neuer Termin ist dazugekommen"
          : `${r.added} neue Termine sind dazugekommen`;
  const day = (d: Date) => (ymd(d) === ymd(now) ? "heute" : "morgen");
  const list = soon.slice(0, 3).map((x) => `${day(new Date(x.start))} ${hm(new Date(x.start)).replace(/^0/, "")} ${codes.get(x.subjectId) ?? ""}`.trim());
  return `${reason}, ich habe den Lernplan angepasst. Jetzt: ${list.join(", ")}${soon.length > 3 ? " …" : ""}.`;
}

export function startJobs(db: Db) {
  if (config.disableJobs) return [];
  // Erste Sicherung gleich beim ersten Start, nicht erst in der Nacht
  if (db.file !== ":memory:" && !db.getSetting("backup.last", null)) void safe("Sicherung", () => makeBackup(db, db.file));
  const opts = { timezone: config.timezone, protect: true };
  const jobs = [
    new Cron("* * * * *", opts, () => safe("tick", () => tick(db))),
    new Cron("15 6,10 * * 1-5", opts, () => safe("Mensa", () => refreshMensa(db))),
    new Cron("*/30 * * * *", opts, () => safe("Wetter", () => getWeather(db, 25))),
    new Cron("*/15 * * * *", opts, () => safe("ILIAS", () => config.iliasDir && syncIlias(db))),
    // PDF-Text für die Suche in kleinen Häppchen, und PFERD beobachten (fertiger Lauf, abgelaufenes Passwort)
    new Cron("*/3 * * * *", opts, () => safe("ILIAS-Text", () => config.iliasDir && processIlias(db))),
    new Cron("* * * * *", opts, () => safe("PFERD", () => config.pferdDir && watchPferd(db))),
    new Cron("*/10 * * * *", opts, () => safe("Notion", () => notionConfigured() && syncNotionAndPlan(db))),
    new Cron("7,22,37,52 6-21 * * *", opts, () => safe("Kalender-Abgleich", () => calendarWatch(db))),
    // Campus-Kalender des KIT (nur wenn verbunden): dreimal täglich, tagsüber
    new Cron("23 8,13,18 * * *", opts, () => safe("Campus-Kalender", () => casJob(db))),
  ];
  // Beim Start einmal Daten holen
  void safe("Start-Mensa", () => refreshMensa(db));
  void safe("Start-Wetter", () => getWeather(db, 25));
  if (config.iliasDir) void safe("Start-ILIAS", () => syncIlias(db));
  if (notionConfigured()) void safe("Start-Notion", () => syncNotionAndPlan(db));
  void startOfDay;
  return jobs;
}
