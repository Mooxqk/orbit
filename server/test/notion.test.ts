import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { config } from "../src/config.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { cleanNoteTitle, parseNotionId } from "../src/services/notion.js";
import { demoState, startMockNotion, type MockState } from "../scripts/mock-notion.js";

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
const NOTES = "11111111-1111-4111-8111-111111111111";
const TASKS = "22222222-2222-4222-8222-222222222222";

beforeAll(async () => {
  state = demoState();
  mock = await startMockNotion(state);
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

describe("Notion-Hilfen", () => {
  it("liest IDs aus Links", () => {
    expect(parseNotionId("https://app.notion.com/p/40e912a31c1780ef8393fdd315c04163?pvs=204")).toBe("40e912a3-1c17-80ef-8393-fdd315c04163");
    expect(parseNotionId("https://www.notion.so/max/Stoffliste-Treffen-40e912a31c1780ef8393fdd315c04163")).toBe("40e912a3-1c17-80ef-8393-fdd315c04163");
    expect(parseNotionId("40e912a3-1c17-80ef-8393-fdd315c04163")).toBe("40e912a3-1c17-80ef-8393-fdd315c04163");
    expect(parseNotionId("https://www.notion.so/abc?v=123")).toBeNull();
  });
  it("räumt Notiztitel auf", () => {
    expect(cleanNoteTitle("03_Prozess-Scheduling")).toBe("Prozess-Scheduling");
    expect(cleanNoteTitle("Kapitel_01_Vom_Verstaendnis_zur_Formelsprache")).toBe("Vom Verstaendnis zur Formelsprache");
    expect(cleanNoteTitle("Endliche Automaten")).toBe("Endliche Automaten");
    expect(cleanNoteTitle("2. Pipelining")).toBe("Pipelining");
  });
});

describe("Notion-API", () => {
  it("meldet fehlenden Token", async () => {
    config.notion.token = undefined;
    const r = await req("GET", "/api/notion/status");
    expect(r.json.configured).toBe(false);
  });

  it("meldet falschen Token verständlich", async () => {
    config.notion.token = "falsch";
    config.notion.apiUrl = mock.url;
    const r = await req("GET", "/api/notion/status?check=1");
    expect(r.json.error).toMatch(/lehnt den Token ab/);
    const s = await req("GET", "/api/notion/sources");
    expect(s.status).toBe(502);
  });

  it("findet Datenbanken und schlägt die Zuordnung vor", async () => {
    config.notion.token = "demo-token";
    const st = await req("GET", "/api/notion/status?check=1");
    expect(st.json.bot).toEqual({ name: "Orbit", workspace: "Max’ Notion" });
    const src = await req("GET", "/api/notion/sources");
    expect(src.json.map((s: any) => s.title)).toEqual(["Aufgaben", "Notes"]);
    const sug = await req("GET", `/api/notion/sources/${NOTES}/suggest`);
    expect(sug.json.notes).toMatchObject({ title: "Titel", subject: "Modul", kind: "Typ", date: "Datum", summaryKind: "Zusammenfassung", defaults: { Bereich: "Studium" } });
    expect(sug.json.templates.map((t: any) => t.name)).toEqual(["Vorlesungsnotizen", "Tutoriumsnotizen"]);
    const sugT = await req("GET", `/api/notion/sources/${TASKS}/suggest`);
    expect(sugT.json.tasks).toMatchObject({ title: "Aufgabe", done: "Status", doneType: "status", doneOptions: ["Erledigt"], openOption: "Offen", due: "Fällig", subject: "Fach" });
  });

  it("übernimmt Notizen und ordnet sie Fächern zu", async () => {
    const sug = (await req("GET", `/api/notion/sources/${NOTES}/suggest`)).json.notes;
    const r = await req("PUT", "/api/notion/notes", { mapping: sug });
    expect(r.status).toBe(200);
    expect(r.json.notes).toBe(18);
    const os = await req("GET", `/api/notion/notes?subject=${sid("OS")}`);
    expect(os.json).toHaveLength(5);
    expect(os.json[0].title).toBe("05_Synchronisation");
    expect(os.json[0].url).toMatch(/^https:\/\/www\.notion\.so\//);
  });

  it("schlägt Themen aus Notion vor (ohne Meetings und Tutorien)", async () => {
    const os = await req("GET", `/api/subjects/${sid("OS")}/suggestions`);
    expect(os.json.filter((s: any) => s.source === "notion").map((s: any) => s.title)).toEqual(["Einfuehrung", "Prozesse", "Prozess-Scheduling", "Threads", "Synchronisation"]);
    const pse = await req("GET", `/api/subjects/${sid("PSE")}/suggestions`);
    expect(pse.json.map((s: any) => s.title)).toEqual(["Zielbestimmungen"]);
    // bereits vorhandene Themen werden nicht noch einmal vorgeschlagen
    await req("POST", `/api/subjects/${sid("OS")}/topics`, { text: "Threads", source: "notion" });
    const os2 = await req("GET", `/api/subjects/${sid("OS")}/suggestions`);
    expect(os2.json.map((s: any) => s.title)).not.toContain("Threads");
  });

  it("liest eine Notion-Seite als Stoffliste", async () => {
    const r = await req("POST", "/api/notion/outline", { url: "https://www.notion.so/Stoffliste-RO-33333333333343338333333333333333" });
    expect(r.status).toBe(200);
    expect(r.json.title).toBe("Stoffliste RO");
    expect(r.json.lines.filter((l: any) => l.depth === 0).map((l: any) => l.text)).toEqual([
      "Zahlendarstellung und Arithmetik",
      "Gleitkomma nach IEEE 754",
      "Befehlssatzarchitektur",
      "Pipelining",
      "Hazards und Forwarding",
      "Caches und Speicherhierarchie",
    ]);
    expect(r.json.lines.filter((l: any) => l.depth === 1).map((l: any) => l.text)).toEqual(["Daten-Hazards", "Kontroll-Hazards"]);
    const db2 = await req("POST", "/api/notion/outline", { url: "10000000-0000-4000-8000-000000000001" });
    expect(db2.json.lines).toHaveLength(18);
    const bad = await req("POST", "/api/notion/outline", { url: "hallo" });
    expect(bad.status).toBe(400);
  });

  it("legt eine Zusammenfassung zu einer ILIAS-Datei an", async () => {
    const fid = db.run(
      "INSERT INTO ilias_files(rel_path, course, name, size, mtime, first_seen, subject_id) VALUES(?, ?, ?, ?, ?, ?, ?)",
      "Betriebssysteme/Folien/06_Deadlocks.pdf",
      "Betriebssysteme",
      "06_Deadlocks.pdf",
      1000,
      new Date().toISOString(),
      new Date().toISOString(),
      sid("OS"),
    ).lastInsertRowid;
    const r = await req("POST", "/api/notion/summary", { iliasFileId: fid });
    expect(r.status).toBe(201);
    const created = state.log.filter((l) => l.method === "POST" && l.path === "/v1/pages").pop()!.body;
    expect(created.parent).toEqual({ type: "data_source_id", data_source_id: NOTES });
    expect(created.properties.Modul).toEqual({ select: { name: "OS" } });
    expect(created.properties.Typ).toEqual({ select: { name: "Zusammenfassung" } });
    expect(created.properties.Bereich).toEqual({ select: { name: "Studium" } });
    expect(created.properties.Titel.title[0].text.content).toBe("06 Deadlocks");
    expect(created.children.map((b: any) => b.type)).toContain("heading_2");
    expect(created.template).toBeUndefined();
    // zweites Mal: vorhandene Seite statt doppelt anlegen
    const again = await req("POST", "/api/notion/summary", { iliasFileId: fid });
    expect(again.json).toMatchObject({ existed: true, url: r.json.url });
    const files = await req("GET", "/api/ilias/files");
    void files;
    // erscheint sofort bei den Notizen
    const os = await req("GET", `/api/notion/notes?subject=${sid("OS")}`);
    expect(os.json.map((n: any) => n.title)).toContain("06 Deadlocks");
  });

  it("nutzt auf Wunsch eine Notion-Vorlage", async () => {
    const sug = (await req("GET", `/api/notion/sources/${NOTES}/suggest`)).json.notes;
    await req("PUT", "/api/notion/notes", { mapping: { ...sug, template: { id: "t-vl", name: "Vorlesungsnotizen" } } });
    const r = await req("POST", "/api/notion/summary", { title: "Scheduling Wiederholung", subjectId: sid("OS") });
    expect(r.status).toBe(201);
    const created = state.log.filter((l) => l.method === "POST" && l.path === "/v1/pages").pop()!.body;
    expect(created.template).toEqual({ type: "template_id", template_id: "t-vl" });
    expect(created.children).toBeUndefined();
  });

  it("gleicht Aufgaben in beide Richtungen ab", async () => {
    const sug = (await req("GET", `/api/notion/sources/${TASKS}/suggest`)).json.tasks;
    const r = await req("PUT", "/api/notion/tasks", { mapping: { ...sug, pushNew: true } });
    expect(r.json.tasks).toEqual({ imported: 3, updated: 0, completed: 0 });
    let tasks = (await req("GET", "/api/tasks")).json;
    const pse = tasks.find((t: any) => t.title.startsWith("PSE: Entwurf"));
    expect(pse.subject_id).toBe(sid("PSE"));
    expect(pse.all_day).toBe(1);
    expect(pse.notion_id).toBeTruthy();

    // Haken in Orbit -> Status in Notion
    await req("POST", `/api/tasks/${pse.id}/complete`);
    const page = state.pages.find((p) => p.id === pse.notion_id)!;
    expect(page.properties.Status.status.name).toBe("Erledigt");

    // Neue Aufgabe in Orbit -> neue Seite in Notion
    const n = await req("POST", "/api/tasks", { text: "TGI Blatt 8 abgeben morgen 12 Uhr" });
    expect(n.json.notion_id).toBeTruthy();
    const np = state.pages.find((p) => p.id === n.json.notion_id)!;
    expect(np.properties.Aufgabe.title[0].plain_text).toBe("TGI Blatt 8 abgeben");
    expect(np.properties.Fach.select.name).toBe("TGI");
    expect(np.properties.Status.status.name).toBe("Offen");
    expect(np.properties.Fällig.date.start).toMatch(/T/);

    // In Notion erledigt -> in Orbit abgehakt
    const books = tasks.find((t: any) => t.title.startsWith("Bücher"));
    const bp = state.pages.find((p) => p.id === books.notion_id)!;
    bp.properties.Status = { type: "status", status: { name: "Erledigt" } };
    bp.last_edited_time = new Date(Date.now() + 60_000).toISOString();
    const s = await req("POST", "/api/notion/sync");
    expect(s.json.tasks.completed).toBe(1);
    tasks = (await req("GET", "/api/tasks")).json;
    expect(tasks.find((t: any) => t.id === books.id)).toBeUndefined();

    // In Orbit gelöscht -> kommt nicht zurück
    const alt = tasks.find((t: any) => t.title.startsWith("OS Altklausur"));
    await req("DELETE", `/api/tasks/${alt.id}`);
    await req("POST", "/api/notion/sync");
    tasks = (await req("GET", "/api/tasks")).json;
    expect(tasks.find((t: any) => t.title.startsWith("OS Altklausur"))).toBeUndefined();
    expect(state.pages.some((p) => p.id === alt.notion_id && !p.in_trash)).toBe(true);
  });

  it("lässt Aufgaben auch ohne Notion funktionieren", async () => {
    config.notion.apiUrl = "http://127.0.0.1:1";
    const r = await req("POST", "/api/tasks", { text: "Offline-Aufgabe" });
    expect(r.status).toBe(201);
    const st = await req("GET", "/api/notion/status");
    expect(st.json.lastError.message).toMatch(/nicht erreichbar/);
    config.notion.apiUrl = mock.url;
  });
});
