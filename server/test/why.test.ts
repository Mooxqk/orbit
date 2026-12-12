import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { config } from "../src/config.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan } from "../src/services/study.js";
import { explainBlock } from "../src/services/why.js";

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-why-"));
const file = path.join(dir, "events.json");
const before = config.demoEventsFile;
afterEach(() => {
  config.demoEventsFile = before;
});

describe("Warum dieser Block?", () => {
  it("erklärt Lernblöcke, Vorbereitung und Fokuswoche mit echten Zahlen", async () => {
    fs.writeFileSync(file, "[]");
    config.demoEventsFile = file;
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const wt = listSubjects(db).find((s) => s.code === "WT")!;
    addTopics(db, wt.id, Array.from({ length: 12 }, (_, i) => ({ title: `Thema ${i + 1}`, minutes: 90 })));
    const now = at("2027-01-11", 7);
    await applyPlan(db, now);
    const blocks = db.all<{ id: number; kind: string; start_at: string; subject_id: number }>("SELECT id, kind, start_at, subject_id FROM study_blocks WHERE status = 'planned' ORDER BY start_at");

    const learn = blocks.find((b) => b.kind === "learn" && b.subject_id === wt.id)!;
    const w = explainBlock(db, learn.id, now)!;
    expect(w.sentences[0]).toMatch(/^Neuer Stoff für WT/);
    expect(w.sentences.join(" ")).toMatch(/neuer Stoff soll bis \d+\.\d+\. durch sein/);
    expect(w.sentences.join(" ")).not.toMatch(/\.\./);
    expect(w.facts.map((f) => f.label)).toEqual(expect.arrayContaining(["Block", "Klausur", "Noch offen"]));

    const prep = blocks.filter((b) => b.kind === "exam_prep" && b.subject_id === wt.id);
    expect(prep.length).toBeGreaterThan(0);
    const p = explainBlock(db, prep[prep.length - 1].id, now)!;
    const text = p.sentences.join(" ");
    // Der Stoff ist hier noch nicht durch: der Text darf das nicht behaupten
    expect(text).not.toMatch(/ist durch/);
    expect(text).toMatch(/Die letzten 7 Tage davor gehören nur WT|wiederholst du WT|Altklausur/);

    expect(explainBlock(db, 999_999, now)).toBeNull();
  });
});
