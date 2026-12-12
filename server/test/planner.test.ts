import { describe, expect, it } from "vitest";
import { buildSlots, DEFAULT_RULES as NEW_RULES, planStudy, PlannerInput } from "../src/services/planner.js";

// Die älteren Tests prüfen den Planer ohne Fokuswoche, Stoffende und Zeitfaktor
const DEFAULT_RULES = { ...NEW_RULES, learnDoneDays: 0, focusDays: 0, effortFactor: 1 };
import { ymd } from "../src/lib/time.js";

const now = new Date(2027, 1, 1, 7, 0); // Mo 1.2.2027, 07:00
const exams = [
  { id: 1, subjectId: 1, label: "WT", startsAt: new Date(2027, 1, 17, 17, 30), durationMin: 120, reviewDays: 2 },
  { id: 2, subjectId: 2, label: "TGI", startsAt: new Date(2027, 2, 5, 8, 0), durationMin: 120, reviewDays: 2 },
];
const topics = [
  ...Array.from({ length: 8 }, (_, i) => ({ id: 100 + i, subjectId: 1, title: `WT Kapitel ${i + 1}`, remainingMinutes: 120, position: i })),
  ...Array.from({ length: 10 }, (_, i) => ({ id: 200 + i, subjectId: 2, title: `TGI Kapitel ${i + 1}`, remainingMinutes: 150, position: i })),
];

function input(extra: Partial<PlannerInput> = {}): PlannerInput {
  return { now, rules: DEFAULT_RULES, exams, topics, busy: [], ...extra };
}

describe("Lernplaner", () => {
  const plan = planStudy(input());

  it("plant alle Themen vor der Wiederholungsphase ein", () => {
    expect(plan.unplaced).toEqual([]);
    const wtLearn = plan.blocks.filter((b) => b.subjectId === 1 && b.kind === "learn");
    const last = wtLearn[wtLearn.length - 1];
    expect(last.end <= new Date(2027, 1, 15)).toBe(true);
    const wtMin = wtLearn.reduce((s, b) => s + (b.end.getTime() - b.start.getTime()) / 60000, 0);
    expect(wtMin).toBeGreaterThanOrEqual(8 * 120 - 8 * 10);
  });

  it("legt Wiederholungsblöcke in die letzten Tage vor der Klausur", () => {
    const prep = plan.blocks.filter((b) => b.kind === "exam_prep" && b.subjectId === 1 && b.title.includes("Wiederholung"));
    const days = new Set(prep.map((b) => ymd(b.start)));
    expect([...days].sort()).toEqual(["2027-02-15", "2027-02-16"]);
  });

  it("hält die Tagesregeln ein", () => {
    const perDay = new Map<string, number>();
    for (const b of plan.blocks) {
      perDay.set(ymd(b.start), (perDay.get(ymd(b.start)) ?? 0) + 1);
      expect(b.start.getHours()).toBeGreaterThanOrEqual(8);
      expect(b.end.getHours() * 60 + b.end.getMinutes()).toBeLessThanOrEqual(21 * 60);
      expect(b.start.getDay()).not.toBe(0); // Sonntag frei
    }
    // Klausurphase (21 Tage vor WT) läuft schon: bis zu examPhaseMaxBlocksPerDay
    for (const n of perDay.values()) expect(n).toBeLessThanOrEqual(DEFAULT_RULES.examPhaseMaxBlocksPerDay);
    const off = planStudy(input({ rules: { ...DEFAULT_RULES, examPhaseDays: 0 } }));
    const offDay = new Map<string, number>();
    for (const b of off.blocks) offDay.set(ymd(b.start), (offDay.get(ymd(b.start)) ?? 0) + 1);
    for (const n of offDay.values()) expect(n).toBeLessThanOrEqual(DEFAULT_RULES.maxBlocksPerDay);
  });

  it("überlappt keine Termine (inkl. Puffer) und keine anderen Blöcke", () => {
    const busy = [{ start: new Date(2027, 1, 2, 9, 45), end: new Date(2027, 1, 2, 11, 15) }];
    const p = planStudy(input({ busy }));
    for (const b of p.blocks) {
      for (const x of busy) {
        const overlap = b.start < new Date(x.end.getTime() + 15 * 60000) && b.end > new Date(x.start.getTime() - 15 * 60000);
        expect(overlap).toBe(false);
      }
    }
    const sorted = [...p.blocks].sort((a, b) => a.start.getTime() - b.start.getTime());
    for (let i = 1; i < sorted.length; i++) expect(sorted[i].start >= sorted[i - 1].end).toBe(true);
  });

  it("meldet Rückstand, wenn der Stoff nicht mehr passt", () => {
    const huge = topics.map((t) => ({ ...t, remainingMinutes: 900 }));
    const p = planStudy(input({ topics: huge }));
    expect(p.unplaced.length).toBeGreaterThan(0);
    expect(p.exams.find((e) => e.subjectId === 1)?.status).toBe("rueckstand");
  });

  it("plant Kurzwiederholungen ab ihrem Termin ein", () => {
    const reviews = [{ topicId: 100, subjectId: 1, title: "WT Kapitel 1", notBefore: new Date(2027, 1, 3, 8), minutes: 30 }];
    const p = planStudy(input({ reviews }));
    const r = p.blocks.find((b) => b.kind === "review");
    expect(r).toBeDefined();
    expect(r!.start >= new Date(2027, 1, 3, 8)).toBe(true);
    expect((r!.end.getTime() - r!.start.getTime()) / 60000).toBe(30);
  });

  it("verteilt beide Fächer statt erst eins komplett", () => {
    const firstWeek = plan.blocks.filter((b) => b.start < new Date(2027, 1, 8));
    const subjects = new Set(firstWeek.map((b) => b.subjectId));
    expect(subjects.size).toBe(2);
  });

  it("hält Klausurtage frei", () => {
    expect(plan.blocks.some((b) => ymd(b.start) === "2027-02-17")).toBe(false);
    expect(plan.blocks.some((b) => ymd(b.start) === "2027-03-05")).toBe(false);
    const slots = buildSlots(input({ rules: { ...DEFAULT_RULES, restOnExamDay: false } }), new Date(2027, 2, 6));
    const wtDay = slots.filter((x) => x.day === "2027-02-17");
    expect(wtDay.length).toBeGreaterThan(0);
    // auch ohne freien Tag: 90 min vor bis 60 min nach der Klausur (plus Puffer) nichts
    for (const b of wtDay) expect(b.end <= new Date(2027, 1, 17, 16, 0) || b.start >= new Date(2027, 1, 17, 20, 30)).toBe(true);
  });

  it("plant nach der Klausur keine Wiederholungen mehr für das Fach", () => {
    // Fach 3 hat keine anstehende Klausur (schon geschrieben), Fach 1 schon
    const reviews = [
      { topicId: 900, subjectId: 3, title: "Alte Klausur", notBefore: now, minutes: 30 },
      { topicId: 100, subjectId: 1, title: "WT Kapitel 1", notBefore: now, minutes: 30 },
    ];
    const r = planStudy(input({ reviews }));
    const rev = r.blocks.filter((b) => b.kind === "review");
    expect(rev.some((b) => b.subjectId === 3)).toBe(false);
    expect(rev.some((b) => b.subjectId === 1)).toBe(true);
  });

  it("beginnt am Wochenende später und plant zusätzliche Lerntage an freien Sonntagen", () => {
    const sat = plan.blocks.filter((b) => b.start.getDay() === 6);
    expect(sat.length).toBeGreaterThan(0);
    for (const b of sat) expect(b.start.getHours()).toBeGreaterThanOrEqual(10);
    expect(plan.blocks.some((b) => b.start.getDay() === 1 && b.start.getHours() === 8)).toBe(true);
    // früher Wochenendbeginn als Wochentag gilt nicht: dann zählt dayStart
    const early = planStudy(input({ rules: { ...DEFAULT_RULES, weekendStart: "06:00" } }));
    for (const b of early.blocks) expect(b.start.getHours()).toBeGreaterThanOrEqual(8);
    // Sonntag als zusätzlicher Lerntag (Rückstand auffangen): auch dort erst ab 10 Uhr
    const extra = planStudy(input({ extraDays: ["2027-02-07"] }));
    const sun = extra.blocks.filter((b) => ymd(b.start) === "2027-02-07");
    expect(sun.length).toBeGreaterThan(0);
    for (const b of sun) expect(b.start.getHours()).toBeGreaterThanOrEqual(10);
  });

  it("plant an freigenommenen Tagen nichts", () => {
    const off = planStudy(input({ daysOff: ["2027-02-02", "2027-02-03"] }));
    expect(off.blocks.some((b) => ["2027-02-02", "2027-02-03"].includes(ymd(b.start)))).toBe(false);
    expect(plan.blocks.some((b) => ymd(b.start) === "2027-02-02")).toBe(true);
    expect(off.unplaced).toEqual([]);
  });

  it("nutzt Blöcke voll und teilt sie genau auf die Themen auf", () => {
    const learn = plan.blocks.filter((b) => b.kind === "learn");
    const minutes = (b: { start: Date; end: Date }) => (b.end.getTime() - b.start.getTime()) / 60000;
    // Themen mit 120 bzw. 150 min werden nicht mehr in Stummel zerlegt
    expect(learn.filter((b) => minutes(b) < 60).length).toBe(0);
    const multi = learn.filter((b) => b.parts && b.parts.length > 1);
    expect(multi.length).toBeGreaterThan(0);
    for (const b of multi) {
      expect(b.parts!.reduce((s, x) => s + x.minutes, 0)).toBe(minutes(b));
      expect(b.title).toContain(" + ");
      expect(b.topicId).toBe(b.parts![0].topicId);
    }
    // Summe je Thema = geschätzte Dauer
    const perTopic = new Map<number, number>();
    for (const b of learn) for (const x of b.parts ?? [{ topicId: b.topicId, minutes: minutes(b) }]) perTopic.set(x.topicId!, (perTopic.get(x.topicId!) ?? 0) + x.minutes);
    for (const t of topics) expect(perTopic.get(t.id)).toBe(t.remainingMinutes);
  });

  it("füllt freie Zeit vor einer Klausur mit Altklausuren, wenn der Stoff durch ist", () => {
    const practice = plan.blocks.filter((b) => b.title.endsWith("Altklausur rechnen"));
    expect(practice.length).toBeGreaterThan(0);
    for (const b of practice) {
      const e = exams.find((x) => x.subjectId === b.subjectId)!;
      const days = (e.startsAt.getTime() - b.start.getTime()) / 86400000;
      expect(days).toBeLessThanOrEqual(DEFAULT_RULES.practiceDays + 1);
      expect(b.kind).toBe("exam_prep");
    }
    const none = planStudy(input({ rules: { ...DEFAULT_RULES, practiceDays: 0 } }));
    expect(none.blocks.some((b) => b.title.endsWith("Altklausur rechnen"))).toBe(false);
  });

  it("zieht ein Fach im Rückstand in der Klausurphase vor", () => {
    // Spät dran: 26.2., TGI-Klausur am 5.3. mit 20 Stunden offen, Lernzeit bis 2.3. (4 Tage)
    const late = new Date(2027, 1, 26, 9, 0);
    const p = planStudy(input({ now: late, exams: [exams[1]], topics: topics.filter((t) => t.subjectId === 2).slice(0, 8) }));
    expect(p.unplaced).toEqual([]);
    const perDay = new Map<string, number>();
    for (const b of p.blocks.filter((x) => x.kind === "learn")) perDay.set(ymd(b.start), (perDay.get(ymd(b.start)) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeGreaterThan(DEFAULT_RULES.maxSameSubjectPerDay);
    expect(p.exams[0].status).toBe("knapp");
  });

  it("zählt den Klausurtag nicht als Lernzeit und plant nach der letzten Klausur nichts", () => {
    const last = exams[exams.length - 1].startsAt;
    expect(plan.blocks.every((b) => b.end <= last)).toBe(true);
    expect(planStudy(input({ now: new Date(2027, 2, 6) })).blocks).toEqual([]);
  });

  describe("gleichmäßig über das Semester", () => {
    // Stand Mitte Dezember: viel Zeit bis zu den Klausuren
    const dec = new Date(2026, 11, 14, 7, 0);
    const weekOf = (d: Date) => ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)));
    const learnWeeks = (p: ReturnType<typeof planStudy>) => {
      const m = new Map<string, number>();
      for (const b of p.blocks.filter((x) => x.kind === "learn")) m.set(weekOf(b.start), (m.get(weekOf(b.start)) ?? 0) + 1);
      return m;
    };

    it("streckt den Stoff bis eine Woche vor die Wiederholungsphase statt alles in die ersten Wochen", () => {
      const p = planStudy(input({ now: dec }));
      expect(p.unplaced).toEqual([]);
      const weeks = learnWeeks(p);
      const counts = [...weeks.values()];
      const total = counts.reduce((a, c) => a + c, 0);
      expect(weeks.size).toBeGreaterThanOrEqual(8);
      expect(Math.max(...counts)).toBeLessThanOrEqual(Math.ceil(total * 0.2));
      // WT ist ungefähr eine Woche vor seiner Wiederholungsphase (15.02.) durch, nicht schon im Dezember
      const wtLast = p.blocks.filter((b) => b.subjectId === 1 && b.kind === "learn").pop()!;
      expect(wtLast.end > new Date(2027, 0, 31)).toBe(true);
      expect(wtLast.end <= new Date(2027, 1, 9)).toBe(true);
    });

    it("lernt mit spread aus so früh wie möglich", () => {
      const p = planStudy(input({ now: dec, rules: { ...DEFAULT_RULES, spread: false } }));
      const wtLast = p.blocks.filter((b) => b.subjectId === 1 && b.kind === "learn").pop()!;
      expect(wtLast.end < new Date(2027, 0, 1)).toBe(true);
    });

    it("schiebt bei täglichem Neuplanen ohne Lernen nichts immer weiter nach hinten", () => {
      // Jeden Abend neu planen, obwohl nichts gelernt wurde: der nächste Tag hat trotzdem Lernblöcke
      for (let day = 0; day < 10; day++) {
        const at = new Date(2026, 11, 14 + day, 22, 30);
        const p = planStudy(input({ now: at }));
        const next = new Date(2026, 11, 15 + day);
        const tomorrow = p.blocks.filter((b) => ymd(b.start) === ymd(next) && b.kind === "learn");
        if (next.getDay() !== 0) expect(tomorrow.length, ymd(next)).toBeGreaterThan(0);
      }
    });

    it("nutzt jede Lücke, wenn es knapp wird", () => {
      const tight = planStudy(input({ now: new Date(2027, 1, 8, 7, 0) }));
      expect(tight.unplaced).toEqual([]);
      const wtLearn = tight.blocks.filter((b) => b.subjectId === 1 && b.kind === "learn");
      expect(wtLearn.length).toBeGreaterThanOrEqual(6);
    });
  });

  describe("Mittagspause", () => {
    const day = new Date(2027, 1, 2); // Di 2.2.
    const at = (h: number, m = 0) => new Date(2027, 1, 2, h, m);
    const gapAtLunch = (busy: { start: Date; end: Date }[]) => {
      const taken = [...busy, ...buildSlots(input({ busy }), new Date(2027, 1, 3)).filter((s) => s.day === ymd(day))].sort((a, b) => a.start.getTime() - b.start.getTime());
      // irgendwo zwischen 11:30 und 14:00 liegen 45 Minuten ohne Block und ohne Termin
      for (let m = 11 * 60 + 30; m + 45 <= 14 * 60; m += 15) {
        const s = at(0, m);
        const e = at(0, m + 45);
        if (!taken.some((t) => t.start < e && t.end > s)) return true;
      }
      return false;
    };

    it("hält mittags 45 Minuten frei", () => {
      expect(gapAtLunch([])).toBe(true);
    });

    it("legt die Pause hinter eine Vorlesung, die bis 13 Uhr geht", () => {
      expect(gapAtLunch([{ start: at(11, 30), end: at(13) }])).toBe(true);
      const slots = buildSlots(input({ busy: [{ start: at(11, 30), end: at(13) }] }), new Date(2027, 1, 3)).filter((s) => s.day === ymd(day));
      expect(slots.some((s) => s.start < at(14) && s.end > at(13, 15))).toBe(false);
    });

    it("legt die Pause so, dass zwischen zwei Vorlesungen ein ganzer Block bleibt", () => {
      // Vorlesungen bis 11:15 und ab 14:00: frei 11:30–13:45. Pause um 12 ließe nur 60 Minuten übrig.
      const busy = [
        { start: at(9, 45), end: at(11, 15) },
        { start: at(14), end: at(15, 30) },
      ];
      const slots = buildSlots(input({ busy }), new Date(2027, 1, 3)).filter((s) => s.day === ymd(day) && s.start >= at(11) && s.end <= at(14));
      expect(slots.map((s) => [s.start.getHours() * 60 + s.start.getMinutes(), s.end.getHours() * 60 + s.end.getMinutes()])).toEqual([[12 * 60 + 15, 13 * 60 + 45]]);
      expect(gapAtLunch(busy)).toBe(true);
    });

    it("verschenkt am freien Tag keine Zeit vor der Pause", () => {
      const slots = buildSlots(input({ busy: [] }), new Date(2027, 1, 3)).filter((s) => s.day === ymd(day));
      // 8:00–9:30, 9:45–11:15, Pause, dann der dritte Block spätestens 12:45
      expect(slots[2].start <= at(12, 45)).toBe(true);
      expect(slots.slice(0, 3).every((s) => (s.end.getTime() - s.start.getTime()) / 60000 === 90)).toBe(true);
      expect(gapAtLunch([])).toBe(true);
    });

    it("lässt sich abschalten", () => {
      const slots = buildSlots(input({ rules: { ...DEFAULT_RULES, lunchBreak: false } }), new Date(2027, 1, 3)).filter((s) => s.day === ymd(day));
      expect(slots.some((s) => s.start <= at(12) && s.end >= at(12, 45))).toBe(true);
    });
  });
});

describe("Stoff zwei Wochen vorher durch, letzte Woche Fokus auf eine Klausur", () => {
  // Die echten vier Klausuren im WS 26/27, Planung ab Mitte Dezember
  const dec = new Date(2026, 11, 14, 7, 0);
  const four = [
    { id: 1, subjectId: 1, label: "WT", startsAt: new Date(2027, 1, 17, 17, 30), durationMin: 120, reviewDays: 2 },
    { id: 2, subjectId: 2, label: "TGI", startsAt: new Date(2027, 2, 5, 8, 0), durationMin: 120, reviewDays: 2 },
    { id: 3, subjectId: 3, label: "OS", startsAt: new Date(2027, 2, 17, 15, 0), durationMin: 120, reviewDays: 2 },
    { id: 4, subjectId: 4, label: "TI", startsAt: new Date(2027, 2, 25, 8, 0), durationMin: 120, reviewDays: 2 },
  ];
  const stoff = [1, 2, 3, 4].flatMap((sid) => Array.from({ length: 15 }, (_, i) => ({ id: sid * 100 + i, subjectId: sid, title: `K${i + 1}`, remainingMinutes: 180, position: i })));
  const p = planStudy({ now: dec, rules: NEW_RULES, exams: four, topics: stoff, busy: [] });
  const dayOf = (d: Date) => ymd(d);

  it("plant alles ein", () => {
    expect(p.unplaced).toEqual([]);
  });

  it("ist mit neuem Stoff 14 Tage vor jeder Klausur durch", () => {
    for (const e of four) {
      const learn = p.blocks.filter((b) => b.subjectId === e.subjectId && b.kind === "learn");
      const limit = new Date(e.startsAt.getFullYear(), e.startsAt.getMonth(), e.startsAt.getDate() - 14);
      expect(learn.every((b) => b.end <= limit)).toBe(true);
    }
  });

  it("plant in der Woche vor einer Klausur nur dieses Fach", () => {
    for (const e of four) {
      const from = ymd(new Date(e.startsAt.getFullYear(), e.startsAt.getMonth(), e.startsAt.getDate() - 7));
      const to = ymd(e.startsAt);
      // Fokuswochen überlappen nicht mit einer früheren Klausur? Dann gilt die frühere.
      const earlier = four.filter((x) => x.startsAt < e.startsAt).map((x) => ymd(x.startsAt));
      const days = p.blocks.filter((b) => dayOf(b.start) >= from && dayOf(b.start) < to && !earlier.some((d) => dayOf(b.start) <= d));
      expect(days.length).toBeGreaterThan(0);
      expect(days.every((b) => b.subjectId === e.subjectId)).toBe(true);
    }
  });

  it("gibt dem Fokusfach mehr als zwei Blöcke am Tag", () => {
    const wt = p.blocks.filter((b) => b.subjectId === 1 && b.kind === "exam_prep" && dayOf(b.start) >= "2027-02-10" && dayOf(b.start) < "2027-02-17");
    const perDay = new Map<string, number>();
    for (const b of wt) perDay.set(dayOf(b.start), (perDay.get(dayOf(b.start)) ?? 0) + 1);
    expect(Math.max(...perDay.values())).toBeGreaterThan(2);
  });

  it("teilt die Fokuswoche zwischen RO und DT, wenn beide am selben Tag geschrieben werden", () => {
    const withDt = [...four, { id: 5, subjectId: 5, label: "DT", startsAt: new Date(2027, 2, 25, 8, 0), durationMin: 120, reviewDays: 2 }];
    const topics = [...stoff, ...Array.from({ length: 8 }, (_, i) => ({ id: 500 + i, subjectId: 5, title: `DT${i + 1}`, remainingMinutes: 120, position: i }))];
    const q = planStudy({ now: dec, rules: NEW_RULES, exams: withDt, topics, busy: [] });
    expect(q.unplaced).toEqual([]);
    const week = q.blocks.filter((b) => dayOf(b.start) >= "2027-03-18" && dayOf(b.start) < "2027-03-25");
    const ro = week.filter((b) => b.subjectId === 4).length;
    const dt = week.filter((b) => b.subjectId === 5).length;
    expect(week.every((b) => b.subjectId === 4 || b.subjectId === 5)).toBe(true);
    expect(ro).toBeGreaterThan(2);
    expect(dt).toBeGreaterThan(2);
    // ungefähr hälftig
    expect(Math.abs(ro - dt)).toBeLessThanOrEqual(Math.max(2, Math.round((ro + dt) / 4)));
  });

  it("lässt ein Fach im Rückstand trotzdem in die Fokuswoche", () => {
    const viel = stoff.map((t) => (t.subjectId === 2 ? { ...t, remainingMinutes: 900 } : t));
    const q = planStudy({ now: dec, rules: NEW_RULES, exams: four, topics: viel, busy: [] });
    const tgiInWtWeek = q.blocks.filter((b) => b.subjectId === 2 && dayOf(b.start) >= "2027-02-10" && dayOf(b.start) < "2027-02-17");
    expect(tgiInWtWeek.length).toBeGreaterThan(0);
  });
});

describe("PSE-Arbeitsblöcke", () => {
  const dec = new Date(2026, 11, 14, 7, 0);
  const four = [
    { id: 1, subjectId: 1, label: "WT", startsAt: new Date(2027, 1, 17, 17, 30), durationMin: 120, reviewDays: 2 },
    { id: 2, subjectId: 2, label: "TGI", startsAt: new Date(2027, 2, 5, 8, 0), durationMin: 120, reviewDays: 2 },
    { id: 3, subjectId: 3, label: "OS", startsAt: new Date(2027, 2, 17, 15, 0), durationMin: 120, reviewDays: 2 },
    { id: 4, subjectId: 4, label: "TI", startsAt: new Date(2027, 2, 25, 8, 0), durationMin: 120, reviewDays: 2 },
  ];
  const stoff = [1, 2, 3, 4].flatMap((sid) => Array.from({ length: 12 }, (_, i) => ({ id: sid * 100 + i, subjectId: sid, title: `K${i + 1}`, remainingMinutes: 180, position: i })));
  const pse = { subjectId: 9, label: "PSE", weeklyMinutes: 360, doneThisWeekMinutes: 0, milestones: [{ title: "Zwischenpräsentation", due: new Date(2027, 0, 29) }, { title: "Abschlusspräsentation", due: new Date(2027, 2, 31) }] };
  const p = planStudy({ now: dec, rules: NEW_RULES, exams: four, topics: stoff, busy: [], projects: [pse] });
  const projectBlocks = p.blocks.filter((b) => b.kind === "project");
  const minutesBetween = (from: Date, to: Date) => projectBlocks.filter((b) => b.start >= from && b.start < to).reduce((s, b) => s + (b.end.getTime() - b.start.getTime()) / 60000, 0);

  it("plant jede Woche ungefähr das Wochenziel", () => {
    // Woche 4.–10.1.: normale Woche ohne Präsentation
    const m = minutesBetween(new Date(2027, 0, 4), new Date(2027, 0, 11));
    expect(m).toBeGreaterThanOrEqual(270);
    expect(m).toBeLessThanOrEqual(450);
    expect(p.unplaced).toEqual([]);
  });

  it("legt vor der Zwischenpräsentation mehr drauf und am Tag selbst nichts", () => {
    const before = minutesBetween(new Date(2027, 0, 22), new Date(2027, 0, 29));
    expect(before).toBeGreaterThan(minutesBetween(new Date(2027, 0, 4), new Date(2027, 0, 11)));
    expect(projectBlocks.some((b) => ymd(b.start) === "2027-01-29")).toBe(false);
    expect(projectBlocks.filter((b) => b.start >= new Date(2027, 0, 22) && b.start < new Date(2027, 0, 29)).every((b) => b.title === "PSE: Zwischenpräsentation vorbereiten")).toBe(true);
  });

  it("weicht den Fokuswochen aus und arbeitet nach der letzten Klausur bis zur Abschlusspräsentation", () => {
    // Fokuswoche WT 10.–16.2.: kein PSE
    expect(minutesBetween(new Date(2027, 1, 10), new Date(2027, 1, 17))).toBe(0);
    // nach der TI-Klausur (25.3.) bis 30.3. wieder PSE
    expect(minutesBetween(new Date(2027, 2, 26), new Date(2027, 2, 31))).toBeGreaterThan(0);
    expect(projectBlocks.some((b) => b.start >= new Date(2027, 2, 31))).toBe(false);
  });
});
