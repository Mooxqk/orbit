import { afterEach, describe, expect, it, vi } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { ymd } from "../src/lib/time.js";
import { DEFAULT_RULES, planStudy, SHEET_LEAD_DAYS, sheetDeadlines, type PlannerInput, type PlannerSheet } from "../src/services/planner.js";
import { createSheet, deleteSheet, updateSheet } from "../src/services/sheets.js";
import { plannerSheets, setSubjectSheetMinutes, sheetEstimate, SHEET_DEFAULT_MINUTES } from "../src/services/sheet-plan.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan, getBlock, hasPlanWork, replanAfterSheetChange, setBlockStatus, StudyBlock } from "../src/services/study.js";
import { explainBlock } from "../src/services/why.js";

const now = new Date("2027-02-01T07:00:00+01:00"); // Mo
const minutes = (b: { start: Date; end: Date }) => (b.end.getTime() - b.start.getTime()) / 60_000;

function plannerInput(extra: Partial<PlannerInput> = {}): PlannerInput {
  return {
    now,
    rules: { ...DEFAULT_RULES, learnDoneDays: 0, focusDays: 0, effortFactor: 1 },
    exams: [{ id: 1, subjectId: 1, label: "WT", startsAt: new Date("2027-02-17T17:30:00+01:00"), durationMin: 120, reviewDays: 2 }],
    topics: Array.from({ length: 4 }, (_, i) => ({ id: 100 + i, subjectId: 1, title: `WT Kapitel ${i + 1}`, remainingMinutes: 120, position: i })),
    busy: [],
    ...extra,
  };
}

function sheetIn(extra: Partial<PlannerSheet> = {}): PlannerSheet {
  return { id: 7, subjectId: 2, code: "TGI", label: "Blatt 7", due: new Date("2027-02-05T12:00:00+01:00"), allDay: false, minutes: 180, started: false, ...extra };
}

describe("Planer: Übungsblätter", () => {
  it("legt die Arbeit am Blatt vor die Abgabe, mit dem Blatt am Block", () => {
    const s = sheetIn();
    const plan = planStudy(plannerInput({ sheets: [s] }));
    const blocks = plan.blocks.filter((b) => b.kind === "sheet");
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks.every((b) => b.sheetId === 7 && b.subjectId === 2 && b.title === "TGI: Blatt 7 bearbeiten")).toBe(true);
    expect(blocks.every((b) => b.end <= sheetDeadlines(s).hard)).toBe(true);
    const total = blocks.reduce((sum, b) => sum + minutes(b), 0);
    expect(total).toBeGreaterThanOrEqual(180);
    expect(total).toBeLessThanOrEqual(180 + 45);
    expect(plan.unplaced.filter((u) => u.sheetId)).toEqual([]);
  });

  it("verteilt auf mehrere Tage und lässt den Abgabetag frei, solange Zeit bleibt", () => {
    const plan = planStudy(plannerInput({ sheets: [sheetIn()] }));
    const days = new Set(plan.blocks.filter((b) => b.kind === "sheet").map((b) => ymd(b.start)));
    expect(days.size).toBeGreaterThanOrEqual(2);
    expect(days.has("2027-02-05")).toBe(false);
  });

  it("beginnt erst eine Woche vor der Abgabe", () => {
    const due = new Date("2027-02-19T12:00:00+01:00");
    const plan = planStudy(plannerInput({ sheets: [sheetIn({ due })] }));
    const blocks = plan.blocks.filter((b) => b.kind === "sheet");
    expect(blocks.length).toBeGreaterThan(0);
    const earliest = new Date(due);
    earliest.setHours(0, 0, 0, 0);
    earliest.setDate(earliest.getDate() - SHEET_LEAD_DAYS);
    expect(blocks.every((b) => b.start >= earliest)).toBe(true);
  });

  it("plant ein angefangenes Blatt ab sofort", () => {
    const due = new Date("2027-02-19T12:00:00+01:00");
    const plan = planStudy(plannerInput({ sheets: [sheetIn({ due, started: true })] }));
    const first = plan.blocks.find((b) => b.kind === "sheet");
    expect(first).toBeTruthy();
    expect(ymd(first!.start)).toBe("2027-02-01");
  });

  it("plant nichts für ein Blatt ohne offenen Aufwand", () => {
    const plan = planStudy(plannerInput({ sheets: [sheetIn({ minutes: 5 })] }));
    expect(plan.blocks.some((b) => b.kind === "sheet")).toBe(false);
  });

  it("plant auch ohne Klausur", () => {
    const plan = planStudy(plannerInput({ exams: [], topics: [], sheets: [sheetIn()] }));
    expect(plan.blocks.length).toBeGreaterThan(0);
    expect(plan.blocks.every((b) => b.kind === "sheet")).toBe(true);
    expect(planStudy(plannerInput({ exams: [], topics: [] })).blocks).toEqual([]);
  });

  it("ganztägige Abgabe: Arbeit bis zum Vortag, der Tag selbst nur als Reserve", () => {
    const due = new Date("2027-02-03T00:00:00+01:00");
    const plan = planStudy(plannerInput({ sheets: [sheetIn({ due, allDay: true })] }));
    const blocks = plan.blocks.filter((b) => b.kind === "sheet");
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((b) => ymd(b.start) < "2027-02-04")).toBe(true);
    expect(blocks.some((b) => ymd(b.start) === "2027-02-03")).toBe(false);
  });

  it("meldet, was nicht mehr passt, ohne die Klausur-Ampel zu stören", () => {
    // Alles ist belegt außer einem Fenster: das Blatt passt nicht ganz
    const busy = [{ start: new Date("2027-02-01T08:00:00+01:00"), end: new Date("2027-02-05T23:00:00+01:00") }];
    const plan = planStudy(plannerInput({ busy, sheets: [sheetIn({ minutes: 600 })] }));
    const missing = plan.unplaced.filter((u) => u.sheetId === 7);
    expect(missing.length).toBe(1);
    expect(missing[0].minutes).toBeGreaterThan(10);
    expect(plan.exams.find((e) => e.subjectId === 2)).toBeUndefined();
    expect(plan.exams.find((e) => e.subjectId === 1)?.status).not.toBe("rueckstand");
  });

  it("ändert beim Neuplanen mit dem alten Plan nichts", () => {
    const first = planStudy(plannerInput({ sheets: [sheetIn()] }));
    const previous = first.blocks.map((b) => ({ start: b.start, subjectId: b.subjectId, kind: b.kind, sheetId: b.sheetId ?? null }));
    const again = planStudy(plannerInput({ sheets: [sheetIn()], previous }));
    const key = (p: typeof first) => p.blocks.map((b) => `${b.start.toISOString()}|${b.kind}|${b.sheetId ?? ""}`);
    expect(key(again)).toEqual(key(first));
  });

  it("zwei Blätter mit verschiedenen Fristen: das frühere bekommt seine Blöcke zuerst", () => {
    const early = sheetIn({ id: 1, label: "Blatt 1", due: new Date("2027-02-03T12:00:00+01:00"), minutes: 90 });
    const late = sheetIn({ id: 2, label: "Blatt 2", due: new Date("2027-02-08T12:00:00+01:00"), minutes: 90 });
    const plan = planStudy(plannerInput({ sheets: [late, early] }));
    for (const s of [early, late]) {
      const own = plan.blocks.filter((b) => b.sheetId === s.id);
      expect(own.length).toBeGreaterThan(0);
      expect(own.every((b) => b.end <= sheetDeadlines(s).hard)).toBe(true);
    }
  });
});

/* ------------------------------------------------------------ mit Datenbank und Google */

function fakeGoogle() {
  const events = new Set<string>();
  const calls: string[] = [];
  let n = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const path = url.pathname.replace(/^\/calendar\/v3/, "");
      const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
      if (method === "POST" && /\/events$/.test(path)) {
        const id = `ev${++n}`;
        events.add(id);
        calls.push("POST");
        return json({ id });
      }
      if (method === "DELETE") {
        calls.push("DELETE");
        events.delete(decodeURIComponent(path.split("/").pop()!));
        return new Response(null, { status: 204 });
      }
      if (method === "PATCH") return json({});
      if (path.includes("calendarList") || path.endsWith("/events")) return json({ items: [] });
      return json({});
    }),
  );
  return { events, calls };
}

function setup() {
  const db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("google.tokens", { access_token: "t", refresh_token: "r", expires_at: Date.now() + 3_600_000 });
  db.setSetting("google.orbitCalendarId", "orbit-cal");
  db.setSetting("google.selectedCalendars", []);
  const wt = listSubjects(db).find((x) => x.code === "WT")!;
  const tgi = listSubjects(db).find((x) => x.code === "TGI")!;
  addTopics(db, wt.id, Array.from({ length: 4 }, (_, i) => ({ title: `WT Kapitel ${i + 1}`, minutes: 120 })));
  return { db, wt, tgi };
}

const sheetBlocks = (db: Db, status = "planned") => db.all<StudyBlock>("SELECT * FROM study_blocks WHERE kind = 'sheet' AND status = ? ORDER BY start_at", status);
const plannedRows = (db: Db) => db.all<{ gcal_event_id: string | null }>("SELECT gcal_event_id FROM study_blocks WHERE status = 'planned'");

afterEach(() => vi.unstubAllGlobals());

describe("Übungsblätter im Lernplan (Datenbank, Google-Kalender)", () => {
  it("plant offene Blätter ein, räumt sie nach der Abgabe weg und lässt keine Kalendereinträge liegen", async () => {
    const g = fakeGoogle();
    const { db, tgi } = setup();
    const sheet = createSheet(db, { subject_id: tgi.id, number: 7, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 180 }, now);
    expect(hasPlanWork(db, now)).toBe(true);

    const r = await applyPlan(db, now);
    expect(r.synced).toBe(true);
    const blocks = sheetBlocks(db);
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks.every((b) => b.sheet_id === sheet.id && b.subject_id === tgi.id)).toBe(true);
    expect(blocks.every((b) => new Date(b.end_at) <= new Date("2027-02-05T11:30:00+01:00"))).toBe(true);
    expect(g.events.size).toBe(plannedRows(db).length);

    // Abgegeben: die Blöcke verschwinden, auch im Kalender, die anderen Blöcke bleiben
    const others = db.get<{ c: number }>("SELECT COUNT(*) AS c FROM study_blocks WHERE kind != 'sheet' AND status = 'planned'")!.c;
    updateSheet(db, sheet.id, { status: "submitted" }, now);
    const after = await replanAfterSheetChange(db, now);
    expect(after.replanned).toBe(true);
    expect(sheetBlocks(db)).toEqual([]);
    expect(plannedRows(db).length).toBeGreaterThanOrEqual(others - 2);
    expect(plannedRows(db).every((x) => x.gcal_event_id)).toBe(true);
    expect(g.events.size).toBe(plannedRows(db).length);
  });

  it("zählt erledigte Blöcke vom Aufwand ab und plant nicht doppelt", async () => {
    fakeGoogle();
    const { db, tgi } = setup();
    const sheet = createSheet(db, { subject_id: tgi.id, number: 3, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 180 }, now);
    await applyPlan(db, now);
    const first = sheetBlocks(db)[0];
    const firstMinutes = (new Date(first.end_at).getTime() - new Date(first.start_at).getTime()) / 60_000;
    await setBlockStatus(db, first.id, "done", now);
    expect(plannerSheets(db, now)[0].minutes).toBe(Math.round(180 - firstMinutes));
    await applyPlan(db, now);
    const planned = sheetBlocks(db).reduce((s, b) => s + (new Date(b.end_at).getTime() - new Date(b.start_at).getTime()) / 60_000, 0);
    expect(planned + firstMinutes).toBeGreaterThanOrEqual(180);
    expect(planned + firstMinutes).toBeLessThanOrEqual(180 + 45);
    expect(sheet.id).toBeGreaterThan(0);
  });

  it("zwei Neuplanungen gleichzeitig legen keine doppelten Kalendereinträge an", async () => {
    const g = fakeGoogle();
    const { db, tgi } = setup();
    createSheet(db, { subject_id: tgi.id, number: 1, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 120 }, now);
    await applyPlan(db, now);
    const extra = createSheet(db, { subject_id: tgi.id, number: 2, due_at: "2027-02-08T12:00:00+01:00", est_minutes: 120 }, now);
    await Promise.all([replanAfterSheetChange(db, now), replanAfterSheetChange(db, now), applyPlan(db, now)]);
    const rows = plannedRows(db);
    expect(rows.every((r) => r.gcal_event_id)).toBe(true);
    expect(new Set(rows.map((r) => r.gcal_event_id)).size).toBe(rows.length);
    expect(g.events.size).toBe(rows.length);
    expect(sheetBlocks(db).some((b) => b.sheet_id === extra.id)).toBe(true);
  });

  it("verschobene Abgabe und gelöschtes Blatt: Plan folgt", async () => {
    const g = fakeGoogle();
    const { db, tgi } = setup();
    const sheet = createSheet(db, { subject_id: tgi.id, number: 4, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 120 }, now);
    await applyPlan(db, now);
    updateSheet(db, sheet.id, { due_at: "2027-02-12T12:00:00+01:00" }, now);
    await replanAfterSheetChange(db, now);
    expect(sheetBlocks(db).every((b) => new Date(b.end_at) <= new Date("2027-02-12T11:30:00+01:00"))).toBe(true);
    expect(g.events.size).toBe(plannedRows(db).length);

    deleteSheet(db, sheet.id);
    await replanAfterSheetChange(db, now);
    expect(db.all("SELECT id FROM study_blocks WHERE kind = 'sheet'")).toEqual([]);
    expect(g.events.size).toBe(plannedRows(db).length);
  });

  it("räumt auch ohne laufenden Plan die Blöcke erledigter Blätter weg (angeheftete eingeschlossen)", async () => {
    const g = fakeGoogle();
    const { db, tgi } = setup();
    const sheet = createSheet(db, { subject_id: tgi.id, number: 5, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 120 }, now);
    await applyPlan(db, now);
    db.run("UPDATE study_blocks SET pinned = 1 WHERE kind = 'sheet'");
    db.setSetting("planner.autoReplan", false);
    updateSheet(db, sheet.id, { status: "graded", points: 18 }, now);
    const r = await replanAfterSheetChange(db, now);
    expect(r.replanned).toBe(false);
    expect(r.removed).toBeGreaterThan(0);
    expect(sheetBlocks(db)).toEqual([]);
    expect(g.events.size).toBe(plannedRows(db).length);
  });

  it("nimmt den Aufwand vom Blatt, dann vom Fach, sonst den Standard", () => {
    const { db, tgi } = setup();
    const own = createSheet(db, { subject_id: tgi.id, number: 1, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 240 }, now);
    const plain = createSheet(db, { subject_id: tgi.id, number: 2, due_at: "2027-02-06T12:00:00+01:00" }, now);
    expect(plannerSheets(db, now).map((s) => s.minutes)).toEqual([240, SHEET_DEFAULT_MINUTES]);
    setSubjectSheetMinutes(db, tgi.id, 100);
    expect(plannerSheets(db, now).map((s) => s.minutes)).toEqual([240, 100]);
    expect(sheetEstimate(plain, { [tgi.id]: 100 })).toEqual({ minutes: 100, source: "subject" });
    expect(sheetEstimate(own, {}).source).toBe("sheet");
    setSubjectSheetMinutes(db, tgi.id, null);
    expect(sheetEstimate(plain, {}).source).toBe("default");
  });

  it("ignoriert Blätter ohne Abgabe, bewertete, übersprungene, „zählt nicht“ und vergangene", () => {
    const { db, tgi } = setup();
    const due = "2027-02-05T12:00:00+01:00";
    createSheet(db, { subject_id: tgi.id, number: 1 }, now);
    createSheet(db, { subject_id: tgi.id, number: 2, due_at: due, status: "graded" }, now);
    createSheet(db, { subject_id: tgi.id, number: 3, due_at: due, status: "skipped" }, now);
    createSheet(db, { subject_id: tgi.id, number: 4, due_at: due, kind: "excluded" }, now);
    createSheet(db, { subject_id: tgi.id, number: 5, due_at: "2027-01-20T12:00:00+01:00" }, now);
    createSheet(db, { subject_id: tgi.id, number: 6, due_at: due }, now);
    expect(plannerSheets(db, now).map((s) => s.label)).toEqual(["Blatt 6"]);
  });

  it("ganztägig fällige Blätter gelten bis Ende des Tages", () => {
    const { db, tgi } = setup();
    createSheet(db, { subject_id: tgi.id, number: 1, due_at: "2027-02-01T00:00:00+01:00", due_all_day: true }, now);
    expect(plannerSheets(db, now).length).toBe(1);
    expect(plannerSheets(db, new Date("2027-02-02T07:00:00+01:00")).length).toBe(0);
  });

  it("erklärt den Block mit Blatt, Abgabe und Link", async () => {
    fakeGoogle();
    const { db, tgi } = setup();
    const sheet = createSheet(db, { subject_id: tgi.id, number: 7, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 180 }, now);
    await applyPlan(db, now);
    const b = sheetBlocks(db)[0];
    const why = explainBlock(db, b.id, now)!;
    expect(why.link).toEqual({ label: "TGI Blatt 7 öffnen", url: `/blaetter?blatt=${sheet.id}` });
    expect(why.sentences.join(" ")).toContain("Blatt 7");
    expect(why.sentences.join(" ")).toContain("fällig");
    expect(why.facts.map((f) => f.label)).toEqual(expect.arrayContaining(["Abgabe", "Aufwand", "Noch offen"]));
    // Blatt weg, Block noch da: freundlicher Hinweis statt Fehler
    db.run("UPDATE study_blocks SET sheet_id = NULL WHERE id = ?", b.id);
    expect(explainBlock(db, b.id, now)!.sentences.join(" ")).toContain("gibt es nicht mehr");
    expect(getBlock(db, b.id)?.kind).toBe("sheet");
  });

  it("zählt die Blätter in der Wochenübersicht pro Fach mit", async () => {
    fakeGoogle();
    const { db, tgi } = setup();
    createSheet(db, { subject_id: tgi.id, number: 8, due_at: "2027-02-05T12:00:00+01:00", est_minutes: 180 }, now);
    await applyPlan(db, now);
    const week = db.all<{ subject_id: number }>("SELECT subject_id FROM study_blocks WHERE start_at >= ? AND start_at < ? AND status != 'skipped'", "2027-02-01T00:00:00+01:00", "2027-02-08T00:00:00+01:00");
    expect(week.some((x) => x.subject_id === tgi.id)).toBe(true);
  });
});

/* ------------------------------------------------------------ Schnittstelle */

describe("Blätter-API mit Aufwand", () => {
  it("speichert den Aufwand am Blatt und pro Fach und prüft die Grenzen", async () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    db.setSetting("auth.passwordHash", hashPassword("geheim"));
    const app = createApp(db, "/nonexistent");
    const login = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const req = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json().catch(() => null)) as any };
    };
    const tgi = listSubjects(db).find((x) => x.code === "TGI")!;
    const created = await req("POST", "/api/sheets", { subject_id: tgi.id, number: 1, due_at: "2027-03-01T12:00:00+01:00", est_minutes: 150 });
    expect(created.status).toBe(201);
    expect(created.json.est_minutes).toBe(150);
    expect((await req("PUT", `/api/sheets/${created.json.id}`, { est_minutes: 5 })).status).toBe(400);
    expect((await req("PUT", `/api/sheets/${created.json.id}`, { est_minutes: 99999 })).status).toBe(400);
    const ok = await req("PUT", `/api/sheets/${created.json.id}`, { est_minutes: null });
    expect(ok.json.est_minutes).toBeNull();
    expect((await req("PUT", `/api/sheets/minutes/${tgi.id}`, { minutes: 90 })).json.sheetMinutes).toEqual({ [tgi.id]: 90 });
    expect((await req("PUT", `/api/sheets/minutes/${tgi.id}`, { minutes: 3 })).status).toBe(400);
    const list = await req("GET", "/api/sheets");
    expect(list.json.sheetMinutes).toEqual({ [tgi.id]: 90 });
    expect(list.json.sheets[0].est).toEqual({ minutes: 90, source: "subject" });
  });
});
