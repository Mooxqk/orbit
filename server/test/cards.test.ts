import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { config } from "../src/config.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { addCards, cardSummary, parseCardLines, queue, review, schedule } from "../src/services/cards.js";
import { demoState, startMockNotion } from "../scripts/mock-notion.js";

const fresh = { ease: 2.5, interval_days: 0, reps: 0, lapses: 0 };
const now = new Date("2027-01-10T10:00:00+01:00");
const day = (iso: string) => new Date(iso).toISOString();

describe("Wiederholungsplan", () => {
  it("plant neue Karten nach Bewertung", () => {
    const again = schedule(fresh, 1, now);
    expect(new Date(again.due_at).getTime() - now.getTime()).toBe(10 * 60_000);
    expect(again.reps).toBe(0);
    expect(schedule(fresh, 3, now).interval_days).toBe(1);
    expect(schedule(fresh, 3, now).due_at).toBe(day("2027-01-11T00:00:00+01:00"));
    expect(schedule(fresh, 4, now).interval_days).toBe(4);
    const second = schedule({ ...fresh, reps: 1, interval_days: 1 }, 3, now);
    expect(second.interval_days).toBe(6);
    const third = schedule({ ...fresh, reps: 2, interval_days: 6 }, 3, now);
    expect(third.interval_days).toBe(15);
  });

  it("zählt Fehler und senkt die Leichtigkeit", () => {
    const s = schedule({ ease: 2.5, interval_days: 15, reps: 3, lapses: 0 }, 1, now);
    expect(s.lapses).toBe(1);
    expect(s.ease).toBe(2.3);
    expect(s.interval_days).toBe(0);
    expect(schedule({ ease: 1.3, interval_days: 5, reps: 3, lapses: 0 }, 2, now).ease).toBe(1.3);
  });

  it("holt jede Karte vor der Klausur noch einmal", () => {
    const exam = new Date("2027-01-17T17:30:00+01:00");
    const s = schedule({ ease: 2.5, interval_days: 10, reps: 3, lapses: 0 }, 3, now, exam);
    expect(s.due_at).toBe(day("2027-01-16T00:00:00+01:00"));
    expect(s.interval_days).toBe(6);
    // Klausur morgen (heute ist der Vorabend): nicht auf den Klausurtag legen, nach der Klausur ruht das Fach
    const tomorrow = schedule({ ease: 2.5, interval_days: 10, reps: 3, lapses: 0 }, 4, now, new Date("2027-01-11T08:00:00+01:00"));
    expect(tomorrow.due_at > day("2027-01-11T00:00:00+01:00")).toBe(true);
    // neue Karte am Vorabend: der kürzeste Abstand bleibt 1 Tag, sie kommt also am Klausurtag noch einmal
    const fresh = schedule({ ease: 2.5, interval_days: 0, reps: 0, lapses: 0 }, 3, now, new Date("2027-01-11T17:30:00+01:00"));
    expect(fresh.due_at).toBe(day("2027-01-11T00:00:00+01:00"));
  });

  it("liest Karten aus Text", () => {
    expect(
      parseCardLines("- Prozess | Programm in Ausführung\nTLB :: Adressübersetzungspuffer\nSeite\tFester Block\n\nOhne Antwort\n1. Deadlock -> Verklemmung"),
    ).toEqual([
      { front: "Prozess", back: "Programm in Ausführung" },
      { front: "TLB", back: "Adressübersetzungspuffer" },
      { front: "Seite", back: "Fester Block" },
      { front: "Deadlock", back: "Verklemmung" },
    ]);
  });
});

describe("Warteschlange", () => {
  it("zeigt fällige Karten und neue bis zum Tageslimit", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const os = listSubjects(db).find((s) => s.code === "OS")!.id;
    db.setSetting("cards.newPerDay", 3);
    const t0 = new Date("2027-01-10T09:00:00+01:00");
    const added = addCards(db, os, Array.from({ length: 5 }, (_, i) => ({ front: `Frage ${i}`, back: `Antwort ${i}` })), "manual", t0);
    expect(added).toHaveLength(5);
    expect(addCards(db, os, [{ front: "frage 0 ", back: "doppelt" }], "manual", t0)).toHaveLength(0);
    expect(queue(db, {}, t0)).toHaveLength(3);
    review(db, added[0].id, 3, t0);
    review(db, added[1].id, 1, t0);
    // eine neue gesehen und eine nochmal: 1 neue übrig + die Nochmal-Karte nach 10 min
    expect(queue(db, {}, t0).map((c) => c.id)).toEqual([added[2].id]);
    const later = new Date(t0.getTime() + 11 * 60_000);
    expect(queue(db, {}, later).map((c) => c.id)).toEqual([added[1].id, added[2].id]);
    const sum = cardSummary(db, later);
    expect(sum.due).toBe(1);
    expect(sum.fresh).toBe(1);
    expect(sum.reviewedToday).toBe(2);
    expect(sum.bySubject.find((s) => s.code === "OS")!.total).toBe(5);
    // am nächsten Tag ist die Gut-Karte fällig und das Limit frisch
    const next = new Date("2027-01-11T08:00:00+01:00");
    const q = queue(db, {}, next);
    expect(q[0].id).toBe(added[1].id);
    expect(q.map((c) => c.id)).toContain(added[0].id);
    expect(q.filter((c) => !c.last_reviewed)).toHaveLength(3);
  });
});

describe("Karten-API", () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let cookie = "";
  let mock: Awaited<ReturnType<typeof startMockNotion>>;

  async function req(method: string, path: string, body?: unknown) {
    const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  }

  beforeAll(async () => {
    mock = await startMockNotion(demoState());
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

  it("legt Karten an, fragt ab und bewertet", async () => {
    const os = listSubjects(db).find((s) => s.code === "OS")!.id;
    const bad = await req("POST", "/api/cards", { subjectId: os, text: "nur Text" });
    expect(bad.status).toBe(400);
    const r = await req("POST", "/api/cards", { subjectId: os, text: "Prozess | Programm in Ausführung\nThread | Ausführungsstrang" });
    expect(r.status).toBe(201);
    expect(r.json).toEqual({ created: 2, skipped: 0 });
    const q = await req("GET", `/api/cards/queue?subject=${os}`);
    expect(q.json).toHaveLength(2);
    expect(q.json[0].previews).toEqual({ 1: "10 min", 2: "1 T", 3: "1 T", 4: "4 T" });
    const rated = await req("POST", `/api/cards/${q.json[0].id}/review`, { rating: 4 });
    expect(rated.json.interval_days).toBe(4);
    const sum = await req("GET", "/api/cards/summary");
    expect(sum.json.reviewedToday).toBe(1);
    expect(sum.json.newPerDay).toBe(20);
    const edit = await req("PUT", `/api/cards/${q.json[1].id}`, { back: "Leichtgewichtiger Prozess", suspended: true });
    expect(edit.json.back).toBe("Leichtgewichtiger Prozess");
    expect((await req("GET", `/api/cards/queue?subject=${os}`)).json).toHaveLength(0);
    expect((await req("DELETE", `/api/cards/${q.json[1].id}`)).json.ok).toBe(true);
    expect((await req("GET", `/api/cards?subject=${os}`)).json).toHaveLength(1);
    expect((await req("POST", "/api/cards/999/review", { rating: 3 })).status).toBe(404);
  });

  it("liest Karten aus aufklappbaren Notion-Blöcken", async () => {
    config.notion.token = "demo-token";
    config.notion.apiUrl = mock.url;
    const r = await req("POST", "/api/cards/notion", { url: "https://www.notion.so/Karteikarten-OS-44444444444444448444444444444444" });
    expect(r.status).toBe(200);
    expect(r.json.title).toBe("Karteikarten OS");
    expect(r.json.cards).toEqual([
      { front: "Was ist ein Prozess?", back: "Ein Programm in Ausführung mit eigenem Adressraum." },
      { front: "Was macht der Dispatcher?", back: "Er führt den Kontextwechsel aus.\n• Register sichern und laden" },
      { front: "Was ist Round Robin?", back: "Reihum je eine Zeitscheibe pro Prozess." },
      { front: "Seitenwechsel", back: "Auslagern einer Seite auf den Hintergrundspeicher" },
    ]);
    const os = listSubjects(db).find((s) => s.code === "OS")!.id;
    const add = await req("POST", "/api/cards", { subjectId: os, cards: r.json.cards, source: "notion" });
    expect(add.json.created).toBe(4);
    const again = await req("POST", "/api/cards", { subjectId: os, cards: r.json.cards, source: "notion" });
    expect(again.json).toEqual({ created: 0, skipped: 4 });
  });
});
