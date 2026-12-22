import { describe, expect, it } from "vitest";
import { looksLikeExam, parseIcs } from "../src/services/cas-ics.js";

// Erfundene Beispiele im Format von iCalendar (RFC 5545), keine echten KIT-Daten
const cal = (events: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Beispiel//DE\r\n${events}END:VCALENDAR\r\n`;

describe("Campus-Kalender lesen", () => {
  it("liest Zeit mit Zeitzone, UTC und ganztägige Termine", () => {
    const ev = parseIcs(
      cal(
        [
          "BEGIN:VEVENT",
          "UID:a1@example",
          "DTSTART;TZID=Europe/Berlin:20270312T080000",
          "DTEND;TZID=Europe/Berlin:20270312T100000",
          "SUMMARY:Klausur Beispielfach",
          "LOCATION:Gebäude 50.34\\, Raum 101",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:a2@example",
          "DTSTART:20270213T090000Z",
          "SUMMARY:Vorlesung Anderes Fach",
          "END:VEVENT",
          "BEGIN:VEVENT",
          "UID:a3@example",
          "DTSTART;VALUE=DATE:20270401",
          "SUMMARY:Feiertag",
          "END:VEVENT",
        ].join("\r\n") + "\r\n",
      ),
    );
    expect(ev).toHaveLength(3);
    const k = ev.find((e) => e.uid === "a1@example")!;
    expect(k.start).toBe("2027-03-12T07:00:00.000Z"); // 8 Uhr MEZ
    expect(k.end).toBe("2027-03-12T09:00:00.000Z");
    expect(k.location).toBe("Gebäude 50.34, Raum 101");
    expect(k.kind).toBe("pruefung");
    expect(ev.find((e) => e.uid === "a2@example")!.start).toBe("2027-02-13T09:00:00.000Z");
    expect(ev.find((e) => e.uid === "a2@example")!.kind).toBe("termin");
    expect(ev.find((e) => e.uid === "a3@example")!.allDay).toBe(true);
  });

  it("nimmt Sommerzeit richtig", () => {
    const [e] = parseIcs(cal("BEGIN:VEVENT\r\nUID:s\r\nDTSTART;TZID=Europe/Berlin:20270715T100000\r\nSUMMARY:X\r\nEND:VEVENT\r\n"));
    expect(e.start).toBe("2027-07-15T08:00:00.000Z");
  });

  it("entfaltet lange Zeilen und überspringt abgesagte Termine", () => {
    const ev = parseIcs(
      cal(
        "BEGIN:VEVENT\r\nUID:l1\r\nDTSTART:20270101T100000Z\r\nSUMMARY:Ein sehr langer\r\n  Titel ueber zwei Zeilen\r\nEND:VEVENT\r\n" +
          "BEGIN:VEVENT\r\nUID:l2\r\nDTSTART:20270102T100000Z\r\nSTATUS:CANCELLED\r\nSUMMARY:Abgesagt\r\nEND:VEVENT\r\n",
      ),
    );
    expect(ev).toHaveLength(1);
    expect(ev[0].title).toBe("Ein sehr langer Titel ueber zwei Zeilen");
  });

  it("löst wöchentliche Serien auf, über die Zeitumstellung mit gleicher Uhrzeit", () => {
    const ev = parseIcs(
      cal("BEGIN:VEVENT\r\nUID:r\r\nDTSTART;TZID=Europe/Berlin:20270322T094500\r\nDTEND;TZID=Europe/Berlin:20270322T112000\r\nRRULE:FREQ=WEEKLY;COUNT=3\r\nEXDATE;TZID=Europe/Berlin:20270329T094500\r\nSUMMARY:Vorlesung\r\nEND:VEVENT\r\n"),
    );
    // 22.3. (MEZ), 29.3. ausgenommen, 5.4. (MESZ seit 28.3.)
    expect(ev.map((e) => e.start)).toEqual(["2027-03-22T08:45:00.000Z", "2027-04-05T07:45:00.000Z"]);
    expect(new Set(ev.map((e) => e.uid)).size).toBe(2);
    expect(new Date(ev[0].end!).getTime() - new Date(ev[0].start).getTime()).toBe(95 * 60_000);
  });

  it("wöchentlich mit Wochentagen und Ende", () => {
    const ev = parseIcs(cal("BEGIN:VEVENT\r\nUID:w\r\nDTSTART;TZID=Europe/Berlin:20270420T080000\r\nRRULE:FREQ=WEEKLY;BYDAY=TU,TH;UNTIL=20270430T000000Z\r\nSUMMARY:Übung\r\nEND:VEVENT\r\n"));
    expect(ev.map((e) => e.start.slice(0, 10))).toEqual(["2027-04-20", "2027-04-22", "2027-04-27", "2027-04-29"]);
  });

  it("liefert bei Müll nichts statt abzustürzen", () => {
    expect(parseIcs("<html>Anmelden</html>")).toEqual([]);
    expect(parseIcs("BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:x\nDTSTART:kaputt\nSUMMARY:Y\nEND:VEVENT\nEND:VCALENDAR")).toEqual([]);
  });

  it("erkennt Klausur und Prüfung am Titel", () => {
    expect(looksLikeExam("Klausur: Analysis")).toBe(true);
    expect(looksLikeExam("Mündliche Prüfung Physik")).toBe(true);
    expect(looksLikeExam("Written Exam Algebra")).toBe(true);
    expect(looksLikeExam("Vorlesung Algorithmen")).toBe(false);
  });
});
