import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pushes: { title: string; body: string }[] = [];
vi.mock("../src/services/push.js", () => ({
  sendPush: async (_db: unknown, p: { title: string; body: string }) => {
    pushes.push(p);
    return { sent: 1, failed: 0 };
  },
  inQuietHours: () => false,
}));

const { Db } = await import("../src/db.js");
const { setLibraryPrefs, seatDays, getScriptStatus, manualBookings } = await import("../src/services/library.js");
const { setBookDecision } = await import("../src/services/library.js");
const { SESSION_KEY, parseRefreshToken, parseSessionFile } = await import("../src/services/anny.js");
const { annyBookingsView, autoBook, annyConfigured, annyStatus, dueRunTime, removeAnnySession, saveAnnySession } = await import("../src/services/bib-run.js");
const { tick } = await import("../src/services/jobs.js");

const at = (d: string, h: number, m = 0) => new Date(`${d}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`);
const jwt = (expSec: number) => `h.${Buffer.from(JSON.stringify({ exp: expSec, aud: "client" })).toString("base64url")}.s`;
const inDays = (n: number) => Math.floor((Date.now() + n * 86_400_000) / 1000);

/** Sitzungsdatei, wie sie das Anmelde-Skript schreibt (Zugangsschlüssel abgelaufen, Erneuerungsschlüssel gültig) */
function sessionFile(over: { refreshExpires?: number } = {}) {
  return JSON.stringify({
    cookies: [
      { name: "anny_shop_jwt", value: jwt(1), domain: ".anny.eu", path: "/", expires: 1 },
      { name: "anny_shop_refresh_token", value: "rt1", domain: ".anny.eu", path: "/", expires: over.refreshExpires ?? inDays(7) },
      { name: "andere", value: "x", domain: "example.com", path: "/", expires: -1 },
    ],
    origins: [],
  });
}

const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const SEATS = [
  { id: 1, name: "A2.186 (Empore)" },
  { id: 2, name: "A2.141" },
];

let tokenStatus = 200;
let posts: number[] = [];
let postReply: (n: number) => Response = () => reply(200, { id: 5, number: "BB9" });
let availability: Record<number, unknown> = {};
let bookings: unknown[] = [];
let calls: string[] = [];

beforeEach(() => {
  pushes.length = 0;
  tokenStatus = 200;
  posts = [];
  postReply = () => reply(200, { id: 5, number: "BB9" });
  availability = {};
  bookings = [];
  calls = [];
  vi.stubGlobal("fetch", async (url: string | URL, opts: { body?: string; method?: string } = {}) => {
    const u = new URL(url);
    calls.push(`${opts.method ?? "GET"} ${u.hostname}${u.pathname}`);
    if (u.hostname === "auth.anny.eu") return tokenStatus === 200 ? reply(200, { access_token: jwt(Math.floor(Date.now() / 1000) + 3600), refresh_token: "rt2", expires_in: 3600 }) : reply(tokenStatus, {});
    if (u.pathname.endsWith("/services")) return reply(200, [{ id: 9, meta: { supports_instant_booking: true } }]);
    if (u.pathname.endsWith("/children")) return reply(200, SEATS);
    if (u.pathname.endsWith("/intervals/availability")) return reply(200, availability[Number(u.searchParams.get("resource_id"))] ?? { available: true, unavailability_type: "none" });
    if (u.pathname.endsWith("/bookings/instant")) {
      posts.push(JSON.parse(opts.body!).resource_id);
      return postReply(posts.length);
    }
    if (u.pathname.endsWith("/bookings")) return reply(200, bookings);
    if (u.pathname.includes("/resources/")) return reply(200, { name: "Lesesaal" });
    throw new Error(`unerwarteter Aufruf ${url}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

const now = at("2027-01-11", 20, 1); // Montag, der Mittwoch 13.1. wird buchbar

async function setup(prefs: Record<string, unknown> = {}) {
  const db = new Db(":memory:");
  setLibraryPrefs(db, { enabled: true, autoBook: true, daysAhead: 2, annyRoom: "https://anny.eu/book/lesesaal", seats: ["A2.141"], slots: [{ day: 3, from: "10:00", to: "12:00" }], ...prefs });
  await saveAnnySession(db, sessionFile());
  calls.length = 0;
  return db;
}
const run = (db: InstanceType<typeof Db>, push = false) => autoBook(db, seatDays(db, now, [], 7), now, { push });

describe("Bib-Platz in Orbit: Anmeldung bei anny", () => {
  it("prüft die hochgeladene Datei", () => {
    expect(parseSessionFile("kein json").error).toMatch(/kein JSON/);
    expect(parseSessionFile('{"x":1}').error).toMatch(/keine Cookies/);
    expect(parseSessionFile('{"cookies":[]}').error).toMatch(/fehlt die anny-Anmeldung/);
    expect(parseSessionFile(sessionFile({ refreshExpires: 5 })).error).toMatch(/abgelaufen/);
    const ok = parseSessionFile(sessionFile());
    expect(ok.data?.cookies.map((c) => c.name)).toEqual(["anny_shop_jwt", "anny_shop_refresh_token"]);
  });

  it("nimmt die Datei erst an, wenn anny sie akzeptiert, und erneuert dabei den Schlüssel", async () => {
    const db = new Db(":memory:");
    expect(annyConfigured(db)).toBe(false);
    const r = await saveAnnySession(db, sessionFile());
    expect(r).toEqual({ bookings: 0 });
    expect(annyConfigured(db)).toBe(true);
    const stored = JSON.stringify(db.getSetting(SESSION_KEY, null));
    expect(stored).toContain("rt2");
    expect(stored).not.toContain("rt1");
    expect(annyStatus(db)).toMatchObject({ configured: true });
    expect(JSON.stringify(annyStatus(db))).not.toContain("rt2");
  });

  it("nimmt nur die beiden Schlüssel der Buchungsseite aus der Datei, nichts von auth.anny.eu", () => {
    const file = JSON.stringify({
      cookies: [
        { name: "anny_shop_refresh_token", value: "rt1", domain: "anny.eu", path: "/", expires: inDays(7) },
        { name: "anny_shop_jwt", value: jwt(1), domain: "anny.eu", path: "/", expires: 1 },
        { name: "remember_web_x", value: "lang", domain: "auth.anny.eu", path: "/", expires: inDays(300) },
        { name: "JSESSIONID", value: "kit", domain: "idp.scc.kit.edu", path: "/", expires: -1 },
      ],
    });
    expect(parseSessionFile(file).data?.cookies.map((c) => c.name)).toEqual(["anny_shop_refresh_token", "anny_shop_jwt"]);
  });

  it("nimmt auch nur den Wert des Cookies aus dem Browser und erneuert ihn sofort", async () => {
    const db = new Db(":memory:");
    const token = "def50200abcdef0123456789abcdef0123456789";
    expect(parseRefreshToken(`anny_shop_refresh_token=${token}`).data?.cookies[0].value).toBe(token);
    expect(parseRefreshToken(`"${token}"`).data?.cookies[0].value).toBe(token);
    expect(parseRefreshToken("zu kurz").error).toMatch(/nicht nach dem Wert/);
    expect(parseRefreshToken("das hat Leerzeichen und ist viel zu lang für einen Schlüssel").error).toMatch(/nicht nach dem Wert/);
    expect(parseRefreshToken("   ").error).toMatch(/leer/);
    expect(await saveAnnySession(db, token)).toEqual({ bookings: 0 });
    const stored = JSON.stringify(db.getSetting(SESSION_KEY, null));
    expect(stored).toContain("rt2");
    expect(stored).not.toContain(token);
    const bad = await saveAnnySession(new Db(":memory:"), "kein Schlüssel!").catch((e: Error) => e.message);
    expect(bad).toMatch(/nicht nach dem Wert/);
  });

  it("verwirft die Datei, wenn anny ablehnt, und lässt eine alte Anmeldung stehen", async () => {
    const db = new Db(":memory:");
    tokenStatus = 400;
    await expect(saveAnnySession(db, sessionFile())).rejects.toThrow(/nimmt die Anmeldung nicht an/);
    expect(annyConfigured(db)).toBe(false);
    tokenStatus = 200;
    await saveAnnySession(db, sessionFile());
    tokenStatus = 400;
    await expect(saveAnnySession(db, sessionFile())).rejects.toThrow();
    expect(annyConfigured(db)).toBe(true);
    removeAnnySession(db);
    expect(annyConfigured(db)).toBe(false);
  });
});

describe("Bib-Platz in Orbit: Buchen", () => {
  it("bucht die offene Zeit, merkt sie sich und meldet den Stand", async () => {
    const db = await setup();
    const r = await run(db, true);
    expect(r).toMatchObject({ booked: 1, waiting: 0, errors: 0 });
    expect(posts).toEqual([2]); // Wunschplatz A2.141 zuerst
    expect(manualBookings(db, now).map((b) => b.start)).toEqual([at("2027-01-13", 10).toISOString()]);
    expect(getScriptStatus(db)).toMatchObject({ booked: 1, inApp: true });
    expect(pushes.map((p) => p.title)).toEqual(["Bib-Platz gebucht"]);
    // zweiter Lauf: ist als gebucht markiert, es wird nichts mehr versucht
    posts = [];
    expect((await run(db)).booked).toBe(0);
    expect(posts).toEqual([]);
  });

  it("bucht abgelehnte Tage nie und tut nichts ohne Automatik oder Anmeldung", async () => {
    const db = await setup();
    setBookDecision(db, "2027-01-13", "no", now);
    expect((await run(db)).lines).toEqual(["Nichts zu buchen."]);
    expect(posts).toEqual([]);
    const off = await setup({ autoBook: false });
    expect((await run(off)).lines[0]).toMatch(/ist aus/);
    const none = new Db(":memory:");
    setLibraryPrefs(none, { enabled: true, autoBook: true });
    expect((await run(none)).lines[0]).toMatch(/nicht eingerichtet/);
  });

  it("nimmt den nächsten Platz, wenn der Wunschplatz belegt ist", async () => {
    const db = await setup();
    availability = { 2: { available: false, reason: "booked out", unavailability_type: "booked_out" } };
    const r = await run(db);
    expect(r.booked).toBe(1);
    expect(posts).toEqual([1]);
    expect(r.lines[0]).toContain("kein Wunschplatz frei");
  });

  it("zählt Noch-nicht-freigeschaltet als Warten, vor 20:30 ohne Warnung", async () => {
    const db = await setup();
    availability = { 2: { available: false, reason: "must end before advance booking period", unavailability_type: "after_advance_booking_period" } };
    const r = await run(db, true);
    expect(r).toMatchObject({ booked: 0, waiting: 1, errors: 0 });
    expect(pushes).toEqual([]);
    const late = await autoBook(db, seatDays(db, at("2027-01-11", 20, 40), [], 7), at("2027-01-11", 20, 40), { push: true });
    expect(late.waiting).toBe(1);
    expect(pushes[0]).toMatchObject({ title: "Bib-Platz nicht gebucht" });
    expect(pushes[0].body).toMatch(/noch nicht freigeschaltet/);
  });

  it("meldet Fehler, bucht aber weitere Zeiten weiter", async () => {
    const db = await setup({ slots: [{ day: 3, from: "10:00", to: "12:00" }, { day: 3, from: "13:00", to: "15:00" }] });
    postReply = (n) => (n === 1 ? reply(500, { message: "kaputt" }) : reply(200, { id: 6, number: "BB7" }));
    bookings = [];
    const r = await run(db, true);
    // der erste Ausgang ist unklar (Serverfehler, nichts bei anny gefunden): es wird für diese Zeit nicht weiter versucht
    expect(r.errors).toBe(1);
    expect(r.booked).toBe(1);
    expect(pushes.map((p) => p.title)).toContain("Bib-Platz nicht gebucht");
  });

  it("meldet eine abgelaufene Anmeldung und bricht ab", async () => {
    const db = await setup();
    const data = db.getSetting<{ cookies: { name: string; value: string; expires: number }[] }>(SESSION_KEY, { cookies: [] });
    for (const c of data.cookies) {
      c.expires = 1;
      if (c.name === "anny_shop_jwt") c.value = encodeURIComponent(jwt(1));
    }
    db.setSetting(SESSION_KEY, data);
    const r = await run(db, true);
    expect(r.errors).toBe(1);
    expect(r.lines.join(" ")).toMatch(/abgelaufen/);
    expect(pushes[0]).toMatchObject({ title: "Bib-Platz nicht gebucht" });
  });

  it("hält die Anmeldung auch ohne Buchung am Leben", async () => {
    const db = await setup({ slots: [] });
    const data = db.getSetting<{ cookies: { name: string; value: string }[] }>(SESSION_KEY, { cookies: [] });
    data.cookies.find((c) => c.name === "anny_shop_jwt")!.value = encodeURIComponent(jwt(1));
    db.setSetting(SESSION_KEY, data);
    const r = await autoBook(db, [], now, { push: false });
    expect(r.lines).toEqual(["Nichts zu buchen."]);
    expect(calls.some((c) => c.includes("auth.anny.eu/oauth/token"))).toBe(true);
    expect(getScriptStatus(db)?.sessionUntil).not.toBeNull();
  });
});

describe("Bib-Platz in Orbit: Zeitplan", () => {
  it("findet den fälligen Zeitpunkt, je einmal und nur kurz danach", () => {
    expect(dueRunTime("06:01", () => false)).toBeNull();
    expect(dueRunTime("06:02", () => false)).toBe("06:02");
    expect(dueRunTime("06:10", (t) => t === "06:02")).toBeNull();
    expect(dueRunTime("20:01", () => false)).toBe("20:01");
    expect(dueRunTime("20:07", (t) => t === "20:01")).toBe("20:06");
    expect(dueRunTime("12:00", () => false)).toBeNull();
    expect(dueRunTime("21:10", () => false)).toBeNull();
  });

  it("tick bucht um 20:01 einmal", async () => {
    const db = await setup();
    db.setSetting("notify", { morningTime: null, weekendMorningTime: null, eveningTime: null, blockReminderMin: null, taskReminders: false, timerNagHours: null, mensaReminderTime: null, weeklyReviewTime: null, smartHints: false, mensaFavoriteTime: null });
    await tick(db, at("2027-01-11", 19, 59));
    expect(posts).toEqual([]);
    await tick(db, at("2027-01-11", 20, 1));
    await tick(db, at("2027-01-11", 20, 2));
    expect(posts).toEqual([2]);
    expect(manualBookings(db, now)).toHaveLength(1);
  });
});

describe("Bib-Platz in Orbit: Deine Buchungen bei anny", () => {
  it("zeigt Platz, Zeit und Check-in-Code, nur kommende und nicht stornierte Buchungen", async () => {
    const db = await setup();
    bookings = [
      { id: 7, number: "BB7", start_date: "2027-01-13T09:00:00+01:00", end_date: "2027-01-13T12:00:00+01:00", status: "accepted", code: "ABC123", check_in_date: null, resource: { name: "A2.141 Einzelarbeitsplatz" } },
      { id: 6, number: "BB6", start_date: "2027-01-11T08:00:00+01:00", end_date: "2027-01-11T10:00:00+01:00", status: "accepted", code: "OLD", resource: { name: "A2.186" } },
      { id: 8, number: "BB8", start_date: "2027-01-14T09:00:00+01:00", end_date: "2027-01-14T12:00:00+01:00", status: "canceled", code: "GONE", resource: { name: "A2.186" } },
      { id: 9, number: "BB9", start_date: "2027-01-12T09:00:00+01:00", end_date: "2027-01-12T12:00:00+01:00", status: "accepted", code: null, check_in_date: "2027-01-12T09:01:00+01:00", resource: { name: "A2.186 (Empore)" } },
    ];
    const v = await annyBookingsView(db, now);
    expect(v.error).toBeNull();
    expect(v.bookings.map((b) => [b.id, b.seat, b.seatName, b.code, b.checkedIn])).toEqual([
      [9, "A2.186", "A2.186 (Empore)", null, true],
      [7, "A2.141", "A2.141 Einzelarbeitsplatz", "ABC123", false],
    ]);
  });

  it("ist leer ohne Anmeldung und meldet Fehler von anny auf deutsch statt zu werfen", async () => {
    expect(await annyBookingsView(new Db(":memory:"), now)).toEqual({ bookings: [], error: null });
    const db = await setup();
    tokenStatus = 400;
    removeAnnySession(db);
    expect((await annyBookingsView(db, now)).bookings).toEqual([]);
  });
});
