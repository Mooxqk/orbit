import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { awayInfo, isIdle, markSeen } from "../src/services/presence.js";
import { seedIfEmpty } from "../src/services/subjects.js";
import { computeStats, startTimer, stopRunning } from "../src/services/timetracking.js";
import { buildBriefing } from "../src/services/briefing.js";

const at = (s: string) => new Date(s);

describe("Eine Weile nicht in Orbit", () => {
  it("merkt sich die Rückkehr nach mehreren Tagen und zählt, was liegen blieb", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    markSeen(db, at("2026-12-18T20:00:00+01:00"));
    db.run(
      "INSERT INTO study_blocks(subject_id, kind, title, start_at, end_at, status, created_at) VALUES(1, 'learn', 'WT', ?, ?, 'missed', ?)",
      "2026-12-22T08:00:00.000Z",
      "2026-12-22T09:30:00.000Z",
      "2026-12-12T08:00:00.000Z",
    );
    expect(isIdle(db, at("2026-12-19T22:00:00+01:00"))).toBe(false);
    expect(isIdle(db, at("2026-12-21T21:00:00+01:00"))).toBe(true);
    const back = at("2027-01-04T07:30:00+01:00");
    markSeen(db, back);
    const a = awayInfo(db, back)!;
    expect(a.days).toBe(16);
    expect(a.missed).toBe(1);
    expect(isIdle(db, back)).toBe(false);
    // am nächsten Tag ist die Übersicht weg, ein kurzer Abstand löst keine neue aus
    expect(awayInfo(db, at("2027-01-05T07:30:00+01:00"))).toBeNull();
    markSeen(db, at("2027-01-06T07:30:00+01:00"));
    expect(awayInfo(db, at("2027-01-06T07:31:00+01:00"))).toBeNull();
    db.close();
  });

  it("zeigt die Rückkehr im Briefing", async () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    markSeen(db, at("2026-12-18T20:00:00+01:00"));
    const back = at("2027-01-04T07:30:00+01:00");
    markSeen(db, back);
    const b = await buildBriefing(db, "morning", back);
    expect(b.away?.days).toBe(16);
    db.close();
  });
});

describe("Vergessener Timer", () => {
  it("zählt laufend höchstens 4 Stunden und wird beim Stoppen nach über 16 Stunden gekürzt", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const start = at("2026-12-18T21:00:00+01:00");
    startTimer(db, { subject_id: 2, activity: "Lernen" }, start);
    const now = at("2027-01-04T07:30:00+01:00");
    const s = computeStats(db, at("2026-12-01T00:00:00+01:00"), now, now);
    expect(s.totalMinutes).toBe(240);
    const e = stopRunning(db, now)!;
    expect(e.ranMinutes).toBeGreaterThan(16 * 24 * 60);
    expect((new Date(e.end_at!).getTime() - start.getTime()) / 60_000).toBe(240);
    db.close();
  });

  it("lässt einen normalen langen Abend so, wie er war", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const start = at("2027-01-04T14:00:00+01:00");
    startTimer(db, { subject_id: 2, activity: "Lernen" }, start);
    const e = stopRunning(db, at("2027-01-04T20:00:00+01:00"))!;
    expect(e.ranMinutes).toBeUndefined();
    expect((new Date(e.end_at!).getTime() - start.getTime()) / 60_000).toBe(360);
    db.close();
  });
});
