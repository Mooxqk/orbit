import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_MENSA_PREFS, parseMensaHtml, scoreDay, filterDay, lineLabel } from "../src/services/mensa.js";
import { andList } from "../src/lib/time.js";

const html = fs.readFileSync(path.join(__dirname, "fixtures/mensa-adenauerring.html"), "utf8");

describe("Mensa-Parser", () => {
  const days = parseMensaHtml(html);

  it("liest Tage mit Datum aus der Navigation", () => {
    expect(days.map((d) => d.date)).toEqual(["2026-12-14", "2026-12-15"]);
  });

  it("liest Linien mit Zusatzinfo", () => {
    const names = days[0].lines.map((l) => l.name);
    expect(names).toContain("Linie 1");
    expect(names).toContain("Schnitzelbar");
    expect(names).toContain("[kœri]werk");
    const pizza = days[0].lines.find((l) => l.name === "[pizza]werk")!;
    expect(pizza.info).toBe("Pizza · 11-14 Uhr");
    expect(days[0].lines[0].info).toBe("Gut & Günstig");
  });

  it("liest Gerichte, Preise, Zusatzstoffe und Kennzeichen", () => {
    const l4 = days[0].lines.find((l) => l.name === "Linie 4")!;
    const g = l4.meals[0];
    expect(g.title).toBe("Hausgemachte Gnocchi");
    expect(g.extra).toBe("in Tomaten-Champignonsauce");
    expect(g.prices.student).toBe(3.85);
    expect(g.prices.guest).toBe(8.45);
    expect(g.additives).toEqual(["Se", "Sf", "We"]);
    expect(g.tags).toEqual(["vegan"]);
    const l1 = days[0].lines[0];
    expect(l1.meals[0].tags).toContain("schwein");
    expect(l1.meals[2].prices.student).toBeNull();
  });

  it("erkennt geschlossene Linien und Fisch", () => {
    const l6 = days[1].lines.find((l) => l.name === "Linie 6")!;
    expect(l6.closed).toBe(true);
    expect(l6.meals).toHaveLength(0);
    const l3 = days[1].lines.find((l) => l.name === "Linie 3")!;
    expect(l3.meals[0].tags).toContain("fisch");
  });

  it("empfiehlt Lieblingsessen und blendet Linie 1 und 2 aus", () => {
    const scored = scoreDay(days[0], DEFAULT_MENSA_PREFS);
    expect(scored[0].favorite).toBe(true);
    expect(scored.every((s) => !s.line.startsWith("Linie 1") && !s.line.startsWith("Linie 2"))).toBe(true);
    const favTitles = scored.filter((s) => s.favorite).map((s) => s.title);
    expect(favTitles.some((t) => t.includes("Gnocchi"))).toBe(true);
    expect(favTitles.some((t) => t.includes("Pizza"))).toBe(true);
    expect(favTitles.some((t) => t.includes("Kalbsbratwurst"))).toBe(true); // kœriwerk zählt als Curry
    expect(favTitles.some((t) => t.toLowerCase().includes("schnitzel"))).toBe(true);
    // Beilagen tauchen nicht auf
    expect(scored.some((s) => s.title === "Paprikagemüse" || s.title === "Blattsalat")).toBe(false);
    // Curry-Tempeh steht auf Linie 2 und ist damit ausgeblendet
    expect(scored.some((s) => s.title.includes("Tempeh"))).toBe(false);
  });

  it("filtert ausgeblendete Linien aus der Tagesansicht", () => {
    const f = filterDay(days[0], DEFAULT_MENSA_PREFS);
    expect(f.lines.some((l) => l.name === "Linie 1")).toBe(false);
    expect(f.lines.some((l) => l.name === "Linie 3")).toBe(true);
  });
});

describe("Mensa-Tipps über die Woche", async () => {
  const { recommendDays, DEFAULT_MENSA_PREFS } = await import("../src/services/mensa.js");
  const meal = (title: string, price = 3.9) => ({ title, additives: [], prices: { student: price, guest: null, staff: null, pupil: null }, tags: [] });
  const day = (date: string, lines: [string, string[]][]) => ({ date, lines: lines.map(([name, meals]) => ({ name, meals: meals.map((t) => meal(t)) })) });
  // Mo 11.01. bis Mi 13.01.2027
  const week = [
    day("2027-01-11", [["Linie 3", ["Pizza Margherita"]], ["Linie 4", ["Hähnchen mit Reis"]]]),
    day("2027-01-12", [["Linie 3", ["Schnitzel mit Pommes"]], ["Linie 4", ["Linsen-Eintopf"]]]),
    day("2027-01-13", [["Linie 6", ["Salami-Pizza"]], ["Linie 4", ["Spaghetti Bolognese"]]]),
  ];

  it("hebt das Lieblingsessen für den besten Tag der Woche auf", () => {
    const prefs = { ...DEFAULT_MENSA_PREFS, hiddenLines: [] };
    // Mittwochs-Pizza bewerten wir besser, damit sie der beste Pizzatag ist
    const w = structuredClone(week);
    w[2].lines[0].meals[0].prices.student = 4.5;
    w[0].lines[0].meals[0].prices.student = 6.5; // Montag: Pizza außerhalb des Lieblings-Preisbereichs
    const r = recommendDays(w, prefs);
    expect(r.get("2027-01-11")?.recommendation?.title).toBe("Hähnchen mit Reis");
    expect(r.get("2027-01-11")?.note).toBe("Pizza heb dir für Mittwoch auf: Salami-Pizza (Linie 6).");
    expect(r.get("2027-01-13")?.recommendation?.title).toBe("Salami-Pizza");
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Schnitzel mit Pommes");
  });

  it("schlägt nicht zwei Tage hintereinander dieselbe Art vor", () => {
    const prefs = { ...DEFAULT_MENSA_PREFS, favorites: [], hiddenLines: [] };
    const w = [
      day("2027-01-11", [["Linie 3", ["Spaghetti Carbonara"]], ["Linie 4", ["Gemüsereis"]]]),
      day("2027-01-12", [["Linie 3", ["Penne Arrabiata"]], ["Linie 4", ["Fischfilet"]]]),
    ];
    const r = recommendDays(w, prefs);
    expect(r.get("2027-01-11")?.recommendation?.title).toBe("Spaghetti Carbonara");
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Fischfilet");
  });
});

describe("Genauere Lieblingsessen", async () => {
  const { recommendDays, DEFAULT_MENSA_PREFS } = await import("../src/services/mensa.js");
  const meal = (title: string) => ({ title, additives: [], prices: { student: 4.2, guest: null, staff: null, pupil: null }, tags: [] });
  it("schlägt die Salami-Pizza am Mittwoch vor und am Montag etwas anderes", () => {
    const prefs = { ...DEFAULT_MENSA_PREFS, favorites: [...DEFAULT_MENSA_PREFS.favorites, "Salami Pizza"], hiddenLines: [] };
    const r = recommendDays(
      [
        { date: "2027-01-11", lines: [{ name: "Linie 3", meals: [meal("Pizza Margherita")] }, { name: "Linie 4", meals: [meal("Putengeschnetzeltes")] }] },
        { date: "2027-01-13", lines: [{ name: "Linie 6", meals: [meal("Salami-Pizza")] }] },
      ],
      prefs,
    );
    expect(r.get("2027-01-11")?.recommendation?.title).toBe("Putengeschnetzeltes");
    expect(r.get("2027-01-13")?.recommendation?.title).toBe("Salami-Pizza");
  });
});

describe("Kein Nachtisch als Tipp", async () => {
  const { recommendDays, scoreDay, DEFAULT_MENSA_PREFS } = await import("../src/services/mensa.js");
  const m = (title: string, price: number) => ({ title, additives: [], prices: { student: price, guest: null, staff: null, pupil: null }, tags: [] });
  const dates = ["2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"];
  const mains = ["Hähnchenbrust mit Reis", "Rinderhacksteak mit Kartoffeln", "Seelachsfilet mit Kartoffelsalat", "Chili con Carne", "Putengeschnetzeltes mit Spätzle"];
  const week = dates.map((date, i) => ({
    date,
    lines: [
      { name: "Linie 1", meals: [m("Gemüsepfanne", 3.6)] },
      { name: "Linie 3", meals: [m(mains[i], 4.2), m("Schokopudding", 1.2)] },
      { name: "[kœri]werk", info: "11-14 Uhr", meals: [m("Reine Kalbsbratwurst mit [Koeri]soße", 2.6), m("[Koeri]frites", 1.5)] },
      { name: "[pizza]werk", info: "Pizza · 11-14 Uhr", meals: [m(i === 2 ? "Pizza Salami - mit Mozzarella" : "Pizza Margherita", 5.15), m("Tiramisu", 2.4), m("Schokoladenküchlein mit Vanillesoße", 2.9)] },
      { name: "Dessert", meals: [m("Apfelküchle mit Zimtzucker", 3.2)] },
    ],
  }));
  const prefs = { ...DEFAULT_MENSA_PREFS, favorites: [...DEFAULT_MENSA_PREFS.favorites, "Salami-Pizza"] };

  it("zählt Nachtisch, Beilagen und Dessert-Linien nicht als Hauptgericht", () => {
    const titles = scoreDay(week[0], prefs).map((s) => s.title);
    expect(titles).toContain("Pizza Margherita");
    expect(titles).toContain("Reine Kalbsbratwurst mit [Koeri]soße");
    for (const t of ["Tiramisu", "Schokopudding", "[Koeri]frites", "Schokoladenküchlein mit Vanillesoße", "Apfelküchle mit Zimtzucker"]) expect(titles).not.toContain(t);
  });

  it("schlägt keinen Nachtisch vor, die Salami-Pizza am Mittwoch und sonst abwechselnd", () => {
    const r = recommendDays(week, prefs);
    const tips = dates.map((d) => r.get(d)?.recommendation?.title ?? "");
    expect(tips.every((t) => t && !/tiramisu|pudding|küchle|frites/i.test(t))).toBe(true);
    expect(tips[2]).toBe("Pizza Salami - mit Mozzarella");
    for (let i = 1; i < tips.length; i++) expect(tips[i]).not.toBe(tips[i - 1]);
    expect(new Set(tips).size).toBeGreaterThanOrEqual(3);
  });
});

describe("Nur an Uni-Tagen", async () => {
  const { recommendDays, DEFAULT_MENSA_PREFS, isUniDay } = await import("../src/services/mensa.js");
  const { lectureWeekdays } = await import("../src/services/lectures.js");
  const m = (title: string) => ({ title, additives: [], prices: { student: 4.2, guest: null, staff: null, pupil: null }, tags: [] });
  const week = [
    { date: "2027-01-11", lines: [{ name: "Linie 3", meals: [m("Pizza Margherita"), m("Putengeschnetzeltes")] }] },
    { date: "2027-01-12", lines: [{ name: "Linie 3", meals: [m("Schnitzel mit Pommes")] }] },
    { date: "2027-01-13", lines: [{ name: "Linie 6", meals: [m("Salami-Pizza")] }] },
  ];

  it("gibt nur an Uni-Tagen Tipps und hebt nichts für Tage ohne Uni auf", () => {
    const prefs = { ...DEFAULT_MENSA_PREFS, favorites: [...DEFAULT_MENSA_PREFS.favorites, "Salami-Pizza"], hiddenLines: [], uniDays: [1, 2] };
    const r = recommendDays(week, prefs);
    expect(r.has("2027-01-13")).toBe(false);
    // Mittwoch ist er nicht da, also gibt es die Pizza schon am Montag
    expect(r.get("2027-01-11")?.recommendation?.title).toBe("Pizza Margherita");
    expect(r.get("2027-01-11")?.note).toBeUndefined();
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Schnitzel mit Pommes");
    expect(isUniDay("2027-01-13", prefs)).toBe(false);
    expect(isUniDay("2027-01-13", DEFAULT_MENSA_PREFS)).toBe(true);
  });

  it("schlägt die Uni-Tage aus dem Uni-Kalender vor", () => {
    const ev = (start: string, calendarName = "KIT", allDay = false) => ({ calendarId: calendarName, calendarName, start, allDay });
    const days = lectureWeekdays({ calendars: null, free: [{ from: "2026-12-22", to: "2027-01-10" }] }, [
      ev("2026-12-14T09:45:00+01:00"),
      ev("2026-12-16T14:00:00+01:00", "KIT-Tuts"),
      ev("2026-12-17T11:30:00+01:00", "Privat"),
      ev("2026-12-18T00:00:00+01:00", "KIT", true),
      ev("2026-12-22T09:45:00+01:00"),
    ]);
    expect(days).toEqual([1, 3]);
  });
});

describe("Linienname für Texte", () => {
  it("lässt Uhrzeiten und Klammern weg", () => {
    expect(lineLabel({ name: "Cafeteria", info: "Heiße Theke" })).toBe("Cafeteria Heiße Theke");
    expect(lineLabel({ name: "[pizza]werk", info: "Pizza · 11-14 Uhr" })).toBe("[pizza]werk Pizza");
    expect(lineLabel({ name: "[kœri]werk", info: "11-14 Uhr" })).toBe("[kœri]werk");
    expect(lineLabel({ name: "Cafeteria", info: "ab 14:30 Uhr" })).toBe("Cafeteria");
    expect(lineLabel({ name: "Linie 4" })).toBe("Linie 4");
  });
  it("zählt auf wie ein Mensch", () => {
    expect(andList(["8:00–9:30"])).toBe("8:00–9:30");
    expect(andList(["a", "b"])).toBe("a und b");
    expect(andList(["a", "b", "c"])).toBe("a, b und c");
  });
});
