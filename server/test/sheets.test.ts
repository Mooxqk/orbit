import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { config } from "../src/config.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { GOALS_HIDDEN, sheetNumber, statusFromNotion, summarizeSubject, type Sheet, type SheetGoal } from "../src/services/sheets.js";
import { addPage, createMockState, schema, startMockNotion, val, type MockState } from "../scripts/mock-notion.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = "";
let mock: Awaited<ReturnType<typeof startMockNotion>>;
let state: MockState;

async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

const sid = (code: string) => listSubjects(db).find((s) => s.code === code)!.id;
const TASKS = "40d912a3-1c17-80fb-9ca7-000be8f63389";
const SCHEIN = "414912a3-1c17-80cb-b828-000ba5c07f28";
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

function sheet(p: Partial<Sheet>): Sheet {
  return { id: 1, subject_id: 1, number: null, title: "Blatt", due_at: null, due_all_day: 0, points: null, max_points: 20, status: "open", kind: "normal", note: null, est_minutes: null, notion_id: null, notion_url: null, notion_edited_at: null, created_at: "", updated_at: "", ...p };
}

beforeAll(async () => {
  // Nachbau von Max' Notion: Aufgaben mit Typ, Erreicht, Maximal, Deadline, Status und Relation zum Schein
  state = createMockState("t");
  state.sources.push({
    id: SCHEIN,
    databaseId: "414912a3-1c17-80b9-aa4c-e98d4038845d",
    title: "Übungsschein Fortschritt",
    properties: { Modul: schema("title"), Punkteziel: schema("number") },
  });
  state.sources.push({
    id: TASKS,
    databaseId: "40d912a3-1c17-80fb-0000-000000000000",
    title: "Aufgaben",
    properties: {
      Aufgabe: schema("title"),
      Type: schema("select", ["Aufgabe", "Übungsblatt", "Projekt"]),
      Modul: schema("select", ["OS", "WT", "PSE", "TGI", "RO"]),
      Erreicht: schema("number"),
      Maximal: schema("number"),
      Deadline: schema("date"),
      Status: schema("status", ["Nicht begonnen", "In Bearbeitung", "Abgegeben", "Bewertet", "Erledigt", "WASTED"], [
        { name: "To-do", options: ["Nicht begonnen"] },
        { name: "In progress", options: ["In Bearbeitung", "Abgegeben"] },
        { name: "Complete", options: ["Bewertet", "Erledigt", "WASTED"] },
      ]),
      Schein: { type: "relation", relation: { data_source_id: SCHEIN, database_id: "414912a3-1c17-80b9-aa4c-e98d4038845d" } },
    },
  });
  const tgi = addPage(state, SCHEIN, { Modul: val("title", "TGI"), Punkteziel: val("number", 120) });
  addPage(state, SCHEIN, { Modul: val("title", "WT"), Punkteziel: val("number", 60) });
  const rel = (id: string) => ({ type: "relation", relation: [{ id }] });
  for (let i = 1; i <= 4; i++) {
    addPage(state, TASKS, {
      Aufgabe: val("title", `TGI - Übungsblatt ${i}`),
      Type: val("select", "Übungsblatt"),
      Modul: val("select", "TGI"),
      Erreicht: val("number", i < 4 ? 15 : null),
      Maximal: val("number", 20),
      Deadline: val("date", day(i * 7 - 21)),
      Status: val("status", i < 4 ? "Bewertet" : "In Bearbeitung"),
      Schein: rel(tgi.id),
    });
  }
  // Max' WT-Blätter heißen alle gleich, ohne Nummer
  for (const [d, e] of [[-14, 10], [0, null]] as const) {
    addPage(state, TASKS, { Aufgabe: val("title", "WT-Übungsblatt"), Type: val("select", "Übungsblatt"), Modul: val("select", "WT"), Erreicht: val("number", e), Maximal: val("number", 16), Deadline: val("date", day(d)), Status: val("status", e ? "Bewertet" : "Abgegeben") });
  }
  addPage(state, TASKS, { Aufgabe: val("title", "Mensa-Karte aufladen"), Type: val("select", "Aufgabe"), Status: val("status", "Nicht begonnen") });
  mock = await startMockNotion(state);
  config.notion.apiUrl = mock.url;
  db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("auth.passwordHash", hashPassword("geheim"));
  app = createApp(db, "/nonexistent");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  cookie = r.headers.get("set-cookie")!.split(";")[0];
});

afterAll(async () => {
  config.notion.token = undefined;
  await mock.close();
});

describe("Übungsblätter-Helfer", () => {
  it("liest die Blattnummer", () => {
    expect(sheetNumber("TGI - Übungsblatt 7")).toBe(7);
    expect(sheetNumber("WT-Übungsblatt 03")).toBe(3);
    expect(sheetNumber("Blatt 12")).toBe(12);
    expect(sheetNumber("OS Übung 4 Lösung")).toBe(4);
    expect(sheetNumber("Präsentation")).toBeNull();
  });
  it("übersetzt Notion-Status", () => {
    expect(statusFromNotion("Nicht begonnen", false)).toBe("open");
    expect(statusFromNotion("In Bearbeitung", false)).toBe("working");
    expect(statusFromNotion("Abgegeben", false)).toBe("submitted");
    expect(statusFromNotion("Bewertet", true)).toBe("graded");
    expect(statusFromNotion("WASTED", false)).toBe("skipped");
    expect(statusFromNotion("Erledigt", false)).toBe("submitted");
    expect(statusFromNotion("Erledigt", true)).toBe("graded");
  });
  it("rechnet aus, wie viel pro Blatt noch nötig ist", () => {
    const sub = { id: 1, code: "TGI", name: "TGI", color: "#000" };
    const list = [sheet({ points: 15 }), sheet({ points: 10 }), sheet({ points: null, status: "skipped" }), sheet({}), sheet({})];
    // 12 Blätter erwartet, 50 % von 12 × 20 = 120 Punkte nötig, 25 gesammelt, 9 Blätter offen (2 bekannt + 7 erwartet)
    const s = summarizeSubject(sub, list, { subject_id: 1, target_points: null, target_pct: 50, expected_sheets: 12, notion_id: null, updated_at: "" });
    expect(s).toMatchObject({ collected: 25, possibleSoFar: 60, totalPossible: 240, target: 120, needed: 95, open: 9, state: "ok" });
    expect(s.perSheet).toBeCloseTo(10.6, 1);
    const tight = summarizeSubject(sub, list, { subject_id: 1, target_points: 170, target_pct: null, expected_sheets: 12, notion_id: null, updated_at: "" });
    expect(tight.state).toBe("tight");
    const safe = summarizeSubject(sub, list, { subject_id: 1, target_points: 20, target_pct: null, expected_sheets: null, notion_id: null, updated_at: "" });
    expect(safe.state).toBe("safe");
    const lost = summarizeSubject(sub, list, { subject_id: 1, target_points: 80, target_pct: null, expected_sheets: null, notion_id: null, updated_at: "" });
    expect(lost.state).toBe("lost");
    expect(summarizeSubject(sub, list, undefined).state).toBe("unknown");
  });

  const goal = (g: Partial<SheetGoal>): SheetGoal => ({ subject_id: 1, goal_kind: null, target_points: null, target_pct: null, required_sheets: null, pass_pct: null, drop_worst: null, expected_sheets: null, notion_id: null, updated_at: "", ...g });
  const sub = { id: 1, code: "TGI", name: "TGI", color: "#000" };

  it("Zielart „Blätter bestehen“: zählt bestandene Blätter", () => {
    const list = [sheet({ id: 1, points: 12 }), sheet({ id: 2, points: 8 }), sheet({ id: 3, points: 10 }), sheet({ id: 4 }), sheet({ id: 5 })];
    const s = summarizeSubject(sub, list, goal({ goal_kind: "sheets", required_sheets: 4, pass_pct: 50, expected_sheets: 8 }));
    // 12/20 und 10/20 bestanden, 8/20 nicht; 2 bekannte + 3 erwartete offen
    expect(s).toMatchObject({ mode: "sheets", passed: 2, requiredSheets: 4, needed: 2, open: 5, perSheet: 10, state: "ok" });
    expect(summarizeSubject(sub, list, goal({ goal_kind: "sheets", required_sheets: 9, expected_sheets: 8 })).state).toBe("lost");
    expect(summarizeSubject(sub, list, goal({ goal_kind: "sheets", required_sheets: 2 })).state).toBe("safe");
  });

  it("Streichblätter, Bonus und Blätter, die nicht zählen", () => {
    const list = [
      sheet({ id: 1, points: 4 }),
      sheet({ id: 2, points: 16 }),
      sheet({ id: 3, points: 18 }),
      sheet({ id: 4, points: 5, kind: "bonus", max_points: 10 }),
      sheet({ id: 5, points: 0, kind: "excluded" }),
      sheet({ id: 6 }),
    ];
    const s = summarizeSubject(sub, list, goal({ target_points: 40, drop_worst: 1 }));
    // Blatt 1 (4 P.) fällt weg, Bonus zählt obendrauf, Blatt 5 gar nicht
    expect(s).toMatchObject({ mode: "points", sheets: 4, collected: 39, possibleSoFar: 40, dropped: 1, bonus: 5, needed: 1, open: 1 });
    const two = summarizeSubject(sub, list, goal({ target_points: 40, drop_worst: 2 }));
    expect(two).toMatchObject({ dropped: 2, open: 1, collected: 23, needed: 17, state: "tight" });
    // mehr Streichblätter als bewertete: der Rest gilt für kommende Blätter, dann bleibt keins offen
    const four = summarizeSubject(sub, list, goal({ target_points: 40, drop_worst: 4 }));
    expect(four).toMatchObject({ dropped: 3, open: 0, collected: 5, state: "lost" });
  });
});

describe("Übungsblätter in Orbit", () => {
  it("legt Blätter an, auch als Serie, und rechnet den Schein", async () => {
    const os = sid("OS");
    const made = await req("POST", "/api/sheets/series", { subject_id: os, first_due: new Date(2026, 9, 21, 12).toISOString(), count: 12, max_points: 20 });
    expect(made.json.created).toBe(12);
    // doppelt anlegen legt nichts neu an
    expect((await req("POST", "/api/sheets/series", { subject_id: os, first_due: new Date(2026, 9, 21, 12).toISOString(), count: 3 })).json.created).toBe(0);
    await req("PUT", `/api/sheets/goals/${os}`, { target_pct: 50 });
    const list = (await req("GET", "/api/sheets")).json;
    const blatt1 = list.sheets.find((s: Sheet & { subject: { code: string } }) => s.subject?.code === "OS" && s.number === 1);
    expect(blatt1.title).toBe("Blatt 1");
    const put = await req("PUT", `/api/sheets/${blatt1.id}`, { points: 18 });
    expect(put.json).toMatchObject({ points: 18, status: "graded", notionError: null });
    const sum = (await req("GET", "/api/sheets")).json.summary.find((s: { code: string }) => s.code === "OS");
    expect(sum).toMatchObject({ collected: 18, target: 120, needed: 102, open: 11 });
    expect((await req("DELETE", `/api/sheets/${blatt1.id}`)).json.ok).toBe(true);
  });
});

describe("Übungsblätter mit Notion", () => {
  it("ohne Notion kommt ein verständlicher Hinweis", async () => {
    expect((await req("POST", "/api/sheets/notion/connect")).status).toBe(400);
  });

  it("findet die Blätter in der Aufgaben-Datenbank und den Schein über die Relation", async () => {
    config.notion.token = "t";
    const r = await req("POST", "/api/sheets/notion/connect");
    expect(r.status).toBe(200);
    expect(r.json.mapping).toMatchObject({ sourceName: "Aufgaben", typeValue: "Übungsblatt", goals: "Übungsschein Fortschritt" });
    expect(r.json.sync).toMatchObject({ imported: 6, goals: 2 });
    const data = (await req("GET", "/api/sheets")).json;
    const tgi = data.sheets.filter((s: { subject: { code: string } | null }) => s.subject?.code === "TGI");
    expect(tgi.map((s: Sheet) => `${s.number}:${s.points}:${s.status}`)).toEqual(["1:15:graded", "2:15:graded", "3:15:graded", "4:null:working"]);
    const sum = data.summary.find((s: { code: string }) => s.code === "TGI");
    expect(sum).toMatchObject({ collected: 45, target: 120, needed: 75, notionGoal: true });
    const wt = data.sheets.filter((s: { subject: { code: string } | null }) => s.subject?.code === "WT");
    expect(wt.map((s: Sheet) => `${s.number}:${s.status}`)).toEqual(["1:graded", "2:submitted"]);
    expect(data.notion.mapping).toMatchObject({ points: "Erreicht", max: "Maximal", due: "Deadline", status: "Status" });
  });

  it("schreibt Punkte und Status zurück nach Notion", async () => {
    const data = (await req("GET", "/api/sheets")).json;
    const b4 = data.sheets.find((s: Sheet & { subject: { code: string } | null }) => s.subject?.code === "TGI" && s.number === 4);
    const r = await req("PUT", `/api/sheets/${b4.id}`, { points: 17 });
    expect(r.json.notionError).toBeNull();
    const page = state.pages.find((p) => p.id === b4.notion_id)!;
    expect(page.properties.Erreicht.number).toBe(17);
    expect(page.properties.Status.status.name).toBe("Bewertet");
    // ein späterer Abgleich überschreibt das nicht mit alten Werten
    await req("POST", "/api/sheets/notion/sync");
    expect((await req("GET", "/api/sheets")).json.sheets.find((s: Sheet) => s.id === b4.id).points).toBe(17);
  });

  it("Punkteziel ändern schreibt in die Schein-Datenbank", async () => {
    const r = await req("PUT", `/api/sheets/goals/${sid("TGI")}`, { target_points: 110 });
    expect(r.json.notionError).toBeNull();
    const page = state.pages.find((p) => p.source === SCHEIN && p.properties.Modul.title[0].plain_text === "TGI")!;
    expect(page.properties.Punkteziel.number).toBe(110);
  });

  it("neue Blätter landen auch in Notion, mit Fach und Schein", async () => {
    const r = await req("POST", "/api/sheets", { subject_id: sid("TGI"), number: 5, due_at: new Date(Date.now() + 7 * 86_400_000).toISOString(), max_points: 20 });
    expect(r.status).toBe(201);
    expect(r.json.notion_id).toBeTruthy();
    const page = state.pages.find((p) => p.id === r.json.notion_id)!;
    expect(page.properties.Type.select.name).toBe("Übungsblatt");
    expect(page.properties.Modul.select.name).toBe("TGI");
    expect(page.properties.Schein.relation[0].id).toBeTruthy();
    expect(page.properties.Maximal.number).toBe(20);
  });

  it("in Notion gelöschte Blätter verschwinden, in Orbit gelöschte kommen nicht wieder", async () => {
    const before = (await req("GET", "/api/sheets")).json.sheets.filter((s: Sheet) => s.notion_id);
    state.pages.find((p) => p.id === before[0].notion_id)!.in_trash = true;
    expect((await req("POST", "/api/sheets/notion/sync")).json.removed).toBe(1);
    await req("DELETE", `/api/sheets/${before[1].id}`);
    await req("POST", "/api/sheets/notion/sync");
    const after = (await req("GET", "/api/sheets")).json.sheets.filter((s: Sheet) => s.notion_id);
    expect(after).toHaveLength(before.length - 2);
  });

  it("Schein-Datenbank nicht freigegeben: klarer Hinweis, später automatisch verbunden", async () => {
    await req("DELETE", "/api/sheets/notion");
    const idx = state.sources.findIndex((x) => x.id === SCHEIN);
    const [schein] = state.sources.splice(idx, 1);
    try {
      const r = await req("POST", "/api/sheets/notion/connect");
      expect(r.json.mapping.goals).toBeNull();
      const data = (await req("GET", "/api/sheets")).json;
      expect(data.notion.goalsError.message).toBe(GOALS_HIDDEN);
      expect(data.notion.mapping.relation).toBe("Schein");
    } finally {
      state.sources.splice(idx, 0, schein);
    }
    await req("POST", "/api/sheets/notion/sync");
    const data = (await req("GET", "/api/sheets")).json;
    expect(data.notion.mapping.goals).toMatchObject({ sourceName: "Übungsschein Fortschritt", target: "Punkteziel", kind: "points" });
    expect(data.notion.goalsError).toBeNull();
  });

  it("Felder von Hand zuordnen, mit Prüfung und Ziel in Prozent", async () => {
    const sources = (await req("GET", "/api/sheets/notion/sources")).json;
    expect(sources.map((x: { title: string }) => x.title)).toEqual(expect.arrayContaining(["Aufgaben", "Übungsschein Fortschritt"]));
    const bad = await req("PUT", "/api/sheets/notion/mapping", { sourceId: TASKS, typeProp: "Type", typeValue: "Übungsblatt", points: "Deadline" });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toContain("Deadline");
    expect((await req("PUT", "/api/sheets/notion/mapping", { sourceId: TASKS, typeProp: "Type", typeValue: "Gibt es nicht" })).status).toBe(400);
    // Ziel als Prozent lesen
    const wtGoal = state.pages.find((p) => p.source === SCHEIN && p.properties.Modul.title[0].plain_text === "WT")!;
    wtGoal.properties.Punkteziel.number = 55;
    const ok = await req("PUT", "/api/sheets/notion/mapping", {
      sourceId: TASKS,
      typeProp: "Type",
      typeValue: "Übungsblatt",
      subject: "Modul",
      due: "Deadline",
      points: "Erreicht",
      max: "Maximal",
      status: "Status",
      statusOptions: { skipped: null },
      relation: "Schein",
      goals: { sourceId: SCHEIN, target: "Punkteziel", kind: "pct" },
    });
    expect(ok.status).toBe(200);
    const data = (await req("GET", "/api/sheets")).json;
    expect(data.notion.mapping.statusOptions.skipped).toBeUndefined();
    expect(data.notion.mapping.statusOptions.submitted).toBe("Abgegeben");
    const wt = data.summary.find((x: { code: string }) => x.code === "WT");
    expect(wt).toMatchObject({ targetPct: 55, notionGoal: true });
    // Ziele bewusst in Orbit: keine Schein-Datenbank, auch nicht automatisch
    await req("PUT", "/api/sheets/notion/mapping", { sourceId: TASKS, typeProp: "Type", typeValue: "Übungsblatt", relation: "Schein", goals: null });
    await req("POST", "/api/sheets/notion/sync");
    const after = (await req("GET", "/api/sheets")).json.notion.mapping;
    expect(after).toMatchObject({ goals: null, goalsOff: true });
  });

  it("Bonus, zählt nicht und Notiz am Blatt", async () => {
    const r = await req("POST", "/api/sheets", { subject_id: sid("OS"), title: "Probeklausur", kind: "excluded", note: "freiwillig", due_at: new Date().toISOString(), due_all_day: true });
    expect(r.json).toMatchObject({ kind: "excluded", note: "freiwillig", due_all_day: 1, title: "Probeklausur" });
    const u = await req("PUT", `/api/sheets/${r.json.id}`, { kind: "bonus", points: 3, max_points: 10 });
    expect(u.json).toMatchObject({ kind: "bonus", note: "freiwillig", points: 3 });
    expect((await req("PUT", `/api/sheets/${r.json.id}`, { kind: "quatsch" })).status).toBe(400);
    const g = await req("PUT", `/api/sheets/goals/${sid("OS")}`, { goal_kind: "sheets", required_sheets: 6, pass_pct: 40 });
    expect(g.json).toMatchObject({ goal_kind: "sheets", required_sheets: 6, pass_pct: 40 });
    const os = (await req("GET", "/api/sheets")).json.summary.find((x: { code: string }) => x.code === "OS");
    expect(os).toMatchObject({ mode: "sheets", requiredSheets: 6, passPct: 40, bonus: 3 });
  });
});
