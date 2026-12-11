import { afterEach, describe, expect, it, vi } from "vitest";
import { Db } from "../src/db.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { applyPlan, syncBlocksToGoogle } from "../src/services/study.js";

/** Kleine Google-Calendar-Attrappe: zählt Aufrufe und vergibt Event-IDs. */
function fakeGoogle() {
  const calls: { method: string; path: string }[] = [];
  const events = new Set<string>();
  let n = 0;
  let failDeletes = 0;
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const path = url.pathname.replace(/^\/calendar\/v3/, "");
    calls.push({ method, path });
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
    if (method === "POST" && /\/events$/.test(path)) {
      const id = `ev${++n}`;
      events.add(id);
      return json({ id });
    }
    if (method === "DELETE") {
      if (failDeletes > 0) {
        failDeletes--;
        return json({ error: "backend" }, 503);
      }
      events.delete(decodeURIComponent(path.split("/").pop()!));
      return new Response(null, { status: 204 });
    }
    if (method === "PATCH") return json({});
    if (path.includes("calendarList") || path.endsWith("/events")) return json({ items: [] });
    return json({});
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    calls,
    events,
    failNextDeletes: (k: number) => (failDeletes = k),
    count: (method: string) => calls.filter((c) => c.method === method && (method !== "GET" || c.path.includes("/events"))).length,
    reset: () => (calls.length = 0),
  };
}

function setup() {
  const db = new Db(":memory:");
  seedIfEmpty(db);
  db.setSetting("google.tokens", { access_token: "t", refresh_token: "r", expires_at: Date.now() + 3_600_000 });
  db.setSetting("google.orbitCalendarId", "orbit-cal");
  db.setSetting("google.selectedCalendars", []);
  for (const code of ["WT", "TGI", "OS"]) {
    const s = listSubjects(db).find((x) => x.code === code)!;
    addTopics(
      db,
      s.id,
      Array.from({ length: 6 }, (_, i) => ({ title: `${code} Kapitel ${i + 1}`, minutes: 120 })),
    );
  }
  return db;
}

afterEach(() => vi.unstubAllGlobals());

describe("Abgleich mit Google Calendar", () => {
  it("legt beim ersten Plan alle Blöcke an und ändert beim Verschieben nur wenig", async () => {
    const g = fakeGoogle();
    const db = setup();
    const now = new Date("2027-02-01T07:00:00+01:00");
    const first = await applyPlan(db, now);
    expect(first.synced).toBe(true);
    const total = first.created;
    expect(g.count("POST")).toBe(total);
    expect(g.events.size).toBe(total);

    // Ersten Block verschieben und neu planen
    const firstBlock = db.get<{ id: number; gcal_event_id: string }>("SELECT id, gcal_event_id FROM study_blocks WHERE status = 'planned' ORDER BY start_at LIMIT 1")!;
    db.run("UPDATE study_blocks SET status = 'skipped', gcal_event_id = NULL WHERE id = ?", firstBlock.id);
    g.events.delete(firstBlock.gcal_event_id);
    g.reset();
    const second = await applyPlan(db, now);
    expect(second.synced).toBe(true);
    expect(second.kept).toBeGreaterThan(total * 0.8);
    const writes = g.count("POST") + g.count("PATCH") + g.count("DELETE");
    expect(writes).toBeLessThan(total / 2);

    // Jeder geplante Block hat genau einen Eintrag, keiner doppelt, keiner verwaist
    const rows = db.all<{ gcal_event_id: string | null }>("SELECT gcal_event_id FROM study_blocks WHERE status = 'planned'");
    expect(rows.every((r) => r.gcal_event_id)).toBe(true);
    expect(new Set(rows.map((r) => r.gcal_event_id)).size).toBe(rows.length);
    expect(g.events.size).toBe(rows.length);
  });

  it("holt fehlgeschlagene Löschungen beim nächsten Abgleich nach", async () => {
    const g = fakeGoogle();
    const db = setup();
    const now = new Date("2027-02-01T07:00:00+01:00");
    await applyPlan(db, now);
    // Ein Fach fällt weg (Themen erledigt), seine Blöcke müssen aus dem Kalender verschwinden
    const os = listSubjects(db).find((x) => x.code === "OS")!;
    db.run("UPDATE topics SET done_at = ? WHERE subject_id = ?", now.toISOString(), os.id);
    g.failNextDeletes(1);
    const r = await applyPlan(db, now);
    expect(r.synced).toBe(false);
    expect(db.getSetting<string[]>("google.pendingDeletes", []).length).toBeGreaterThan(0);
    const ok = await syncBlocksToGoogle(db);
    expect(ok.ok).toBe(true);
    expect(db.getSetting<string[]>("google.pendingDeletes", [])).toEqual([]);
    const rows = db.all<{ gcal_event_id: string | null }>("SELECT gcal_event_id FROM study_blocks WHERE status = 'planned'");
    expect(g.events.size).toBe(rows.length);
  });
});
