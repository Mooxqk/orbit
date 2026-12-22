import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Db } from "../src/db.js";
import { hashPassword } from "../src/auth.js";
import { seedIfEmpty } from "../src/services/subjects.js";
import { installAccountConfig } from "../src/accounts.js";
import { MultiOrbit } from "../src/multi.js";
import { syncMeetupsToGoogle } from "../src/services/meetup-sync.js";
import { syncBlocksToGoogle } from "../src/services/study.js";

/**
 * Google-Calendar-Attrappe mit einem Kalender pro Zugangstoken: So lässt sich prüfen, dass jedes Konto
 * nur in sein eigenes Google schreibt. Kein echtes Konto, kein Netz.
 */
function fakeGoogle() {
  type Ev = { summary?: string; location?: string; description?: string; start: { dateTime: string }; end: { dateTime: string }; extendedProperties?: { private?: Record<string, string> } };
  const byToken = new Map<string, Map<string, Ev>>();
  const calls: { token: string; method: string; path: string }[] = [];
  let n = 0;
  const store = (token: string) => {
    if (!byToken.has(token)) byToken.set(token, new Map());
    return byToken.get(token)!;
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const token = String((init?.headers as Record<string, string>)?.authorization ?? "").replace("Bearer ", "");
      const p = url.pathname.replace(/^\/calendar\/v3/, "");
      calls.push({ token, method, path: p });
      const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { "content-type": "application/json" } });
      const events = store(token);
      const body = init?.body ? (JSON.parse(String(init.body)) as Ev) : undefined;
      if (method === "POST" && /\/events$/.test(p)) {
        const id = `ev${++n}`;
        events.set(id, body!);
        return json({ id });
      }
      const one = p.match(/\/events\/([^/]+)$/);
      if (one) {
        const id = decodeURIComponent(one[1]);
        if (!events.has(id)) return json({ error: "gone" }, 404);
        if (method === "DELETE") {
          events.delete(id);
          return new Response(null, { status: 204 });
        }
        if (method === "PATCH") {
          const old = events.get(id)!;
          const patch = { ...body } as Record<string, unknown>;
          if (patch.location === null) delete patch.location;
          events.set(id, { ...old, ...(patch as Partial<Ev>) });
          if (body && "location" in body && body.location === null) delete events.get(id)!.location;
          return json({});
        }
      }
      if (method === "GET" && /\/events$/.test(p)) return json({ items: [...events.entries()].map(([id, e]) => ({ id, extendedProperties: e.extendedProperties })) });
      return json({});
    }),
  );
  return {
    calls,
    events: (token: string) => [...store(token).entries()].map(([id, e]) => ({ id, ...e })),
    seed: (token: string, id: string, ev: Ev) => store(token).set(id, ev),
    drop: (token: string, id: string) => store(token).delete(id),
    writes: (token: string) => calls.filter((c) => c.token === token && c.method !== "GET").length,
  };
}

let dir: string;
let orbit: MultiOrbit;
let g: ReturnType<typeof fakeGoogle>;

function cookieJar() {
  const jar = new Map<string, string>();
  return {
    header: () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; "),
    take: (res: Response) => {
      for (const c of res.headers.getSetCookie()) {
        const [kv, ...attrs] = c.split(";");
        const [k, v] = kv.split("=");
        if (attrs.some((a) => /max-age=0/i.test(a.trim()))) jar.delete(k.trim());
        else jar.set(k.trim(), v);
      }
    },
  };
}

async function call(jar: ReturnType<typeof cookieJar>, method: string, p: string, body?: unknown) {
  const res = await orbit.fetch(new Request(`http://localhost${p}`, { method, headers: { "content-type": "application/json", cookie: jar.header() }, body: body === undefined ? undefined : JSON.stringify(body) }));
  jar.take(res);
  const text = await res.text();
  return { status: res.status, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : text };
}

const max = cookieJar();
const lena = cookieJar();
const tom = cookieJar();
const ids: Record<string, string> = {};
const TOKEN = { max: "tok-max", lena: "tok-lena" };

function tomorrowAt(h: number, m = 0) {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(h, m, 0, 0);
  return d;
}

const dbOf = (id: string) => orbit.tenants.get(id)!.db;
/** wartet, bis alle angestoßenen Abgleiche durch sind */
const settle = async () => {
  for (const id of ["main", ids.lena, ids.tom]) await syncMeetupsToGoogle(dbOf(id));
};
const connect = (db: Db, token: string, cal: string) => {
  db.setSetting("google.tokens", { access_token: token, refresh_token: "r", expires_at: Date.now() + 3_600_000 });
  db.setSetting("google.orbitCalendarId", cal);
  db.setSetting("google.readCalendars", []);
};

beforeAll(async () => {
  installAccountConfig();
  g = fakeGoogle();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-treffen-google-"));
  const main = new Db(path.join(dir, "orbit.db"));
  seedIfEmpty(main);
  main.setSetting("auth.passwordHash", hashPassword("hauptpasswort"));
  orbit = new MultiOrbit(main, path.join(dir, "orbit.db"), { webDist: "/nonexistent" });
  await call(max, "POST", "/api/auth/login", { password: "hauptpasswort" });
  ids.lena = (await call(max, "POST", "/api/accounts", { name: "Lena", password: "lenas-passwort" })).json.id;
  ids.tom = (await call(max, "POST", "/api/accounts", { name: "Tom", password: "toms-passwort" })).json.id;
  await call(lena, "POST", "/api/auth/login", { name: "Lena", password: "lenas-passwort" });
  await call(tom, "POST", "/api/auth/login", { name: "Tom", password: "toms-passwort" });
  await call(max, "POST", "/api/social/requests", { to: ids.lena });
  await call(lena, "POST", "/api/social/requests/main/accept");
  await call(max, "POST", "/api/social/requests", { to: ids.tom });
  await call(tom, "POST", "/api/social/requests/main/accept");
  // Max und Lena haben ein (eigenes) Google, Tom keins
  connect(dbOf("main"), TOKEN.max, "cal-max");
  connect(dbOf(ids.lena), TOKEN.lena, "cal-lena");
});

afterAll(() => vi.unstubAllGlobals());

describe("Treffen im Google Kalender", () => {
  let meetupId: number;

  it("trägt ein eigenes Treffen sofort ein, das des Freundes erst nach der Zusage, jeweils nur im eigenen Google", async () => {
    const made = await call(max, "POST", "/api/social/meetups", { kind: "mensa", place: "Mensa Adenauerring", start: tomorrowAt(12).toISOString(), invite: [ids.lena, ids.tom] });
    expect(made.status).toBe(201);
    meetupId = made.json.id;
    await settle();

    const mine = g.events(TOKEN.max);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ summary: "🍽️ Mensa", location: "Mensa Adenauerring", extendedProperties: { private: { orbit: "1", meetup: "1", meetupId: String(meetupId) } } });
    expect(new Date(mine[0].start.dateTime).getTime()).toBe(tomorrowAt(12).getTime());
    expect(mine[0].description).toContain("Noch offen: Lena, Tom");
    // Lena hat noch nicht zugesagt: nichts in ihrem Google
    expect(g.events(TOKEN.lena)).toHaveLength(0);

    await call(lena, "POST", `/api/social/meetups/${meetupId}/respond`, { response: "yes" });
    await settle();
    const hers = g.events(TOKEN.lena);
    expect(hers).toHaveLength(1);
    expect(hers[0]).toMatchObject({ summary: "🍽️ Mensa mit Max", location: "Mensa Adenauerring" });
    // Max' Eintrag nennt jetzt Lena, ohne Doppelgänger
    expect(g.events(TOKEN.max)).toHaveLength(1);
    expect(g.events(TOKEN.max)[0].summary).toBe("🍽️ Mensa mit Lena");
    expect(g.events(TOKEN.max)[0].description).toContain("Dabei: Lena");
    // Tom ohne Google: nichts angefragt, kein Fehler
    expect(g.calls.filter((c) => c.token === "")).toHaveLength(0);
    expect((await syncMeetupsToGoogle(dbOf(ids.tom))).ok).toBe(false);
  });

  it("unveränderte Treffen kosten keinen weiteren Aufruf", async () => {
    const before = g.writes(TOKEN.max) + g.writes(TOKEN.lena);
    await settle();
    await syncMeetupsToGoogle(dbOf("main"), { now: new Date() });
    expect(g.writes(TOKEN.max) + g.writes(TOKEN.lena)).toBe(before);
  });

  it("verschobenes Treffen: der Eintrag folgt, Zuordnung bleibt (keine Doppel)", async () => {
    const r = await call(max, "PUT", `/api/social/meetups/${meetupId}`, { start: tomorrowAt(13).toISOString(), place: "Mensa Moltke" });
    expect(r.status).toBe(200);
    await settle();
    for (const t of [TOKEN.max, TOKEN.lena]) {
      const e = g.events(t);
      expect(e).toHaveLength(1);
      expect(e[0].location).toBe("Mensa Moltke");
      expect(new Date(e[0].start.dateTime).getTime()).toBe(tomorrowAt(13).getTime());
    }
  });

  it("Einigung auf eine Linie steht in der Beschreibung", async () => {
    await call(max, "POST", `/api/social/meetups/${meetupId}/line`, { line: "[pizza]werk" });
    await call(lena, "POST", `/api/social/meetups/${meetupId}/line`, { line: "[pizza]werk" });
    await settle();
    expect(g.events(TOKEN.max)[0].description).toContain("Linie: [pizza]werk");
    expect(g.events(TOKEN.lena)[0].description).toContain("Linie: [pizza]werk");
  });

  it("Eintrag in Google von Hand gelöscht: bei der nächsten Änderung neu angelegt, nicht doppelt", async () => {
    g.drop(TOKEN.lena, g.events(TOKEN.lena)[0].id);
    await call(max, "PUT", `/api/social/meetups/${meetupId}`, { note: "Altklausur mitbringen" });
    await settle();
    expect(g.events(TOKEN.lena)).toHaveLength(1);
    expect(g.events(TOKEN.lena)[0].description).toContain("Notiz: Altklausur mitbringen");
  });

  it("Lena sagt ab: ihr Eintrag verschwindet, Max' bleibt", async () => {
    await call(lena, "POST", `/api/social/meetups/${meetupId}/respond`, { response: "no" });
    await settle();
    expect(g.events(TOKEN.lena)).toHaveLength(0);
    expect(g.events(TOKEN.max)).toHaveLength(1);
    expect(g.events(TOKEN.max)[0].summary).toBe("🍽️ Mensa");
    await call(lena, "POST", `/api/social/meetups/${meetupId}/respond`, { response: "yes" });
    await settle();
    expect(g.events(TOKEN.lena)).toHaveLength(1);
  });

  it("Schalter aus: Einträge werden entfernt, an: wieder angelegt", async () => {
    const off = await call(lena, "PUT", "/api/google/meetup-sync", { enabled: false });
    expect(off.json.enabled).toBe(false);
    expect(g.events(TOKEN.lena)).toHaveLength(0);
    expect(g.events(TOKEN.max)).toHaveLength(1); // Max hat den Schalter nicht angefasst
    expect((await call(lena, "GET", "/api/google/status")).json.meetupSync).toBe(false);
    // Auch bei späteren Änderungen bleibt Lenas Google leer
    await call(max, "PUT", `/api/social/meetups/${meetupId}`, { place: "Mensa Adenauerring" });
    await settle();
    expect(g.events(TOKEN.lena)).toHaveLength(0);
    await call(lena, "PUT", "/api/google/meetup-sync", { enabled: true });
    expect(g.events(TOKEN.lena)).toHaveLength(1);
    expect(g.events(TOKEN.lena)[0].location).toBe("Mensa Adenauerring");
    expect((await call(max, "GET", "/api/google/status")).json.meetupSync).toBe(true); // Standard: an
  });

  it("Lernblock-Abgleich löscht keine Treffen, der Treffen-Abgleich keine Lernblöcke", async () => {
    g.seed(TOKEN.max, "block-1", { summary: "OS lernen", start: { dateTime: tomorrowAt(9).toISOString() }, end: { dateTime: tomorrowAt(10).toISOString() }, extendedProperties: { private: { orbit: "1", blockId: "7" } } });
    const meetupEv = g.events(TOKEN.max).find((e) => e.extendedProperties?.private?.meetup === "1")!;
    await syncBlocksToGoogle(dbOf("main"));
    expect(g.events(TOKEN.max).some((e) => e.id === meetupEv.id)).toBe(true); // Treffen steht noch
    expect(g.events(TOKEN.max).some((e) => e.id === "block-1")).toBe(false); // verwaister Block ist weg (wie bisher)
    g.seed(TOKEN.max, "block-2", { summary: "OS lernen", start: { dateTime: tomorrowAt(9).toISOString() }, end: { dateTime: tomorrowAt(10).toISOString() }, extendedProperties: { private: { orbit: "1", blockId: "8" } } });
    g.seed(TOKEN.max, "waise", { summary: "🍽️ alt", start: { dateTime: tomorrowAt(9).toISOString() }, end: { dateTime: tomorrowAt(10).toISOString() }, extendedProperties: { private: { orbit: "1", meetup: "1", meetupId: "999" } } });
    const r = await syncMeetupsToGoogle(dbOf("main"), { scanOrphans: true });
    expect(r.ok).toBe(true);
    expect(g.events(TOKEN.max).some((e) => e.id === "waise")).toBe(false); // Treffen-Waise geräumt
    expect(g.events(TOKEN.max).some((e) => e.id === "block-2")).toBe(true); // Lernblock unberührt
    expect(g.events(TOKEN.max).some((e) => e.id === meetupEv.id)).toBe(true);
  });

  it("Ohne Google stehen Treffen trotzdem im Kalender (Wochenplan)", async () => {
    const from = tomorrowAt(0).toISOString();
    const to = tomorrowAt(23, 59).toISOString();
    await call(tom, "POST", `/api/social/meetups/${meetupId}/respond`, { response: "yes" });
    const ev = await call(tom, "GET", `/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    expect(ev.json.connected).toBe(false);
    expect(ev.json.events).toEqual([expect.objectContaining({ title: expect.stringContaining("Mensa mit Max"), calendarName: "Freunde", location: "Mensa Adenauerring" })]);
    expect(g.events("")).toHaveLength(0);
    // Mit Google: Treffen stehen zusätzlich zu den Google-Terminen drin, aber nur einmal
    const mine = await call(max, "GET", `/api/calendar/events?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    expect(mine.json.events.filter((e: { calendarName?: string }) => e.calendarName === "Freunde")).toHaveLength(1);
    expect(mine.json.events).toHaveLength(1);
  });

  it("Absage: alle Einträge verschwinden", async () => {
    expect((await call(max, "DELETE", `/api/social/meetups/${meetupId}`)).json.ok).toBe(true);
    await settle();
    expect(g.events(TOKEN.max).filter((e) => e.extendedProperties?.private?.meetup === "1")).toHaveLength(0);
    expect(g.events(TOKEN.lena)).toHaveLength(0);
  });

  it("Konto gelöscht: Treffen fällt aus dem Google des Freundes", async () => {
    const made = await call(lena, "POST", "/api/social/meetups", { kind: "lernen", place: "Bib", start: tomorrowAt(15).toISOString(), invite: ["main"] });
    await call(max, "POST", `/api/social/meetups/${made.json.id}/respond`, { response: "yes" });
    await settle();
    expect(g.events(TOKEN.max).filter((e) => e.extendedProperties?.private?.meetupId === String(made.json.id))).toHaveLength(1);
    // Lena wird gelöscht: ihre Treffen sind abgesagt, Max' Eintrag muss mit
    expect((await call(max, "DELETE", `/api/accounts/${ids.lena}`)).json.ok).toBe(true);
    await syncMeetupsToGoogle(dbOf("main"));
    expect(g.events(TOKEN.max).filter((e) => e.extendedProperties?.private?.meetup === "1")).toHaveLength(0);
  });
});
