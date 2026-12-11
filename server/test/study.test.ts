import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan, buildPlannerInput, getDaysOff, getDaysOffReasons, parseParts, setBlockStatus, setDayOff, setDaysOff, updateBlockStatus } from "../src/services/study.js";

function setup() {
  const db = new Db(":memory:");
  db.setSetting("planner.rules", { learnDoneDays: 0, focusDays: 0, effortFactor: 1 });
  seedIfEmpty(db);
  const wt = listSubjects(db).find((s) => s.code === "WT")!;
  const [a, b, c] = addTopics(db, wt.id, [
    { title: "Ereignisse", minutes: 120 },
    { title: "Zufallsvariablen", minutes: 120 },
    { title: "Statistik", minutes: 120 },
  ]);
  const block = (start: string, end: string, status: string, topicId: number | null, parts: unknown) =>
    db.run(
      "INSERT INTO study_blocks(subject_id, topic_id, kind, title, start_at, end_at, status, parts, created_at) VALUES(?, ?, 'learn', 'x', ?, ?, ?, ?, ?)",
      wt.id,
      topicId,
      start,
      end,
      status,
      parts === null ? null : JSON.stringify(parts),
      start,
    );
  return { db, wt, a, b, c, block };
}

describe("Lernblöcke über mehrere Themen", () => {
  it("rechnet erledigte Minuten anteilig auf die Themen an", () => {
    const { db, a, b, c, block } = setup();
    block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "done", a.id, [
      { topicId: a.id, minutes: 60 },
      { topicId: b.id, minutes: 30 },
    ]);
    block("2027-01-11T08:00:00Z", "2027-01-11T09:30:00Z", "partial", b.id, [
      { topicId: b.id, minutes: 60 },
      { topicId: a.id, minutes: 30 },
    ]);
    block("2027-01-12T08:00:00Z", "2027-01-12T09:00:00Z", "done", c.id, null); // alter Block ohne Aufteilung
    block("2027-01-13T08:00:00Z", "2027-01-13T09:30:00Z", "missed", c.id, null); // zählt nicht
    const input = buildPlannerInput(db, new Date("2027-02-01T08:00:00Z"), []);
    const left = (id: number) => input.topics.find((t) => t.id === id)!.remainingMinutes;
    expect(left(a.id)).toBe(120 - 60 - 15);
    expect(left(b.id)).toBe(120 - 30 - 30);
    expect(left(c.id)).toBe(60);
  });

  it("verteilt einen gekürzten Block im Verhältnis der geplanten Anteile", () => {
    const { db, a, b, block } = setup();
    // geplant 60 + 30, tatsächlich nur 45 Minuten lang
    block("2027-01-10T08:00:00Z", "2027-01-10T08:45:00Z", "done", a.id, [
      { topicId: a.id, minutes: 60 },
      { topicId: b.id, minutes: 30 },
    ]);
    const input = buildPlannerInput(db, new Date("2027-02-01T08:00:00Z"), []);
    expect(input.topics.find((t) => t.id === a.id)!.remainingMinutes).toBe(90);
    expect(input.topics.find((t) => t.id === b.id)!.remainingMinutes).toBe(105);
  });

  it("speichert die Aufteilung beim Übernehmen des Plans", async () => {
    const { db } = setup();
    await applyPlan(db, new Date("2027-02-01T07:00:00+01:00"));
    const rows = db.all<{ parts: string | null; title: string; start_at: string; end_at: string }>("SELECT parts, title, start_at, end_at FROM study_blocks WHERE parts IS NOT NULL");
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const parts = parseParts(r.parts);
      expect(parts.length).toBeGreaterThan(1);
      const len = (new Date(r.end_at).getTime() - new Date(r.start_at).getTime()) / 60000;
      expect(parts.reduce((s, p) => s + p.minutes, 0)).toBe(len);
      expect(r.title).toContain(" + ");
    }
  });

  it("verträgt kaputte Aufteilungen", () => {
    expect(parseParts("{kaputt")).toEqual([]);
    expect(parseParts('{"a":1}')).toEqual([]);
    expect(parseParts('[{"topicId":1,"minutes":-5},{"topicId":2,"minutes":30}]')).toEqual([{ topicId: 2, minutes: 30 }]);
    expect(parseParts(null)).toEqual([]);
  });
});

describe("Neu planen am selben Tag", () => {
  it("zählt heute schon erledigte Blöcke bei den Tagesgrenzen mit", async () => {
    const { db, wt, block } = setup();
    for (const code of ["TGI", "OS", "RO"]) {
      const s = listSubjects(db).find((x) => x.code === code)!;
      addTopics(
        db,
        s.id,
        Array.from({ length: 8 }, (_, i) => ({ title: `${code} ${i + 1}`, minutes: 150 })),
      );
    }
    // Mo 1.2.2027: zwei Blöcke am Vormittag erledigt, um 12 Uhr wird neu geplant
    block("2027-02-01T07:00:00Z", "2027-02-01T08:30:00Z", "done", null, null);
    block("2027-02-01T08:45:00Z", "2027-02-01T10:15:00Z", "done", null, null);
    const now = new Date("2027-02-01T11:00:00Z");
    const r = await applyPlan(db, now);
    const today = r.plan.blocks.filter((b) => b.start.toISOString().slice(0, 10) === "2027-02-01");
    // Klausurphase (4 pro Tag): höchstens noch 2 dazu, und WT nicht über 2 am Tag
    expect(today.length).toBe(2);
    expect(today.some((b) => b.subjectId === wt.id)).toBe(false);
  });
});

describe("Themen abhaken nach erledigten Blöcken", () => {
  it("hakt ein Thema ab, sobald sein Aufwand erreicht ist, und plant Wiederholungen", async () => {
    const { db, a, b, block } = setup();
    // 90 von 120 Minuten für a schon erledigt
    block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "done", a.id, null);
    // nächster Block: 30 Minuten a, 60 Minuten b
    const id = Number(
      block("2027-01-11T08:00:00Z", "2027-01-11T09:30:00Z", "planned", a.id, [
        { topicId: a.id, minutes: 30 },
        { topicId: b.id, minutes: 60 },
      ]).lastInsertRowid,
    );
    const r = await setBlockStatus(db, id, "done");
    expect(r?.finishedTopics).toEqual(["Ereignisse"]);
    const topic = (tid: number) => db.get<{ done_at: string | null }>("SELECT done_at FROM topics WHERE id = ?", tid)!;
    expect(topic(a.id).done_at).not.toBeNull();
    expect(topic(b.id).done_at).toBeNull();
    // a bekommt jetzt Wiederholungen statt Lernblöcken
    const input = buildPlannerInput(db, new Date(), []); // abgehakt wird mit der echten Uhrzeit
    expect(input.topics.some((t) => t.id === a.id)).toBe(false);
    expect(input.reviews.some((v) => v.topicId === a.id)).toBe(true);
    // nochmal auf „erledigt“ setzen ändert nichts
    expect((await setBlockStatus(db, id, "done"))?.finishedTopics).toEqual([]);
  });

  it("lässt Themen offen, solange noch mehr als 10 Minuten fehlen", async () => {
    const { db, c, block } = setup();
    const id = Number(block("2027-01-10T08:00:00Z", "2027-01-10T09:30:00Z", "planned", c.id, null).lastInsertRowid);
    expect((await setBlockStatus(db, id, "done"))?.finishedTopics).toEqual([]);
    const id2 = Number(block("2027-01-11T08:00:00Z", "2027-01-11T08:30:00Z", "planned", c.id, null).lastInsertRowid);
    expect((await setBlockStatus(db, id2, "partial"))?.finishedTopics).toEqual([]); // 90 + 15 von 120
    const id3 = Number(block("2027-01-12T08:00:00Z", "2027-01-12T08:20:00Z", "planned", c.id, null).lastInsertRowid);
    expect((await setBlockStatus(db, id3, "done"))?.finishedTopics).toEqual(["Statistik"]); // 125 von 120
  });
});

describe("Abendcheck: verpasst, aber doch erledigt", () => {
  const plannedFor = (db: Db, topicId: number, after: Date) =>
    db
      .all<{ topic_id: number | null; parts: string | null; start_at: string; end_at: string }>("SELECT topic_id, parts, start_at, end_at FROM study_blocks WHERE status = 'planned' AND kind = 'learn' AND start_at > ?", after.toISOString())
      .reduce((sum, r) => {
        const parts = parseParts(r.parts);
        if (parts.length) return sum + parts.filter((p) => p.topicId === topicId).reduce((s, p) => s + p.minutes, 0);
        return sum + (r.topic_id === topicId ? (new Date(r.end_at).getTime() - new Date(r.start_at).getTime()) / 60000 : 0);
      }, 0);

  it("plant sofort neu, damit das Thema nicht doppelt drankommt", async () => {
    const { db, a, block } = setup();
    const now = new Date("2027-02-01T21:00:00+01:00");
    block("2027-02-01T16:00:00Z", "2027-02-01T17:30:00Z", "missed", a.id, null);
    await applyPlan(db, now);
    const before = plannedFor(db, a.id, now);
    expect(before).toBe(120);
    const id = db.get<{ id: number }>("SELECT id FROM study_blocks WHERE status = 'missed'")!.id;
    const r = await updateBlockStatus(db, id, "done", now);
    expect(r?.replanned).toBe(true);
    expect(plannedFor(db, a.id, now)).toBe(30);
  });

  it("plant nicht neu, wenn nur ein offener Block abgehakt wird", async () => {
    const { db, a, block } = setup();
    const now = new Date("2027-02-01T21:00:00+01:00");
    await applyPlan(db, now);
    block("2027-02-01T16:00:00Z", "2027-02-01T17:30:00Z", "planned", a.id, null);
    const id = db.get<{ id: number }>("SELECT id FROM study_blocks WHERE start_at = '2027-02-01T16:00:00Z'")!.id;
    const r = await updateBlockStatus(db, id, "done", now);
    expect(r?.replanned).toBe(false);
    expect(r?.status).toBe("done");
  });

  it("lässt den Plan in Ruhe, wenn automatisches Neuplanen aus ist", async () => {
    const { db, a, block } = setup();
    const now = new Date("2027-02-01T21:00:00+01:00");
    block("2027-02-01T16:00:00Z", "2027-02-01T17:30:00Z", "missed", a.id, null);
    await applyPlan(db, now);
    db.setSetting("planner.autoReplan", false);
    const id = db.get<{ id: number }>("SELECT id FROM study_blocks WHERE status = 'missed'")!.id;
    const r = await updateBlockStatus(db, id, "partial", now);
    expect(r?.replanned).toBe(false);
    expect(plannedFor(db, a.id, now)).toBe(120);
  });
});

describe("Tag freinehmen", () => {
  it("nimmt heute raus: Begonnenes gilt als verschoben, der Rest wandert auf andere Tage", async () => {
    const { db } = setup();
    const morning = new Date("2027-02-01T07:00:00+01:00");
    await applyPlan(db, morning);
    const onDay = (status: string) => db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE status = ? AND start_at >= ? AND start_at < ?", status, "2027-02-01T00:00:00+01:00", "2027-02-02T00:00:00+01:00")!.c;
    // erst um 11 Uhr merkt er, dass nichts geht
    const now = new Date("2027-02-01T11:00:00+01:00");
    const startedBefore = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at <= ?", "2027-02-01T00:00:00+01:00", now.toISOString())!.c;
    expect(startedBefore).toBeGreaterThan(0);
    const r = await setDayOff(db, "2027-02-01", true, now);
    expect(r.daysOff).toEqual(["2027-02-01"]);
    expect(r.skipped).toBe(startedBefore);
    expect(r.replanned).toBe(true);
    expect(onDay("planned")).toBe(0);
    expect(onDay("skipped")).toBe(startedBefore);
    // zurückgeben: ab jetzt wird heute wieder geplant
    const back = await setDayOff(db, "2027-02-01", false, now);
    expect(back.daysOff).toEqual([]);
    expect(onDay("planned")).toBeGreaterThan(0);
  });

  it("räumt mehrere Tage vor einer Frist auf einmal frei und merkt sich den Grund", async () => {
    const { db } = setup();
    const now = new Date("2027-02-01T07:00:00+01:00");
    await applyPlan(db, now);
    const planned = (from: string, to: string) =>
      db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE status = 'planned' AND start_at >= ? AND start_at < ?", from, to)!.c;
    const learnMinutes = () =>
      db.get<{ m: number }>("SELECT COALESCE(SUM((julianday(end_at) - julianday(start_at)) * 1440), 0) AS m FROM study_blocks WHERE status = 'planned' AND kind = 'learn'")!.m;
    const learnBefore = Math.round(learnMinutes());
    expect(planned("2027-02-03T00:00:00+01:00", "2027-02-05T00:00:00+01:00")).toBeGreaterThan(0);
    const r = await setDaysOff(db, ["2027-02-03", "2027-02-04"], true, "PSE: Zwischenpräsentation", now);
    expect(r.daysOff).toEqual(["2027-02-03", "2027-02-04"]);
    expect(r.reasons).toEqual({ "2027-02-03": "PSE: Zwischenpräsentation", "2027-02-04": "PSE: Zwischenpräsentation" });
    expect(r.replanned).toBe(true);
    expect(planned("2027-02-03T00:00:00+01:00", "2027-02-05T00:00:00+01:00")).toBe(0);
    // der Stoff ist nicht weg, sondern auf andere Tage gewandert
    expect(Math.round(learnMinutes()) + r.unplacedMinutes).toBe(learnBefore);
    // einen Tag zurückgeben: der Grund fällt mit weg
    const back = await setDaysOff(db, ["2027-02-04"], false, undefined, now);
    expect(back.daysOff).toEqual(["2027-02-03"]);
    expect(getDaysOffReasons(db, now)).toEqual({ "2027-02-03": "PSE: Zwischenpräsentation" });
    // vorbei: Gründe vergangener Tage tauchen nicht mehr auf
    expect(getDaysOffReasons(db, new Date("2027-02-05T08:00:00+01:00"))).toEqual({});
  });

  it("vergisst vergangene freie Tage", async () => {
    const { db } = setup();
    db.setSetting("planner.daysOff", ["2027-01-20", "2027-02-03"]);
    expect(getDaysOff(db, new Date("2027-02-01T08:00:00+01:00"))).toEqual(["2027-02-03"]);
    const input = buildPlannerInput(db, new Date("2027-02-01T08:00:00+01:00"), []);
    expect(input.daysOff).toEqual(["2027-02-03"]);
  });
});

describe("Abgehakte Blöcke in der Zeitstatistik", () => {
  const entries = (db: Db) => db.all<{ block_id: number | null; start_at: string; end_at: string; activity: string; source: string }>("SELECT block_id, start_at, end_at, activity, source FROM time_entries ORDER BY id");
  const minutes = (e: { start_at: string; end_at: string }) => (Date.parse(e.end_at) - Date.parse(e.start_at)) / 60000;

  it("trägt die Blockzeit ein, wenn ohne Timer abgehakt, und nimmt sie mit dem Haken wieder raus", async () => {
    const { db, a, block } = setup();
    const now = new Date("2027-02-01T20:00:00+01:00");
    block("2027-02-01T08:00:00Z", "2027-02-01T09:30:00Z", "planned", a.id, null);
    const id = db.get<{ id: number }>("SELECT id FROM study_blocks")!.id;
    await updateBlockStatus(db, id, "done", now);
    expect(entries(db)).toHaveLength(1);
    expect(entries(db)[0]).toMatchObject({ block_id: id, start_at: "2027-02-01T08:00:00.000Z", activity: "Lernen", source: "plan" });
    expect(minutes(entries(db)[0])).toBe(90);
    await updateBlockStatus(db, id, "partial", now);
    expect(minutes(entries(db)[0])).toBe(45);
    await updateBlockStatus(db, id, "planned", now);
    expect(entries(db)).toHaveLength(0);
  });

  it("zählt nichts doppelt, wenn schon ein Timer lief, und verlegt vorab Abgehaktes nicht in die Zukunft", async () => {
    const { db, wt, a, block } = setup();
    const now = new Date("2027-02-01T12:00:00+01:00");
    block("2027-02-01T08:00:00Z", "2027-02-01T09:30:00Z", "planned", a.id, null);
    block("2027-02-01T15:00:00Z", "2027-02-01T16:30:00Z", "planned", a.id, null);
    const [first, later] = db.all<{ id: number }>("SELECT id FROM study_blocks ORDER BY start_at").map((r) => r.id);
    db.run("INSERT INTO time_entries(subject_id, activity, start_at, end_at, source) VALUES(?, 'Lernen', '2027-02-01T08:10:00Z', '2027-02-01T09:00:00Z', 'timer')", wt.id);
    await updateBlockStatus(db, first, "done", now);
    expect(entries(db).filter((e) => e.source === "plan")).toHaveLength(0);
    await updateBlockStatus(db, later, "done", now);
    const auto = entries(db).find((e) => e.source === "plan")!;
    expect(auto.end_at).toBe(now.toISOString());
    expect(minutes(auto)).toBe(90);
  });
});


describe("Zeitschätzung mit Faktor", () => {
  it("rechnet Themen mit dem Faktor aus den Lernregeln hoch", () => {
    const { db, a } = setup();
    const now = new Date(2026, 11, 14, 8);
    const before = buildPlannerInput(db, now, []).topics.find((t) => t.id === a.id)!;
    expect(before.remainingMinutes).toBe(120);
    db.setSetting("planner.rules", { effortFactor: 1.5 });
    const after = buildPlannerInput(db, now, []).topics.find((t) => t.id === a.id)!;
    expect(after.remainingMinutes).toBe(180);
  });

  it("braucht bei „Nur wiederholen“ nur die halbe Zeit", () => {
    const { db, a } = setup();
    const now = new Date(2026, 11, 14, 8);
    db.setSetting("planner.rules", { effortFactor: 1.5, subjectRules: { [String(a.subject_id)]: { only: [], skip: [], reviewOnly: true } } });
    const t = buildPlannerInput(db, now, []).topics.find((x) => x.id === a.id)!;
    expect(t.remainingMinutes).toBe(90);
  });
});

describe("Vorschau mit Änderungen", () => {
  it("zeigt neue, entfallende und verschobene Blöcke", async () => {
    const { diffPlan } = await import("../src/services/study.js");
    const old = [
      { id: 1, subject_id: 1, topic_id: null, kind: "learn", title: "A", start_at: "2027-01-04T09:00:00.000Z", end_at: "2027-01-04T10:30:00.000Z", status: "planned" as const, gcal_event_id: null, reminded: 0, parts: null, created_at: "" },
      { id: 2, subject_id: 1, topic_id: null, kind: "learn", title: "B", start_at: "2027-01-05T09:00:00.000Z", end_at: "2027-01-05T10:30:00.000Z", status: "planned" as const, gcal_event_id: null, reminded: 0, parts: null, created_at: "" },
      { id: 3, subject_id: 2, topic_id: null, kind: "learn", title: "C", start_at: "2027-01-06T09:00:00.000Z", end_at: "2027-01-06T10:30:00.000Z", status: "planned" as const, gcal_event_id: null, reminded: 0, parts: null, created_at: "" },
    ];
    const next = [
      { subjectId: 1, topicId: null, kind: "learn" as const, title: "A", start: new Date("2027-01-04T09:00:00.000Z"), end: new Date("2027-01-04T10:30:00.000Z") },
      { subjectId: 1, topicId: null, kind: "learn" as const, title: "B", start: new Date("2027-01-07T09:00:00.000Z"), end: new Date("2027-01-07T10:30:00.000Z") },
      { subjectId: 2, topicId: null, kind: "learn" as const, title: "D", start: new Date("2027-01-08T09:00:00.000Z"), end: new Date("2027-01-08T10:30:00.000Z") },
    ];
    const d = diffPlan(old, next);
    expect(d.kept).toBe(1);
    expect(d.moved.map((m) => m.title)).toEqual(["B"]);
    expect(d.added.map((a) => a.title)).toEqual(["D"]);
    expect(d.removed.map((r) => r.title)).toEqual(["C"]);
  });
});

describe("Wochenplan: Block von Hand verschieben", () => {
  it("verschiebt, fixiert und lässt den Block beim Neuplanen liegen", async () => {
    const { moveBlock, setPinned, listBlocks } = await import("../src/services/study.js");
    const { db, a } = setup();
    // vor Beginn der Lernzeit, damit kein Block gerade läuft
    const now = new Date(2026, 11, 14, 6);
    await applyPlan(db, now);
    const blocks = listBlocks(db, now, new Date(2027, 1, 20));
    const first = blocks.find((b) => b.topic_id === a.id && b.kind === "learn" && new Date(b.start_at) > now)!;
    expect(first).toBeDefined();
    // auf einen Abend verschieben, an dem sonst nichts liegt
    const target = new Date(2026, 11, 16, 21, 0);
    const clear = db.run("DELETE FROM study_blocks WHERE id != ? AND start_at < ? AND end_at > ?", first.id, new Date(2026, 11, 16, 23).toISOString(), new Date(2026, 11, 16, 20).toISOString());
    void clear;
    const r = await moveBlock(db, first.id, target, now);
    expect(new Date(r.block.start_at).getTime()).toBe(target.getTime());
    expect(new Date(r.block.end_at).getTime() - target.getTime()).toBe(new Date(first.end_at).getTime() - new Date(first.start_at).getTime());
    expect(r.block.pinned).toBe(1);

    // Neuplanen: der Block bleibt, wo er ist, und sein Stoff wird nicht doppelt verplant
    await applyPlan(db, now);
    const after = listBlocks(db, now, new Date(2027, 1, 20));
    const moved = after.find((b) => b.id === first.id)!;
    expect(new Date(moved.start_at).getTime()).toBe(target.getTime());
    const minutes = (b: { start_at: string; end_at: string }) => (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000;
    const forA = after.filter((b) => b.kind === "learn" && (b.topic_id === a.id || parseParts(b.parts).some((p) => p.topicId === a.id)));
    const plannedA = forA.reduce((s, b) => {
      const parts = parseParts(b.parts);
      return s + (parts.length ? parts.filter((p) => p.topicId === a.id).reduce((x, p) => x + p.minutes, 0) : minutes(b));
    }, 0);
    expect(plannedA).toBeLessThanOrEqual(120 + 1);
    // nichts überlappt mit dem fixierten Block
    expect(after.filter((b) => b.id !== moved.id && new Date(b.start_at) < new Date(moved.end_at) && new Date(b.end_at) > new Date(moved.start_at))).toHaveLength(0);

    // Freigeben: beim nächsten Neuplanen darf Orbit ihn wieder verteilen
    expect(setPinned(db, first.id, false)!.pinned).toBe(0);
  });

  it("lehnt Überschneidungen, Vergangenes und erledigte Blöcke ab", async () => {
    const { moveBlock } = await import("../src/services/study.js");
    const { db, block } = setup();
    const now = new Date(2026, 11, 14, 8);
    block(new Date(2026, 11, 15, 9).toISOString(), new Date(2026, 11, 15, 10, 30).toISOString(), "planned", null, null);
    block(new Date(2026, 11, 15, 14).toISOString(), new Date(2026, 11, 15, 15, 30).toISOString(), "planned", null, null);
    block(new Date(2026, 11, 13, 9).toISOString(), new Date(2026, 11, 13, 10, 30).toISOString(), "done", null, null);
    const ids = db.all<{ id: number }>("SELECT id FROM study_blocks ORDER BY id").map((r) => r.id);
    await expect(moveBlock(db, ids[0], new Date(2026, 11, 15, 14, 30), now)).rejects.toThrow(/Da liegt schon/);
    await expect(moveBlock(db, ids[0], new Date(2026, 11, 14, 7), now)).rejects.toThrow(/vorbei/);
    await expect(moveBlock(db, ids[2], new Date(2026, 11, 16, 9), now)).rejects.toThrow(/offene/);
  });
});
