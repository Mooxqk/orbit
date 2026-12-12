import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, listTopics, seedIfEmpty, upcomingExams } from "../src/services/subjects.js";
import { addPartSubject } from "../src/services/parts.js";
import { setLectureSettings } from "../src/services/lectures.js";
import { buildPlannerInput, getRules } from "../src/services/study.js";
import { planStudy } from "../src/services/planner.js";
import { templateFor } from "../src/services/templates.js";
import { splitRoDt } from "../src/services/ti-split.js";

const now = new Date(2026, 11, 12, 9, 30);
const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function setup() {
  const db = new Db(":memory:");
  seedIfEmpty(db);
  const ro = listSubjects(db).find((s) => s.code === "RO")!;
  return { db, ro };
}

describe("TI aufteilen: RO immer, DT nur in den Ferien wiederholen", () => {
  it("legt DT an, verschiebt DT-Themen, ergänzt beide Fächer und setzt die Regeln", () => {
    const { db, ro } = setup();
    setLectureSettings(db, { free: [{ from: "2026-12-22", to: "2027-01-10" }] });
    addTopics(db, ro.id, [
      { title: "03_Pipelining", minutes: 120 },
      { title: "DT: Boolesche Algebra und Normalformen", minutes: 90 },
      { title: "KV-Diagramm und Quine-McCluskey Minimierung", minutes: 60 },
    ]);
    // so hatte Max es vorher probiert: RO nur wiederholen, nur in den Ferien
    db.setSetting("planner.rules", { subjectRules: { [String(ro.id)]: { only: [{ from: "2026-12-22", to: "2027-01-10" }], skip: [], reviewOnly: true } } });

    const r = splitRoDt(db, now);
    expect(r.createdDt).toBe(true);
    const dt = r.dt;
    expect(dt.code).toBe("DT");
    const exams = upcomingExams(db, now);
    expect(exams.find((e) => e.subject_id === dt.id)!.starts_at).toBe(exams.find((e) => e.subject_id === ro.id)!.starts_at);

    const roTitles = listTopics(db, ro.id).map((t) => t.title);
    const dtTitles = listTopics(db, dt.id).map((t) => t.title);
    expect(roTitles).toContain("03_Pipelining");
    expect(roTitles).not.toContain("Pipelining und Hazards (Forwarding, Stalls)");
    expect(roTitles).toContain("MIMA und Mikroprogrammierung");
    expect(roTitles.some((t) => /^DT/i.test(t) || /Boolesche|KV-Diagramm/.test(t))).toBe(false);
    expect(dtTitles).toContain("Boolesche Algebra und Normalformen");
    expect(dtTitles).toContain("KV-Diagramm und Quine-McCluskey Minimierung");
    expect(dtTitles).not.toContain("Minimierung mit KV-Diagramm und Quine-McCluskey");
    expect(dtTitles.length).toBe(templateFor("DT")!.topics.length);
    expect(r.movedTopics).toEqual(["Boolesche Algebra und Normalformen", "KV-Diagramm und Quine-McCluskey Minimierung"]);

    const rules = getRules(db).subjectRules;
    expect(rules[String(ro.id)]).toBeUndefined();
    expect(r.clearedRo).toEqual(["Nur in", "Nur wiederholen"]);
    expect(rules[String(dt.id)]).toEqual({ only: [{ from: "2026-12-22", to: "2027-01-10" }, { from: "2027-03-11", to: "2027-03-25" }], skip: [], reviewOnly: true });
  });

  it("plant RO durchgehend und DT nur in den Ferien und den zwei Wochen vor der Klausur", () => {
    const { db } = setup();
    const r = splitRoDt(db, now);
    const p = planStudy({ ...buildPlannerInput(db, now, []), rules: getRules(db) });
    const dt = p.blocks.filter((b) => b.subjectId === r.dt.id);
    const ro = p.blocks.filter((b) => b.subjectId === r.ro.id);
    expect(dt.length).toBeGreaterThan(0);
    expect(dt.every((b) => (day(b.start) >= "2026-12-22" && day(b.start) <= "2027-01-10") || day(b.start) >= "2027-03-11")).toBe(true);
    expect(dt.filter((b) => b.kind === "learn").every((b) => b.title.startsWith("DT wiederholen: "))).toBe(true);
    // RO auch außerhalb der Ferien, also vor Weihnachten und im Januar/Februar
    expect(ro.some((b) => day(b.start) < "2026-12-22")).toBe(true);
    expect(ro.some((b) => day(b.start) > "2027-01-10" && day(b.start) < "2027-03-11")).toBe(true);
    expect(p.blocks.filter((b) => b.subjectId === r.ro.id && b.kind === "learn").every((b) => !b.title.includes("wiederholen"))).toBe(true);
  });

  it("darf ein zweites Mal laufen und nutzt ein schon angelegtes DT", () => {
    const { db, ro } = setup();
    const part = addPartSubject(db, ro.id, { code: "DT", name: "Digitaltechnik" }, now);
    addTopics(db, part.subject.id, [{ title: "Boolesche Algebra", minutes: 90 }]);
    addTopics(db, ro.id, [{ title: "DT: Boolesche Algebra", minutes: 90 }]);
    db.run("UPDATE topics SET done_at = ? WHERE subject_id = ? AND title = 'DT: Boolesche Algebra'", now.toISOString(), ro.id);

    const a = splitRoDt(db, now);
    expect(a.createdDt).toBe(false);
    const twin = listTopics(db, part.subject.id).filter((t) => /Boolesche Algebra/.test(t.title));
    expect(twin.length).toBe(1);
    expect(twin[0].done_at).not.toBeNull();

    const count = () => db.get<{ n: number }>("SELECT COUNT(*) AS n FROM topics")!.n;
    const before = count();
    const b = splitRoDt(db, now);
    expect(count()).toBe(before);
    expect(b.addedRo).toEqual([]);
    expect(b.addedDt).toEqual([]);
    expect(b.movedTopics).toEqual([]);
    expect(listSubjects(db).filter((s) => s.code === "DT").length).toBe(1);
  });

  it("bricht ohne RO-Klausur ab, ohne etwas zu ändern", () => {
    const { db, ro } = setup();
    db.run("DELETE FROM exams WHERE subject_id = ?", ro.id);
    expect(() => splitRoDt(db, now)).toThrow(/keine Klausur/);
    expect(listSubjects(db).some((s) => s.code === "DT")).toBe(false);
  });
});
