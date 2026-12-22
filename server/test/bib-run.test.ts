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
const { setLibraryPrefs, seatDays, getScriptStatus, manualBookings, setBooked, bookDecisions } = await import("../src/services/library.js");
const { setBookDecision } = await import("../src/services/library.js");
const { SESSION_KEY, parseRefreshToken, parseSessionFile } = await import("../src/services/anny.js");
const { annyBookingsView, autoBook, annyConfigured, annyStatus, cancelAnnyBooking, dueRunTime, removeAnnySession, saveAnnySession } = await import("../src/services/bib-run.js");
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
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let bookings: any[] = [];
let calls: string[] = [];
let bookingsStatus = 200;
/** Stornierungen, die bei der Attrappe ankamen („GET 7“). Die echte anny wird in keinem Test angesprochen. */
let cancels: string[] = [];
let cancelReply: (id: string) => Response = (id) => {
  bookings = bookings.filter((b) => String(b.id) !== id);
  return reply(200, { data: { id, status: "canceled" } });
};
const defaultCancelReply = cancelReply;

beforeEach(() => {
  pushes.length = 0;
  tokenStatus = 200;
  posts = [];
  postReply = () => reply(200, { id: 5, number: "BB9" });
  availability = {};
  bookings = [];
  calls = [];
  bookingsStatus = 200;
  cancels = [];
  cancelReply = defaultCancelReply;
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
    if (/\/bookings\/[^/]+\/cancel$/.test(u.pathname)) {
      const id = u.pathname.split("/").at(-2)!;
      cancels.push(`${opts.method ?? "GET"} ${id}`);
      return cancelReply(id);
    }
    if (u.pathname.endsWith("/bookings")) return reply(bookingsStatus, bookings);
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
    expect(await annyBookingsView(new Db(":memory:"), now)).toMatchObject({ configured: false, bookings: [], past: [], error: null, expired: false });
    const db = await setup();
    tokenStatus = 400;
    removeAnnySession(db);
    expect((await annyBookingsView(db, now)).bookings).toEqual([]);
  });
});

const wed = (h: number, m = 0) => `2027-01-13T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+01:00`;
const booking = (over: Record<string, unknown> = {}) => ({
  id: 7,
  number: "BB7",
  start_date: wed(10),
  end_date: wed(12),
  status: "accepted",
  code: "ABC123",
  check_in_date: null,
  charged_duration: 120,
  created_at: "2027-01-10T20:02:00+01:00",
  resource: { name: "A2.141 Einzelarbeitsplatz", parent: { name: "Lesesaal Naturwissenschaften" } },
  service: { name: "Einzelplatz" },
  ...over,
});

describe("Bib-Platz in Orbit: Übersicht der Buchungen bei anny", () => {
  it("zeigt alles, was anny liefert: Raum, Dienst, Dauer, Status, Check-in-Frist", async () => {
    const db = await setup();
    bookings = [booking()];
    const v = await annyBookingsView(db, now);
    expect(v.configured).toBe(true);
    expect(v.bookings).toHaveLength(1);
    expect(v.bookings[0]).toMatchObject({
      id: 7,
      number: "BB7",
      seat: "A2.141",
      seatName: "A2.141 Einzelarbeitsplatz",
      room: "Lesesaal Naturwissenschaften",
      service: "Einzelplatz",
      durationMin: 120,
      status: "accepted",
      code: "ABC123",
      checkedIn: false,
      createdAt: "2027-01-10T20:02:00+01:00",
      canCancel: true,
    });
    // Check-in bis 15 Minuten nach Beginn (10:00 Uhr)
    expect(v.bookings[0].checkinUntil).toBe(new Date(wed(10, 15)).toISOString());
    expect(v.fetchedAt).toBe(now.toISOString());
    expect(v.link).toBe("https://anny.eu/book/lesesaal");
  });

  it("zeigt vergangene Buchungen getrennt, mit stornierten und verfallenen, neueste zuerst", async () => {
    const db = await setup();
    bookings = [
      booking({ id: 1, number: "BB1", start_date: "2027-01-05T09:00:00+01:00", end_date: "2027-01-05T12:00:00+01:00", check_in_date: "2027-01-05T09:02:00+01:00" }),
      booking({ id: 2, number: "BB2", start_date: "2027-01-08T09:00:00+01:00", end_date: "2027-01-08T12:00:00+01:00", status: "expired" }),
      booking({ id: 3, number: "BB3", start_date: "2027-01-07T09:00:00+01:00", end_date: "2027-01-07T12:00:00+01:00", status: "canceled", canceled_at: "2027-01-06T10:00:00+01:00" }),
      booking({ id: 4, number: "BB4", start_date: "2026-09-01T09:00:00+02:00", end_date: "2026-09-01T12:00:00+02:00" }), // älter als 60 Tage
      booking({ id: 5, number: "BB5" }),
    ];
    const v = await annyBookingsView(db, now);
    expect(v.bookings.map((b) => b.number)).toEqual(["BB5"]);
    expect(v.past.map((b) => [b.number, b.status])).toEqual([
      ["BB2", "expired"],
      ["BB3", "canceled"],
      ["BB1", "accepted"],
    ]);
    expect(v.past.every((b) => !b.canCancel)).toBe(true);
    expect(v.past.find((b) => b.number === "BB1")?.checkedInAt).toBe("2027-01-05T09:02:00+01:00");
    expect(v.past.find((b) => b.number === "BB3")?.canceledAt).toBe("2027-01-06T10:00:00+01:00");
    expect(v.pastError).toBeNull();
  });

  it("unterscheidet von Orbit gebucht und bei anny gebucht, und ob Orbit es vermerkt hat", async () => {
    const db = await setup();
    const r = await run(db);
    expect(r.booked).toBe(1); // Mittwoch 13.1., 10–12 Uhr: die Attrappe antwortet mit Nummer BB9
    bookings = [booking({ id: 5, number: "BB9" }), booking({ id: 6, number: "BB6", start_date: wed(14), end_date: wed(16) })];
    const v = await annyBookingsView(db, now);
    expect(v.bookings.map((b) => [b.number, b.origin, b.inOrbit])).toEqual([
      ["BB9", "orbit", true],
      ["BB6", "anny", false],
    ]);
  });

  it("nennt eine abgelaufene Anmeldung klar und zeigt den letzten Stand weiter", async () => {
    const db = await setup();
    bookings = [booking()];
    expect((await annyBookingsView(db, now)).bookings).toHaveLength(1);
    bookingsStatus = 401;
    const v = await annyBookingsView(db, new Date(now.getTime() + 5 * 60_000));
    expect(v.expired).toBe(true);
    expect(v.error).toMatch(/Anmeldung bei anny gilt nicht mehr/);
  });

  it("meldet einen Fehler bei den vergangenen Buchungen, ohne die kommenden zu verlieren", async () => {
    const db = await setup();
    // Die Attrappe antwortet auf die Abfrage der vergangenen Buchungen (mit sort) mit einem Serverfehler
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL, opts?: { method?: string; body?: string }) => {
      if (new URL(url).searchParams.has("sort")) return reply(500, { message: "kaputt" });
      return base(url, opts as never);
    });
    bookings = [booking()];
    const v = await annyBookingsView(db, now);
    expect(v.error).toBeNull();
    expect(v.bookings).toHaveLength(1);
    expect(v.past).toEqual([]);
    expect(v.pastError).toMatch(/vergangenen Buchungen/);
  });

  it("fällt auf die schlanke Abfrage zurück, wenn anny die zusätzlichen Angaben ablehnt", async () => {
    const db = await setup();
    const base = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL, opts?: { method?: string; body?: string }) => {
      const u = new URL(url);
      if (u.pathname.endsWith("/bookings") && u.searchParams.get("include")?.includes("service")) return reply(422, { message: "include ungültig" });
      return base(url, opts as never);
    });
    bookings = [booking({ resource: { name: "A2.141" }, service: undefined })];
    const v = await annyBookingsView(db, now);
    expect(v.error).toBeNull();
    expect(v.bookings.map((b) => [b.seat, b.room, b.service])).toEqual([["A2.141", null, null]]);
  });
});

describe("Bib-Platz in Orbit: Stornieren", () => {
  const withBooking = async () => {
    const db = await setup();
    bookings = [booking()];
    // Orbit führt die Zeit als gebucht
    setBooked(db, new Date(wed(10)), new Date(wed(12)), true, now);
    return db;
  };

  it("storniert genau diese Buchung, markiert den Tag als offen und lehnt ihn ab, damit er nicht gleich neu gebucht wird", async () => {
    const db = await withBooking();
    const r = await cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now);
    expect(r).toMatchObject({ seat: "A2.141", number: "BB7", date: "2027-01-13" });
    expect(cancels).toEqual(["GET 7"]);
    expect(manualBookings(db, now)).toEqual([]);
    expect(bookDecisions(db, now)["2027-01-13"]).toBe("no");
    // die Liste ist neu geladen, nicht aus dem Zwischenspeicher
    expect((await annyBookingsView(db, now)).bookings).toEqual([]);
    // der nächste Lauf bucht den Tag nicht neu
    posts = [];
    const lauf = await run(db);
    expect(lauf.booked).toBe(0);
    expect(posts).toEqual([]);
    expect(calls.filter((c) => c.endsWith("/bookings/instant"))).toEqual([]);
  });

  it("verlangt, dass es die Buchung noch gibt und dass Beginn und Kennung stimmen", async () => {
    const db = await withBooking();
    await expect(cancelAnnyBooking(db, "99", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 404 });
    await expect(cancelAnnyBooking(db, "7", new Date(wed(11)).toISOString(), now)).rejects.toMatchObject({ status: 409 });
    expect(cancels).toEqual([]);
    expect(manualBookings(db, now)).toHaveLength(1);
    expect(bookDecisions(db, now)["2027-01-13"]).toBeUndefined();
  });

  it("storniert nichts, was schon eingecheckt oder vorbei ist", async () => {
    const db = await setup();
    bookings = [booking({ check_in_date: "2027-01-13T10:02:00+01:00" })];
    await expect(cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/eingecheckt/) });
    bookings = [booking({ start_date: "2027-01-11T08:00:00+01:00", end_date: "2027-01-11T10:00:00+01:00" })];
    // vorbei: wird auch dann nicht storniert, wenn anny sie noch unter „kommende“ liefert
    await expect(cancelAnnyBooking(db, "7", new Date("2027-01-11T08:00:00+01:00").toISOString(), now)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/vorbei/) });
    expect(cancels).toEqual([]);
  });

  it("lässt alles unverändert, wenn anny das Stornieren ablehnt", async () => {
    const db = await withBooking();
    cancelReply = () => reply(403, { message: "Cancellation not allowed" });
    await expect(cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/lässt das Stornieren nicht zu/) });
    expect(cancels).toEqual(["GET 7"]);
    expect(manualBookings(db, now)).toHaveLength(1);
    expect(bookDecisions(db, now)["2027-01-13"]).toBeUndefined();
  });

  it("glaubt der Antwort nur, wenn sie „storniert“ sagt", async () => {
    const db = await withBooking();
    cancelReply = (id) => reply(200, { data: { id, status: "accepted" } });
    await expect(cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 409 });
    expect(bookDecisions(db, now)["2027-01-13"]).toBeUndefined();
  });

  it("sieht bei unklarem Ausgang bei anny nach, statt blind zu raten", async () => {
    // Zeitüberschreitung, Buchung noch da: nichts ändern, Fehler melden
    let db = await withBooking();
    cancelReply = () => {
      throw new Error("Zeitüberschreitung");
    };
    await expect(cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/Unklar/) });
    expect(manualBookings(db, now)).toHaveLength(1);
    expect(bookDecisions(db, now)["2027-01-13"]).toBeUndefined();
    // Zeitüberschreitung, aber anny hat storniert: gilt als geschafft
    db = await withBooking();
    cancelReply = (id) => {
      bookings = bookings.filter((b) => String(b.id) !== id);
      throw new Error("Zeitüberschreitung");
    };
    await expect(cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now)).resolves.toMatchObject({ date: "2027-01-13" });
    expect(bookDecisions(db, now)["2027-01-13"]).toBe("no");
  });

  it("braucht die Anmeldung bei anny und meldet eine abgelaufene klar", async () => {
    await expect(cancelAnnyBooking(new Db(":memory:"), "7", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 400 });
    const db = await withBooking();
    bookingsStatus = 401;
    await expect(cancelAnnyBooking(db, "7", new Date(wed(10)).toISOString(), now)).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Anmeldung bei anny gilt nicht mehr/) });
    expect(cancels).toEqual([]);
  });
});
