import { beforeAll, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { actionTime } from "../src/lib/http.js";

let db: Db;
let app: ReturnType<typeof createApp>;
let cookie = "";

async function req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(path, { method, headers: { "content-type": "application/json", cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json(), replayed: res.headers.get("x-orbit-replayed") === "1" };
}

beforeAll(async () => {
  db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("auth.passwordHash", hashPassword("geheim"));
  app = createApp(db, "/nonexistent");
  const r = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  cookie = r.headers.get("set-cookie")!.split(";")[0];
});

describe("Offline gemerkte Aktionen", () => {
  it("nimmt nur plausible Zeitpunkte an", () => {
    const now = new Date("2027-01-10T12:00:00Z");
    const h = (v?: string) => ({ req: { header: (n: string) => (n === "x-orbit-sent-at" ? v : undefined) } });
    expect(actionTime(h(undefined), now)).toBe(now);
    expect(actionTime(h("2027-01-10T11:30:00Z"), now).toISOString()).toBe("2027-01-10T11:30:00.000Z");
    expect(actionTime(h("2027-01-10T13:00:00Z"), now)).toBe(now);
    expect(actionTime(h("2026-12-01T12:00:00Z"), now)).toBe(now);
    expect(actionTime(h("quatsch"), now)).toBe(now);
  });

  it("bucht einen offline gestarteten und gestoppten Timer zur richtigen Zeit", async () => {
    const tgi = listSubjects(db).find((s) => s.code === "TGI")!;
    const start = new Date(Date.now() - 50 * 60_000).toISOString();
    const stop = new Date(Date.now() - 5 * 60_000).toISOString();
    const a = await req("POST", "/api/time/start", { subject_id: tgi.id, activity: "Lernen" }, { "x-orbit-sent-at": start, "x-orbit-request-id": "r-start-1" });
    expect(a.status).toBe(201);
    expect(a.json.start_at).toBe(start);
    const b = await req("POST", "/api/time/stop", undefined, { "x-orbit-sent-at": stop, "x-orbit-request-id": "r-stop-1" });
    expect(b.json.stopped.end_at).toBe(stop);
    // dieselbe Anfrage noch einmal (Antwort ging verloren): kein zweiter Eintrag
    const again = await req("POST", "/api/time/start", { subject_id: tgi.id, activity: "Lernen" }, { "x-orbit-sent-at": start, "x-orbit-request-id": "r-start-1" });
    expect(again.replayed).toBe(true);
    expect(again.json.id).toBe(a.json.id);
    expect((await req("GET", "/api/time/running")).json).toBeNull();
  });

  it("legt eine Aufgabe trotz doppelter Zustellung nur einmal an und rechnet Datumsangaben ab dem Moment der Eingabe", async () => {
    const sent = new Date(Date.now() - 2 * 60 * 60_000);
    const h = { "x-orbit-sent-at": sent.toISOString(), "x-orbit-request-id": "r-task-1" };
    const a = await req("POST", "/api/tasks", { text: "WT Blatt 9 morgen" }, h);
    const b = await req("POST", "/api/tasks", { text: "WT Blatt 9 morgen" }, h);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.json.id).toBe(a.json.id);
    expect((await req("GET", "/api/tasks")).json.filter((t: { title: string }) => t.title === a.json.title)).toHaveLength(1);
    const tomorrow = new Date(sent);
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect(new Date(a.json.due_at).getDate()).toBe(tomorrow.getDate());
  });
});

describe("Langsame Dienste", () => {
  it("nimmt nach kurzer Wartezeit den alten Stand", async () => {
    const { orStale } = await import("../src/lib/http.js");
    const slow = new Promise<string>((r) => setTimeout(() => r("neu"), 200));
    expect(await orStale(slow, "alt", 20)).toBe("alt");
    expect(await orStale(Promise.resolve("neu"), "alt", 20)).toBe("neu");
    expect(await orStale(Promise.reject(new Error("weg")), "alt", 20).catch((e) => e.message)).toBe("weg");
  });
});
