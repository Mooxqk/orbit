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

describe("Wetter unterwegs", () => {
  const base = { current: { time: "2027-01-11T08:00", temp: 3, code: 3, precip: 0, wind: 10, isDay: true }, daily: [] };
  it("warnt, wenn es in einer halben Stunde anfängt zu regnen, und nennt das Ende", async () => {
    const { rainSoon, rainSoonText } = await import("../src/services/weather.js");
    const quarter = ["08:00", "08:15", "08:30", "08:45", "09:00", "09:15"].map((t, i) => ({ time: `2027-01-11T${t}`, precip: [0, 0, 0.4, 1.2, 0.3, 0] [i] }));
    const w = { ...base, hourly: [], quarter };
    const r = rainSoon(w, at("2027-01-11", 8, 5))!;
    expect(r.start).toEqual(at("2027-01-11", 8, 30));
    expect(r.end).toEqual(at("2027-01-11", 9, 15));
    expect(rainSoonText(r, at("2027-01-11", 8, 5))).toBe("In etwa 25 Minuten fängt es an zu schütten, nur kurz bis etwa 9:15. Schirm oder Kapuze bereithalten.");
    // regnet es schon, keine Warnung
    expect(rainSoon({ ...w, current: { ...base.current, precip: 0.5 } }, at("2027-01-11", 8, 5))).toBeNull();
    // zu weit weg
    expect(rainSoon(w, at("2027-01-11", 7, 30))).toBeNull();
  });

  it("warnt bei Frost über Nacht, Kratzzeit nur wenn eingestellt", async () => {
    const { frostAt, frostNight } = await import("../src/services/weather.js");
    const { wakeTip, frostSentence, DEFAULT_BRIEFING_PREFS } = await import("../src/services/story.js");
    const hour = (time: string, temp: number) => ({ time, temp, precipProb: 0, precip: 0, code: 0 });
    const w = { ...base, hourly: [hour("2027-01-11T21:00", -5), hour("2027-01-12T03:00", -2.4), hour("2027-01-12T07:00", 0.6), hour("2027-01-12T09:00", 4)] };
    expect(frostAt(w, at("2027-01-12", 7, 15))).toBe(1);
    // kälteste Stunde ab 22 Uhr bis zur Abfahrt; 21 Uhr und nach der Abfahrt zählen nicht
    expect(frostNight(w, at("2027-01-12", 7, 15))).toBe(-2);
    expect(frostNight({ ...base, hourly: [hour("2027-01-12T05:00", 3)] }, at("2027-01-12", 7, 15))).toBeNull();
    expect(frostNight({ ...base, hourly: [hour("2027-01-12T05:00", 1.8)] }, at("2027-01-12", 7, 15))).toBe(2);
    const events = [{ title: "TI Vorlesung", start: at("2027-01-12", 8).toISOString(), allDay: false, location: "HSaF" }];
    // Standard: Abdeckung, keine Kratzzeit
    expect(wakeTip(events, [], DEFAULT_BRIEFING_PREFS, false, -2)).toMatchObject({ leave: "07:15", wake: "06:30", frost: -2 });
    expect(wakeTip(events, [], DEFAULT_BRIEFING_PREFS, false, -2)!.scrapeMin).toBeUndefined();
    expect(wakeTip(events, [], { ...DEFAULT_BRIEFING_PREFS, frostScrapeMin: 10 }, false, -2)).toMatchObject({ leave: "07:05", wake: "06:20", frost: -2, scrapeMin: 10 });
    expect(frostSentence(-2)).toBe("Heute Nacht gibt es Frost (bis −2 °C), leg die Abdeckung auf die Scheibe.");
    expect(frostSentence(2, 10)).toBe("Heute Nacht wird es knapp (2 °C), die Scheibe kann trotzdem zufrieren. Leg sicherheitshalber die Abdeckung drauf. 10 Minuten zum Kratzen sind eingerechnet.");
  });
});
