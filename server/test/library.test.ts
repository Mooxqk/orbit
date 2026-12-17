import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { scriptView, setScriptStatus, getScriptStatus, bookDecisions, setBookDecision, bookingJobs, getLibraryPrefs, bookingReminderText, DEFAULT_LIBRARY_PREFS, checkinsDue, isSeatBooking, rangeLabel, seatDays, seatRanges, setBooked, setLibraryPrefs, slotsProblem } from "../src/services/library.js";
import { buildBriefing } from "../src/services/briefing.js";

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);

describe("Bib-Platz: Buchungen zusammenfassen", () => {
  const b = (h: number, m: number, len: number, code = "OS") => ({ start: at("2027-01-13", h, m), end: new Date(at("2027-01-13", h, m).getTime() + len * 60_000), code });
  it("legt Blöcke mit Mittagslücke zusammen, trennt aber bei Vorlesungen dazwischen", () => {
    const blocks = [b(9, 45, 90), b(12, 45, 60, "WT"), b(16, 0, 90)];
    const lecture = { start: at("2027-01-13", 14, 0), end: at("2027-01-13", 15, 30) };
    const r = seatRanges(blocks, [lecture], 105);
    expect(r.map((x) => [x.start.toISOString(), x.end.toISOString(), x.codes])).toEqual([
      [at("2027-01-13", 9, 45).toISOString(), at("2027-01-13", 13, 45).toISOString(), ["OS", "WT"]],
      [at("2027-01-13", 16).toISOString(), at("2027-01-13", 17, 30).toISOString(), ["OS"]],
    ]);
  });
  it("teilt nach höchstens 5 Stunden", () => {
    const r = seatRanges([b(8, 0, 90), b(9, 45, 90), b(11, 30, 90), b(13, 15, 90)], [], 75);
    expect(r).toHaveLength(2);
    expect((r[0].end.getTime() - r[0].start.getTime()) / 60_000).toBeLessThanOrEqual(300);
  });
  it("erkennt Platzbuchungen im Kalender, aber keine Termine mit Anny", () => {
    expect(isSeatBooking({ title: "Einzelarbeitsplatz KIT-BIB Süd" })).toBe(true);
    expect(isSeatBooking({ title: "anny: Platz 3.OG", location: "KIT-Bibliothek Süd" })).toBe(true);
    expect(isSeatBooking({ title: "Kaffee mit Anny", location: "Café" })).toBe(false);
    expect(isSeatBooking({ title: "PSE-Meeting", location: "InformatiKOM Gruppenraum 2" })).toBe(false);
  });
});

describe("Bib-Platz: Stand und Erinnerungen", () => {
  function setup() {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const os = listSubjects(db).find((s) => s.code === "OS")!;
    const ins = (d: string, h: number, m: number, len: number) =>
      db.run(
        "INSERT INTO study_blocks(subject_id, kind, title, start_at, end_at, status, created_at) VALUES(?, 'learn', 'OS: Scheduling', ?, ?, 'planned', ?)",
        os.id,
        at(d, h, m).toISOString(),
        new Date(at(d, h, m).getTime() + len * 60_000).toISOString(),
        at(d, 0).toISOString(),
      );
    ins("2027-01-12", 9, 45, 90);
    ins("2027-01-13", 9, 45, 90);
    ins("2027-01-13", 12, 45, 60);
    ins("2027-01-15", 9, 45, 90); // Freitag: wird heute buchbar (3 Tage vorher)
    ins("2027-01-16", 10, 0, 90); // Samstag: kein Bib-Tag
    ins("2027-01-18", 9, 45, 90); // Montag: noch nicht buchbar
    setLibraryPrefs(db, { enabled: true });
    return db;
  }
  const now = at("2027-01-12", 8, 30);

  it("zeigt nur Bib-Tage und markiert, was schon buchbar ist", () => {
    const db = setup();
    const days = seatDays(db, now, [], 7);
    expect(days.map((d) => [d.date, d.bookable, d.opensToday, d.ranges.length])).toEqual([
      ["2027-01-12", true, false, 1],
      ["2027-01-13", true, false, 1],
      ["2027-01-15", true, true, 1],
      ["2027-01-18", false, false, 1],
    ]);
    expect(days[1].ranges[0]).toMatchObject({ status: "open", blocks: 2, codes: ["OS"] });
    expect(rangeLabel(days[1].ranges[0], now)).toBe("morgen 9:45–13:45");
  });

  it("merkt sich Buchungen, auch aus dem Kalender, und erinnert nur an Offenes", () => {
    const db = setup();
    expect(bookingReminderText(seatDays(db, now, [], 7), now)).toBe(
      "Ab heute buchbar: Freitag, 15.1., 9:45–11:15. Am besten gleich bei anny buchen, bevor die Plätze weg sind. Für heute 9:45–11:15 und morgen 9:45–13:45 fehlt auch noch einer.",
    );
    setBooked(db, at("2027-01-12", 9, 45), at("2027-01-12", 11, 15), true, now);
    const cal = [{ title: "Lernplatz KIT-BIB", start: at("2027-01-13", 9, 30).toISOString(), end: at("2027-01-13", 11, 30).toISOString(), allDay: false }];
    const days = seatDays(db, now, cal, 7);
    expect(days[0].ranges[0].status).toBe("booked");
    expect(days[1].ranges[0].status).toBe("partly");
    expect(bookingReminderText(days, now)).toMatch(/Für morgen 9:45–13:45 fehlt auch noch einer\.$/);
    // Gebuchte Blöcke sind angeheftet und bleiben beim Neuplanen liegen
    expect(db.get<{ pinned: number }>("SELECT pinned FROM study_blocks WHERE start_at = ?", at("2027-01-12", 9, 45).toISOString())?.pinned).toBe(1);
    setBooked(db, at("2027-01-15", 9, 45), at("2027-01-15", 11, 15), true, now);
    expect(bookingReminderText(seatDays(db, now, cal, 7), now)).toBe("Noch kein Bib-Platz für morgen 9:45–13:45. Vielleicht ist bei anny noch einer frei.");
    // wieder freigeben
    setBooked(db, at("2027-01-12", 9, 45), at("2027-01-12", 11, 15), false, now);
    expect(seatDays(db, now, [], 7)[0].ranges[0].status).toBe("open");
    expect(db.get<{ pinned: number }>("SELECT pinned FROM study_blocks WHERE start_at = ?", at("2027-01-12", 9, 45).toISOString())?.pinned).toBe(0);
  });

  it("erinnert kurz vorher an den Check-in, einmal pro zusammenhängender Buchung", () => {
    const db = setup();
    setBooked(db, at("2027-01-12", 9, 45), at("2027-01-12", 11, 15), true, now);
    setBooked(db, at("2027-01-12", 11, 15), at("2027-01-12", 13, 0), true, now);
    expect(checkinsDue(db, at("2027-01-12", 9, 25), [], 15)).toEqual([]);
    const due = checkinsDue(db, at("2027-01-12", 9, 31), [], 15);
    expect(due.map((d) => d.start)).toEqual([at("2027-01-12", 9, 45).toISOString()]);
  });

  it("steht im Briefing", async () => {
    const db = setup();
    const b = await buildBriefing(db, "morning", now);
    expect(b.seats?.[0].ranges[0].status).toBe("open");
    expect(b.story?.join(" ")).toContain("Heute wird Freitag bei anny buchbar. Für 9:45–11:15 brauchst du einen Bib-Platz, buch ihn am besten gleich.");
    expect(b.seatToBook?.date).toBe("2027-01-15");
    setBooked(db, at("2027-01-13", 9, 45), at("2027-01-13", 13, 45), true, now);
    const e = await buildBriefing(db, "evening", at("2027-01-12", 21));
    expect(e.story?.join(" ")).toContain("Dein Bib-Platz morgen ab 9:45 ist gebucht.");
  });
});

describe("Bib-Platz: Aufträge für das Buchungsskript", () => {
  const now = at("2027-01-11", 0, 5);
  const range = (date: string, status: "booked" | "partly" | "open", h = 9) => ({ start: at(date, h).toISOString(), end: at(date, h + 4).toISOString(), codes: ["OS"], blocks: 2, status });
  const days = [
    { date: "2027-01-12", bookable: true, opensToday: false, ranges: [range("2027-01-12", "booked"), range("2027-01-12", "open", 14)] },
    { date: "2027-01-13", bookable: true, opensToday: false, ranges: [range("2027-01-13", "partly")] },
    { date: "2027-01-14", bookable: true, opensToday: true, ranges: [range("2027-01-14", "open")] },
    { date: "2027-01-15", bookable: false, opensToday: false, ranges: [range("2027-01-15", "open")] },
  ];
  const on = { ...DEFAULT_LIBRARY_PREFS, enabled: true, autoBook: true, seats: ["A2.186", "A2.141", "A2.165"] };

  it("liefert nur offene Zeiten schon buchbarer Tage und den gewünschten Platz", () => {
    const r = bookingJobs(on, days, now);
    expect(r.seats).toEqual(["A2.186", "A2.141", "A2.165"]);
    expect(r.jobs.map((j) => [j.date, j.partly, j.opensToday])).toEqual([
      ["2027-01-12", false, false],
      ["2027-01-13", true, false],
      ["2027-01-14", false, true],
    ]);
  });
  it("ist leer, solange Automatisch buchen oder die Bib-Planung aus ist", () => {
    expect(bookingJobs({ ...on, autoBook: false }, days, now).jobs).toEqual([]);
    expect(bookingJobs({ ...on, enabled: false }, days, now).jobs).toEqual([]);
  });
  it("überspringt Zeiten, die schon begonnen haben", () => {
    const r = bookingJobs(on, days, at("2027-01-12", 15));
    expect(r.jobs.map((j) => j.date)).toEqual(["2027-01-13", "2027-01-14"]);
  });
});

describe("Bib-Platz: feste Wochenzeiten", () => {
  const now = at("2027-01-11", 0, 5); // Montag
  function setup() {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    // Lernblöcke sollen keine Rolle spielen
    const os = listSubjects(db).find((s) => s.code === "OS")!;
    db.run(
      "INSERT INTO study_blocks(subject_id, kind, title, start_at, end_at, status, created_at) VALUES(?, 'learn', 'OS', ?, ?, 'planned', ?)",
      os.id,
      at("2027-01-12", 15).toISOString(),
      at("2027-01-12", 16, 30).toISOString(),
      now.toISOString(),
    );
    setLibraryPrefs(db, { enabled: true, daysAhead: 4, slots: [{ day: 1, from: "09:45", to: "14:00" }, { day: 3, from: "10:00", to: "12:00" }] });
    return db;
  }

  it("zeigt nur die festen Zeiten und ignoriert Lernblöcke", () => {
    const db = setup();
    const days = seatDays(db, now, [], 7);
    expect(days.map((d) => [d.date, d.bookable, d.ranges.map((r) => [r.start, r.end, r.blocks, r.status])])).toEqual([
      ["2027-01-11", true, [[at("2027-01-11", 9, 45).toISOString(), at("2027-01-11", 14).toISOString(), 0, "open"]]],
      ["2027-01-13", true, [[at("2027-01-13", 10).toISOString(), at("2027-01-13", 12).toISOString(), 0, "open"]]],
    ]);
  });
  it("lässt Vergangenes weg und erkennt Buchungen", () => {
    const db = setup();
    expect(seatDays(db, at("2027-01-11", 15), [], 7).map((d) => d.date)).toEqual(["2027-01-13"]);
    setBooked(db, at("2027-01-13", 10), at("2027-01-13", 12), true, now);
    expect(seatDays(db, now, [], 7)[1].ranges[0].status).toBe("booked");
  });
  it("gibt dem Buchungsskript genau diese Zeiten", () => {
    const db = setup();
    setLibraryPrefs(db, { autoBook: true, seats: ["A2.186"] });
    const r = bookingJobs(getLibraryPrefs(db), seatDays(db, now, [], 7), now);
    expect(r.jobs.map((j) => [j.date, j.start, j.end])).toEqual([
      ["2027-01-11", at("2027-01-11", 9, 45).toISOString(), at("2027-01-11", 14).toISOString()],
      ["2027-01-13", at("2027-01-13", 10).toISOString(), at("2027-01-13", 12).toISOString()],
    ]);
  });
  it("prüft die Zeiten", () => {
    expect(slotsProblem([{ day: 1, from: "09:45", to: "14:00" }])).toBeNull();
    expect(slotsProblem([{ day: 1, from: "14:00", to: "09:45" }])).toMatch(/Ende muss nach dem Beginn/);
    expect(slotsProblem([{ day: 1, from: "08:00", to: "14:00" }])).toMatch(/höchstens 5 Stunden/);
    expect(slotsProblem([{ day: 1, from: "25:00", to: "26:00" }])).toMatch(/Ungültige Uhrzeit/);
    expect(slotsProblem([{ day: 1, from: "09:00", to: "12:00" }, { day: 1, from: "11:00", to: "13:00" }])).toMatch(/überschneiden sich/);
    expect(slotsProblem([{ day: 1, from: "09:00", to: "12:00" }, { day: 2, from: "11:00", to: "13:00" }])).toBeNull();
  });
});

describe("Bib-Platz: „Wird automatisch gebucht“ bestätigen oder ablehnen", () => {
  const now = at("2027-01-11", 8, 30);
  function setup() {
    const db = new Db(":memory:");
    // Mittwoch 13.1. wird am Montag 11.1. buchbar (2 Tage vorher)
    setLibraryPrefs(db, { enabled: true, daysAhead: 2, autoBook: true, slots: [{ day: 3, from: "10:00", to: "12:00" }] });
    return db;
  }
  const jobs = (db: Db) => bookingJobs(getLibraryPrefs(db), seatDays(db, now, [], 7), now).jobs.map((j) => j.date);

  it("fragt in der Erinnerung nach, statt zum Selbstbuchen aufzufordern", () => {
    const db = setup();
    const text = bookingReminderText(seatDays(db, now, [], 7), now, true);
    expect(text).toBe("Für Mittwoch, 13.1., 10:00–12:00 wird automatisch gebucht, sobald der Platz verfügbar ist. Bestätige das oder lehne es ab.");
    expect(bookingReminderText(seatDays(db, now, [], 7), now, false)).toMatch(/^Ab heute buchbar/);
  });
  it("bucht ohne Antwort wie bisher und nach Bestätigung ebenfalls", () => {
    const db = setup();
    expect(jobs(db)).toEqual(["2027-01-13"]);
    setBookDecision(db, "2027-01-13", "yes", now);
    expect(jobs(db)).toEqual(["2027-01-13"]);
    expect(bookingReminderText(seatDays(db, now, [], 7), now, true)).toBeNull();
  });
  it("bucht einen abgelehnten Tag nie und fällt auf die normale Erinnerung zurück", () => {
    const db = setup();
    setBookDecision(db, "2027-01-13", "no", now);
    expect(jobs(db)).toEqual([]);
    expect(seatDays(db, now, [], 7)[0].decision).toBe("no");
    expect(bookingReminderText(seatDays(db, now, [], 7), now, true)).toMatch(/^Ab heute buchbar/);
    setBookDecision(db, "2027-01-13", null, now);
    expect(jobs(db)).toEqual(["2027-01-13"]);
  });
  it("räumt alte Antworten weg", () => {
    const db = setup();
    setBookDecision(db, "2027-01-01", "no", now);
    expect(bookDecisions(db, now)).toEqual({});
  });
});

describe("Bib-Platz: Stand des Buchungsskripts", () => {
  const now = at("2027-01-11", 21);
  const st = (over = {}) => ({ at: at("2027-01-11", 20, 1).toISOString(), booked: 0, waiting: 0, skipped: 0, errors: 0, sessionUntil: at("2027-01-18", 20, 1).toISOString(), ...over });

  it("zeigt nichts, solange sich das Skript nie gemeldet hat", () => {
    expect(scriptView(null, now)).toBeNull();
    expect(getScriptStatus(new Db(":memory:"))).toBeNull();
  });
  it("fasst den letzten Lauf zusammen", () => {
    expect(scriptView(st({ booked: 1 }), now)).toEqual({ lastRun: "Zuletzt gelaufen heute 20:01 Uhr: 1 gebucht", session: "Anmeldung bei anny gilt noch 7 Tage", warnings: [] });
    expect(scriptView(st(), now)?.lastRun).toBe("Zuletzt gelaufen heute 20:01 Uhr: nichts zu buchen");
    expect(scriptView(st({ booked: 2, waiting: 1 }), at("2027-01-12", 9))?.lastRun).toBe("Zuletzt gelaufen gestern 20:01 Uhr: 2 gebucht, 1 noch nicht freigeschaltet");
  });
  it("warnt bei Fehler, bald ablaufender Anmeldung und stummem Skript", () => {
    expect(scriptView(st({ errors: 1 }), now)?.warnings[0]).toMatch(/Problem/);
    const bald = scriptView(st({ sessionUntil: at("2027-01-13", 12).toISOString() }), now);
    expect(bald?.warnings[0]).toBe("Die Anmeldung bei anny läuft in 2 Tagen ab. Am Rechner `node bib-buchen.mjs --anmelden` ausführen und sitzung.json neu auf den Server legen.");
    expect(scriptView(st({ sessionUntil: at("2027-01-10", 12).toISOString() }), now)?.session).toBe("Die Anmeldung bei anny ist abgelaufen.");
    expect(scriptView(st(), at("2027-01-13", 9))?.warnings[0]).toMatch(/seit mehr als einem Tag nicht gemeldet/);
  });
  it("speichert die Meldung des Skripts", () => {
    const db = new Db(":memory:");
    const s = setScriptStatus(db, { booked: 1, waiting: 0, skipped: 0, errors: 0, sessionUntil: null }, now);
    expect(getScriptStatus(db)).toEqual(s);
    expect(s.at).toBe(now.toISOString());
  });
});
