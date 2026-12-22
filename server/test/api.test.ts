import { describe, expect, it, vi, beforeAll } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { seedIfEmpty } from "../src/services/subjects.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = "";

async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "content-type": "application/json", cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json, headers: res.headers };
}

beforeAll(async () => {
  db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("auth.passwordHash", hashPassword("geheim"));
  app = createApp(db, "/nonexistent");
});

describe("API", () => {
  it("verlangt Login", async () => {
    expect((await req("GET", "/api/tasks")).status).toBe(401);
    expect((await req("GET", "/api/health")).status).toBe(200);
    const st = await req("GET", "/api/auth/status");
    expect(st.json).toMatchObject({ authenticated: false, passwordConfigured: true });
  });

  it("lehnt falsches Passwort ab und meldet mit richtigem an", async () => {
    expect((await req("POST", "/api/auth/login", { password: "falsch" })).status).toBe(401);
    const r = await req("POST", "/api/auth/login", { password: "geheim" });
    expect(r.status).toBe(200);
    cookie = r.headers.get("set-cookie")!.split(";")[0];
    expect((await req("GET", "/api/auth/status")).json.authenticated).toBe(true);
  });

  it("hat die Fächer und Klausuren aus der Vorlage", async () => {
    const s = await req("GET", "/api/subjects");
    expect(s.json.map((x: any) => x.code)).toEqual(["WT", "TGI", "OS", "RO", "PSE"]);
    const e = await req("GET", "/api/exams");
    expect(e.json).toHaveLength(4);
    expect(e.json[0].code).toBe("WT");
  });

  it("legt Aufgaben per Schnelleingabe an", async () => {
    const r = await req("POST", "/api/tasks", { text: "Übungsblatt 7 TGI bis 20.1. 12 Uhr" });
    expect(r.status).toBe(201);
    expect(r.json.title).toBe("Übungsblatt 7 TGI");
    expect(r.json.subject_id).toBeTruthy();
    const list = await req("GET", "/api/tasks");
    expect(list.json).toHaveLength(1);
    const done = await req("POST", `/api/tasks/${r.json.id}/complete`);
    expect(done.json.task.done_at).toBeTruthy();
  });

  it("Themen anlegen und Plan berechnen (ohne Kalender)", async () => {
    const subjects = (await req("GET", "/api/subjects")).json;
    const wt = subjects.find((s: any) => s.code === "WT");
    const t = await req("POST", `/api/subjects/${wt.id}/topics`, { text: "Kombinatorik | 2h\nBedingte Wahrscheinlichkeit (3h)\n- Zufallsvariablen\n" });
    expect(t.status).toBe(201);
    expect(t.json.map((x: any) => x.est_minutes)).toEqual([120, 180, 90]);
    const p = await req("GET", "/api/plan/preview");
    expect(p.status).toBe(200);
    expect(p.json.calendarError).toMatch(/nicht verbunden/);
    const wtBlocks = p.json.blocks.filter((b: any) => b.subjectId === wt.id && b.kind === "learn");
    expect(wtBlocks.length).toBeGreaterThan(0);
    const applied = await req("POST", "/api/plan/apply");
    expect(applied.json.created).toBe(p.json.blocks.length);
    expect(applied.json.synced).toBe(false);
  });

  it("Timer starten, stoppen, Statistik abrufen", async () => {
    const subjects = (await req("GET", "/api/subjects")).json;
    const pse = subjects.find((s: any) => s.code === "PSE");
    // versehentlicher Timer (unter einer Minute) wird verworfen
    await req("POST", "/api/time/start", { subject_id: pse.id, activity: "Programmieren" });
    const quick = await req("POST", "/api/time/stop");
    expect(quick.json.discarded).toBe(true);
    expect((await req("GET", "/api/time/entries")).json).toHaveLength(0);

    vi.useFakeTimers({ toFake: ["Date"] });
    const t0 = Date.now();
    const s = await req("POST", "/api/time/start", { subject_id: pse.id, activity: "Programmieren" });
    expect(s.status).toBe(201);
    expect((await req("GET", "/api/time/running")).json.id).toBe(s.json.id);
    vi.setSystemTime(t0 + 5 * 60_000);
    const stop = await req("POST", "/api/time/stop");
    vi.useRealTimers();
    expect(stop.json.stopped.end_at).toBeTruthy();
    const m = await req("POST", "/api/time/entries", {
      subject_id: pse.id,
      activity: "Meeting",
      start_at: new Date(Date.now() - 3600_000).toISOString(),
      end_at: new Date(Date.now() - 1800_000).toISOString(),
    });
    expect(m.status).toBe(201);
    const stats = await req("GET", "/api/time/stats?range=7d");
    expect(stats.json.bySubject[0].code).toBe("PSE");
    expect(stats.json.totalMinutes).toBeGreaterThanOrEqual(30);
    const csv = await app.request("/api/time/export.csv", { headers: { cookie } });
    expect(csv.headers.get("content-type")).toContain("text/csv");
  });

  it("Kurzbefehle mit API-Token", async () => {
    const t = await req("POST", "/api/tokens", { name: "iPhone" });
    const token = t.json.token;
    const res = await app.request("/api/shortcuts/timer", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ subject: "tgi", action: "start" }),
    });
    expect(await res.text()).toBe("Timer läuft: TGI, Lernen.");
    const stop = await app.request("/api/shortcuts/timer", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ action: "stop" }),
    });
    expect(await stop.text()).toMatch(/Timer gestoppt/);
    // Gesprochene Kürzel aus Siri
    const spoken = await app.request("/api/shortcuts/timer", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ subject: "T G I", action: "start" }),
    });
    expect(await spoken.text()).toBe("Timer läuft: TGI, Lernen.");
    await app.request("/api/shortcuts/timer", { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ action: "stop" }) });
    const task = await app.request("/api/shortcuts/task", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "TGI Blatt 8 Freitag 12 Uhr" }),
    });
    expect(await task.text()).toMatch(/^Aufgabe gespeichert: TGI Blatt 8, fällig Freitag, \d+\. \w+ um 12:00 Uhr\.$/);
    const bad = await app.request("/api/shortcuts/briefing", { headers: { authorization: "Bearer falsch" } });
    expect(bad.status).toBe(401);
    // Widget-Daten mit demselben Token
    const w = await app.request("/api/widget", { headers: { authorization: `Bearer ${token}` } });
    expect(w.status).toBe(200);
    const wj = await w.json();
    expect(wj.exam).toMatchObject({ code: "WT" });
    expect(wj.tasks).toHaveProperty("overdue");
    expect(wj.timer).toBeNull();
  });

  it("bietet ein Kalender-Abo mit eigenem Link", async () => {
    expect((await req("GET", "/api/calendar/feed")).json.url).toBeNull();
    await req("POST", "/api/tasks", { text: "Altklausur rechnen morgen 10 Uhr" });
    const r = await req("POST", "/api/calendar/feed");
    const path = new URL(r.json.url).pathname;
    expect(path).toMatch(/^\/api\/feed\/[\w-]{32}\.ics$/);
    const ics = await app.request(path);
    expect(ics.headers.get("content-type")).toContain("text/calendar");
    const text = await ics.text();
    expect(text).toContain("BEGIN:VCALENDAR\r\n");
    expect(text).toContain("SUMMARY:Klausur TGI");
    expect(text).toMatch(/SUMMARY:☐ Altklausur rechnen\r\n/);
    expect(text.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    // falscher Link und nach dem Löschen: nichts
    expect((await app.request("/api/feed/falsch.ics")).status).toBe(404);
    await req("DELETE", "/api/calendar/feed");
    expect((await app.request(path)).status).toBe(404);
  });

  it("findet Dinge über die Suche", async () => {
    const r = await req("GET", "/api/search?q=%C3%BCbungsblatt");
    expect(r.status).toBe(200);
    expect(r.json[0]).toMatchObject({ type: "task" });
  });

  it("Push-Schlüssel und Einstellungen", async () => {
    const k = await req("GET", "/api/push/key");
    expect(k.json.publicKey.length).toBeGreaterThan(40);
    await req("PUT", "/api/settings", { notify: { morningTime: "06:45" } });
    expect((await req("GET", "/api/settings")).json.notify.morningTime).toBe("06:45");
  });

  it("liefert ohne gebaute Web-App eine Hinweisseite", async () => {
    const r = await app.request("/");
    expect(await r.text()).toContain("Orbit-Server läuft");
  });

  it("prüft Lernregeln auf Widersprüche", async () => {
    const ok = await req("PUT", "/api/plan/rules", { examPhaseDays: 14, examPhaseMaxBlocksPerDay: 5, restOnExamDay: false, practiceDays: 10 });
    expect(ok.status).toBe(200);
    expect(ok.json.rules).toMatchObject({ examPhaseDays: 14, examPhaseMaxBlocksPerDay: 5, restOnExamDay: false, practiceDays: 10 });
    const bad = async (b: unknown) => {
      const r = await req("PUT", "/api/plan/rules", b);
      expect(r.status).toBe(400);
      return r.json.error as string;
    };
    expect(await bad({ dayStart: "21:00", dayEnd: "08:00" })).toContain("Beginn");
    expect(await bad({ minBlockMinutes: 100, blockMinutes: 60 })).toContain("kürzeste Block");
    expect(await bad({ freeWeekdays: [0, 1, 2, 3, 4, 5, 6] })).toContain("Wochentag");
    expect(await bad({ dayStart: "25:00" })).toContain("Frühester Beginn");
    expect(await bad({ examPhaseMaxBlocksPerDay: 0 })).toContain("Klausurphase");
    expect(await bad({ weekendStart: "20:30" })).toContain("Wochenende");
    expect(await bad({ weekendStart: "9 Uhr" })).toContain("Am Wochenende ab");
    // nichts davon wurde gespeichert
    const now = await req("GET", "/api/plan/rules");
    expect(now.json.rules.dayStart).toBe("08:00");
    await req("PUT", "/api/plan/rules", now.json.defaults);
  });

  it("wendet geänderte Lernregeln gleich auf einen bestehenden Plan an", async () => {
    expect((await req("POST", "/api/plan/apply")).status).toBe(200);
    const changed = await req("PUT", "/api/plan/rules", { weekendStart: "12:00" });
    expect(changed.json.replanned).toBe(true);
    const same = await req("PUT", "/api/plan/rules", { weekendStart: "12:00" });
    expect(same.json.replanned).toBe(false);
    const blocks = (await req("GET", "/api/plan/blocks")).json as { start_at: string }[];
    for (const b of blocks) {
      const d = new Date(b.start_at);
      const local = new Date(d.toLocaleString("en-US", { timeZone: "Europe/Berlin" }));
      if (local.getDay() === 6) expect(local.getHours()).toBeGreaterThanOrEqual(12);
    }
    await req("PUT", "/api/plan/rules", (await req("GET", "/api/plan/rules")).json.defaults);
  });

  it("meldet doppelte Fach-Kürzel verständlich", async () => {
    const dup = await req("POST", "/api/subjects", { code: " wt ", name: "Doppelt", color: "#123456" });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("Ein Fach mit dem Kürzel WT gibt es schon.");
    const subjects = (await req("GET", "/api/subjects")).json;
    const os = subjects.find((x: any) => x.code === "OS");
    const ren = await req("PUT", `/api/subjects/${os.id}`, { code: "TGI" });
    expect(ren.status).toBe(409);
    expect(ren.json.error).toContain("gibt es schon");
    // eigenes Kürzel behalten geht
    expect((await req("PUT", `/api/subjects/${os.id}`, { code: "OS", name: "Betriebssysteme" })).status).toBe(200);
  });

  it("bietet Vorlagen für Klausurfächer an", async () => {
    const subjects = (await req("GET", "/api/subjects")).json;
    const tgi = subjects.find((x: any) => x.code === "TGI");
    const pse = subjects.find((x: any) => x.code === "PSE");
    const t = await req("GET", `/api/subjects/${tgi.id}/template`);
    expect(t.json.topics.length).toBeGreaterThan(10);
    expect((await req("GET", `/api/subjects/${pse.id}/template`)).json).toBeNull();
    const added = await req("POST", `/api/subjects/${tgi.id}/topics`, { text: t.json.topicsText, source: "vorlage" });
    expect(added.status).toBe(201);
    const again = await req("GET", `/api/subjects/${tgi.id}/template`);
    expect(again.json.topicsText).toBe("");
    const setup = await req("GET", "/api/setup");
    expect(setup.json.checks.find((c: any) => c.id === "topics").detail).toContain("Vorlage");
  });

  it("storniert bei anny nur mit Bestätigung und eingerichteter Anmeldung", async () => {
    const start = "2027-01-13T09:00:00.000Z";
    // ohne ausdrückliche Bestätigung geschieht nichts
    expect((await req("POST", "/api/library/anny/bookings/7/cancel", { start })).status).toBe(400);
    expect((await req("POST", "/api/library/anny/bookings/7/cancel", { start, confirm: false })).status).toBe(400);
    // ohne Anmeldung bei anny gibt es nichts zu stornieren (und kein Netzzugriff)
    const r = await req("POST", "/api/library/anny/bookings/7/cancel", { start, confirm: true });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/nicht eingerichtet/);
    expect((await req("GET", "/api/library/anny/bookings")).json).toMatchObject({ configured: false, bookings: [], past: [] });
  });

  it("nimmt den Stand des Bib-Skripts mit beiden Namen für den Ablauf der Anmeldung an", async () => {
    const bis = "2027-01-18T20:01:00.000Z";
    const stand = { booked: 1, waiting: 0, skipped: 0, errors: 0 };
    // altes Skript auf dem Server: sitzungBis
    const alt = await req("POST", "/api/library/status", { ...stand, sitzungBis: bis });
    expect(alt.status).toBe(200);
    expect(alt.json.sessionUntil).toBe(bis);
    // Orbit selbst: sessionUntil
    const neu = await req("POST", "/api/library/status", { ...stand, sessionUntil: "2027-01-20T10:00:00.000Z" });
    expect(neu.status).toBe(200);
    expect(neu.json.sessionUntil).toBe("2027-01-20T10:00:00.000Z");
    // unbekannt (null) und ganz ohne Angabe
    expect((await req("POST", "/api/library/status", { ...stand, sitzungBis: null })).json.sessionUntil).toBeNull();
    expect((await req("POST", "/api/library/status", stand)).json.sessionUntil).toBeNull();
    // ein ungültiges Datum wird weiterhin abgelehnt
    expect((await req("POST", "/api/library/status", { ...stand, sitzungBis: "morgen" })).status).toBe(400);
  });
});
