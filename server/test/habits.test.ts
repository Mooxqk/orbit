import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addHabit, listHabits, setHabitDone } from "../src/services/habits.js";
import { addCountdown, countdownSpecials, listCountdowns } from "../src/services/countdowns.js";

const at = (d: string, h = 12) => new Date(`${d}T${String(h).padStart(2, "0")}:00:00+01:00`);

describe("Gewohnheiten", () => {
  it("zählt Tage am Stück und Wochen mit Ziel", () => {
    const db = new Db(":memory:");
    const water = addHabit(db, { title: "2 l Wasser", emoji: "💧", perWeek: 7 });
    const tt = addHabit(db, { title: "Tischtennis", emoji: "🏓", perWeek: 2 });
    for (const d of ["2027-01-08", "2027-01-09", "2027-01-10"]) setHabitDone(db, water.id, d, true, at("2027-01-11"));
    // Vorwoche zweimal, Woche davor zweimal, diese Woche einmal
    for (const d of ["2026-12-29", "2026-12-31", "2027-01-05", "2027-01-07", "2027-01-11"]) setHabitDone(db, tt.id, d, true, at("2027-01-11"));
    const [w, t] = listHabits(db, at("2027-01-11"));
    expect(w).toMatchObject({ doneToday: false, streak: 3, unit: "Tage" });
    expect(t).toMatchObject({ doneToday: true, weekCount: 1, streak: 2, unit: "Wochen" });
    expect(setHabitDone(db, water.id, "2027-01-11", true, at("2027-01-11"))).toMatchObject({ streak: 4, doneToday: true });
    expect(w.last7).toEqual([false, false, false, true, true, true, false]);
  });
});

describe("Countdowns", () => {
  it("zählt runter und meldet sich an runden Tagen im Briefing", () => {
    const db = new Db(":memory:");
    addCountdown(db, { title: "Mallorca", date: "2027-01-18", emoji: "🌴" });
    addCountdown(db, { title: "Vorbei", date: "2027-01-01" });
    expect(listCountdowns(db, at("2027-01-11")).map((c) => [c.title, c.daysLeft])).toEqual([["Mallorca", 7]]);
    expect(countdownSpecials(db, at("2027-01-11")).map((s) => s.text)).toEqual(["🌴 Noch 7 Tage bis Mallorca."]);
    expect(countdownSpecials(db, at("2027-01-12"))).toEqual([]);
    expect(countdownSpecials(db, at("2027-01-18"))[0]).toMatchObject({ text: "🌴 Heute ist es so weit: Mallorca!", tone: "party" });
  });
});

describe("Gewohnheiten bearbeiten", () => {
  it("ändert Name, Emoji und Häufigkeit, die Serie bleibt", async () => {
    const { updateHabit } = await import("../src/services/habits.js");
    const db = new Db(":memory:");
    const h = addHabit(db, { title: "Sport", perWeek: 3 });
    setHabitDone(db, h.id, "2027-01-11", true, at("2027-01-11"));
    expect(updateHabit(db, h.id, { title: " Laufen ", emoji: "🏃", perWeek: 9 })).toMatchObject({ title: "Laufen", emoji: "🏃", perWeek: 7 });
    expect(listHabits(db, at("2027-01-11"))[0]).toMatchObject({ title: "Laufen", doneToday: true, streak: 1, unit: "Tage" });
    expect(updateHabit(db, "gibtsnicht", { title: "x" })).toBeNull();
  });
});
