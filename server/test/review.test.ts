import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import * as time from "../src/services/timetracking.js";
import { buildWeekReview, defaultReviewWeek, reviewPushText } from "../src/services/review.js";
import { ymd } from "../src/lib/time.js";

function db() {
  const d = new Db(":memory:");
  d.run("INSERT INTO subjects(code, name, color, ects) VALUES('TGI','TGI','#e76624',6), ('PSE','PSE','#e24d8b',7), ('OS','OS','#00a888',6)");
  d.setSetting("semester.start", "2026-10-19");
  return d;
}

const at = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);

describe("Wochenrückblick", () => {
  it("wählt sonntags die laufende Woche, sonst die letzte", () => {
    expect(ymd(defaultReviewWeek(at(13, 19)))).toBe("2026-12-07"); // Sonntag
    expect(ymd(defaultReviewWeek(at(14, 8)))).toBe("2026-12-07"); // Montag danach
    expect(ymd(defaultReviewWeek(at(10, 8)))).toBe("2026-11-30"); // Donnerstag
  });

  it("fasst die Woche zusammen", () => {
    const d = db();
    // Vorwoche: 1 h TGI
    time.addManualEntry(d, { subject_id: 1, activity: "Lernen", start_at: at(1, 9).toISOString(), end_at: at(1, 10).toISOString() });
    // Diese Woche: TGI 3 h, PSE 2 h
    time.addManualEntry(d, { subject_id: 1, activity: "Lernen", start_at: at(7, 9).toISOString(), end_at: at(7, 11).toISOString() });
    time.addManualEntry(d, { subject_id: 1, activity: "Übungsblatt", start_at: at(9, 14).toISOString(), end_at: at(9, 15).toISOString() });
    time.addManualEntry(d, { subject_id: 2, activity: "Programmieren", start_at: at(10, 16).toISOString(), end_at: at(10, 18).toISOString() });
    d.setSetting("time.weeklyGoals", { TGI: 150, PSE: 180, OS: 60 });
    const ins = (status: string, day: number) =>
      d.run("INSERT INTO study_blocks(subject_id, title, start_at, end_at, status, created_at) VALUES(1, 'x', ?, ?, ?, ?)", at(day, 9).toISOString(), at(day, 10).toISOString(), status, at(1, 0).toISOString());
    ins("done", 7);
    ins("done", 8);
    ins("missed", 9);
    ins("skipped", 10);
    ins("planned", 15); // nächste Woche
    d.run("INSERT INTO tasks(title, subject_id, done_at, created_at) VALUES('Blatt 7', 1, ?, ?)", at(9, 12).toISOString(), at(1, 0).toISOString());
    d.run("INSERT INTO topics(subject_id, title, done_at, created_at) VALUES(1, 'Pumping-Lemma', ?, ?)", at(8, 20).toISOString(), at(1, 0).toISOString());
    d.run("INSERT INTO exams(subject_id, title, starts_at) VALUES(1, 'Klausur TGI', ?)", at(30, 8).toISOString());

    const r = buildWeekReview(d, at(7, 0), at(13, 20));
    expect(r.weekStart).toBe("2026-12-07");
    expect(r.weekEnd).toBe("2026-12-13");
    expect(r.totalMinutes).toBe(300);
    expect(r.prevTotalMinutes).toBe(60);
    expect(r.bySubject.map((s) => [s.code, s.minutes, s.goalMinutes])).toEqual([
      ["TGI", 180, 150],
      ["PSE", 120, 180],
      ["OS", 0, 60],
    ]);
    expect(r.goals).toEqual({ met: 1, total: 3 });
    expect(r.blocks).toMatchObject({ total: 4, done: 2, missed: 1, skipped: 1, open: 0 });
    expect(r.tasksDone).toEqual([{ title: "Blatt 7", code: "TGI" }]);
    expect(r.topicsDone).toEqual([{ title: "Pumping-Lemma", code: "TGI" }]);
    expect(r.bestDay).toEqual({ day: "2026-12-07", minutes: 120 });
    expect(r.next.plannedMinutes).toBe(60);
    expect(r.next.exams[0]).toMatchObject({ code: "TGI", daysLeft: 17 });
    expect(r.headline).toBe("5 h gelernt, +4 h zur Vorwoche, 1 von 3 Wochenzielen erreicht.");
    expect(reviewPushText(r).body).toContain("Am meisten: TGI 3 h, PSE 2 h.");
  });

  it("sagt ehrlich, wenn nichts erfasst ist, und „morgen“ statt „in 1 Tagen“", () => {
    const d = db();
    time.addManualEntry(d, { subject_id: 1, activity: "Lernen", start_at: at(1, 9).toISOString(), end_at: at(1, 11).toISOString() });
    d.run("INSERT INTO exams(subject_id, title, starts_at) VALUES(1, 'Klausur TGI', ?)", at(14, 8).toISOString());
    const r = buildWeekReview(d, at(7, 0), at(13, 19));
    expect(r.headline).toBe("Keine Lernzeit erfasst (Vorwoche 2 h).");
    expect(reviewPushText(r).body).toContain("TGI-Klausur morgen.");
    expect(reviewPushText(r).body).not.toContain("Tagen");
  });
});

