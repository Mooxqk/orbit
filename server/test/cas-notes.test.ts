import { describe, expect, it } from "vitest";
import { parseTranscript } from "../src/services/cas-notes.js";

// Alle Beispiele sind erfunden. Wie der echte Notenspiegel aussieht, ist nicht bestätigt; die Tests prüfen,
// dass der Parser mit mehreren plausiblen Layouts umgeht und Unsicheres kennzeichnet statt zu raten.

describe("Notenspiegel einlesen", () => {
  it("Tabelle mit Kopfzeile (aus der Seite kopiert, Tabulatoren)", () => {
    const text = [
      "Notenspiegel",
      "Studiengang: Beispiel-Studiengang B.Sc.",
      "Kennung\tBezeichnung\tSemester\tLP\tNote\tStatus",
      "M-BSP-100001\tAnalysis für Beispiel I\tWS 24/25\t8\t2,3\tbestanden",
      "M-BSP-100002\tProgrammieren Grundlagen\tWS 24/25\t6\t1,7\tbestanden",
      "M-BSP-100003\tSeminar ohne Note\tSS 25\t3\t\tbestanden",
      "M-BSP-100004\tStatistik\tSS 25\t5\t5,0\tnicht bestanden",
      "M-BSP-100005\tVorlesung läuft noch\tWS 25/26\t4\t\tangemeldet",
      "Durchschnittsnote: 2,0",
      "Seite 1 von 1",
    ].join("\n");
    const r = parseTranscript(text);
    expect(r.headerFound).toBe(true);
    expect(r.rows).toHaveLength(5);
    const [a, b, c, d, e] = r.rows;
    expect(a).toMatchObject({ code: "M-BSP-100001", title: "Analysis für Beispiel I", semester: "WS 24/25", ects: 8, grade: 2.3, status: "passed", sure: true, level: "modul" });
    expect(b.grade).toBe(1.7);
    expect(c).toMatchObject({ grade: null, status: "passed", ects: 3, sure: true });
    expect(d).toMatchObject({ grade: 5, status: "failed" });
    expect(e).toMatchObject({ grade: null, status: "planned", ects: 4 });
    expect(r.ignored).toBeGreaterThanOrEqual(3); // Überschrift, Studiengang, Durchschnitt, Seite
  });

  it("Zeilen als Fließtext mit Einheit „LP“", () => {
    const r = parseTranscript(
      [
        "T-BSP-101265 Algorithmen und Datenstrukturen 6 LP Note 2,7 bestanden WS 23/24",
        "T-BSP-101266 Lineare Algebra II 9 LP 1,3 SS 24",
      ].join("\n"),
    );
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ code: "T-BSP-101265", title: "Algorithmen und Datenstrukturen Note", ects: 6, grade: 2.7, status: "passed", semester: "WS 23/24", level: "teilleistung" });
    expect(r.rows[1]).toMatchObject({ title: "Lineare Algebra II", ects: 9, grade: 1.3, status: "passed", semester: "SS 24", sure: true });
  });

  it("CSV mit Semikolon und Kopfzeile", () => {
    const r = parseTranscript(["Modul;LP;Note;Semester", "Theoretische Grundlagen;6;3,0;WS 24/25", "Rechnernetze;4;(2,0);SS 25"].join("\n"));
    expect(r.headerFound).toBe(true);
    expect(r.rows).toHaveLength(2);
    expect(r.rows[0]).toMatchObject({ title: "Theoretische Grundlagen", ects: 6, grade: 3, semester: "WS 24/25", status: "passed", sure: true });
    // Note in Klammern: vorläufig, noch kein Ergebnis
    expect(r.rows[1]).toMatchObject({ title: "Rechnernetze", grade: null, preliminary: true, status: "planned" });
  });

  it("Note in Klammern ist vorläufig und zählt nicht", () => {
    const r = parseTranscript(["Kennung\tBezeichnung\tLP\tNote\tStatus", "M-BSP-100007\tRechnernetze\t4\t(2,0)\t"].join("\n"));
    expect(r.rows[0]).toMatchObject({ grade: null, preliminary: true, status: "planned", ects: 4 });
    expect(r.rows[0].note).toMatch(/vorläufig/);
  });

  it("kennzeichnet Unsicheres, statt zu raten", () => {
    const r = parseTranscript("Analysis 1  8  2,3");
    expect(r.rows).toHaveLength(1);
    // „1“ und „8“ sind beide freie Zahlen: die letzte gilt als LP, die Zeile ist aber unsicher
    expect(r.rows[0]).toMatchObject({ title: "Analysis 1", ects: 8, grade: 2.3 });
    expect(r.rows[0].sure).toBe(false);
  });

  it("Zeile ohne LP und Note bleibt ungenutzt", () => {
    const r = parseTranscript("Hinweis: Dieser Auszug ist nicht rechtsverbindlich\nGedruckt am 12.01.2027");
    expect(r.rows).toHaveLength(0);
    expect(r.ignored).toBe(2);
  });

  it("zählt doppelte Zeilen (Seitenumbruch) nur einmal", () => {
    const row = "M-BSP-100001\tAnalysis\tWS 24/25\t8\t2,3\tbestanden";
    const r = parseTranscript(["Kennung\tBezeichnung\tSemester\tLP\tNote\tStatus", row, "Kennung\tBezeichnung\tSemester\tLP\tNote\tStatus", row].join("\n"));
    expect(r.rows).toHaveLength(1);
    expect(r.ignored).toBe(1);
  });

  it("gültige Noten nach KIT-Skala", () => {
    const r = parseTranscript("M-BSP-1000099 Test 5 LP 2,5");
    // 2,5 gibt es beim KIT nicht: keine Note, Zeile unsicher
    expect(r.rows[0].grade).toBeNull();
    expect(r.rows[0].sure).toBe(false);
  });
});
