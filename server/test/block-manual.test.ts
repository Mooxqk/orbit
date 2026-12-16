import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan, buildPlannerInput, createBlock, deleteBlock, editBlock, getBlock } from "../src/services/study.js";

const NOW = new Date("2027-01-04T08:00:00Z");
const at = (iso: string) => new Date(iso);

function setup() {
  const db = new Db(":memory:");
  db.setSetting("planner.rules", { learnDoneDays: 0, focusDays: 0, effortFactor: 1 });
  seedIfEmpty(db);
  const subjects = listSubjects(db);
  const wt = subjects.find((s) => s.code === "WT")!;
  const other = subjects.find((s) => s.id !== wt.id)!;
  const [a, b] = addTopics(db, wt.id, [
    { title: "Ereignisse", minutes: 120 },
    { title: "Zufallsvariablen", minutes: 120 },
  ]);
  const [foreign] = addTopics(db, other.id, [{ title: "Fremdes Thema", minutes: 60 }]);
  return { db, wt, other, a, b, foreign };
}

describe("Lernblock von Hand anlegen", () => {
  it("legt einen fixierten Lernblock mit Titel aus Fach und Thema an", async () => {
    const { db, wt, a } = setup();
    const { block, conflicts } = await createBlock(db, { subjectId: wt.id, topicId: a.id, start: at("2027-01-05T09:00:00Z"), minutes: 90 }, NOW);
    expect(block.kind).toBe("learn");
    expect(block.status).toBe("planned");
    expect(block.pinned).toBe(1);
    expect(block.topic_id).toBe(a.id);
    expect(block.title).toBe("WT: Ereignisse");
    expect(new Date(block.end_at).getTime() - new Date(block.start_at).getTime()).toBe(90 * 60_000);
    expect(conflicts).toEqual([]);
  });

  it("nimmt ohne Thema den Titel „Lernen“ und übernimmt einen eigenen Titel", async () => {
    const { db, wt } = setup();
    const x = await createBlock(db, { subjectId: wt.id, start: at("2027-01-05T09:00:00Z"), minutes: 60 }, NOW);
    expect(x.block.topic_id).toBeNull();
    expect(x.block.title).toBe("WT: Lernen");
    const y = await createBlock(db, { subjectId: wt.id, start: at("2027-01-06T09:00:00Z"), minutes: 60, title: "  Altklausur Teil 1 " }, NOW);
    expect(y.block.title).toBe("Altklausur Teil 1");
  });

  it("lehnt Vergangenheit, Überschneidungen, fremde Themen und unsinnige Dauer ab", async () => {
    const { db, wt, foreign } = setup();
    await expect(createBlock(db, { subjectId: wt.id, start: at("2027-01-04T07:00:00Z"), minutes: 60 }, NOW)).rejects.toMatchObject({ status: 400 });
    await createBlock(db, { subjectId: wt.id, start: at("2027-01-05T09:00:00Z"), minutes: 60 }, NOW);
    await expect(createBlock(db, { subjectId: wt.id, start: at("2027-01-05T09:30:00Z"), minutes: 60 }, NOW)).rejects.toMatchObject({ status: 409 });
    await expect(createBlock(db, { subjectId: wt.id, topicId: foreign.id, start: at("2027-01-06T09:00:00Z"), minutes: 60 }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(createBlock(db, { subjectId: 9999, start: at("2027-01-06T09:00:00Z"), minutes: 60 }, NOW)).rejects.toMatchObject({ status: 404 });
    await expect(createBlock(db, { subjectId: wt.id, start: at("2027-01-06T09:00:00Z"), minutes: 5 }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(createBlock(db, { subjectId: wt.id, start: at("2027-01-06T09:00:00Z"), minutes: 600 }, NOW)).rejects.toMatchObject({ status: 400 });
  });

  it("zählt im Plan als schon verplant und übersteht das Neuplanen", async () => {
    const { db, wt, a } = setup();
    const before = buildPlannerInput(db, NOW, []).topics.find((t) => t.id === a.id)?.remainingMinutes;
    const { block } = await createBlock(db, { subjectId: wt.id, topicId: a.id, start: at("2027-01-05T09:00:00Z"), minutes: 60 }, NOW);
    const after = buildPlannerInput(db, NOW, []).topics.find((t) => t.id === a.id)?.remainingMinutes;
    expect(before).toBeGreaterThan(60);
    expect(after).toBe(before! - 60);
    await applyPlan(db, NOW);
    expect(getBlock(db, block.id)).toBeTruthy();
  });
});

describe("Lernblock ändern und löschen", () => {
  it("ändert Thema und Dauer, ersetzt den Titel und fixiert den Block", async () => {
    const { db, wt, a, b } = setup();
    const { block } = await createBlock(db, { subjectId: wt.id, topicId: a.id, start: at("2027-01-05T09:00:00Z"), minutes: 60 }, NOW);
    const r = await editBlock(db, block.id, { topicId: b.id, minutes: 120 }, NOW);
    expect(r.block.topic_id).toBe(b.id);
    expect(r.block.title).toBe("WT: Zufallsvariablen");
    expect(r.block.pinned).toBe(1);
    expect(new Date(r.block.end_at).getTime() - new Date(r.block.start_at).getTime()).toBe(120 * 60_000);
    const cleared = await editBlock(db, block.id, { topicId: null }, NOW);
    expect(cleared.block.topic_id).toBeNull();
    expect(cleared.block.title).toBe("WT: Lernen");
  });

  it("verlängert nicht in einen anderen Block hinein und ändert nur offene Lernblöcke", async () => {
    const { db, wt, a } = setup();
    const first = await createBlock(db, { subjectId: wt.id, topicId: a.id, start: at("2027-01-05T09:00:00Z"), minutes: 60 }, NOW);
    await createBlock(db, { subjectId: wt.id, start: at("2027-01-05T10:15:00Z"), minutes: 60 }, NOW);
    await expect(editBlock(db, first.block.id, { minutes: 120 }, NOW)).rejects.toMatchObject({ status: 409 });
    await expect(editBlock(db, first.block.id, {}, at("2027-01-05T09:30:00Z"))).rejects.toMatchObject({ status: 400 });
    db.run("UPDATE study_blocks SET kind = 'review' WHERE id = ?", first.block.id);
    await expect(editBlock(db, first.block.id, { minutes: 30 }, NOW)).rejects.toMatchObject({ status: 400 });
    await expect(editBlock(db, 9999, { minutes: 30 }, NOW)).rejects.toMatchObject({ status: 404 });
  });

  it("löscht nur fixierte, offene und noch nicht begonnene Blöcke", async () => {
    const { db, wt } = setup();
    const { block } = await createBlock(db, { subjectId: wt.id, start: at("2027-01-05T09:00:00Z"), minutes: 60 }, NOW);
    expect(() => deleteBlock(db, block.id, at("2027-01-05T09:30:00Z"))).toThrow(/angefangen/);
    deleteBlock(db, block.id, NOW);
    expect(getBlock(db, block.id)).toBeUndefined();

    const planned = db.run(
      "INSERT INTO study_blocks(subject_id, kind, title, start_at, end_at, status, pinned, created_at) VALUES(?, 'learn', 'x', ?, ?, 'planned', 0, ?)",
      wt.id,
      "2027-01-07T09:00:00.000Z",
      "2027-01-07T10:00:00.000Z",
      NOW.toISOString(),
    );
    expect(() => deleteBlock(db, planned.lastInsertRowid, NOW)).toThrow(/Orbit selbst/);
    db.run("UPDATE study_blocks SET status = 'done', pinned = 1 WHERE id = ?", planned.lastInsertRowid);
    expect(() => deleteBlock(db, planned.lastInsertRowid, NOW)).toThrow(/offene/);
    expect(() => deleteBlock(db, 9999, NOW)).toThrow(/nicht gefunden/);
  });
});
