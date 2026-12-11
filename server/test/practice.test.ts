import { beforeAll, describe, expect, it } from "vitest";
import { namePracticeBlocks } from "../src/services/study.js";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { percent, practiceSummary, semesterKey } from "../src/services/practice.js";
import { addCards, cardSummary, queue, restingSubjects } from "../src/services/cards.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = "";

async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}

beforeAll(async () => {
  db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("auth.passwordHash", hashPassword("geheim"));
  app = createApp(db, "/nonexistent");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  cookie = r.headers.get("set-cookie")!.split(";")[0];
});

const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const subject = (code: string) => listSubjects(db).find((s) => s.code === code)!;

describe("Altklausuren", () => {
  it("rechnet Prozent robust", () => {
    expect(percent({ points: 45, max_points: 90 })).toBe(50);
    expect(percent({ points: 2, max_points: 3 })).toBe(66.7);
    expect(percent({ points: null, max_points: 90 })).toBeNull();
    expect(percent({ points: 10, max_points: 0 })).toBeNull();
  });

  it("legt an, ändert, fasst zusammen und löscht", async () => {
    const wt = subject("WT");
    const a = await req("POST", "/api/practice", { subject_id: wt.id, title: "WS 22/23", points: 30, max_points: 60, minutes: 120, done_at: ago(10) });
    expect(a.status).toBe(201);
    expect(a.json.pct).toBe(50);
    const b = await req("POST", "/api/practice", { subject_id: wt.id, title: "SS 23", points: 42, max_points: 60, done_at: ago(6) });
    await req("POST", "/api/practice", { subject_id: wt.id, title: "Probeklausur", notes: "nur Teil 1 gerechnet", done_at: ago(5) });
    const sum = practiceSummary(db).find((s) => s.subjectId === wt.id)!;
    expect(sum).toMatchObject({ count: 3, scored: 2, avgPct: 60, lastPct: 70, bestPct: 70, trend: 20 });
    const list = await req("GET", `/api/practice?subject=${wt.id}`);
    expect(list.json.map((x: { title: string }) => x.title)).toEqual(["Probeklausur", "SS 23", "WS 22/23"]);
    const upd = await req("PUT", `/api/practice/${b.json.id}`, { points: 48 });
    expect(upd.json.pct).toBe(80);
    const subjects = await req("GET", "/api/subjects");
    expect(subjects.json.find((s: { id: number }) => s.id === wt.id).practice).toMatchObject({ count: 3, lastPct: 80 });
    expect((await req("GET", `/api/practice/suggest?subject=${wt.id}`)).json.title).toBe("Altklausur 4");
    expect((await req("DELETE", `/api/practice/${a.json.id}`)).status).toBe(200);
    expect((await req("DELETE", `/api/practice/${a.json.id}`)).status).toBe(404);
  });

  it("lehnt unsinnige Eingaben verständlich ab", async () => {
    const wt = subject("WT");
    const over = await req("POST", "/api/practice", { subject_id: wt.id, title: "X", points: 70, max_points: 60 });
    expect(over.status).toBe(400);
    expect(over.json.error).toContain("mehr Punkte");
    const empty = await req("POST", "/api/practice", { subject_id: wt.id, title: "  " });
    expect(empty.json.error).toContain("Titel");
    expect((await req("POST", "/api/practice", { subject_id: 9999, title: "X" })).json.error).toContain("Fach");
    const neg = await req("POST", "/api/practice", { subject_id: wt.id, title: "X", points: -1, max_points: 60 });
    expect(neg.json.error).toContain("Punkte");
    const future = await req("POST", "/api/practice", { subject_id: wt.id, title: "X", done_at: new Date(Date.now() + 5 * 86_400_000).toISOString() });
    expect(future.json.error).toContain("Zukunft");
  });

  it("markiert einen Altklausur-Block als erledigt und trägt nur einmal ein", async () => {
    const tgi = subject("TGI");
    const blockId = db.run(
      "INSERT INTO study_blocks(subject_id, kind, title, start_at, end_at, status, created_at) VALUES(?, 'exam_prep', 'TGI: Altklausur rechnen', ?, ?, 'planned', ?)",
      tgi.id,
      "2027-02-20T08:00:00Z",
      "2027-02-20T09:30:00Z",
      "2027-02-01T08:00:00Z",
    ).lastInsertRowid;
    const first = await req("POST", "/api/practice", { subject_id: tgi.id, title: "WS 21/22", points: 20, max_points: 40, block_id: blockId });
    expect(first.status).toBe(201);
    expect(db.get<{ status: string }>("SELECT status FROM study_blocks WHERE id = ?", blockId)!.status).toBe("done");
    const again = await req("POST", "/api/practice", { subject_id: tgi.id, title: "WS 21/22", points: 25, max_points: 40, block_id: blockId });
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(first.json.id);
    expect(again.json.pct).toBe(62.5);
    expect(db.get<{ c: number }>("SELECT COUNT(*) AS c FROM practice_exams WHERE subject_id = ?", tgi.id)!.c).toBe(1);
  });

  it("findet Altklausuren im ILIAS-Ordner, mit Lösung, und schlägt die nächste vor", async () => {
    const os = subject("OS");
    const file = (rel: string) =>
      db.run(
        "INSERT INTO ilias_files(rel_path, course, name, size, mtime, first_seen, read_at, subject_id) VALUES(?, 'Betriebssysteme', ?, 1, ?, ?, NULL, ?)",
        rel,
        rel.split("/").pop()!,
        ago(1),
        ago(1),
        os.id,
      ).lastInsertRowid;
    file("Betriebssysteme/Klausuren/Klausur_WS22-23.pdf");
    const sol = file("Betriebssysteme/Klausuren/Klausur_WS22-23_Loesung.pdf");
    file("Betriebssysteme/Klausuren/Klausur_SS24.pdf");
    file("Betriebssysteme/Altklausuren/2021.pdf"); // Ordner sagt es
    file("Betriebssysteme/Übung/Blatt03.pdf"); // kein Klausur-Dokument
    file("Betriebssysteme/Übung/Uebung03-Loesung.pdf");
    file("Betriebssysteme/Vorlesung/Examples.pdf"); // „exam“ nur als Wortteil
    file("Betriebssysteme Klausurarchiv/2019_SS.pdf"); // eigener PFERD-Abschnitt fürs Archiv
    const r = await req("GET", `/api/practice/files?subject=${os.id}`);
    expect(r.json.map((f: any) => f.title)).toEqual(["2019 SS", "2021", "Klausur WS22-23", "Klausur SS24"]); // nach Semester
    expect(r.json.find((f: any) => f.title === "Klausur WS22-23").solutionId).toBe(Number(sol));
    expect(r.json.find((f: any) => f.title === "Klausur SS24").solutionId).toBeNull();
    expect((await req("GET", `/api/practice/suggest?subject=${os.id}`)).json.title).toBe("2019 SS");
    await req("POST", "/api/practice", { subject_id: os.id, title: "2019 SS", points: 20, max_points: 60 });
    await req("POST", "/api/practice", { subject_id: os.id, title: "2021", points: 30, max_points: 60 });
    const after = await req("GET", `/api/practice/files?subject=${os.id}`);
    expect(after.json.filter((f: any) => f.done).map((f: any) => f.title)).toEqual(["2019 SS", "2021"]);
    expect((await req("GET", `/api/practice/suggest?subject=${os.id}`)).json.title).toBe("Klausur WS22-23");
    // Altklausur-Blöcke im Plan bekommen die offenen der Reihe nach, danach den allgemeinen Titel
    const block = (day: number, title = "OS: Altklausur rechnen") => ({ subjectId: os.id, topicId: null, kind: "exam_prep" as const, title, start: new Date(2027, 2, day, 9), end: new Date(2027, 2, day, 10, 30) });
    const blocks = [block(10), block(8), block(12), block(9, "OS: Wiederholung und Altklausuren")];
    namePracticeBlocks(db, blocks);
    expect(blocks.map((b) => b.title)).toEqual(["OS: Klausur SS24 rechnen", "OS: Klausur WS22-23 rechnen", "OS: Übungsblatt oder Altklausur nochmal rechnen", "OS: Wiederholung und Altklausuren"]);
    const older = [block(8)];
    await req("DELETE", `/api/practice/${(await req("GET", `/api/practice?subject=${os.id}`)).json.find((p: any) => p.title === "2021").id}`);
    namePracticeBlocks(db, older);
    expect(older[0].title).toBe("OS: Altklausur 2021 rechnen");
  });

  it("liest Semester aus Dateinamen", () => {
    expect(semesterKey("Klausur_WS22-23.pdf")).toBe(2022.5);
    expect(semesterKey("Klausur WS 2021-22.pdf")).toBe(2021.5);
    expect(semesterKey("WiSe2324.pdf")).toBe(2023.5);
    expect(semesterKey("TGI_SS24.pdf")).toBe(2024);
    expect(semesterKey("SoSe_2023_Loesung.pdf")).toBe(2023);
    expect(semesterKey("Altklausur-2019.pdf")).toBe(2019);
    expect(semesterKey("Probeklausur.pdf")).toBeNull();
  });
});

describe("Karteikarten nach der Klausur", () => {
  it("lässt Karten eines Fachs ruhen, wenn seine Klausur vorbei ist", () => {
    const wt = subject("WT");
    const pse = subject("PSE");
    const os = subject("OS");
    const now = new Date("2027-01-10T10:00:00Z");
    addCards(db, wt.id, [{ front: "WT-Frage", back: "A" }], "manual", now);
    addCards(db, pse.id, [{ front: "PSE-Frage", back: "A" }], "manual", now);
    addCards(db, os.id, [{ front: "OS-Frage", back: "A" }], "manual", now);
    const before = queue(db, {}, now).map((c) => c.subject_id);
    expect(before).toEqual(expect.arrayContaining([wt.id, pse.id, os.id]));
    // Nach der WT-Klausur (17.02.): WT ruht, PSE (ohne Klausur) und OS (später) nicht
    const after = new Date("2027-02-18T10:00:00Z");
    expect(restingSubjects(db, after).has(wt.id)).toBe(true);
    expect(restingSubjects(db, after).has(pse.id)).toBe(false);
    const q = queue(db, {}, after).map((c) => c.subject_id);
    expect(q).not.toContain(wt.id);
    expect(q).toEqual(expect.arrayContaining([pse.id, os.id]));
    // gezielt übers Fach geht es weiter
    expect(queue(db, { subjectId: wt.id }, after).length).toBe(1);
    const sum = cardSummary(db, after);
    expect(sum.bySubject.find((b) => b.subjectId === wt.id)!.resting).toBe(true);
    expect(sum.fresh).toBe(2);
    // Nachklausur eingetragen: wieder aktiv
    db.run("INSERT INTO exams(subject_id, title, starts_at, duration_min, review_days) VALUES(?, 'WT Nachklausur', ?, 120, 3)", wt.id, "2027-04-10T08:00:00Z");
    expect(restingSubjects(db, after).has(wt.id)).toBe(false);
  });
});
