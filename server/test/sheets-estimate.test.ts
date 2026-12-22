import { describe, expect, it } from "vitest";
import { estimateFutureSheets, lectureEndFor, summarizeSubject, type Sheet, type SheetGoal } from "../src/services/sheets.js";

function sheet(p: Partial<Sheet>): Sheet {
  return { id: 1, subject_id: 1, number: null, title: "Blatt", due_at: null, due_all_day: 0, points: null, max_points: null, status: "open", kind: "normal", note: null, est_minutes: null, notion_id: null, notion_url: null, notion_edited_at: null, created_at: "", updated_at: "", ...p };
}
const goal = (p: Partial<SheetGoal>): SheetGoal => ({ subject_id: 1, target_points: null, target_pct: null, expected_sheets: null, notion_id: null, updated_at: "", ...p }) as SheetGoal;

describe("Blattzahl schätzen", () => {
  const now = new Date("2026-12-13T18:00:00+01:00");
  it("kennt das Vorlesungsende", () => {
    expect(lectureEndFor(now).toISOString().slice(0, 10)).toBe("2027-02-13");
    expect(lectureEndFor(new Date("2027-05-02")).getMonth()).toBe(6);
  });

  it("zweiwöchentlich bis Mitte Februar, ohne Weihnachtspause", () => {
    const e = estimateFutureSheets(["2026-11-17T10:00:00Z", "2026-12-01T10:00:00Z", "2026-12-15T00:00:00Z"], now, new Date("2027-03-05T08:00:00+01:00"), [])!;
    // 29.12. fällt in die Pause, dann 12.1., 26.1., 9.2.
    expect(e.future).toBe(3);
    expect(e.until).toBe("2027-02-13");
  });

  it("wöchentlich und Klausur vor Vorlesungsende", () => {
    const e = estimateFutureSheets(["2026-11-30", "2026-12-07", "2026-12-14"], now, new Date("2027-01-25T10:00:00+01:00"), [])!;
    // bis 18.1.: 21.12., (28.12. und 4.1. Pause), 11.1., 18.1.
    expect(e.future).toBe(3);
  });

  it("TGI wie bei Max: 1 von 3 bewertet ist nicht „nicht mehr erreichbar“", () => {
    const list = [
      sheet({ id: 1, due_at: "2026-11-17T10:00:00Z", points: 25.3, max_points: 30, status: "graded" }),
      sheet({ id: 2, due_at: "2026-12-01T10:00:00Z", status: "submitted" }),
      sheet({ id: 3, due_at: "2026-12-15T00:00:00Z", status: "submitted" }),
    ];
    const g = goal({ target_points: 158, goal_kind: "points" } as Partial<SheetGoal>);
    const sub = { id: 1, code: "TGI", name: "TGI", color: "#000" };
    const old = summarizeSubject(sub, list, g, now);
    expect(old.state).toBe("lost");
    const est = estimateFutureSheets(list.map((s) => s.due_at!), now, null, [])!;
    const s = summarizeSubject(sub, list, g, now, est);
    expect(s.expectedEstimated).toBe(true);
    expect(s.expected).toBe(6);
    expect(s.open).toBe(5);
    expect(s.state).not.toBe("lost");
    // Eingetragene Blattzahl gilt vor der Schätzung
    const set = summarizeSubject(sub, list, { ...g, expected_sheets: 11 }, now, est);
    expect(set.expectedEstimated).toBe(false);
    expect(set.open).toBe(10);
    expect(set.state).toBe("ok");
  });
});
