import { describe, expect, it, vi } from "vitest";

const pushes: { title: string; body: string }[] = [];
vi.mock("../src/services/push.js", () => ({
  sendPush: async (_db: unknown, p: { title: string; body: string }) => {
    pushes.push(p);
    return { sent: 1, failed: 0 };
  },
  inQuietHours: () => false,
}));

const { Db } = await import("../src/db.js");
const { tick } = await import("../src/services/jobs.js");
const { setBriefingPrefs } = await import("../src/services/story.js");

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);
const hour = (time: string, temp: number) => ({ time, temp, precipProb: 0, precip: 0, code: 0 });

function setup(nightTemp: number) {
  const db = new Db(":memory:");
  // nur die Frostwarnung soll sich melden
  setBriefingPrefs(db, { rainAlerts: false, bedReminder: false, leaveReminderMin: null });
  db.setSetting("notify", { morningTime: null, weekendMorningTime: null, eveningTime: null, blockReminderMin: null, taskReminders: false, timerNagHours: null, mensaReminderTime: null });
  // Bib-Tag morgen (Dienstag): der erste Lernblock um 8:30 braucht den Weg
  db.setSetting("library.prefs", { enabled: true, days: [2], remindAt: null, checkinMin: null });
  const sid = db.run("INSERT INTO subjects (code, name, color) VALUES ('OS', 'Betriebssysteme', '#0aa')").lastInsertRowid;
  db.run("INSERT INTO study_blocks (subject_id, title, start_at, end_at, status, created_at) VALUES (?, 'OS: Scheduling', ?, ?, 'planned', ?)", sid, at("2027-01-12", 8, 30).toISOString(), at("2027-01-12", 10).toISOString(), new Date().toISOString());
  db.setCache("weather", { current: { time: "2027-01-11T20:00", temp: 3, code: 0, precip: 0, wind: 5, isDay: false }, hourly: [hour("2027-01-12T04:00", nightTemp), hour("2027-01-12T07:00", nightTemp + 1)], daily: [] });
  return db;
}

describe("Frostwarnung am Vorabend", () => {
  it("erinnert ab 20 Uhr einmal an die Abdeckung, wenn es morgen früh losgeht", async () => {
    pushes.length = 0;
    const db = setup(-3);
    await tick(db, at("2027-01-11", 19, 50));
    expect(pushes).toEqual([]);
    await tick(db, at("2027-01-11", 20, 0));
    await tick(db, at("2027-01-11", 20, 1));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ title: "Frost heute Nacht", body: "Heute Nacht gibt es Frost (bis −3 °C), leg die Abdeckung auf die Scheibe. Morgen geht's um 7:45 los („OS: Scheduling“)." });
  });

  it("bleibt still bei Plusgraden oder wenn ausgeschaltet", async () => {
    pushes.length = 0;
    await tick(setup(5), at("2027-01-11", 20, 0));
    const off = setup(-3);
    setBriefingPrefs(off, { frostEvening: false });
    await tick(off, at("2027-01-11", 20, 0));
    expect(pushes).toEqual([]);
  });
});
