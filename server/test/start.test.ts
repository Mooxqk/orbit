import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { buildSummary } from "../src/services/briefing.js";
import { applyStartTemplates, startState } from "../src/services/start.js";
import { addTopics, listSubjects, listTopics, seedIfEmpty } from "../src/services/subjects.js";
import { netErrorText } from "../src/lib/http.js";

const now = new Date("2026-12-12T09:00:00+01:00");
const fresh = () => {
  const db = new Db(":memory:");
  seedIfEmpty(db);
  return db;
};

describe("Erste Schritte", () => {
  it("zeigt nach der Einrichtung die Klausurfächer in Klausur-Reihenfolge mit ihren Vorlagen", () => {
    const db = fresh();
    const s = startState(db, now);
    expect(s.done).toBe(false);
    expect(s.planApplied).toBe(false);
    expect(s.subjects.map((x) => x.code)).toEqual(["WT", "TGI", "OS", "RO"]);
    for (const x of s.subjects) {
      expect(x.topics).toBe(0);
      expect(x.templateTopics).toBeGreaterThan(4);
      expect(x.templateMinutes).toBeGreaterThan(600);
    }
    expect(s.rules).toBe("8–21 Uhr (samstags ab 10), bis 3 Blöcke à 90 min, sonntags frei");
    db.close();
  });

  it("übernimmt alle Vorlagen auf einmal, aber nur für Fächer ohne eigene Themen", () => {
    const db = fresh();
    const os = listSubjects(db).find((s) => s.code === "OS")!;
    addTopics(db, os.id, [{ title: "Mein eigenes OS-Thema", minutes: 60 }]);
    const r = applyStartTemplates(db, {}, now);
    expect(r.added.map((a) => a.code)).toEqual(["WT", "TGI", "RO"]);
    expect(listTopics(db, os.id)).toHaveLength(1);
    // zweimal tippen (oder Warteschlange schickt doppelt): nichts kommt doppelt
    expect(applyStartTemplates(db, {}, now).added).toEqual([]);
    const s = startState(db, now);
    expect(s.subjects.every((x) => x.topics > 0)).toBe(true);
    expect(s.done).toBe(false);
    db.setSetting("planner.lastApplied", { at: now.toISOString(), blocks: 10 });
    expect(startState(db, now).done).toBe(true);
    db.close();
  });

  it("legt auf Wunsch das Karteikarten-Startpaket mit an", () => {
    const db = fresh();
    const r = applyStartTemplates(db, { cards: true }, now);
    expect(r.added.every((a) => a.cards > 10)).toBe(true);
    const n = (db.get<{ c: number }>("SELECT COUNT(*) AS c FROM cards")!).c;
    expect(n).toBe(r.added.reduce((a, x) => a + x.cards, 0));
    db.close();
  });

  it("sagt im Briefing „Noch kein Lernplan“ statt „Freier Tag“", () => {
    const base = { events: [], blocks: [], tasks: [], weather: null, cards: undefined, exams: [], kind: "morning", time: { todayMinutes: 0, yesterdayMinutes: 0, streak: 0, bySubjectToday: [] } } as never as Parameters<typeof buildSummary>[0];
    expect(buildSummary({ ...base, noPlan: true })).toBe("Noch kein Lernplan.");
    expect(buildSummary(base)).toBe("Freier Tag.");
  });
});

describe("Netzfehler auf Deutsch", () => {
  it("übersetzt die typischen Fehler von fetch", () => {
    expect(netErrorText(new TypeError("fetch failed"))).toBe("keine Verbindung");
    expect(netErrorText(Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }))).toMatch(/Internet/);
    expect(netErrorText(new DOMException("The operation was aborted due to timeout", "TimeoutError"))).toBe("antwortet nicht rechtzeitig");
    expect(netErrorText(new Error("Mensa: HTTP 503"))).toBe("Störung beim Anbieter, Fehler 503");
    expect(netErrorText(new Error("Wetter: HTTP 404"))).toBe("Fehler 404");
    expect(netErrorText(new Error("Speiseplan hat ein neues Format"))).toBe("Speiseplan hat ein neues Format");
  });
});
