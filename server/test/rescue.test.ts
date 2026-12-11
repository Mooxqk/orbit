import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan, getExtraDays } from "../src/services/study.js";
import { applyRescue, rescueOptions } from "../src/services/rescue.js";
import { buildBriefing } from "../src/services/briefing.js";

// Freitag, fünf Tage vor der WT-Klausur (Mi 17.02., 17:30)
const now = new Date("2027-02-12T07:30:00+01:00");

function setup(minutes: number) {
  const db = new Db(":memory:");
  db.setSetting("planner.rules", { learnDoneDays: 0, focusDays: 0, effortFactor: 1 });
  seedIfEmpty(db);
  const wt = listSubjects(db).find((s) => s.code === "WT")!;
  addTopics(db, wt.id, [
    { title: "Zufallsvariablen", minutes },
    { title: "Grenzwertsätze", minutes },
    { title: "Markov-Ketten", minutes },
  ]);
  return { db, wt };
}

describe("Rückstand", () => {
  it("findet nichts zu retten, wenn alles passt", async () => {
    const { db } = setup(90);
    const r = await rescueOptions(db, now);
    expect(r.behind).toEqual([]);
    expect(r.options).toEqual([]);
  });

  it("rechnet aus, was ein freier Sonntag und ein Block mehr bringen", async () => {
    const { db, wt } = setup(600);
    await applyPlan(db, now);
    const r = await rescueOptions(db, now);
    expect(r.behind).toHaveLength(1);
    expect(r.behind[0]).toMatchObject({ subjectId: wt.id, code: "WT" });
    const missing = r.behind[0].missingMinutes;
    expect(missing).toBeGreaterThan(0);
    const keys = r.options.map((o) => o.key);
    expect(keys).toContain("extraDays");
    expect(keys).toContain("moreBlocks");
    const sunday = r.options.find((o) => o.key === "extraDays")!;
    expect(sunday.label).toBe("So 14.02. dazunehmen");
    expect(sunday.gainMinutes).toBeGreaterThan(0);
    expect(sunday.gainMinutes).toBeLessThanOrEqual(missing);
    // Ohne Termine sind die Tage nicht voll, also hilft länger lernen nichts: kein leerer Vorschlag
    expect(r.options.every((o) => o.gainMinutes >= 30)).toBe(true);
    expect(r.restMinutes).toBeLessThan(missing);

    // Briefing nennt den Rückstand aus dem letzten Plan
    const b = await buildBriefing(db, "morning", now);
    expect(b.behind?.[0]).toMatchObject({ code: "WT", missingMinutes: missing });

    // Sonntag übernehmen: wird als Lerntag gespeichert und verplant
    const done = await applyRescue(db, ["extraDays"], now);
    expect(done.applied).toEqual(["extraDays"]);
    expect(getExtraDays(db, now)).toEqual(["2027-02-14"]);
    const onSunday = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at < ?", "2027-02-14T00:00:00+01:00", "2027-02-15T00:00:00+01:00")!.c;
    expect(onSunday).toBeGreaterThan(0);
    expect(done.rescue.behind[0]?.missingMinutes ?? 0).toBe(missing - sunday.gainMinutes);
    expect(done.rescue.options.map((o) => o.key)).not.toContain("extraDays");
  });
});
