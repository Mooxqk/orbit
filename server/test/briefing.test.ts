import { describe, expect, it } from "vitest";
import { buildSummary, examPhrase, examsDoneRecently, mensaFor, pushText, type Briefing } from "../src/services/briefing.js";
import { Db } from "../src/db.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { createTask } from "../src/services/tasks.js";

const base = { events: [], blocks: [], tasks: [], weather: null, cards: undefined, time: { todayMinutes: 0, yesterdayMinutes: 0, streakDays: 0 } } as never as Parameters<typeof buildSummary>[0];
const exam = (daysLeft: number, startsAt = "2027-02-17T16:30:00.000Z") => ({ id: 1, title: "Klausur WT", code: "WT", color: "#000", startsAt, daysLeft });

describe("Briefing rund um Klausuren", () => {
  it("sagt heute und morgen statt „in 0 Tagen“ oder „in 1 Tagen“", () => {
    expect(examPhrase(exam(0))).toMatch(/^WT-Klausur heute um \d{2}:\d{2} Uhr$/);
    expect(examPhrase(exam(1))).toMatch(/^WT-Klausur morgen um/);
    expect(examPhrase(exam(5))).toBe("WT-Klausur in 5 Tagen");
  });

  it("stellt am Klausurtag die Klausur an den Anfang", () => {
    const s = buildSummary({ ...base, kind: "morning", exams: [exam(0)] });
    expect(s).toMatch(/^Heute ist die WT-Klausur um .* Viel Erfolg!$/);
  });

  it("nennt am Klausurtag und am Vorabend den Ort", () => {
    const e = { ...exam(0), location: "Audimax" };
    expect(buildSummary({ ...base, kind: "morning", exams: [e] })).toMatch(/^Heute ist die WT-Klausur um \d{2}:\d{2} Uhr \(Audimax\)\. Viel Erfolg!$/);
    expect(examPhrase({ ...exam(1), location: "Gerthsen-Hörsaal" })).toMatch(/morgen um \d{2}:\d{2} Uhr \(Gerthsen-Hörsaal\)$/);
    expect(examPhrase({ ...exam(5), location: "Audimax" })).toBe("WT-Klausur in 5 Tagen");
  });

  it("erwähnt am Klausurtag nur Regen, der auf den Hinweg fällt", () => {
    const at = (h: number) => new Date(2027, 1, 17, h, 30).toISOString();
    const w = (rain: { from: number; to: number }[]) => ({ rain }) as never;
    const e = { ...exam(0, at(17)) };
    expect(buildSummary({ ...base, kind: "morning", exams: [e], weather: w([{ from: 8, to: 9 }, { from: 18, to: 20 }]) })).not.toContain("Regen");
    expect(buildSummary({ ...base, kind: "morning", exams: [e], weather: w([{ from: 15, to: 17 }]) })).toContain("auf dem Hinweg Regen");
  });

  it("erinnert am Vorabend", () => {
    const s = buildSummary({ ...base, kind: "evening", exams: [exam(1)] });
    expect(s).toMatch(/^WT-Klausur morgen um \d{2}:\d{2} Uhr\. Gut schlafen und viel Erfolg!$/);
    const withTime = buildSummary({ ...base, kind: "evening", exams: [exam(1)], time: { todayMinutes: 130, yesterdayMinutes: 0, streak: 1, bySubjectToday: [] } } as never);
    expect(withTime).toMatch(/^WT-Klausur morgen um .*\. Heute 2 h 10 min erfasst\. Gut schlafen/);
    expect(buildSummary({ ...base, kind: "evening", exams: [exam(3)] })).not.toContain("Klausur");
  });
});

const blk = (status: string, start = "2027-02-01T08:00:00.000Z") => ({ id: 1, title: "WT: Statistik", start_at: start, end_at: start, status, kind: "learn", subject_id: 1, code: "WT", color: "#000" });

describe("Abendcheck", () => {
  it("nennt erledigte und noch offene Blöcke", () => {
    const s = buildSummary({ ...base, kind: "evening", exams: [], blocks: [blk("done"), blk("planned"), blk("planned"), blk("skipped")] } as never);
    expect(s).toContain("1 von 3 Lernblöcken erledigt");
    expect(s).toContain("2 Blöcke sind noch offen");
    const one = buildSummary({ ...base, kind: "evening", exams: [], blocks: [blk("done"), blk("planned")] } as never);
    expect(one).toContain("1 Block ist noch offen");
    expect(buildSummary({ ...base, kind: "evening", exams: [], blocks: [blk("done")] } as never)).not.toContain("offen");
  });

  it("nennt morgens, wie viel Lernzeit eingeplant ist", () => {
    const b1 = { ...blk("planned", "2027-02-01T08:00:00.000Z"), end_at: "2027-02-01T09:30:00.000Z" };
    const b2 = { ...blk("planned", "2027-02-01T10:00:00.000Z"), end_at: "2027-02-01T11:30:00.000Z", code: "TGI" };
    const s = buildSummary({ ...base, kind: "morning", exams: [], blocks: [b1, b2] } as never);
    expect(s).toMatch(/^Heute: 2 Lernblöcke mit 3 h \(WT, TGI\)/);
  });

  it("macht an einem freien Tag keine Vorwürfe", () => {
    expect(buildSummary({ ...base, kind: "evening", exams: [], dayOff: true } as never)).toBe("Freier Tag, gut erholen.");
    expect(buildSummary({ ...base, kind: "morning", exams: [], dayOff: true } as never)).toMatch(/^Heute hast du frei genommen/);
    // Rückstand und verpasste Blöcke von gestern stehen im Morgen-Satz
    const wt = { ...exam(5), code: "WT" };
    expect(buildSummary({ ...base, kind: "morning", exams: [wt], behind: [{ subjectId: 1, code: "WT", missingMinutes: 990 }], missedYesterday: 2 } as never)).toBe(
      "Freier Tag, 2 verpasste Blöcke von gestern neu verteilt, WT-Klausur in 5 Tagen (16 h 30 min passen nicht mehr in den Plan).",
    );
    expect(buildSummary({ ...base, kind: "morning", exams: [wt], behind: [{ subjectId: 2, code: "TGI", missingMinutes: 120 }] } as never)).toBe(
      "Freier Tag, WT-Klausur in 5 Tagen, für TGI passen 2 h nicht mehr in den Plan.",
    );
    // vor einer PSE-Frist freigeräumt: der Grund statt „frei genommen“
    expect(buildSummary({ ...base, kind: "morning", exams: [], dayOff: true, dayOffReason: "PSE: Zwischenpräsentation" } as never)).toMatch(/^Heute lernfrei für PSE: Zwischenpräsentation/);
    expect(buildSummary({ ...base, kind: "evening", exams: [], dayOff: true, dayOffReason: "PSE: Zwischenpräsentation" } as never)).toBe("Lernfrei für PSE: Zwischenpräsentation.");
  });

  it("warnt abends vor Regen am nächsten Tag und zählt verschobene Blöcke nicht mit", () => {
    const b = {
      ...base,
      kind: "evening",
      greeting: "Guten Abend, Max",
      summary: "Heute 2 h erfasst.",
      tomorrow: {
        events: [],
        blocks: [blk("planned", "2027-02-02T07:00:00.000Z"), blk("skipped", "2027-02-02T09:00:00.000Z")],
        mensa: null,
        weather: { rain: [{ from: 14, to: 16 }] },
      },
    } as never as Briefing;
    const t = pushText(b);
    expect(t.body).toContain("1 Lernblock");
    expect(t.body).toContain("Regen ab 14 Uhr.");
  });
});

describe("Nach der Klausur", () => {
  it("meldet ein fertiges Fach drei Tage lang, mit seinen offenen Aufgaben", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const wt = listSubjects(db).find((x) => x.code === "WT")!;
    createTask(db, { title: "WT Altklausur 2024 rechnen", subject_id: wt.id });
    const morning = examsDoneRecently(db, new Date("2027-02-18T08:00:00+01:00"));
    expect(morning.map((e) => e.code)).toEqual(["WT"]);
    expect(morning[0].openTasks.map((t) => t.title)).toEqual(["WT Altklausur 2024 rechnen"]);
    expect(examsDoneRecently(db, new Date("2027-02-17T12:00:00+01:00"))).toEqual([]);
    expect(examsDoneRecently(db, new Date("2027-02-21T08:00:00+01:00"))).toEqual([]);
  });
});

describe("Mensa an Tagen ohne Speiseplan", () => {
  const meal = (title: string, tags: string[] = []) => ({ title, prices: { student: 3.5 }, tags });
  const day = (date: string, meals: ReturnType<typeof meal>[]) => ({ date, lines: [{ name: "Linie 6", meals }] });

  it("sagt am Wochenende, dass zu ist, und nennt den Tipp für Montag", async () => {
    const db = new Db(":memory:");
    db.setCache("mensa:adenauerring", [day("2026-12-11", [meal("Gemüsepfanne")]), day("2026-12-14", [meal("Schweineschnitzel mit Pommes", ["schwein"])])], new Date());
    const m = await mensaFor(db, new Date(2026, 11, 12, 9), []);
    expect(m).toMatchObject({ open: false, closed: "weekend", next: { date: "2026-12-14", title: "Schweineschnitzel mit Pommes", line: "Linie 6" } });
  });

  it("gibt an Tagen ohne Uni keinen Tipp und nennt den nächsten Uni-Tag", async () => {
    const db = new Db(":memory:");
    db.setSetting("mensa.prefs", { uniDays: [1, 3] });
    db.setCache("mensa:adenauerring", [day("2026-12-15", [meal("Hähnchen mit Reis")]), day("2026-12-16", [meal("Rinderroulade mit Klößen")])], new Date());
    const m = await mensaFor(db, new Date(2026, 11, 15, 9), []);
    expect(m).toMatchObject({ open: false, closed: "away", recommendation: null, next: { date: "2026-12-16", title: "Rinderroulade mit Klößen" } });
    const wed = await mensaFor(db, new Date(2026, 11, 16, 9), []);
    expect(wed).toMatchObject({ open: true, recommendation: { title: "Rinderroulade mit Klößen" } });
  });

  it("unterscheidet einen Werktag ohne Plan vom Wochenende", async () => {
    const db = new Db(":memory:");
    db.setCache("mensa:adenauerring", [day("2026-12-21", [meal("Curry")])], new Date());
    const m = await mensaFor(db, new Date(2026, 11, 23, 9), []);
    expect(m).toMatchObject({ open: false, closed: "noplan", next: null });
  });
});
