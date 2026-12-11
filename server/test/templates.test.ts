import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, parseTopicLines, seedIfEmpty } from "../src/services/subjects.js";
import { parseCardLines, addCards } from "../src/services/cards.js";
import { sameTopic, templateFor, templateView, TEMPLATES } from "../src/services/templates.js";

describe("Vorlagen pro Fach", () => {
  it("gibt es für alle Klausurfächer, PSE hat keine", () => {
    for (const code of ["TGI", "WT", "OS", "RO", "TI", "DT"]) expect(templateFor(code)).toBeDefined();
    expect(templateFor("PSE")).toBeUndefined();
  });

  it("lässt sich verlustfrei als Text übernehmen", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    for (const s of listSubjects(db)) {
      const v = templateView(db, s.id);
      const t = templateFor(s.code);
      if (!t) {
        expect(v).toBeNull();
        continue;
      }
      const topics = parseTopicLines(v!.topicsText);
      expect(topics).toEqual(t.topics.map(([title, minutes]) => ({ title, minutes })));
      const cards = parseCardLines(v!.cardsText);
      expect(cards).toEqual(t.cards.map(([front, back]) => ({ front, back })));
    }
  });

  it("hat keine doppelten oder leeren Einträge und vernünftige Aufwände", () => {
    for (const t of TEMPLATES) {
      const titles = t.topics.map(([x]) => x);
      expect(new Set(titles).size).toBe(titles.length);
      for (const [, m] of t.topics) expect(m).toBeGreaterThanOrEqual(30);
      const fronts = t.cards.map(([f]) => f.toLowerCase());
      expect(new Set(fronts).size).toBe(fronts.length);
      for (const [f, b] of t.cards) {
        expect(f.length).toBeGreaterThan(3);
        expect(b.length).toBeGreaterThan(10);
      }
      const hours = t.topics.reduce((a, [, m]) => a + m, 0) / 60;
      // DT ist nur die eine Hälfte der TI-Klausur
      expect(hours).toBeGreaterThan(t.codes.includes("DT") ? 10 : 15);
      expect(hours).toBeLessThan(40);
    }
  });

  it("lässt schon vorhandene Themen und Karten weg", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const os = listSubjects(db).find((s) => s.code === "OS")!;
    addTopics(db, os.id, [
      { title: "03_Prozess-Scheduling", minutes: 90 },
      { title: "Threads", minutes: 90 },
    ]);
    addCards(db, os.id, [{ front: "Was ist ein Prozess?", back: "x" }]);
    const v = templateView(db, os.id)!;
    expect(v.topics.filter((x) => x.exists).map((x) => x.title)).toEqual(["Prozess-Scheduling", "Threads"]);
    expect(v.topicsText).not.toContain("Prozess-Scheduling");
    expect(v.topicsText).toContain("Prozesse | 90");
    expect(v.cards.filter((x) => x.exists).length).toBe(1);
    expect(v.cardsText).not.toContain("Was ist ein Prozess?");
  });

  it("erkennt ähnliche Titel, aber nicht zu großzügig", () => {
    expect(sameTopic("05_Segmentierung", "Segmentierung")).toBe(true);
    expect(sameTopic("Kapitel_03_Wahrscheinlichkeitsraeume", "Wahrscheinlichkeitsräume und Axiome von Kolmogorov")).toBe(true);
    expect(sameTopic("Kapitel_02_Merkmalraeume_und_Ereignisse", "Merkmalräume und Ereignisse")).toBe(true);
    expect(sameTopic("Prozesse", "Prozess-Scheduling")).toBe(false);
    expect(sameTopic("Deadlocks", "Deadlocks")).toBe(true);
    // gleiche wichtige Wörter in anderer Formulierung
    expect(sameTopic("Erwartungswert und Varianz", "Erwartungswert, Varianz und Kovarianz")).toBe(true);
    expect(sameTopic("Bedingte Wahrscheinlichkeit und Bayes", "Bedingte Wahrscheinlichkeit, totale Wahrscheinlichkeit, Bayes")).toBe(true);
    expect(sameTopic("Gesetz der großen Zahlen", "Gesetz großer Zahlen und Zentraler Grenzwertsatz")).toBe(true);
    // nur ein gemeinsames Wort reicht nicht
    expect(sameTopic("Kontextfreie Grammatiken", "Kontextfreie Sprachen und Pumping-Lemma")).toBe(false);
    expect(sameTopic("Synchronisation, Semaphore", "Synchronisation: kritische Abschnitte und Locks")).toBe(false);
    expect(sameTopic("Threads", "Prozesse und Threads")).toBe(false);
    expect(sameTopic("Pumping-Lemma für reguläre Sprachen", "Pumping-Lemma für kontextfreie Sprachen, Abschlusseigenschaften")).toBe(false);
  });
});
