import { describe, expect, it } from "vitest";
import { DEFAULT_MENSA_PREFS, eatenMeals, logMeal, recommendDays, removeMeal, shortTitle } from "../src/services/mensa.js";
import { Db } from "../src/db.js";

const meal = (title: string, price: number) => ({ title, additives: [], prices: { student: price, guest: null, staff: null, pupil: null }, tags: [] });
const prefs = { ...DEFAULT_MENSA_PREFS, favorites: [], hiddenLines: [] };
const tue = { date: "2027-01-12", lines: [{ name: "Linie 3", meals: [meal("Spaghetti Carbonara", 3.9)] }, { name: "Linie 4", meals: [meal("Fischfilet mit Gemüse", 4.2)] }] };

describe("Tipps passen sich an, was du gegessen hast", () => {
  it("ohne Eintrag gewinnt das günstigere Gericht", () => {
    expect(recommendDays([tue], prefs).get("2027-01-12")?.recommendation?.title).toBe("Spaghetti Carbonara");
  });

  it("schlägt nicht vor, was du gestern gegessen hast", () => {
    const r = recommendDays([tue], prefs, [{ date: "2027-01-11", title: "Penne Arrabiata" }]);
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Fischfilet mit Gemüse");
  });

  it("vorgestern zählt weniger als gestern", () => {
    const r = recommendDays([tue], prefs, [{ date: "2027-01-10", title: "Penne Arrabiata" }]);
    // -3 für Pasta ist größer als der Preisvorteil (gleiche Wertung +1), also kippt es auch hier
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Fischfilet mit Gemüse");
    const weit = recommendDays([tue], prefs, [{ date: "2027-01-05", title: "Penne Arrabiata" }]);
    expect(weit.get("2027-01-12")?.recommendation?.title).toBe("Spaghetti Carbonara");
  });

  it("bevorzugt etwas, das du in den letzten Wochen oft gegessen hast", () => {
    const oft = ["2026-12-20", "2026-12-22", "2026-12-28", "2027-01-04"].map((date) => ({ date, title: "Lachsfilet" }));
    const r = recommendDays([tue], prefs, oft);
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Fischfilet mit Gemüse");
  });

  it("zählt freie Einträge ohne Speiseplan-Gericht auch", () => {
    const r = recommendDays([tue], prefs, [{ date: "2027-01-11", title: "Pasta vom Italiener" }]);
    expect(r.get("2027-01-12")?.recommendation?.title).toBe("Fischfilet mit Gemüse");
  });
});

describe("Gegessenes eintragen", () => {
  it("speichert, vermeidet Doppeltes am selben Tag und löscht wieder", () => {
    const db = new Db(":memory:");
    const a = logMeal(db, { date: "2027-01-11", title: "  Spaghetti Carbonara ", line: "Linie 3" });
    const again = logMeal(db, { date: "2027-01-11", title: "Spaghetti Carbonara" });
    expect(again.id).toBe(a.id);
    logMeal(db, { date: "2026-10-01", title: "alt" });
    expect(eatenMeals(db, "2027-01-12", 60).map((e) => e.title)).toEqual(["Spaghetti Carbonara"]);
    expect(removeMeal(db, a.id!)).toBe(true);
    expect(removeMeal(db, a.id!)).toBe(false);
    expect(eatenMeals(db, "2027-01-12", 60)).toEqual([]);
  });
});

describe("Kurze Gerichtsnamen", () => {
  it("lässt kurze Namen in Ruhe", () => {
    expect(shortTitle("Salami-Pizza")).toBe("Salami-Pizza");
  });
  it("lässt Klammern und Beilagen weg, wenn der Name zu lang ist", () => {
    expect(shortTitle("Hausgemachte Gnocchi mit Tomaten-Champignonsauce und frischem Parmesan")).toBe("Hausgemachte Gnocchi");
    expect(shortTitle("Currywurst (Schwein) mit Pommes frites und Salat")).toBe("Currywurst");
  });
  it("kürzt sonst an einer Wortgrenze mit Auslassungspunkten", () => {
    const t = shortTitle("Gebackener Blumenkohl Gemüsepfanne Reis Kräuterdip Röstzwiebeln Extra");
    expect(t.endsWith("…")).toBe(true);
    expect(t.length).toBeLessThanOrEqual(38);
  });
});
