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

function setup(sleepHours: number) {
  const db = new Db(":memory:");
  // nur die Gute-Nacht-Erinnerung soll sich melden
  setBriefingPrefs(db, { rainAlerts: false, frostEvening: false, bedReminder: true, leaveReminderMin: null, sleepHours });
  db.setSetting("notify", { morningTime: null, weekendMorningTime: null, eveningTime: null, blockReminderMin: null, taskReminders: false, timerNagHours: null, mensaReminderTime: null });
  db.setSetting("library.prefs", { enabled: true, days: [2], remindAt: null, checkinMin: null });
  const sid = db.run("INSERT INTO subjects (code, name, color) VALUES ('OS', 'Betriebssysteme', '#0aa')").lastInsertRowid;
  db.run("INSERT INTO study_blocks (subject_id, title, start_at, end_at, status, created_at) VALUES (?, 'OS: Scheduling', ?, ?, 'planned', ?)", sid, at("2027-01-12", 8, 30).toISOString(), at("2027-01-12", 10, 0).toISOString(), at("2027-01-11", 12).toISOString());
  return db;
}

describe("Gute-Nacht-Erinnerung", () => {
  it("kommt 30 Minuten vor der Schlafenszeit, wenn sie vor Mitternacht liegt", async () => {
    pushes.length = 0;
    const db = setup(8.5); // Wecker 7:00, Schlafenszeit 22:30
    await tick(db, at("2027-01-11", 21, 50));
    expect(pushes.filter((p) => p.title === "Zeit, runterzufahren")).toEqual([]);
    await tick(db, at("2027-01-11", 22, 0));
    expect(pushes.filter((p) => p.title === "Zeit, runterzufahren")).toHaveLength(1);
  });

  it("kommt auch, wenn die Schlafenszeit nach Mitternacht liegt (dann um 23:50)", async () => {
    pushes.length = 0;
    const db = setup(6.5); // Wecker 7:00, Schlafenszeit 0:30
    await tick(db, at("2027-01-11", 23, 40));
    expect(pushes.filter((p) => p.title === "Zeit, runterzufahren")).toEqual([]);
    await tick(db, at("2027-01-11", 23, 50));
    await tick(db, at("2027-01-11", 23, 51));
    expect(pushes.filter((p) => p.title === "Zeit, runterzufahren")).toHaveLength(1);
  });
});
