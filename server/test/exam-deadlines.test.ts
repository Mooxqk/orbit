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
const { dueDeadlineReminders } = await import("../src/services/subjects.js");

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);

function setup(fields: { register_by?: string | null; withdraw_by?: string | null; registered?: number } = {}) {
  const db = new Db(":memory:");
  // nur die Fristen sollen sich melden
  db.setSetting("notify", { morningTime: null, weekendMorningTime: null, eveningTime: null, blockReminderMin: null, taskReminders: false, timerNagHours: null, mensaReminderTime: null, weeklyReviewTime: null, smartHints: false, mensaFavoriteTime: null });
  const sid = db.run("INSERT INTO subjects (code, name, color) VALUES ('TGI', 'Theoretische Grundlagen', '#0aa')").lastInsertRowid;
  db.run(
    "INSERT INTO exams (subject_id, title, starts_at, register_by, withdraw_by, registered) VALUES (?, 'TGI Klausur', ?, ?, ?, ?)",
    sid,
    at("2027-03-10", 9).toISOString(),
    fields.register_by ?? null,
    fields.withdraw_by ?? null,
    fields.registered ?? 0,
  );
  return db;
}

describe("Prüfungsfristen", () => {
  it("erinnert 7 Tage und 1 Tag vor der Anmeldefrist, je einmal", async () => {
    pushes.length = 0;
    const db = setup({ register_by: "2027-01-20" });
    await tick(db, at("2027-01-12", 10)); // 8 Tage vorher: noch nichts
    expect(pushes).toEqual([]);
    await tick(db, at("2027-01-13", 8, 59)); // vor 9 Uhr: noch nichts
    expect(pushes).toEqual([]);
    await tick(db, at("2027-01-13", 9));
    await tick(db, at("2027-01-13", 9, 1));
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ title: "Prüfung anmelden", body: "Die Anmeldefrist für „TGI Klausur“ (TGI) endet in 7 Tagen (20.01.2027). Du bist noch nicht angemeldet." });
    await tick(db, at("2027-01-19", 9));
    await tick(db, at("2027-01-19", 12));
    expect(pushes).toHaveLength(2);
    expect(pushes[1].body).toContain("endet morgen");
    await tick(db, at("2027-01-20", 9)); // am Tag selbst nichts Neues
    expect(pushes).toHaveLength(2);
  });

  it("schickt bei spät eingetragener Frist nur die dringendste Erinnerung", () => {
    const db = setup({ register_by: "2027-01-20" });
    const r = dueDeadlineReminders(db, at("2027-01-20", 10));
    expect(r.map((x) => x.key)).toEqual(["reg1"]);
    expect(r[0].body).toContain("endet heute");
  });

  it("fragt nach der Anmeldung nicht mehr nach der Anmeldefrist, sondern nach der Abmeldefrist", () => {
    const db = setup({ register_by: "2027-01-20", withdraw_by: "2027-02-01", registered: 1 });
    expect(dueDeadlineReminders(db, at("2027-01-19", 10))).toEqual([]);
    const r = dueDeadlineReminders(db, at("2027-01-25", 10));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ key: "wd7" });
    expect(r[0].body).toContain("Abmeldefrist");
  });

  it("meldet sich nicht, wenn die Frist vorbei ist oder die Klausur schon war", () => {
    expect(dueDeadlineReminders(setup({ register_by: "2027-01-10" }), at("2027-01-12", 10))).toEqual([]);
    expect(dueDeadlineReminders(setup({ register_by: "2027-03-12" }), at("2027-03-11", 10))).toEqual([]);
    expect(dueDeadlineReminders(setup(), at("2027-01-12", 10))).toEqual([]);
  });
});
