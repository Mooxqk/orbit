import { describe, expect, it } from "vitest";
import { lunchWindow, personalHints, rainHints } from "../src/services/hints.js";
import type { Weather } from "../src/services/weather.js";
import { Db } from "../src/db.js";
import { dropFreeLectures, setLectureSettings } from "../src/services/lectures.js";

// Mi 13.01.2027, Regen nur um 21 und 22 Uhr
function weather(wetHours: number[], date = "2027-01-13", min = 3): Weather {
  return {
    current: { time: `${date}T07:00`, temp: 3, code: 3, precip: 0, wind: 5, isDay: true },
    hourly: Array.from({ length: 24 }, (_, h) => ({
      time: `${date}T${String(h).padStart(2, "0")}:00`,
      temp: h >= 20 ? 1 : 5,
      precipProb: wetHours.includes(h) ? 80 : 5,
      precip: wetHours.includes(h) ? 1.2 : 0,
      code: wetHours.includes(h) ? 61 : 3,
    })),
    daily: [{ date, max: 7, min, precipSum: 2, precipProbMax: 80, code: 61, sunrise: `${date}T08:15`, sunset: `${date}T16:50` }],
  };
}
const at = (h: number, m = 0) => new Date(2027, 0, 13, h, m);
const ev = (title: string, from: number, to: number, extra: Record<string, unknown> = {}) => ({ title, start: at(from).toISOString(), end: at(to).toISOString(), allDay: false, ...extra });

describe("Persönliche Hinweise", () => {
  it("warnt vor Regen nach dem Tischtennistraining", () => {
    const h = rainHints(weather([21, 22]), [ev("Tischtennis", 19, 21)], at(7));
    expect(h).toHaveLength(1);
    expect(h[0].text).toBe("Nach „Tischtennis“ (bis 21:00) könnte es regnen. Nimm einen Schirm mit.");
  });

  it("warnt vor Regen auf dem Hinweg", () => {
    const h = rainHints(weather([9]), [ev("TGI Vorlesung", 10, 12)], at(7));
    expect(h[0].text).toBe("Auf dem Weg zu „TGI Vorlesung“ (10:00) regnet es wahrscheinlich. Schirm einpacken.");
  });

  it("ignoriert Online-Termine und vergangene Termine", () => {
    expect(rainHints(weather([9, 10, 11]), [ev("PSE Meeting", 10, 11, { location: "Zoom" })], at(7))).toHaveLength(0);
    expect(rainHints(weather([9, 10, 11]), [ev("Vorlesung", 8, 9)], at(10))).toHaveLength(0);
  });

  it("findet die Mittagslücke zwischen Vorlesung und Lernblock", () => {
    const w = lunchWindow([ev("Vorlesung", 9, 12, {})], [{ start_at: at(13, 30).toISOString(), end_at: at(15).toISOString(), status: "planned" }], at(7));
    expect(w?.from.getHours()).toBe(12);
    expect(w?.to.getHours()).toBe(13);
    expect(w?.to.getMinutes()).toBe(30);
  });

  it("kündigt die Fokuswoche an und nennt das Lieblingsgericht mit freier Zeit", () => {
    const hints = personalHints({
      now: at(7),
      kind: "morning",
      weather: weather([]),
      events: [ev("Vorlesung", 9, 12)],
      blocks: [],
      exams: [{ code: "WT", startsAt: new Date(2027, 0, 20, 17, 30).toISOString(), daysLeft: 7 }],
      rules: { learnDoneDays: 14, focusDays: 7 },
      tasks: [],
      mensaFavorite: { title: "Salami-Pizza", line: "Linie 6" },
    });
    expect(hints[0].text).toContain("Fokuswoche");
    expect(hints.find((h) => h.icon === "mensa")?.text).toBe("Heute gibt's Salami-Pizza (Linie 6). Zwischen 12:00 und 14:00 hast du Zeit.");
  });

  it("fasst die Fokuswoche für zwei Klausuren am selben Tag zusammen", () => {
    const hints = personalHints({
      now: at(7),
      kind: "morning",
      weather: weather([]),
      events: [],
      blocks: [],
      exams: [
        { code: "RO", startsAt: new Date(2027, 0, 20, 8).toISOString(), daysLeft: 7 },
        { code: "DT", startsAt: new Date(2027, 0, 20, 8).toISOString(), daysLeft: 7 },
      ],
      rules: { learnDoneDays: 14, focusDays: 7 },
      tasks: [],
    });
    const focus = hints.filter((h) => h.text.includes("Fokuswoche"));
    expect(focus).toHaveLength(1);
    expect(focus[0].text).toBe("Ab heute Fokuswoche für RO und DT: Bis zur Klausur plant Orbit nur noch diese Fächer.");
  });

  it("erinnert abends an einen frühen Start und Regen morgen", () => {
    const tomorrow = { title: "TGI Übung", start: new Date(2027, 0, 14, 8, 0).toISOString(), end: new Date(2027, 0, 14, 9, 30).toISOString(), allDay: false };
    const w = weather([7], "2027-01-14");
    const hints = personalHints({ now: at(21), kind: "evening", weather: w, events: [], blocks: [], tomorrowEvents: [tomorrow], exams: [], rules: { learnDoneDays: 14, focusDays: 7 }, tasks: [] });
    expect(hints.map((h) => h.id)).toEqual(expect.arrayContaining(["early", `rain-before-${tomorrow.start}`]));
    expect(hints.find((h) => h.icon === "umbrella")?.text).toMatch(/^Morgen auf dem Weg zu „TGI Übung“ \(08:00\)/);
  });
});

describe("Vorlesungsfrei", () => {
  it("lässt Uni-Termine in den Ferien weg, andere bleiben", () => {
    const db = new Db(":memory:");
    setLectureSettings(db, { free: [{ from: "2026-12-22", to: "2027-01-10" }] });
    const events = [
      { calendarId: "kit", calendarName: "KIT", start: new Date(2027, 0, 5, 9).toISOString(), title: "TGI" },
      { calendarId: "tuts", calendarName: "KIT-Tuts", start: new Date(2027, 0, 5, 14).toISOString(), title: "Tut" },
      { calendarId: "privat", calendarName: "Max", start: new Date(2027, 0, 5, 19).toISOString(), title: "Tischtennis" },
      { calendarId: "kit", calendarName: "KIT", start: new Date(2027, 0, 12, 9).toISOString(), title: "TGI nach den Ferien" },
    ];
    expect(dropFreeLectures(db, events).map((e) => e.title)).toEqual(["Tischtennis", "TGI nach den Ferien"]);
    setLectureSettings(db, { calendars: ["tuts"] });
    expect(dropFreeLectures(db, events).map((e) => e.title)).toEqual(["TGI", "Tischtennis", "TGI nach den Ferien"]);
  });
});
