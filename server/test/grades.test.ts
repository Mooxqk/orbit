import { beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { addModule, importSubjects, normalizeSemester, semesterKey, semesterOf, semesterOptions, studiesSummary, truncateGrade, updateModule } from "../src/services/grades.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = "";

async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, text };
}

beforeAll(async () => {
  db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("auth.passwordHash", hashPassword("geheim"));
  app = createApp(db, "/nonexistent");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  cookie = r.headers.get("set-cookie")!.split(";")[0];
});

describe("Semester", () => {
  it("erkennt das KIT-Semester am Datum", () => {
    expect(semesterOf(new Date("2026-12-11T12:00:00"))).toBe("WS 26/27");
    expect(semesterOf(new Date("2027-03-25T12:00:00"))).toBe("WS 26/27");
    expect(semesterOf(new Date("2027-04-01T12:00:00"))).toBe("SS 27");
    expect(semesterOf(new Date("2026-09-30T12:00:00"))).toBe("SS 26");
    expect(semesterOf(new Date("2099-12-01T12:00:00"))).toBe("WS 99/00");
  });

  it("versteht verschiedene Schreibweisen", () => {
    expect(normalizeSemester("ws26/27")).toBe("WS 26/27");
    expect(normalizeSemester("WiSe 2025/26")).toBe("WS 25/26");
    expect(normalizeSemester("Wintersemester 2024")).toBe("WS 24/25");
    expect(normalizeSemester("SoSe 2026")).toBe("SS 26");
    expect(normalizeSemester("ss 25")).toBe("SS 25");
    expect(normalizeSemester("WS 26/28")).toBeNull();
    expect(normalizeSemester("Herbst 26")).toBeNull();
  });

  it("sortiert Semester richtig", () => {
    expect(semesterKey("SS 26")).toBeLessThan(semesterKey("WS 26/27"));
    expect(semesterKey("WS 25/26")).toBeLessThan(semesterKey("SS 26"));
    const opts = semesterOptions(new Date("2026-12-11T12:00:00"), 3);
    expect(opts).toEqual(["SS 27", "WS 26/27", "SS 26", "WS 25/26", "SS 25"]);
  });

  it("schneidet den Schnitt nach KIT-Regel ab", () => {
    expect(truncateGrade(1.87)).toBe(1.8);
    expect(truncateGrade(2.0)).toBe(2.0);
    expect(truncateGrade(2.3)).toBe(2.3);
    expect(truncateGrade(1.9999)).toBe(1.9);
  });
});

describe("Studium und Noten", () => {
  const now = new Date("2026-12-11T12:00:00");

  it("rechnet ECTS, gewichteten Schnitt und Tempo", () => {
    const d = new Db(":memory:");
    addModule(d, { semester: "WS 25/26", title: "Programmieren", ects: 6, grade: 1.3 });
    addModule(d, { semester: "WS 25/26", title: "Grundbegriffe der Informatik", ects: 6, grade: 2.0 });
    addModule(d, { semester: "WS 25/26", title: "Lineare Algebra 1", ects: 9, grade: 2.7 });
    addModule(d, { semester: "SS 26", title: "Algorithmen 1", ects: 6, grade: 1.7 });
    addModule(d, { semester: "SS 26", title: "Schlüsselqualifikation", ects: 2, grade: null });
    addModule(d, { semester: "SS 26", title: "Mehrleistung", ects: 3, grade: 1.0, counts: false });
    addModule(d, { semester: "SS 26", title: "Analysis 1", ects: 9, grade: 5.0 });
    addModule(d, { semester: "WS 26/27", title: "TGI", ects: 6, status: "planned" });
    const s = studiesSummary(d, now);
    expect(s.current).toBe("WS 26/27");
    // bestanden: 6 + 6 + 9 + 6 + 2 + 3 = 32, Analysis durchgefallen
    expect(s.passedEcts).toBe(32);
    expect(s.plannedEcts).toBe(6);
    expect(s.failed).toBe(1);
    // Schnitt: (1,3·6 + 2,0·6 + 2,7·9 + 1,7·6) / 27
    const avg = (1.3 * 6 + 2.0 * 6 + 2.7 * 9 + 1.7 * 6) / 27;
    expect(s.average).toBeCloseTo(avg, 2);
    expect(s.averageTruncated).toBe(Math.floor(avg * 10) / 10);
    expect(s.gradedEcts).toBe(27);
    expect(s.semesters.map((x) => x.semester)).toEqual(["WS 26/27", "SS 26", "WS 25/26"]);
    expect(s.semesters[1].average).toBe(1.7);
    // zwei abgeschlossene Semester mit 21 und 11 ECTS
    expect(s.pace).toEqual({ semesters: 2, ectsPerSemester: 16, semestersLeft: Math.ceil((180 - 32 - 6) / 16) });
  });

  it("macht aus „offen“ mit Note „bestanden“ und aus 5,0 „nicht bestanden“", () => {
    const d = new Db(":memory:");
    const m = addModule(d, { semester: "WS 26/27", title: "OS", ects: 6, status: "planned" });
    expect(updateModule(d, m.id, { grade: 2.3 })!.status).toBe("passed");
    expect(updateModule(d, m.id, { grade: 5.0 })!.status).toBe("failed");
    expect(updateModule(d, m.id, { grade: null })!.status).toBe("planned");
    expect(updateModule(d, m.id, { status: "passed", grade: 4.7 })!.status).toBe("failed");
  });

  it("übernimmt laufende Fächer als offene Module", () => {
    const d = new Db(":memory:");
    seedIfEmpty(d);
    const subjects = listSubjects(d).filter((s) => s.ects != null && s.ects > 0);
    expect(subjects.length).toBeGreaterThan(0);
    const before = studiesSummary(d, now).missing.length;
    expect(before).toBe(subjects.length);
    const created = importSubjects(d, undefined, now);
    expect(created).toHaveLength(subjects.length);
    expect(created.every((m) => m.status === "planned" && m.semester === "WS 26/27")).toBe(true);
    expect(studiesSummary(d, now).missing).toHaveLength(0);
    // zweimal übernehmen legt nichts doppelt an
    expect(importSubjects(d, undefined, now)).toHaveLength(0);
  });

  it("API: anlegen, Note eintragen, falsche Eingaben ablehnen", async () => {
    const add = await req("POST", "/api/studies/modules", { semester: "sose 2026", title: "Algorithmen 1", ects: 6, grade: 1.7 });
    expect(add.status).toBe(201);
    expect(add.json.semester).toBe("SS 26");
    expect(add.json.counts).toBe(true);
    const bad = await req("POST", "/api/studies/modules", { semester: "Herbst", title: "X", ects: 6 });
    expect(bad.status).toBe(400);
    const badGrade = await req("POST", "/api/studies/modules", { semester: "SS 26", title: "X", ects: 6, grade: 0.7 });
    expect(badGrade.status).toBe(400);
    const imp = await req("POST", "/api/studies/import", {});
    expect(imp.status).toBe(201);
    const tgi = (imp.json as { id: number; title: string; subject_id: number }[]).find((m) => listSubjects(db).find((s) => s.id === m.subject_id)?.code === "TGI")!;
    const put = await req("PUT", `/api/studies/modules/${tgi.id}`, { grade: 2.3 });
    expect(put.json.status).toBe("passed");
    const all = await req("GET", "/api/studies");
    expect(all.json.summary.passedEcts).toBe(6 + 6);
    expect(all.json.modules.length).toBeGreaterThan(2);
    const target = await req("PUT", "/api/studies/settings", { targetEcts: 120 });
    expect(target.json.targetEcts).toBe(120);
    const del = await req("DELETE", `/api/studies/modules/${add.json.id}`);
    expect(del.json.ok).toBe(true);
  });
});
