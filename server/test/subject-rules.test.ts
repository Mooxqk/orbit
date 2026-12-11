import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, planStudy } from "../src/services/planner.js";

const now = new Date(2026, 11, 14, 7, 0);
const exams = [
  { id: 1, subjectId: 1, label: "WT", startsAt: new Date(2027, 1, 17, 17, 30), durationMin: 120, reviewDays: 2 },
  { id: 2, subjectId: 2, label: "TI", startsAt: new Date(2027, 2, 25, 8, 0), durationMin: 120, reviewDays: 2 },
];
const topics = [1, 2].flatMap((sid) => Array.from({ length: 6 }, (_, i) => ({ id: sid * 100 + i, subjectId: sid, title: `T${sid}-${i}`, remainingMinutes: 120, position: i })));
const ferien = { from: "2026-12-22", to: "2027-01-10" };

describe("Zeitregeln pro Fach", () => {
  it("plant WT nur in den Ferien und zwei Wochen vor der Klausur", () => {
    const p = planStudy({
      now,
      rules: { ...DEFAULT_RULES, subjectRules: { "1": { only: [ferien, { from: "2027-02-03", to: "2027-02-17" }], skip: [], reviewOnly: false } } },
      exams,
      topics,
      busy: [],
    });
    const wt = p.blocks.filter((b) => b.subjectId === 1);
    expect(wt.length).toBeGreaterThan(0);
    const ok = (d: string) => (d >= ferien.from && d <= ferien.to) || (d >= "2027-02-03" && d <= "2027-02-17");
    expect(wt.every((b) => ok(`${b.start.getFullYear()}-${String(b.start.getMonth() + 1).padStart(2, "0")}-${String(b.start.getDate()).padStart(2, "0")}`))).toBe(true);
  });

  it("plant bei „Nur wiederholen“ die Themen als Wiederholung ein", () => {
    const p = planStudy({
      now,
      rules: { ...DEFAULT_RULES, subjectRules: { "2": { only: [], skip: [], reviewOnly: true } } },
      exams,
      topics,
      busy: [],
    });
    const learn = p.blocks.filter((b) => b.subjectId === 2 && b.kind === "learn");
    expect(learn.length).toBeGreaterThan(0);
    expect(learn.every((b) => b.title.startsWith("TI wiederholen: "))).toBe(true);
    expect(p.blocks.filter((b) => b.subjectId === 1 && b.kind === "learn").every((b) => b.title.startsWith("WT: "))).toBe(true);
  });

  it("sperrt Tage, an denen das Fach nicht geplant werden darf", () => {
    const p = planStudy({
      now,
      rules: { ...DEFAULT_RULES, subjectRules: { "1": { only: [], skip: [ferien], reviewOnly: false } } },
      exams,
      topics,
      busy: [],
    });
    const inFerien = p.blocks.filter((b) => b.subjectId === 1 && b.start >= new Date(2026, 11, 22) && b.start < new Date(2027, 0, 11));
    expect(inFerien).toHaveLength(0);
  });
});
