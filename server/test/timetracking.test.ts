import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import * as time from "../src/services/timetracking.js";
import { completeTask, createTask, listTasks } from "../src/services/tasks.js";

function db() {
  const d = new Db(":memory:");
  d.run("INSERT INTO subjects(code, name, color, ects) VALUES('TGI','TGI','#5E9EFF',6), ('PSE','PSE','#AF52DE',7)");
  d.setSetting("semester.start", "2026-10-19");
  return d;
}

describe("Zeiterfassung", () => {
  it("startet, stoppt und rechnet Statistiken", () => {
    const d = db();
    time.startTimer(d, { subject_id: 1, activity: "Lernen" }, new Date(2026, 11, 7, 9, 0));
    time.stopRunning(d, new Date(2026, 11, 7, 10, 30));
    time.startTimer(d, { subject_id: 2, activity: "Programmieren" }, new Date(2026, 11, 8, 14, 0));
    // neuer Start stoppt den alten Timer automatisch
    time.startTimer(d, { subject_id: 1, activity: "Übungsblatt" }, new Date(2026, 11, 8, 16, 0));
    time.stopRunning(d, new Date(2026, 11, 8, 17, 0));
    const s = time.computeStats(d, new Date(2026, 11, 7), new Date(2026, 11, 13, 23, 59), new Date(2026, 11, 10, 12));
    expect(s.totalMinutes).toBe(90 + 120 + 60);
    expect(s.bySubject.find((b) => b.code === "TGI")?.minutes).toBe(150);
    expect(s.bySubject.find((b) => b.code === "PSE")?.minutes).toBe(120);
    expect(s.byActivity.find((a) => a.activity === "Programmieren")?.minutes).toBe(120);
    expect(s.byDay.find((x) => x.day === "2026-12-08")?.minutes).toBe(180);
    expect(s.heatmap[0][9]).toBe(60); // Montag 9 Uhr
    expect(s.heatmap[1][14]).toBe(60); // Dienstag 14 Uhr
    expect(s.sessions).toBe(3);
    expect(s.bySubject.find((b) => b.code === "TGI")?.minutesPerEcts).toBe(25);
  });

  it("teilt Einträge über Mitternacht auf zwei Tage", () => {
    const d = db();
    time.addManualEntry(d, { subject_id: 2, activity: "Programmieren", start_at: new Date(2026, 11, 9, 23, 0).toISOString(), end_at: new Date(2026, 11, 10, 1, 0).toISOString() });
    const s = time.computeStats(d, new Date(2026, 11, 9), new Date(2026, 11, 10, 23, 59), new Date(2026, 11, 10, 12));
    expect(s.byDay.map((x) => x.minutes)).toEqual([60, 60]);
  });

  it("zählt Serien ab 15 Minuten pro Tag", () => {
    const d = db();
    for (const day of [6, 7, 8, 9]) time.addManualEntry(d, { subject_id: 1, start_at: new Date(2026, 11, day, 10).toISOString(), end_at: new Date(2026, 11, day, 10, 30).toISOString() });
    expect(time.computeStreak(d, new Date(2026, 11, 10, 8))).toBe(4); // heute noch nichts, Serie bleibt
    expect(time.computeStreak(d, new Date(2026, 11, 11, 8))).toBe(0);
  });

  it("exportiert CSV", () => {
    const d = db();
    time.addManualEntry(d, { subject_id: 1, activity: "Lernen", note: "Kapitel 3; Beweise", start_at: new Date(2026, 11, 9, 10).toISOString(), end_at: new Date(2026, 11, 9, 11).toISOString() });
    const csv = time.toCsv(d, new Date(2026, 11, 1), new Date(2026, 11, 31));
    expect(csv.split("\n")[1]).toContain(";60;TGI;Lernen;\"Kapitel 3; Beweise\";manuell");
  });
});

describe("Aufgaben", () => {
  it("legt bei wiederkehrenden Aufgaben die nächste an", () => {
    const d = db();
    const t = createTask(d, { title: "Übungsblatt TGI", due_at: new Date(2026, 11, 11, 12).toISOString(), all_day: false, recurrence: "weekly" });
    const r = completeTask(d, t.id, new Date(2026, 11, 10, 20))!;
    expect(r.next).toBeDefined();
    expect(new Date(r.next!.due_at!).getDate()).toBe(18);
    expect(listTasks(d)).toHaveLength(1);
  });
  it("legt beim zweiten Abhaken derselben Aufgabe keine zweite Folgeaufgabe an", () => {
    const d = db();
    const t = createTask(d, { title: "Übungsblatt TGI", due_at: new Date(2026, 11, 11, 12).toISOString(), all_day: false, recurrence: "weekly" });
    const first = completeTask(d, t.id, new Date(2026, 11, 10, 20))!;
    const again = completeTask(d, t.id, new Date(2026, 11, 10, 21))!;
    expect(first.next).toBeDefined();
    expect(again.next).toBeUndefined();
    expect(again.task.done_at).toBe(first.task.done_at);
    expect(listTasks(d)).toHaveLength(1);
  });
});

describe("Prognose bis zur Klausur", () => {
  it("rechnet mit dem Tempo ohne Vorlesungen gegen den offenen Stoff", async () => {
    const { examForecast } = await import("../src/services/study.js");
    const { addTopics, listSubjects, seedIfEmpty } = await import("../src/services/subjects.js");
    const db = new Db(":memory:");
    db.setSetting("planner.rules", { effortFactor: 1 });
    seedIfEmpty(db);
    const wt = listSubjects(db).find((s) => s.code === "WT")!;
    const [a] = addTopics(db, wt.id, [
      { title: "A", minutes: 600 },
      { title: "B", minutes: 600 },
    ]);
    // 5 h auf A schon in Blöcken erledigt
    db.run("INSERT INTO study_blocks(subject_id, topic_id, kind, title, start_at, end_at, status, created_at) VALUES(?, ?, 'learn', 'x', ?, ?, 'done', ?)", wt.id, a.id, "2027-01-20T08:00:00Z", "2027-01-20T13:00:00Z", "2027-01-20T08:00:00Z");
    const now = new Date("2027-02-03T12:00:00");
    const entry = (activity: string, day: number, minutes: number) =>
      db.run(
        "INSERT INTO time_entries(subject_id, activity, start_at, end_at, source) VALUES(?, ?, ?, ?, 'manual')",
        wt.id,
        activity,
        new Date(now.getTime() - day * 86_400_000).toISOString(),
        new Date(now.getTime() - day * 86_400_000 + minutes * 60_000).toISOString(),
      );
    for (let d = 1; d <= 14; d++) entry("Lernen", d, 30); // 7 h in 14 Tagen
    entry("Vorlesung", 2, 90); // zählt nicht
    const f = examForecast(db, now).find((x) => x.code === "WT")!;
    expect(f.avgDailyMinutes).toBe(30);
    expect(f.remainingMinutes).toBe(900); // 1200 - 300
    expect(f.daysLeft).toBe(14);
    expect(f.projectedMinutes).toBe(420);
    expect(f.status).toBe("zu_wenig");
    expect(f.neededDailyMinutes).toBe(Math.ceil(900 / 14));
  });

  it("vergleicht die Woche mit der Vorwoche bis zur gleichen Uhrzeit", async () => {
    const { createApp } = await import("../src/app.js");
    const { hashPassword } = await import("../src/auth.js");
    const db = new Db(":memory:");
    db.setSetting("auth.passwordHash", hashPassword("x"));
    const app = createApp(db, "/nonexistent");
    const login = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "x" }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const at = (offsetMin: number, minutes: number) =>
      db.run("INSERT INTO time_entries(subject_id, activity, start_at, end_at, source) VALUES(NULL, 'Lernen', ?, ?, 'manual')", new Date(Date.now() + offsetMin * 60_000).toISOString(), new Date(Date.now() + (offsetMin + minutes) * 60_000).toISOString());
    at(-7 * 1440 - 120, 60); // vor genau einer Woche, zwei Stunden früher: zählt
    at(-7 * 1440 + 120, 60); // vor einer Woche, aber später am Tag als jetzt: zählt nicht
    const r = await app.request("/api/time/stats?range=7d", { headers: { cookie } });
    const j = (await r.json()) as { previousMinutes: number };
    expect(j.previousMinutes).toBe(60);
    const sem = await app.request("/api/time/stats?range=semester", { headers: { cookie } });
    expect(((await sem.json()) as { previousMinutes: number | null }).previousMinutes).toBeNull();
  });
});
