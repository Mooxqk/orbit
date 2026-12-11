import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { widgetData } from "../src/services/widget.js";

function setup() {
  const db = new Db(":memory:");
  seedIfEmpty(db);
  const tgi = listSubjects(db).find((s) => s.code === "TGI")!;
  const block = (start: Date, mins: number, title: string) =>
    db.run(
      "INSERT INTO study_blocks(subject_id, kind, title, start_at, end_at, status, created_at) VALUES(?, 'learn', ?, ?, ?, 'planned', ?)",
      tgi.id,
      title,
      start.toISOString(),
      new Date(start.getTime() + mins * 60_000).toISOString(),
      start.toISOString(),
    );
  return { db, block };
}

describe("Widget-Daten", () => {
  it("zeigt abends den Anfang von morgen, wenn heute nichts mehr ansteht", async () => {
    const { db, block } = setup();
    block(new Date(2027, 0, 13, 9), 90, "TGI: Pumping-Lemma");
    block(new Date(2027, 0, 14, 8, 30), 90, "TGI: Kellerautomaten");
    block(new Date(2027, 0, 14, 11), 90, "TGI: CYK");
    const w = await widgetData(db, new Date(2027, 0, 13, 20, 15));
    expect(w.current).toBeNull();
    expect(w.upcoming).toEqual([]);
    expect(w.tomorrow.map((i) => i.title)).toEqual(["TGI: Kellerautomaten", "TGI: CYK"]);
    // Tagsüber, solange heute noch etwas kommt, bleibt morgen leer
    const day = await widgetData(db, new Date(2027, 0, 13, 7));
    expect(day.upcoming.map((i) => i.title)).toEqual(["TGI: Pumping-Lemma"]);
    expect(day.tomorrow).toEqual([]);
  });

  it("blendet den Mensa-Tipp nach der Essenszeit aus", async () => {
    const { db } = setup();
    const day = { date: "2027-01-13", lines: [{ name: "Linie 6", meals: [{ title: "Schnitzel", prices: { student: 3.5 }, tags: ["schwein"] }] }] };
    db.setCache("mensa:adenauerring", [day], new Date());
    expect((await widgetData(db, new Date(2027, 0, 13, 11))).mensa).toMatchObject({ title: "Schnitzel" });
    expect((await widgetData(db, new Date(2027, 0, 13, 15))).mensa).toBeNull();
  });
});
