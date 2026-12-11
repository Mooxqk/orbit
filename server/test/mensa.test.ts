import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_MENSA_PREFS, parseMensaHtml, scoreDay, filterDay } from "../src/services/mensa.js";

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
