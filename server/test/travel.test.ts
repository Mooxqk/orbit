import { describe, expect, it } from "vitest";
import { needsTravel, travelIntervals } from "../src/services/travel.js";
import { buildSlots, DEFAULT_RULES } from "../src/services/planner.js";

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);
const ev = (title: string, s: Date, e: Date, location?: string) => ({ title, start: s.toISOString(), end: e.toISOString(), allDay: false, location });

describe("Fahrzeit zur Uni", () => {
  it("erkennt Termine außer Haus", () => {
    expect(needsTravel({ title: "OS Vorlesung", allDay: false, location: "Audimax" })).toBe(true);
    expect(needsTravel({ title: "PSE Meeting", allDay: false, location: "Zoom" })).toBe(false);
    expect(needsTravel({ title: "Schlaf", allDay: false })).toBe(false);
  });

  it("hält vor der ersten und nach der letzten Vorlesung den Weg frei, dazwischen nicht", () => {
    const events = [ev("OS", at("2027-01-11", 9, 45), at("2027-01-11", 11, 15), "Audimax"), ev("TGI", at("2027-01-11", 14), at("2027-01-11", 15, 30), "Gerthsen")];
    const t = travelIntervals(events, 45, 15);
    expect(t).toEqual([
      { start: at("2027-01-11", 9, 15), end: at("2027-01-11", 9, 45) },
      { start: at("2027-01-11", 15, 30), end: at("2027-01-11", 16) },
    ]);
    // an Bib-Tagen ist man ohnehin an der Uni
    expect(travelIntervals(events, 45, 15, [1])).toEqual([]);
  });

  it("kein Lernblock zu Hause, der zu knapp vor der Vorlesung endet", () => {
    const events = [ev("OS", at("2027-02-02", 9, 45), at("2027-02-02", 11, 15), "Audimax")];
    const busy = [...events.map((e) => ({ start: new Date(e.start), end: new Date(e.end) })), ...travelIntervals(events, 45, 15)];
    const slots = buildSlots({ now: at("2027-02-02", 7), rules: { ...DEFAULT_RULES, lunchBreak: false }, exams: [], topics: [], busy }, at("2027-02-03", 0)).filter((s) => s.day === "2027-02-02");
    // 8:00 bis 9:30 wäre ohne Fahrzeit möglich; mit 45 min Weg muss der Block um 9:00 enden, danach frühestens 12:00 zu Hause
    expect(slots.every((s) => s.end <= at("2027-02-02", 9) || s.start >= at("2027-02-02", 12))).toBe(true);
  });
});

describe("Losgehen zur Uni", () => {
  it("nimmt den ersten Termin mit Ort und zieht den Weg ab", async () => {
    const { leaveInfo, leaveText } = await import("../src/services/story.js");
    const events = [ev("PSE Meeting", at("2027-01-11", 8), at("2027-01-11", 9), "Zoom"), ev("OS Vorlesung", at("2027-01-11", 9, 45), at("2027-01-11", 11, 15), "Audimax")];
    const blocks = [{ title: "TGI: CYK", start_at: at("2027-01-11", 7, 30).toISOString(), status: "planned" }];
    const l = leaveInfo(events, blocks, { commuteMin: 45 })!;
    expect(l.leave).toEqual(at("2027-01-11", 9));
    expect(leaveText(l, at("2027-01-11", 8, 50))).toBe("In 10 Minuten musst du los: „OS Vorlesung“ um 9:45 (Audimax).");
    // Bib-Tag: der erste Lernblock ist schon an der Uni
    expect(leaveInfo(events, blocks, { commuteMin: 45 }, true)!.leave).toEqual(at("2027-01-11", 6, 45));
    expect(leaveInfo([ev("Zoom-Call", at("2027-01-11", 10), at("2027-01-11", 11), "Zoom")], [], { commuteMin: 45 })).toBeNull();
  });
});
