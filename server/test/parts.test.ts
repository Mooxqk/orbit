import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, listTopics, seedIfEmpty, upcomingExams } from "../src/services/subjects.js";
import { addPartSubject } from "../src/services/parts.js";
import { setLectureSettings } from "../src/services/lectures.js";
import { getRules, buildPlannerInput } from "../src/services/study.js";
import { templateFor } from "../src/services/templates.js";
import { planStudy } from "../src/services/planner.js";

const now = new Date(2026, 11, 11, 15, 0);

function setup() {
  const db = new Db(":memory:");
  seedIfEmpty(db);
  const ro = listSubjects(db).find((s) => s.code === "RO")!;
  return { db, ro };
}

describe("Teilfach für dieselbe Klausur (DT neben RO)", () => {
  it("legt DT mit gleicher Klausur an, zieht ILIAS-Muster, Dateien und DT-Themen um", () => {
    const { db, ro } = setup();
    addTopics(db, ro.id, [
      { title: "Pipelining und Hazards", minutes: 150 },
      { title: "DT: Boolesche Algebra und Normalformen", minutes: 90 },
    ]);
    db.run(
      "INSERT INTO ilias_files(rel_path, course, name, size, mtime, first_seen, subject_id) VALUES('Digitaltechnik und Entwurfsverfahren/Folien/Kap1.pdf', 'Digitaltechnik und Entwurfsverfahren', 'Kap1.pdf', 10, ?, ?, ?)",
      now.toISOString(),
      now.toISOString(),
      ro.id,
    );
    db.run("INSERT INTO ilias_files(rel_path, course, name, size, mtime, first_seen, subject_id) VALUES('RO/Folien/Kap1.pdf', 'RO', 'Kap1.pdf', 10, ?, ?, ?)", now.toISOString(), now.toISOString(), ro.id);

    const r = addPartSubject(db, ro.id, { code: "DT", name: "Digitaltechnik" }, now);
    expect(r.subject.code).toBe("DT");
    expect(r.subject.ects).toBeNull();
    expect(r.subject.position).toBe(ro.position + 1);
    expect(r.subject.color).not.toBe(ro.color);

    const exams = upcomingExams(db, now);
    const roExam = exams.find((e) => e.subject_id === ro.id)!;
    const dtExam = exams.find((e) => e.subject_id === r.subject.id)!;
    expect(dtExam.starts_at).toBe(roExam.starts_at);

    const roAfter = listSubjects(db).find((s) => s.id === ro.id)!;
    expect(roAfter.ilias_match).toBe("Rechnerorganisation|RO");
    expect(r.subject.ilias_match).toBe("Digitaltechnik|DT");
    expect(r.movedFiles).toBe(1);
    const files = db.all<{ course: string; subject_id: number }>("SELECT course, subject_id FROM ilias_files ORDER BY id");
    expect(files.map((f) => f.subject_id)).toEqual([r.subject.id, ro.id]);

    expect(r.movedTopics).toBe(1);
    expect(listTopics(db, r.subject.id).map((t) => t.title)).toEqual(["Boolesche Algebra und Normalformen"]);
    expect(listTopics(db, ro.id).map((t) => t.title)).toEqual(["Pipelining und Hazards"]);
  });

  it("setzt auf Wunsch „Nur wiederholen“ und „nur in den Ferien und 2 Wochen vorher“", () => {
    const { db, ro } = setup();
    setLectureSettings(db, { free: [{ from: "2026-12-22", to: "2027-01-10" }] });
    const r = addPartSubject(db, ro.id, { code: "DT", name: "Digitaltechnik", reviewOnly: true, onlyFreeAndExam: true }, now);
    expect(r.rule).toEqual({ only: [{ from: "2026-12-22", to: "2027-01-10" }, { from: "2027-03-11", to: "2027-03-25" }], skip: [], reviewOnly: true });
    expect(getRules(db).subjectRules[String(r.subject.id)]).toEqual(r.rule);

    // DT-Themen aus der Vorlage: nur in den Ferien und in den zwei Wochen vor der Klausur, mit halber Zeit
    addTopics(db, r.subject.id, templateFor("DT")!.topics.map(([title, minutes]) => ({ title, minutes })));
    const input = buildPlannerInput(db, now, []);
    const dtTopics = input.topics.filter((t) => t.subjectId === r.subject.id);
    const est = templateFor("DT")!.topics.reduce((a, [, m]) => a + m, 0);
    expect(Math.abs(dtTopics.reduce((a, t) => a + t.remainingMinutes, 0) - est * 1.5 * 0.5)).toBeLessThanOrEqual(dtTopics.length);
    const p = planStudy({ ...input, rules: getRules(db) });
    const dt = p.blocks.filter((b) => b.subjectId === r.subject.id);
    expect(dt.length).toBeGreaterThan(0);
    const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(dt.every((b) => (day(b.start) >= "2026-12-22" && day(b.start) <= "2027-01-10") || day(b.start) >= "2027-03-11")).toBe(true);
    // der neue Stoff (Wiederholung) liegt in den Ferien
    const learn = dt.filter((b) => b.kind === "learn");
    expect(learn.length).toBeGreaterThan(0);
    expect(learn.every((b) => day(b.start) <= "2027-01-10")).toBe(true);
    expect(learn[0].title.startsWith("DT wiederholen: ")).toBe(true);
  });

  it("lehnt doppelte Kürzel und Fächer ohne Klausur ab", () => {
    const { db, ro } = setup();
    expect(() => addPartSubject(db, ro.id, { code: "tgi", name: "x" }, now)).toThrow(/TGI/);
    const pse = listSubjects(db).find((s) => s.code === "PSE")!;
    expect(() => addPartSubject(db, pse.id, { code: "XY", name: "x" }, now)).toThrow(/keine Klausur/);
  });
});

describe("Vorlage für RO, wenn DT ein eigenes Fach ist", () => {
  it("lässt die DT-Themen und -Karten aus der RO-Vorlage weg", async () => {
    const { templateView } = await import("../src/services/templates.js");
    const { db, ro } = setup();
    const before = templateView(db, ro.id)!;
    expect(before.topics.some((t) => t.title.startsWith("DT: "))).toBe(true);
    const r = addPartSubject(db, ro.id, { code: "DT", name: "Digitaltechnik" }, now);
    const after = templateView(db, ro.id)!;
    expect(after.topics.some((t) => t.title.startsWith("DT: "))).toBe(false);
    expect(after.cards.some((c) => c.front.startsWith("De Morgan"))).toBe(false);
    expect(after.topics.length + templateView(db, r.subject.id)!.topics.length).toBe(before.topics.length);
    expect(after.cards.length + templateView(db, r.subject.id)!.cards.length).toBe(before.cards.length);
  });
});
