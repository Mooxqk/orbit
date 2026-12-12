import { beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { addMilestone, listMilestones, nextMilestone, projectView, setProjectSettings, upcomingMilestones } from "../src/services/projects.js";
import { buildSummary } from "../src/services/briefing.js";
import { buildIcs } from "../src/services/ics.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = "";

async function req(method: string, path: string, body?: unknown) {
  const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, text };
}

const pse = () => listSubjects(db).find((s) => s.code === "PSE")!;
const entry = (subjectId: number, activity: string, start: string, minutes: number) =>
  db.run(
    "INSERT INTO time_entries(subject_id, activity, start_at, end_at, source) VALUES(?, ?, ?, ?, 'manual')",
    subjectId,
    activity,
    new Date(start).toISOString(),
    new Date(new Date(start).getTime() + minutes * 60_000).toISOString(),
  );

beforeAll(async () => {
  db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("auth.passwordHash", hashPassword("geheim"));
  app = createApp(db, "/nonexistent");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  cookie = r.headers.get("set-cookie")!.split(";")[0];
});

describe("Projektfach PSE", () => {
  it("ist aus der Vorlage ein Projektfach mit den Meilensteinen aus Notion", () => {
    expect(pse().kind).toBe("project");
    expect(listSubjects(db).filter((s) => s.kind === "project").map((s) => s.code)).toEqual(["PSE"]);
    const ms = listMilestones(db, pse().id);
    expect(ms.map((m) => m.title)).toEqual(["Product-Vision-Entwurf", "Product-Vision-Kolloquium", "Zwischenpräsentation", "Abschlusspräsentation"]);
    expect(ms.map((m) => m.due_date).slice(2)).toEqual(["2027-01-29", "2027-03-31"]);
    expect(ms.filter((m) => m.done_at).length).toBe(2);
  });

  it("nimmt einen früher angelegten Meilenstein ohne Datum als nächsten", () => {
    const now = new Date("2026-12-11T10:00:00");
    db.run("UPDATE milestones SET due_date = NULL WHERE title = 'Zwischenpräsentation'");
    expect(nextMilestone(db, pse().id, now)?.title).toBe("Zwischenpräsentation");
    const extra = addMilestone(db, pse().id, { title: "Später ohne Datum" });
    expect(nextMilestone(db, pse().id, now)?.title).toBe("Zwischenpräsentation");
    db.run("UPDATE milestones SET due_date = '2027-01-20' WHERE title = 'Zwischenpräsentation'");
    expect(nextMilestone(db, pse().id, now)?.title).toBe("Zwischenpräsentation");
    expect(nextMilestone(db, pse().id, new Date("2027-01-21T10:00:00"))?.title).toBe("Abschlusspräsentation");
    db.run("DELETE FROM milestones WHERE id = ?", extra.id);
  });

  it("rechnet Stundenbudget, Soll und Tempo aus der erfassten Zeit", () => {
    const id = pse().id;
    setProjectSettings(db, id, { start: "2026-11-02", priorMinutes: 600 });
    entry(id, "Programmieren", "2026-11-10T10:00:00", 240);
    entry(id, "Meeting", "2026-11-12T10:00:00", 60);
    entry(id, "Programmieren", "2026-12-07T10:00:00", 180);
    entry(listSubjects(db).find((s) => s.code === "TGI")!.id, "Lernen", "2026-12-07T14:00:00", 90); // anderes Fach zählt nicht
    const v = projectView(db, id, new Date("2026-12-11T12:00:00"))!;
    expect(v.budgetMinutes).toBe(7 * 30 * 60);
    expect(v.trackedMinutes).toBe(480);
    expect(v.totalMinutes).toBe(1080);
    expect(v.end).toBe("2027-03-31");
    // 02.11. bis 31.03.: 150 Tage, davon gut 39 vorbei
    expect(v.expectedMinutes).toBeGreaterThan(3200);
    expect(v.expectedMinutes).toBeLessThan(3400);
    expect(v.pace).toBe("behind");
    expect(v.remainingMinutes).toBe(12600 - 1080);
    expect(v.weeksLeft).toBeCloseTo(15.9, 0);
    expect(v.perWeekNeededMinutes).toBeGreaterThan(700);
    expect(v.byActivity).toEqual([
      { activity: "Programmieren", minutes: 420 },
      { activity: "Meeting", minutes: 60 },
    ]);
    expect(v.recentPerWeekMinutes).toBe(45); // 180 min in den letzten 4 Wochen
    expect(v.weeks.reduce((a, w) => a + w.minutes, 0)).toBe(480);
    expect(v.weeks[0].week).toBe("2026-11-02");
  });

  it("verwaltet Meilensteine über die API und prüft Eingaben", async () => {
    const id = pse().id;
    const bad = await req("POST", `/api/subjects/${id}/milestones`, { title: "Entwurf", due_date: "31.01.2027" });
    expect(bad.status).toBe(400);
    expect(bad.json.error).toContain("JJJJ-MM-TT");
    const m = await req("POST", `/api/subjects/${id}/milestones`, { title: " Entwurfskolloquium ", due_date: "2027-01-14", note: "Raum folgt" });
    expect(m.status).toBe(201);
    expect(m.json.title).toBe("Entwurfskolloquium");
    const done = await req("PUT", `/api/milestones/${m.json.id}`, { done: true });
    expect(done.json.done_at).not.toBeNull();
    const undone = await req("PUT", `/api/milestones/${m.json.id}`, { done: false, due_date: null });
    expect(undone.json).toMatchObject({ done_at: null, due_date: null });
    expect((await req("DELETE", `/api/milestones/${m.json.id}`)).json.ok).toBe(true);
    expect((await req("PUT", `/api/milestones/${m.json.id}`, { done: true })).status).toBe(404);

    const s = (await req("GET", "/api/subjects")).json.find((x: any) => x.code === "PSE");
    expect(s.kind).toBe("project");
    expect(s.nextMilestone.title).toBeTruthy();
    expect((await req("GET", "/api/subjects")).json.find((x: any) => x.code === "WT").nextMilestone).toBeNull();

    const p = await req("PUT", `/api/subjects/${id}/project`, { priorHours: 12.5, start: "2026-11-01" });
    expect(p.json.priorMinutes).toBe(750);
    expect(p.json.start).toBe("2026-11-01");
    const reset = await req("PUT", `/api/subjects/${id}/project`, { priorHours: null });
    expect(reset.json.priorMinutes).toBe(0);
    expect(reset.json.start).toBe("2026-11-01");

    // Fachart umstellen
    const os = (await req("GET", "/api/subjects")).json.find((x: any) => x.code === "OS");
    expect((await req("PUT", `/api/subjects/${os.id}`, { kind: "project" })).json.kind).toBe("project");
    expect((await req("PUT", `/api/subjects/${os.id}`, { kind: "exam" })).json.kind).toBe("exam");
  });

  it("nennt anstehende Fristen im Briefing, im Rückblick und im Kalender-Abo", async () => {
    const now = new Date("2027-01-17T07:00:00");
    const up = upcomingMilestones(db, now, 14);
    expect(up.map((m) => [m.title, m.daysLeft])).toEqual([["Zwischenpräsentation", 3]]);
    const base = { events: [], blocks: [], tasks: [], weather: null, exams: [], time: { todayMinutes: 0, yesterdayMinutes: 0, streak: 0, bySubjectToday: [] } };
    const ms = up.map((m) => ({ id: m.id, title: m.title, code: m.code, color: m.color, date: m.due_date!, daysLeft: m.daysLeft }));
    expect(buildSummary({ ...base, kind: "morning", milestones: ms })).toContain("PSE: Zwischenpräsentation in 3 Tagen");
    expect(buildSummary({ ...base, kind: "evening", milestones: ms.map((m) => ({ ...m, daysLeft: 1 })) })).toContain("PSE: Zwischenpräsentation morgen");
    expect(buildSummary({ ...base, kind: "morning", milestones: ms.map((m) => ({ ...m, daysLeft: 10 })) })).not.toContain("Zwischenpräsentation");
    expect(buildIcs(db, now)).toContain("SUMMARY:PSE: Zwischenpräsentation");
    expect(buildIcs(db, now)).toContain("DTSTART;VALUE=DATE:20270120");
  });
});
