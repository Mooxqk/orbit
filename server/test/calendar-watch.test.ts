import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { config } from "../src/config.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan, calendarChanges, replanIfCalendarChanged } from "../src/services/study.js";
import { calendarChangeText } from "../src/services/jobs.js";

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-cal-"));
const file = path.join(dir, "events.json");
const before = config.demoEventsFile;
afterEach(() => {
  config.demoEventsFile = before;
});

function writeEvents(list: { title: string; start: Date; end: Date }[]) {
  fs.writeFileSync(file, JSON.stringify(list.map((e, i) => ({ id: `e${i}`, calendarId: "kit", calendarName: "KIT", title: e.title, start: e.start.toISOString(), end: e.end.toISOString(), allDay: false }))));
}

function setup() {
  config.demoEventsFile = file;
  const db = new Db(":memory:");
  db.setSetting("planner.rules", { learnDoneDays: 7, focusDays: 0, effortFactor: 1, spread: false });
  seedIfEmpty(db);
  const wt = listSubjects(db).find((s) => s.code === "WT")!;
  addTopics(db, wt.id, Array.from({ length: 30 }, (_, i) => ({ title: `Thema ${i + 1}`, minutes: 90 })));
  return { db, wt };
}

const blocksOn = (db: Db, day: string) =>
  db.all<{ start_at: string; end_at: string; subject_id: number }>("SELECT start_at, end_at, subject_id FROM study_blocks WHERE start_at >= ? AND start_at < ? AND status = 'planned' ORDER BY start_at", at(day, 0).toISOString(), at(day, 23, 59).toISOString());

describe("Kalender geändert", () => {
  it("vergleicht nur noch kommende Termine", () => {
    const now = at("2027-01-12", 12);
    const old = [`${at("2027-01-12", 8).toISOString()}|${at("2027-01-12", 10).toISOString()}`, `${at("2027-01-13", 8).toISOString()}|${at("2027-01-13", 10).toISOString()}`];
    // Der Termin heute früh ist vorbei und fehlt deshalb: keine Änderung
    expect(calendarChanges(old, [old[1]], now)).toEqual({ added: [], removed: [] });
    expect(calendarChanges(old, [], now).removed).toEqual([old[1]]);
  });

  it("plant sofort neu, wenn ein Termin wegfällt, und nutzt die frei gewordene Zeit", async () => {
    const { db } = setup();
    const now = at("2027-01-11", 7);
    // Mittwoch ganztägig Blockveranstaltung
    writeEvents([{ title: "Blockseminar", start: at("2027-01-13", 8), end: at("2027-01-13", 18) }]);
    await applyPlan(db, now);
    expect(blocksOn(db, "2027-01-13").filter((b) => new Date(b.start_at) < at("2027-01-13", 18))).toEqual([]);
    expect((await replanIfCalendarChanged(db, at("2027-01-11", 9))).changed).toBe(false);

    // Seminar abgesagt: beim nächsten Abgleich kommen Lernblöcke auf den Mittwoch
    writeEvents([]);
    const r = await replanIfCalendarChanged(db, at("2027-01-11", 9, 15));
    expect(r).toMatchObject({ changed: true, removed: 1, added: 0 });
    expect(blocksOn(db, "2027-01-13").length).toBeGreaterThan(0);
    // Danach ist der neue Stand gemerkt
    expect((await replanIfCalendarChanged(db, at("2027-01-11", 9, 30))).changed).toBe(false);
  });

  it("rückt Blöcke weg, wenn ein neuer Termin darüber liegt, und sagt Bescheid", async () => {
    const { db } = setup();
    const now = at("2027-01-11", 7);
    writeEvents([]);
    await applyPlan(db, now);
    const tue = blocksOn(db, "2027-01-12");
    expect(tue.length).toBeGreaterThan(0);
    writeEvents([{ title: "Arzt", start: new Date(tue[0].start_at), end: new Date(tue[0].end_at) }]);
    const r = await replanIfCalendarChanged(db, at("2027-01-11", 8));
    expect(r).toMatchObject({ changed: true, added: 1 });
    expect(blocksOn(db, "2027-01-12").some((b) => b.start_at === tue[0].start_at)).toBe(false);
    const text = calendarChangeText(db, r, at("2027-01-11", 8));
    expect(text).toMatch(/^Ein neuer Termin ist dazugekommen, ich habe den Lernplan angepasst\. Jetzt: (heute|morgen) \d{1,2}:\d{2} (WT|PSE)/);
  });

  it("lässt den Plan beim erneuten Planen weitgehend, wo er war", async () => {
    config.demoEventsFile = file;
    writeEvents([{ title: "Vorlesung", start: at("2027-01-12", 10), end: at("2027-01-12", 12) }]);
    const db = new Db(":memory:");
    db.setSetting("planner.rules", { learnDoneDays: 14, focusDays: 7, effortFactor: 1 });
    seedIfEmpty(db);
    for (const code of ["WT", "TGI", "OS"]) {
      const s = listSubjects(db).find((x) => x.code === code)!;
      addTopics(db, s.id, Array.from({ length: 8 }, (_, i) => ({ title: `${code} ${i + 1}`, minutes: 120 })));
    }
    await applyPlan(db, at("2027-01-11", 7));
    const first = new Map(db.all<{ start_at: string; subject_id: number }>("SELECT start_at, subject_id FROM study_blocks WHERE kind = 'learn'").map((b) => [b.start_at, b.subject_id]));
    // Am nächsten Morgen ohne Änderungen neu planen: kaum etwas springt
    await applyPlan(db, at("2027-01-12", 7));
    const second = db.all<{ start_at: string; subject_id: number }>("SELECT start_at, subject_id FROM study_blocks WHERE kind = 'learn' AND start_at >= ?", at("2027-01-13", 0).toISOString());
    const same = second.filter((b) => first.get(b.start_at) === b.subject_id).length;
    expect(second.length).toBeGreaterThan(10);
    expect(same / second.length).toBeGreaterThan(0.9);
  });
});
