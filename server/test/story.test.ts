import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import * as time from "../src/services/timetracking.js";
import { buildBriefing, pushText, saveBriefing, speakText } from "../src/services/briefing.js";
import { DEFAULT_BRIEFING_PREFS, examProgress, pickFocus, recapFor, specialDays, wakeTip, writeStory, type StoryInput } from "../src/services/story.js";

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);

describe("Besondere Tage", () => {
  const base = { date: "2027-01-20", kind: "morning" as const, streak: 0 };
  it("gratuliert zum Geburtstag und zu Feiertagen", () => {
    expect(specialDays({ ...base, birthday: "01-20" })[0]).toMatchObject({ id: "birthday", tone: "party" });
    expect(specialDays({ ...base, date: "2026-12-24" })[0].text).toContain("Frohe Weihnachten");
    expect(specialDays({ ...base, date: "2027-01-01" })[0].id).toBe("newyear");
    expect(specialDays({ ...base, date: "2026-12-31", kind: "evening" })[0].text).toContain("Guten Rutsch");
  });

  it("kennt Ferienbeginn, letzten Ferientag und den Abend davor", () => {
    const free = { from: "2026-12-22", to: "2027-01-10", label: "Weihnachtsferien" };
    expect(specialDays({ ...base, date: "2026-12-22", lectureFree: free })[0].text).toBe("Ab heute Weihnachtsferien bis 10.1. Die Uni hat Pause, der Lernplan nutzt die Zeit.");
    expect(specialDays({ ...base, date: "2027-01-10", lectureFree: free })[0].text).toContain("morgen geht die Uni wieder los");
    expect(specialDays({ ...base, date: "2026-12-21", kind: "evening", lectureFreeTomorrow: free })[0].text).toBe("Ab morgen Weihnachtsferien bis 10.1.");
  });

  it("zählt Klausur-Countdowns und Serien", () => {
    expect(specialDays({ ...base, nextExam: { code: "WT", daysLeft: 50 } })[0].text).toBe("Noch 50 Tage bis zur WT-Klausur.");
    expect(specialDays({ ...base, nextExam: { code: "WT", daysLeft: 49 } })).toEqual([]);
    expect(specialDays({ ...base, kind: "evening", streak: 7 })[0].text).toBe("7 Tage in Folge gelernt. Weiter so!");
    expect(specialDays({ ...base, streak: 8 })).toEqual([]);
  });
});

describe("Wecker-Tipp", () => {
  const p = DEFAULT_BRIEFING_PREFS; // 45 min Weg, 45 min fertig machen, 7,5 h Schlaf
  it("rechnet Weg und Fertigmachen vom ersten Termin zurück", () => {
    const t = wakeTip([{ title: "TI Vorlesung", start: at("2027-01-21", 8).toISOString(), allDay: false, location: "HSaF" }], [], p)!;
    expect(t).toMatchObject({ wake: "06:30", leave: "07:15", bed: "23:00", late: false });
    expect(t.first.title).toBe("TI Vorlesung");
  });

  it("braucht keinen Weg bei Online-Terminen und Lernblöcken", () => {
    expect(wakeTip([{ title: "PSE-Meeting", start: at("2027-01-21", 9).toISOString(), allDay: false, location: "Zoom" }], [], p)).toMatchObject({ wake: "08:15", late: false });
    expect(wakeTip([], [{ title: "OS: Scheduling", start_at: at("2027-01-21", 8, 32).toISOString(), status: "planned" }], p)!.wake).toBe("07:45");
  });

  it("lässt ausschlafen, wenn es erst mittags losgeht, und schweigt an leeren Tagen", () => {
    const t = wakeTip([{ title: "Tischtennis", start: at("2027-01-21", 13).toISOString(), allDay: false }], [], p)!;
    expect(t.late).toBe(true);
    expect(t.wake).toBeUndefined();
    expect(wakeTip([{ title: "Ferien", start: at("2027-01-21", 0).toISOString(), allDay: true }], [], p)).toBeNull();
  });
});

describe("Das Wichtigste", () => {
  const now = at("2027-01-21", 7, 30);
  const block = (h: number, kind = "learn", code = "OS", title = "OS: Scheduling") => ({
    id: h,
    title,
    start_at: at("2027-01-21", h).toISOString(),
    end_at: at("2027-01-21", h + 1, 30).toISOString(),
    status: "planned",
    kind,
    code,
    color: "#0aa",
    subject_id: 3,
  });
  const empty = { now, exams: [], tasks: [], milestones: [], blocks: [] };
  it("nimmt eine heute fällige Aufgabe vor Lernblöcken", () => {
    const f = pickFocus({ ...empty, blocks: [block(9)], tasks: [{ id: 1, title: "TGI Blatt 8", due_at: at("2027-01-21", 12).toISOString(), all_day: 0, bucket: "heute" }] });
    expect(f).toMatchObject({ kind: "task", text: "„TGI Blatt 8“ bis 12:00 Uhr erledigen" });
  });
  it("hebt Altklausuren hervor und fasst sonst das größte Fach zusammen", () => {
    expect(pickFocus({ ...empty, blocks: [block(9), block(14, "exam_prep", "WT", "Altklausur WT 2023")] })).toMatchObject({ kind: "practice", text: "Altklausur WT 2023 um 14:00 Uhr" });
    expect(pickFocus({ ...empty, blocks: [block(9), block(11), block(14, "learn", "TGI", "TGI: Automaten")] })).toMatchObject({ kind: "block", text: "3 h OS: Scheduling" });
  });
  it("hat an freien Tagen nichts", () => {
    expect(pickFocus({ ...empty, blocks: [block(9)], dayOff: true })).toBeNull();
  });
});

describe("Briefing-Text", () => {
  const morning: StoryInput = {
    kind: "morning",
    date: "2027-01-21",
    now: at("2027-01-21", 7),
    weather: { temp: 2, max: 7, min: -1, rain: [{ from: 15, to: 18 }] },
    events: [{ title: "TGI Übung", start: at("2027-01-21", 9, 45).toISOString(), end: at("2027-01-21", 11, 15).toISOString(), allDay: false }],
    blocks: [
      { title: "OS: Scheduling", start_at: at("2027-01-21", 13).toISOString(), end_at: at("2027-01-21", 14, 30).toISOString(), status: "planned", code: "OS" },
      { title: "TGI: Automaten", start_at: at("2027-01-21", 15).toISOString(), end_at: at("2027-01-21", 16, 30).toISOString(), status: "planned", code: "TGI" },
    ],
    recap: { day: "gestern", date: "2027-01-20", minutes: 220, avgMinutes: 120, blocks: { done: 3, partial: 0, open: 0, total: 3 }, streak: 6, bestStreak: 6, bySubject: [] },
    progress: [{ examId: 1, subjectId: 2, code: "WT", color: "#00f", startsAt: "2027-02-17T16:30:00.000Z", daysLeft: 27, percent: 35, totalMinutes: 3000, remainingMinutes: 1950, status: "im_plan" }],
    mensa: { title: "Hähnchen-Curry", line: "[kœri]werk", favorite: true },
    exams: [{ code: "WT", startsAt: "2027-02-17T16:30:00.000Z", daysLeft: 27 }],
  };

  it("erzählt morgens Wetter, gestern, den Tag, die Mensa und die nächste Klausur", () => {
    const { sentences } = writeStory(morning);
    const text = sentences.join(" ");
    expect(text).toMatch(/2 Grad/);
    expect(text).toContain("Zwischen 15 und 18 Uhr regnet es");
    expect(text).toContain("glatt");
    expect(text).toMatch(/3 h 40 min/);
    expect(text).toContain("Deine Serie steht bei 6 Tagen, so lang wie noch nie");
    expect(text).toContain("Los geht's um 9:45 mit „TGI Übung“.");
    expect(text).toContain("2 Lernblöcke mit zusammen 3 h (OS und TGI)");
    expect(text).toContain("Hähnchen-Curry");
    expect(text).toContain("Noch 27 Tage bis WT, 35 % vom Stoff sind durch");
  });

  it("sagt, wenn die Lernblöcke von heute schon erledigt sind", () => {
    const done = morning.blocks.map((b) => ({ ...b, status: "done" }));
    const withEvent = writeStory({ ...morning, blocks: done }).sentences.join(" ");
    expect(withEvent).toContain("Heute noch 1 Termin, alle 2 Lernblöcke sind schon erledigt.");
    const late = writeStory({ ...morning, now: at("2027-01-21", 12), blocks: done }).sentences.join(" ");
    expect(late).toContain("Alle 2 Lernblöcke für heute sind schon erledigt.");
    expect(late).not.toContain("nichts geplant");
  });

  it("bleibt beim Neuladen gleich", () => {
    expect(writeStory(morning).sentences).toEqual(writeStory(morning).sentences);
  });

  it("übernimmt wichtige Hinweise wörtlich und merkt sich, welche", () => {
    const hint = { id: "rain-before-x", icon: "umbrella" as const, text: "Auf dem Weg zu „TGI Übung“ (09:45) regnet es wahrscheinlich. Schirm einpacken.", prio: 90 };
    const r = writeStory({ ...morning, hints: [hint, { id: "lecture-free", icon: "free", text: "Vorlesungsfrei.", prio: 30 }] });
    expect(r.sentences).toContain(hint.text);
    expect(r.hintIds).toEqual(["rain-before-x"]);
  });

  it("macht am Klausurtag Mut statt Wetterbericht", () => {
    const r = writeStory({ ...morning, exams: [{ code: "WT", startsAt: at("2027-01-21", 17, 30).toISOString(), daysLeft: 0, location: "Audimax" }], examMinutes: 2730 });
    expect(r.sentences[0]).toBe("Heute ist die WT-Klausur um 17:30 Uhr (Audimax).");
    expect(r.sentences.join(" ")).toContain("insgesamt 45 h 30 min dafür gelernt");
    expect(r.sentences.join(" ")).toContain("Viel Erfolg");
    expect(r.sentences.join(" ")).not.toContain("Grad");
  });

  it("zieht abends Bilanz und gibt einen Wecker-Tipp", () => {
    const evening: StoryInput = {
      ...morning,
      kind: "evening",
      now: at("2027-01-21", 20),
      recap: { ...morning.recap!, day: "heute", minutes: 170, blocks: { done: 2, partial: 0, open: 1, total: 3 }, streak: 4, bestStreak: 9 },
      wake: { wake: "06:45", leave: "07:30", bed: "23:15", first: { title: "TI Vorlesung", at: at("2027-01-22", 8).toISOString(), out: true }, late: false },
      tomorrowWeather: { max: 5, min: 1, rain: [] },
      mensaTomorrow: { title: "Schnitzel", line: "Linie 3", favorite: true },
    };
    const text = writeStory(evening).sentences.join(" ");
    expect(text).toContain("Heute 2 h 50 min gelernt und 2 von 3 Blöcken erledigt.");
    expect(text).toContain("Ein Block ist noch offen");
    expect(text).toContain("Tag 4 in Folge.");
    expect(text).toContain("Stell dir den Wecker auf 6:45, los musst du um 7:30.");
    expect(text).toContain("um 23:15 ins Bett");
    expect(text).toContain("Morgen bleibt es trocken");
    expect(text).toContain("Schnitzel");
  });

  it("lobt, wenn alles geschafft ist, und sagt, wenn man ausschlafen kann", () => {
    const text = writeStory({
      ...morning,
      kind: "evening",
      recap: { ...morning.recap!, day: "heute", minutes: 180, blocks: { done: 3, partial: 0, open: 0, total: 3 } },
      wake: { first: { title: "Tischtennis", at: at("2027-01-22", 13).toISOString(), out: true }, late: true },
    }).sentences.join(" ");
    expect(text).toMatch(/alle 3 Blöcke|3 von 3 Blöcken|Alle 3 Blöcke/);
    expect(text).toContain("Morgen kannst du ausschlafen, los geht's erst um 13:00");
  });
});

describe("Bausteine aus der Datenbank", () => {
  const now = at("2027-01-21", 7, 30);
  function setup() {
    const db = new Db(":memory:");
    db.setSetting("planner.rules", { learnDoneDays: 14, focusDays: 7, effortFactor: 1 });
    seedIfEmpty(db);
    const wt = listSubjects(db).find((s) => s.code === "WT")!;
    addTopics(db, wt.id, [
      { title: "Zufallsvariablen", minutes: 120 },
      { title: "Grenzwertsätze", minutes: 120 },
    ]);
    return { db, wt };
  }

  it("rechnet den Stoffanteil aus erledigten Themen und Blöcken", () => {
    const { db, wt } = setup();
    const topic = db.get<{ id: number }>("SELECT id FROM topics WHERE subject_id = ? ORDER BY id LIMIT 1", wt.id)!;
    db.run(
      "INSERT INTO study_blocks(subject_id, topic_id, title, start_at, end_at, status, kind, created_at) VALUES(?, ?, ?, ?, ?, 'done', 'learn', ?)",
      wt.id,
      topic.id,
      "WT: Zufallsvariablen",
      at("2027-01-20", 9).toISOString(),
      at("2027-01-20", 10).toISOString(),
      now.toISOString(),
    );
    const p = examProgress(db, now, [], 14).find((x) => x.code === "WT")!;
    expect(p.percent).toBe(25); // 60 von 240 Minuten
    expect(p.status).toBe("im_plan");
    expect(p.learnDoneBy).toBe("2027-02-03");
    expect(examProgress(db, now, [{ code: "WT", missingMinutes: 90 }]).find((x) => x.code === "WT")).toMatchObject({ status: "hinterher", behindMinutes: 90 });
  });

  it("blickt morgens auf gestern zurück, mit Serie und Rekord", () => {
    const { db, wt } = setup();
    for (const d of ["2027-01-17", "2027-01-18", "2027-01-19", "2027-01-20"]) {
      time.addManualEntry(db, { subject_id: wt.id, start_at: at(d, 10).toISOString(), end_at: at(d, 11, 30).toISOString() });
    }
    const r = recapFor(db, "morning", now);
    expect(r).toMatchObject({ day: "gestern", date: "2027-01-20", minutes: 90, streak: 4, bestStreak: 4 });
    expect(r.avgMinutes).toBe(Math.round((3 * 90) / 7));
    expect(r.bySubject[0]).toMatchObject({ code: "WT", minutes: 90 });
  });

  it("baut ein Briefing mit Text, das die Mitteilung und Siri nutzen", async () => {
    const { db } = setup();
    const b = await buildBriefing(db, "morning", now);
    expect(b.story?.length).toBeGreaterThan(0);
    expect(b.recap?.day).toBe("gestern");
    expect(b.progress?.some((p) => p.code === "WT")).toBe(true);
    const t = pushText(b);
    expect(t.title).toMatch(/^Guten Morgen/);
    expect(b.story!.join(" ").startsWith(t.body)).toBe(true);
    expect(speakText(b)).toContain(b.story![0]);
    const id = saveBriefing(db, b);
    expect(id).toBeGreaterThan(0);
    expect(saveBriefing(db, b)).toBe(id);
  });
});
