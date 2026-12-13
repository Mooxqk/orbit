import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { DEFAULT_RULES, planStudy, PlannerInput } from "../src/services/planner.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { buildPlannerInput, carryMinutesByTopic, getBlock, setBlockStatus, settleBlockFromTimer } from "../src/services/study.js";
import { ymd } from "../src/lib/time.js";

function setup() {
  const db = new Db(":memory:");
  db.setSetting("planner.rules", { learnDoneDays: 0, focusDays: 0, effortFactor: 1 });
  seedIfEmpty(db);
  const wt = listSubjects(db).find((s) => s.code === "WT")!;
  const [a, b] = addTopics(db, wt.id, [
    { title: "Ereignisse", minutes: 120 },
    { title: "Zufallsvariablen", minutes: 120 },
  ]);
  const block = (start: string, end: string, status: string, topicId: number | null) =>
    Number(
      db.run(
        "INSERT INTO study_blocks(subject_id, topic_id, kind, title, start_at, end_at, status, created_at) VALUES(?, ?, 'learn', 'WT: x', ?, ?, ?, ?)",
        wt.id,
        topicId,
        start,
        end,
        status,
        start,
      ).lastInsertRowid,
    );
  return { db, wt, a, b, block };
}

describe("Teilweise erledigt: genaue Minuten", () => {
  it("rechnet die echten Minuten an statt pauschal die Hälfte", async () => {
    const { db, a, block } = setup();
    const id = block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "planned", a.id);
    await setBlockStatus(db, id, "partial", new Date("2027-01-10T10:00:00Z"), { minutes: 30 });
    expect(getBlock(db, id)!.done_minutes).toBe(30);
    const input = buildPlannerInput(db, new Date("2027-01-11T08:00:00Z"), []);
    expect(input.topics.find((t) => t.id === a.id)!.remainingMinutes).toBe(90);
    // Zeitstatistik: 30 Minuten statt 45
    const entry = db.get<{ m: number }>("SELECT (julianday(end_at) - julianday(start_at)) * 1440 AS m FROM time_entries WHERE block_id = ?", id)!;
    expect(Math.round(entry.m)).toBe(30);
  });

  it("„Doch fertig“ macht aus teilweise erledigt und rechnet den ganzen Block an", async () => {
    const { db, a, block } = setup();
    const id = block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "planned", a.id);
    await setBlockStatus(db, id, "partial", new Date("2027-01-10T10:00:00Z"), { minutes: 40 });
    await setBlockStatus(db, id, "done", new Date("2027-01-10T10:00:00Z"));
    expect(getBlock(db, id)!.done_minutes).toBeNull();
    expect(carryMinutesByTopic(db, new Date("2027-01-11T08:00:00Z")).size).toBe(0);
    const input = buildPlannerInput(db, new Date("2027-01-11T08:00:00Z"), []);
    expect(input.topics.find((t) => t.id === a.id)!.remainingMinutes).toBe(30);
  });

  it("Timer zu früh gestoppt: teilweise mit den Minuten, weitermachen zählt beide Timer", async () => {
    const { db, a, block } = setup();
    const id = block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "planned", a.id);
    const first = await settleBlockFromTimer(db, id, 35);
    expect(first.settled).toMatchObject({ id, status: "partial", trackedMinutes: 35, plannedMinutes: 90 });
    expect(getBlock(db, id)!.done_minutes).toBe(35);
    const second = await settleBlockFromTimer(db, id, 40);
    expect(second.settled).toMatchObject({ status: "done", trackedMinutes: 75 });
    expect(getBlock(db, id)!.status).toBe("done");
  });
});

describe("Rest eines teilweise erledigten Blocks", () => {
  it("geht als Rest in den Plan und wird kleiner, wenn danach am Thema gelernt wurde", async () => {
    const { db, wt, a, block } = setup();
    const id = block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "planned", a.id);
    await setBlockStatus(db, id, "partial", new Date("2027-01-10T10:00:00Z"), { minutes: 30 });
    const now = new Date("2027-01-11T08:00:00Z");
    expect(Math.round(carryMinutesByTopic(db, now).get(`${wt.id}:${a.id}`)!)).toBe(60);
    expect(buildPlannerInput(db, now, []).topics.find((t) => t.id === a.id)!.carryMinutes).toBe(60);
    // Später 45 Minuten am selben Thema gelernt: Rest nur noch 15
    block("2027-01-12T08:00:00Z", "2027-01-12T08:45:00Z", "done", a.id);
    expect(Math.round(carryMinutesByTopic(db, new Date("2027-01-13T08:00:00Z")).get(`${wt.id}:${a.id}`)!)).toBe(15);
    // Noch ein Block: nichts mehr übrig
    block("2027-01-13T08:00:00Z", "2027-01-13T08:30:00Z", "done", a.id);
    expect(carryMinutesByTopic(db, new Date("2027-01-14T08:00:00Z")).size).toBe(0);
  });

  it("der Planer legt den Rest auf den nächsten Tag, auch wenn das Fach im Soll ist", () => {
    const now = new Date(2027, 1, 1, 7, 0); // Mo 1.2.2027
    const rules = { ...DEFAULT_RULES, learnDoneDays: 0, focusDays: 0, effortFactor: 1 };
    const exams = [
      { id: 1, subjectId: 1, label: "WT", startsAt: new Date(2027, 2, 20, 9, 0), durationMin: 120, reviewDays: 2 },
      { id: 2, subjectId: 2, label: "TGI", startsAt: new Date(2027, 1, 20, 9, 0), durationMin: 120, reviewDays: 2 },
    ];
    const topics = [
      { id: 100, subjectId: 1, title: "WT Kapitel 1", remainingMinutes: 60, position: 0 },
      { id: 101, subjectId: 1, title: "WT Kapitel 2", remainingMinutes: 60, position: 1 },
      ...Array.from({ length: 12 }, (_, i) => ({ id: 200 + i, subjectId: 2, title: `TGI Kapitel ${i + 1}`, remainingMinutes: 150, position: i })),
    ];
    const input: PlannerInput = { now, rules, exams, topics, busy: [] };
    const firstWt = (p: ReturnType<typeof planStudy>) => p.blocks.find((b) => b.subjectId === 1 && b.kind === "learn")!;
    const without = firstWt(planStudy(input));
    // Kapitel 2 wurde angefangen: 45 Minuten Rest
    const withCarry = planStudy({ ...input, topics: topics.map((t) => (t.id === 101 ? { ...t, remainingMinutes: 45, carryMinutes: 45 } : t)) });
    const rest = firstWt(withCarry);
    expect(rest.topicId).toBe(101);
    expect(rest.title).toContain("(Rest)");
    expect(ymd(rest.start)).toBe("2027-02-01");
    expect(rest.start <= without.start).toBe(true);
  });
});
