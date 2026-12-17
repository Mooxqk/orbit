import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Db } from "../src/db.js";
import { hashPassword } from "../src/auth.js";
import { seedIfEmpty } from "../src/services/subjects.js";
import { installAccountConfig, runAs } from "../src/accounts.js";
import { MultiOrbit } from "../src/multi.js";
import { meetupEvents, whenText } from "../src/social.js";
import { calendarBusy } from "../src/services/study.js";
import { eventsFor } from "../src/services/briefing.js";

let dir: string;
let orbit: MultiOrbit;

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
  const res = await orbit.fetch(
    new Request(`http://localhost${p}`, {
      method,
      headers: { "content-type": "application/json", cookie: jar.header() },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  jar.take(res);
  const text = await res.text();
  return { status: res.status, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : text };
}

const max = cookieJar();
const lena = cookieJar();
const tom = cookieJar();
const ids: Record<string, string> = {};

function tomorrowAt(h: number, m = 0) {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(h, m, 0, 0);
  return d;
}

beforeAll(async () => {
  installAccountConfig();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-freunde-"));
  const main = new Db(path.join(dir, "orbit.db"));
  seedIfEmpty(main);
  main.setSetting("auth.passwordHash", hashPassword("hauptpasswort"));
  orbit = new MultiOrbit(main, path.join(dir, "orbit.db"), { webDist: "/nonexistent" });
  await call(max, "POST", "/api/auth/login", { password: "hauptpasswort" });
  ids.lena = (await call(max, "POST", "/api/accounts", { name: "Lena", password: "lenas-passwort" })).json.id;
  ids.tom = (await call(max, "POST", "/api/accounts", { name: "Tom", password: "toms-passwort" })).json.id;
  await call(lena, "POST", "/api/auth/login", { name: "Lena", password: "lenas-passwort" });
  await call(tom, "POST", "/api/auth/login", { name: "Tom", password: "toms-passwort" });
});

describe("Freunde", () => {
  it("zeigt andere Konten auf dem Server, mit denen man sich befreunden kann", async () => {
    const o = (await call(max, "GET", "/api/social")).json;
    expect(o.me.id).toBe("main");
    expect(o.friends).toEqual([]);
    expect(o.others.map((x: { name: string }) => x.name).sort()).toEqual(["Lena", "Tom"]);
  });

  it("Anfrage, Annahme und gegenseitige Anfrage", async () => {
    expect((await call(max, "POST", "/api/social/requests", { to: ids.lena })).json.status).toBe("pending");
    expect((await call(max, "GET", "/api/social")).json.outgoing.map((x: { name: string }) => x.name)).toEqual(["Lena"]);
    const l = (await call(lena, "GET", "/api/social")).json;
    expect(l.incoming.map((x: { id: string }) => x.id)).toEqual(["main"]);
    expect((await call(lena, "POST", "/api/social/requests/main/accept")).json.status).toBe("accepted");
    expect((await call(lena, "GET", "/api/social")).json.friends.map((x: { name: string }) => x.name)).toEqual(["Max"]);
    // Tom fragt Max, Max fragt zurück: das ist ein Ja
    await call(tom, "POST", "/api/social/requests", { to: "main" });
    expect((await call(max, "POST", "/api/social/requests", { to: ids.tom })).json.status).toBe("accepted");
    expect((await call(max, "GET", "/api/social")).json.friends.map((x: { name: string }) => x.name).sort()).toEqual(["Lena", "Tom"]);
    // annehmen geht nur mit offener Anfrage, sich selbst fragen gar nicht
    expect((await call(lena, "POST", `/api/social/requests/${ids.tom}/accept`)).status).toBe(404);
    expect((await call(lena, "POST", "/api/social/requests", { to: ids.lena })).status).toBe(400);
  });

  it("Status selbst setzen und live vom Timer, abschaltbar", async () => {
    await call(lena, "PUT", "/api/social/status", { emoji: "🍽️", text: "Mensa um 12?" });
    let lenaSeen = (await call(max, "GET", "/api/social")).json.friends.find((f: { id: string }) => f.id === ids.lena);
    expect(lenaSeen.status).toMatchObject({ emoji: "🍽️", text: "Mensa um 12?", source: "set" });
    // abgelaufener Status zählt nicht
    await call(lena, "PUT", "/api/social/status", { emoji: "📚", text: "Bib", until: new Date(Date.now() - 60_000).toISOString() });
    lenaSeen = (await call(max, "GET", "/api/social")).json.friends.find((f: { id: string }) => f.id === ids.lena);
    expect(lenaSeen.status.source).not.toBe("set");

    const os = (await call(max, "GET", "/api/subjects")).json.find((s: { code: string }) => s.code === "OS");
    await call(max, "POST", "/api/time/start", { subject_id: os.id, activity: "lernen" });
    const maxSeen = (await call(lena, "GET", "/api/social")).json.friends[0];
    expect(maxSeen.status.source).toBe("live");
    expect(maxSeen.status.text).toMatch(/^lernt OS seit/);
    // Max teilt den Timer nicht mehr: Lena sieht nur noch, wann er zuletzt da war
    expect((await call(max, "PUT", "/api/social/prefs", { shareTimer: false })).json.shareTimer).toBe(false);
    expect((await call(lena, "GET", "/api/social")).json.friends[0].status.source).not.toBe("live");
    // für sich selbst sieht man den Timer weiterhin
    expect((await call(max, "GET", "/api/social")).json.me.status.source).toBe("live");
    await call(max, "PUT", "/api/social/prefs", { shareTimer: true });
    await call(max, "POST", "/api/time/stop");
  });

  it("Treffen: nur mit Freunden, Zusage landet im Tagesablauf und im Lernplan", async () => {
    // Lena und Tom sind nicht befreundet
    expect((await call(lena, "POST", "/api/social/meetups", { kind: "mensa", start: tomorrowAt(12).toISOString(), invite: [ids.tom] })).status).toBe(400);
    expect((await call(max, "POST", "/api/social/meetups", { kind: "mensa", start: new Date(Date.now() - 3 * 3_600_000).toISOString(), invite: [ids.lena] })).status).toBe(400);
    const made = await call(max, "POST", "/api/social/meetups", { kind: "mensa", place: "Mensa Adenauerring", start: tomorrowAt(12).toISOString(), invite: [ids.lena] });
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ kind: "mensa", title: "Mensa", mine: true, myResponse: "yes" });
    expect(new Date(made.json.end).getTime() - new Date(made.json.start).getTime()).toBe(45 * 60_000);

    const forLena = (await call(lena, "GET", "/api/social")).json.meetups;
    expect(forLena).toHaveLength(1);
    expect(forLena[0]).toMatchObject({ mine: false, myResponse: null, creator: { name: "Max" } });
    // Tom ist nicht eingeladen
    expect((await call(tom, "POST", `/api/social/meetups/${made.json.id}/respond`, { response: "yes" })).status).toBe(403);
    expect((await call(lena, "POST", `/api/social/meetups/${made.json.id}/respond`, { response: "yes" })).json.myResponse).toBe("yes");

    const lenaDb = orbit.tenants.get(ids.lena)!.db;
    const ctx = orbit.tenants.get(ids.lena)!.ctx;
    const ev = runAs(ctx, () => meetupEvents(lenaDb, tomorrowAt(0), tomorrowAt(23, 59)));
    expect(ev).toEqual([expect.objectContaining({ title: "🍽️ Mensa mit Max", location: "Mensa Adenauerring" })]);
    // Lena hat kein Google: der Plan hält das Treffen trotzdem frei
    const busy = await runAs(ctx, () => calendarBusy(lenaDb, tomorrowAt(0), tomorrowAt(23, 59)));
    expect(busy.calendarMissing).toBe(true);
    expect(busy.busy.map((b) => b.start.getTime())).toContain(tomorrowAt(12).getTime());
    const day = await runAs(ctx, () => eventsFor(lenaDb, tomorrowAt(8), []));
    expect(day.map((e) => e.title)).toContain("🍽️ Mensa mit Max");
    // Max sieht, dass Lena dabei ist
    const mine = (await call(max, "GET", "/api/social")).json.meetups[0];
    expect(mine.people.map((p: { name: string; response: string }) => `${p.name}:${p.response}`)).toEqual(["Max:yes", "Lena:yes"]);

    // Ausschalten: zugesagte Treffen nicht mehr im Plan
    await call(lena, "PUT", "/api/social/prefs", { meetupsInPlan: false });
    expect(runAs(ctx, () => meetupEvents(lenaDb, tomorrowAt(0), tomorrowAt(23, 59)))).toEqual([]);
    await call(lena, "PUT", "/api/social/prefs", { meetupsInPlan: true });

    // absagen darf nur, wer eingeladen hat
    expect((await call(lena, "DELETE", `/api/social/meetups/${made.json.id}`)).status).toBe(403);
    expect((await call(max, "DELETE", `/api/social/meetups/${made.json.id}`)).json.ok).toBe(true);
    expect((await call(lena, "GET", "/api/social")).json.meetups).toEqual([]);
  });

  it("Treffen ändern, eigenes Emoji, Orte und Vorlagen merken", async () => {
    const made = await call(max, "POST", "/api/social/meetups", { kind: "lernen", emoji: "🧠", place: "Infobau", start: tomorrowAt(15).toISOString(), end: tomorrowAt(16, 30).toISOString(), invite: [ids.lena] });
    expect(made.json).toMatchObject({ emoji: "🧠", place: "Infobau" });
    await call(lena, "POST", `/api/social/meetups/${made.json.id}/respond`, { response: "yes" });
    // Lena darf nicht ändern, Max schon; neue Zeit behält die Dauer
    expect((await call(lena, "PUT", `/api/social/meetups/${made.json.id}`, { place: "Bib" })).status).toBe(403);
    const moved = await call(max, "PUT", `/api/social/meetups/${made.json.id}`, { start: tomorrowAt(17).toISOString(), place: "KIT-Bibliothek", note: "Altklausur 2024" });
    expect(moved.status).toBe(200);
    expect(moved.json).toMatchObject({ place: "KIT-Bibliothek", note: "Altklausur 2024", emoji: "🧠" });
    expect(new Date(moved.json.end).getTime()).toBe(tomorrowAt(18, 30).getTime());
    expect(moved.json.people.find((p: { name: string }) => p.name === "Lena").response).toBe("yes");
    expect((await call(max, "PUT", `/api/social/meetups/${made.json.id}`, { end: tomorrowAt(16).toISOString() })).status).toBe(400);
    // nachträglich einladen: nur Freunde
    expect((await call(max, "PUT", `/api/social/meetups/${made.json.id}`, { invite: ["gibt-es-nicht"] })).status).toBe(400);
    const more = await call(max, "PUT", `/api/social/meetups/${made.json.id}`, { invite: [ids.tom] });
    expect(more.json.people.map((x: { name: string; response: string | null }) => `${x.name}:${x.response}`)).toEqual(["Max:yes", "Lena:yes", "Tom:null"]);
    const o = (await call(max, "GET", "/api/social")).json;
    expect(o.places).toEqual(expect.arrayContaining(["KIT-Bibliothek"]));
    expect(o.prefs.meetupDefaults.lernen).toEqual({ minutes: 90, place: "Infobau" });
    // eigene Status-Vorlagen, null stellt die eingebauten wieder her
    const p = await call(max, "PUT", "/api/social/prefs", { presets: [{ emoji: "🏓", text: "Tischtennis" }, { emoji: null, text: "Am Pendeln" }] });
    expect(p.json.presets).toHaveLength(2);
    expect((await call(max, "PUT", "/api/social/prefs", { presets: [{ emoji: null, text: "" }] })).status).toBe(400);
    expect((await call(max, "PUT", "/api/social/prefs", { presets: null })).json.presets).toBeNull();
    await call(max, "DELETE", `/api/social/meetups/${made.json.id}`);
  });

  it("Gruppen: PSE-Team mit Notiz, Gruppentreffen lädt alle ein", async () => {
    const g = await call(max, "POST", "/api/social/groups", { name: "PSE-Team", emoji: "👥", members: [ids.lena, ids.tom] });
    expect(g.status).toBe(201);
    expect(g.json.members.map((m: { name: string }) => m.name).sort()).toEqual(["Lena", "Max", "Tom"]);
    // Tom ist in der Gruppe und kann die Notiz ändern, obwohl er Lena nicht kennt
    expect((await call(tom, "PUT", `/api/social/groups/${g.json.id}`, { note: "Repo: gitlab, Treffen Do 14 Uhr" })).json.note).toBe("Repo: gitlab, Treffen Do 14 Uhr");
    const meet = await call(tom, "POST", "/api/social/meetups", { kind: "gruppe", title: "Zwischenpräsi üben", start: tomorrowAt(14).toISOString(), groupId: g.json.id });
    expect(meet.status).toBe(201);
    expect(meet.json.group.name).toBe("PSE-Team");
    expect(meet.json.people.map((p: { name: string }) => p.name).sort()).toEqual(["Lena", "Max", "Tom"]);
    expect((await call(lena, "GET", "/api/social")).json.meetups[0].title).toBe("Zwischenpräsi üben");
    // Gruppe verlassen: Lena ist raus, die Gruppe bleibt
    expect((await call(lena, "POST", `/api/social/groups/${g.json.id}/leave`)).json.ok).toBe(true);
    expect((await call(lena, "GET", "/api/social")).json.groups).toEqual([]);
    expect((await call(max, "GET", "/api/social")).json.groups[0].members).toHaveLength(2);
    expect((await call(lena, "PUT", `/api/social/groups/${g.json.id}`, { note: "x" })).status).toBe(403);
  });

  it("Mensa-Treffen: Linie vorschlagen, einigen, zurücknehmen und Mitteilungen", async () => {
    // Max ist mit Lena und Tom befreundet; die Mitteilungen landen in einer Liste statt im Push
    const sent: { to: string; title: string; body: string }[] = [];
    const opts = (orbit.social as unknown as { opts: { notify: (id: string, p: { title: string; body: string }) => void } }).opts;
    const original = opts.notify;
    opts.notify = (to, p) => sent.push({ to, title: p.title, body: p.body });
    try {
      const made = await call(max, "POST", "/api/social/meetups", { kind: "mensa", start: tomorrowAt(12).toISOString(), invite: [ids.lena, ids.tom] });
      const url = `/api/social/meetups/${made.json.id}`;
      expect(made.json).toMatchObject({ lines: [], myLine: null, agreedLine: null });

      // Eine Stimme allein ist keine Einigung; wer noch nicht geantwortet hat, darf schon mitreden
      const first = await call(max, "POST", `${url}/line`, { line: "  Linie 3 " });
      expect(first.status).toBe(200);
      expect(first.json).toMatchObject({ myLine: "Linie 3", agreedLine: null, lines: [{ line: "Linie 3", people: ["main"], names: ["Max"] }] });
      expect(sent.filter((s) => s.title === "Linie für Mensa").map((s) => s.to).sort()).toEqual([ids.lena, ids.tom].sort());
      expect(sent.find((s) => s.to === ids.lena && s.title === "Linie für Mensa")?.body).toBe("Max schlägt Linie 3 vor.");

      // Lena stimmt zu (Groß- und Kleinschreibung egal) und sagt zu: alle Zugesagten sind einig
      await call(lena, "POST", `${url}/line`, { line: "linie 3" });
      sent.length = 0;
      await call(lena, "POST", `${url}/respond`, { response: "yes" });
      const forMax = (await call(max, "GET", "/api/social")).json.meetups.find((m: { id: number }) => m.id === made.json.id);
      expect(forMax).toMatchObject({ agreedLine: "Linie 3", lines: [{ line: "Linie 3", people: ["main", ids.lena], names: ["Max", "Lena"] }] });

      // Tom sagt zu, wählt etwas anderes: keine Einigung mehr
      await call(tom, "POST", `${url}/respond`, { response: "yes" });
      sent.length = 0;
      const other = await call(tom, "POST", `${url}/line`, { line: "[pizza]werk" });
      expect(other.json).toMatchObject({ myLine: "[pizza]werk", agreedLine: null });
      expect(other.json.lines.map((l: { line: string }) => l.line)).toEqual(["Linie 3", "[pizza]werk"]);
      expect(sent.map((s) => s.title)).toEqual(["Linie für Mensa", "Linie für Mensa"]);

      // Tom schließt sich an: Einigung, alle anderen bekommen Bescheid
      sent.length = 0;
      const agreed = await call(tom, "POST", `${url}/line`, { line: "Linie 3" });
      expect(agreed.json.agreedLine).toBe("Linie 3");
      expect(sent.map((s) => s.to).sort()).toEqual(["main", ids.lena].sort());
      expect(sent[0]).toMatchObject({ title: "Einigung: Linie 3" });
      expect(sent[0].body).toMatch(/ihr trefft euch bei Linie 3\.$/);

      // Stimme zurücknehmen: wieder offen, und es geht keine Mitteilung raus
      sent.length = 0;
      const back = await call(tom, "POST", `${url}/line`, { line: null });
      expect(back.json).toMatchObject({ myLine: null, agreedLine: null });
      expect(back.json.lines).toHaveLength(1);
      expect(sent).toEqual([]);

      // Ungültig, abgesagt: Fehler
      expect((await call(tom, "POST", `${url}/line`, { line: "   " })).status).toBe(400);
      expect((await call(tom, "POST", `${url}/line`, { line: "x".repeat(81) })).status).toBe(400);
      await call(max, "DELETE", url);
      expect((await call(tom, "POST", `${url}/line`, { line: "Linie 3" })).status).toBe(404);
    } finally {
      opts.notify = original;
    }
  });

  it("Mensa-Treffen: nur Eingeladene, die nicht abgesagt haben, stimmen mit ab", async () => {
    const made = await call(max, "POST", "/api/social/meetups", { kind: "mensa", start: tomorrowAt(12).toISOString(), invite: [ids.lena] });
    const url = `/api/social/meetups/${made.json.id}/line`;
    // Tom ist nicht eingeladen
    const nope = await call(tom, "POST", url, { line: "Linie 3" });
    expect(nope.status).toBe(403);
    expect(nope.json.error).toBe("Du bist zu diesem Treffen nicht eingeladen.");
    // Lena sagt ab und darf dann nicht mehr mitreden
    await call(lena, "POST", `/api/social/meetups/${made.json.id}/respond`, { response: "no" });
    expect((await call(lena, "POST", url, { line: "Linie 3" })).status).toBe(403);
    // Mit nur einer Person (Max) gibt es keine Einigung
    expect((await call(max, "POST", url, { line: "Linie 3" })).json.agreedLine).toBeNull();
    await call(max, "DELETE", `/api/social/meetups/${made.json.id}`);
  });

  it("Freundschaft beenden und Konto löschen räumen auf", async () => {
    expect((await call(lena, "DELETE", "/api/social/friends/main")).json.ok).toBe(true);
    expect((await call(max, "GET", "/api/social")).json.friends.map((f: { name: string }) => f.name)).toEqual(["Tom"]);
    expect((await call(max, "DELETE", `/api/accounts/${ids.tom}`)).json.ok).toBe(true);
    const o = (await call(max, "GET", "/api/social")).json;
    expect(o.friends).toEqual([]);
    expect(o.meetups).toEqual([]);
    expect(o.others.map((x: { name: string }) => x.name)).toEqual(["Lena"]);
  });

  it("Zeitangaben in Mitteilungen", () => {
    const now = new Date(2027, 0, 11, 9, 0);
    expect(whenText(new Date(2027, 0, 11, 12, 30), now)).toBe("heute um 12:30");
    expect(whenText(new Date(2027, 0, 12, 8, 0), now)).toBe("morgen um 8:00");
    expect(whenText(new Date(2027, 0, 14, 14, 0), now)).toBe("Do 14.1. um 14:00");
  });
});
