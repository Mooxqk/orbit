import { describe, expect, it } from "vitest";
import { parseQuickAdd } from "../src/lib/quickadd.js";

const codes = ["TGI", "WT", "OS", "PSE", "RO"];
const now = new Date(2026, 11, 10, 22, 0); // Do 10.12.2026, 22:00

describe("Schnelleingabe", () => {
  it("erkennt Fach, Wochentag und Uhrzeit", () => {
    const r = parseQuickAdd("Übungsblatt 5 TGI bis Fr 12 Uhr", codes, now);
    expect(r.subjectCode).toBe("TGI");
    expect(r.title).toBe("Übungsblatt 5 TGI");
    expect(r.due?.getDate()).toBe(11);
    expect(r.due?.getHours()).toBe(12);
    expect(r.allDay).toBe(false);
  });

  it("morgen und übermorgen", () => {
    expect(parseQuickAdd("Anmeldung Klausur morgen", codes, now).due?.getDate()).toBe(11);
    expect(parseQuickAdd("Bücher zurückgeben übermorgen", codes, now).due?.getDate()).toBe(12);
  });

  it("Datum mit Punkt, Jahr wird ergänzt", () => {
    const r = parseQuickAdd("Abgabe PSE Entwurf bis 15.1.", codes, now);
    expect(r.due?.getFullYear()).toBe(2027);
    expect(r.due?.getMonth()).toBe(0);
    expect(r.subjectCode).toBe("PSE");
    expect(r.allDay).toBe(true);
  });

  it("Wiederholung jeden Montag", () => {
    const r = parseQuickAdd("Übungsblatt WT jeden Montag 10:00", codes, now);
    expect(r.recurrence).toBe("weekly");
    expect(r.due?.getDay()).toBe(1);
    expect(r.due?.getHours()).toBe(10);
    expect(r.title).toBe("Übungsblatt WT");
  });

  it("gleicher Wochentag heißt nächste Woche", () => {
    const r = parseQuickAdd("Treffen PSE-Team Do", codes, now);
    expect(r.due?.getDate()).toBe(17);
  });

  it("Text ohne Datum bleibt unverändert", () => {
    const r = parseQuickAdd("Skript ausdrucken", codes, now);
    expect(r.due).toBeUndefined();
    expect(r.title).toBe("Skript ausdrucken");
  });

  it("OS in Wörtern wird nicht als Fach erkannt", () => {
    expect(parseQuickAdd("Kosten prüfen", codes, now).subjectCode).toBeUndefined();
  });

  describe("Alltagssätze", () => {
    const tue = new Date(2027, 0, 12, 10, 0); // Di 12.01.2027, 10:00
    const p = (x: string) => parseQuickAdd(x, [...codes, { code: "OS", name: "Betriebssysteme" }], tue);
    const at = (r: ReturnType<typeof p>) => r.due && `${r.due.getDate()}.${r.due.getMonth() + 1}. ${r.allDay ? "ganztags" : `${r.due.getHours()}:${String(r.due.getMinutes()).padStart(2, "0")}`}`;

    it("Kürzel mit Bindestrich und ausgeschriebene Fachnamen", () => {
      expect(p("PSE-Meeting jeden Montag 14:00")).toMatchObject({ title: "PSE-Meeting", subjectCode: "PSE", recurrence: "weekly" });
      expect(p("Betriebssysteme Blatt 6 Freitag").subjectCode).toBe("OS");
      expect(p("Kosten prüfen").subjectCode).toBeUndefined();
    });

    it("Uhrzeiten mit Punkt, Bereich, „um 9“ und Tageszeiten", () => {
      expect(at(p("Tutorium Do 14.30 Uhr"))).toBe("14.1. 14:30");
      expect(at(p("Sprechstunde Do 14-16 Uhr"))).toBe("14.1. 14:00");
      expect(p("Zahnarzt am 20.1. um 9")).toMatchObject({ title: "Zahnarzt" });
      expect(at(p("Zahnarzt am 20.1. um 9"))).toBe("20.1. 9:00");
      expect(p("Mails checken heute Abend")).toMatchObject({ title: "Mails checken" });
      expect(at(p("Mails checken heute Abend"))).toBe("12.1. 19:00");
      expect(at(p("morgen früh Bib Platz holen"))).toBe("13.1. 8:00");
      // „TGI Blatt 8 bis 10 Uhr“: 8 ist das Blatt, kein Zeitraum
      expect(p("TGI Blatt 8 bis 10 Uhr")).toMatchObject({ title: "TGI Blatt 8", allDay: false });
    });

    it("bis 3.2, nächste Woche, am Wochenende, Ende Januar", () => {
      expect(at(p("Buch zurückgeben bis 3.2"))).toBe("3.2. ganztags");
      expect(p("Aufgabe 3.2 nochmal rechnen").due).toBeUndefined();
      expect(at(p("Blatt 8 nächste Woche"))).toBe("18.1. ganztags");
      expect(at(p("Wäsche am Wochenende"))).toBe("16.1. ganztags");
      expect(p("Rückmeldung zahlen bis Ende Januar")).toMatchObject({ title: "Rückmeldung zahlen" });
      expect(at(p("Rückmeldung zahlen bis Ende Januar"))).toBe("31.1. ganztags");
      expect(at(p("Klausur Anfang März anmelden"))).toBe("1.3. ganztags");
    });

    it("Wörter mit Umlaut sind keine Wochentage", () => {
      for (const x of ["Döner holen", "Frühstück mit Anna", "Möbel aufbauen", "Bib früh öffnen", "Abendessen kochen"]) {
        expect(p(x)).toMatchObject({ title: x, due: undefined });
      }
    });
  });
});
