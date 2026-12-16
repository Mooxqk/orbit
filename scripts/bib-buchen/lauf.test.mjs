// Tests für Buchungsablauf, lokalen Buchungsstand, Sperre und Sitzungserneuerung. anny wird nie aufgerufen: `fetch` ist nachgebaut.
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bucheZeitraum, NochNichtOffen } from "./anny.mjs";
import { Sitzung, SitzungAbgelaufen } from "./anny-api.mjs";
import { Gebucht } from "./gebucht.mjs";
import { sperren, entsperren } from "./sperre.mjs";

const echtesFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = echtesFetch;
});

const antwort = (status, daten) => new Response(JSON.stringify(daten), { status, headers: { "content-type": "application/json" } });
const JOB = { date: "2026-12-19", start: "2026-12-19T23:15:00+01:00", end: "2026-12-19T23:45:00+01:00" };
const SAAL = { dienstId: 9, plaetze: [{ id: 1, code: "A2.186" }, { id: 2, code: "A2.141" }, { id: 3, code: "A2.139" }] };
const SITZUNG = { token: async () => "t" };
const buchung = (status, start, end, nummer = "BB1") => ({ id: 77, number: nummer, status, start_date: start, end_date: end, resource: { name: "A2.186 (Empore)" } });

/** Baut anny nach: `plaetze` = Verfügbarkeit je Platz-ID, `post` = Antwort auf POST, `buchungen` = deine Buchungen */
function annyMock({ verfuegbar = {}, post = () => antwort(200, { id: 5, number: "BB9" }), buchungen = [] } = {}) {
  const aufrufe = { post: [], verfuegbar: [] };
  globalThis.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    if (u.pathname.endsWith("/intervals/availability")) {
      const id = Number(u.searchParams.get("resource_id"));
      aufrufe.verfuegbar.push(id);
      return antwort(200, verfuegbar[id] ?? { available: true, reason: null, unavailability_type: "none" });
    }
    if (u.pathname.endsWith("/bookings/instant")) {
      aufrufe.post.push(JSON.parse(opts.body).resource_id);
      return post(aufrufe.post.length, JSON.parse(opts.body));
    }
    if (u.pathname.endsWith("/bookings")) return antwort(200, typeof buchungen === "function" ? buchungen(aufrufe) : buchungen);
    throw new Error(`unerwarteter Aufruf ${url}`);
  };
  return aufrufe;
}
const belegt = { available: false, reason: "The requested period is booked out.", unavailability_type: "booked_out" };
const WUNSCH = ["A2.186", "A2.141"];

test("war der Zeitraum schon von dir gebucht, wird nichts gebucht", async () => {
  const a = annyMock({ buchungen: [buchung("accepted", "2026-12-19T22:00:00+00:00", "2026-12-19T23:00:00+00:00")] });
  const r = await bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL);
  assert.equal(r.bereits, true);
  assert.deepEqual(a.post, []);
});

test("überschneidet sich eine andere Buchung nur teilweise, wird übersprungen und nichts gebucht", async () => {
  const a = annyMock({ buchungen: [buchung("accepted", "2026-12-19T21:00:00+00:00", "2026-12-19T22:30:00+00:00", "BB2")] });
  const r = await bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL);
  assert.equal(r.uebersprungen, true);
  assert.deepEqual(a.post, []);
});

test("stornierte Buchungen zählen nicht", async () => {
  const a = annyMock({ buchungen: [buchung("canceled", "2026-12-19T22:00:00+00:00", "2026-12-19T23:00:00+00:00")] });
  const r = await bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL);
  assert.equal(r.platz, "A2.186");
  assert.deepEqual(a.post, [1]);
});

test("noch nicht freigeschaltet ist kein Fehler der Buchung, sondern NochNichtOffen", async () => {
  const a = annyMock({ verfuegbar: { 1: { available: false, reason: "The booking must end before advance booking period", unavailability_type: "after_advance_booking_period" } } });
  await assert.rejects(bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL), NochNichtOffen);
  assert.deepEqual(a.post, []);
});

test("ist der erste Wunschplatz belegt, wird der nächste gebucht", async () => {
  const a = annyMock({ verfuegbar: { 1: belegt } });
  const r = await bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL);
  assert.equal(r.platz, "A2.141");
  assert.deepEqual(a.post, [2]);
});

test("lehnt anny einen Platz ab (409), kommt der nächste dran", async () => {
  const a = annyMock({ post: (n) => (n === 1 ? antwort(409, { detail: "Platz vergeben" }) : antwort(200, { id: 6, number: "BB7" })) });
  const r = await bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL);
  assert.equal(r.platz, "A2.141");
  assert.deepEqual(a.post, [1, 2]);
});

test("lehnt anny zweimal mit derselben Meldung ab, wird abgebrochen statt alle Plätze zu probieren", async () => {
  const a = annyMock({ post: () => antwort(422, { detail: "Das geht nicht" }) });
  await assert.rejects(bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL), /wiederholt ab/);
  assert.equal(a.post.length, 2);
});

test("ein Hinweis auf Limit oder Regel bricht sofort ab", async () => {
  const a = annyMock({ post: () => antwort(400, { detail: "Maximum number of bookings per day reached", meta: { reason: "booking_rule_exceeded" } }) });
  await assert.rejects(bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL), /lehnt die Buchung ab/);
  assert.equal(a.post.length, 1);
});

test("Serverfehler nach dem Absenden: anny hat gebucht, es wird nachgesehen und nicht noch einmal gebucht", async () => {
  const a = annyMock({
    post: () => antwort(500, { message: "Server Error" }),
    buchungen: (aufrufe) => (aufrufe.post.length ? [buchung("accepted", "2026-12-19T22:15:00+00:00", "2026-12-19T22:45:00+00:00", "BB5")] : []),
  });
  const r = await bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL);
  assert.equal(r.nachgeprueft, true);
  assert.equal(r.nummer, "BB5");
  assert.equal(a.post.length, 1);
});

test("Serverfehler und keine Buchung zu sehen: Fehler, aber kein zweiter Platz auf gut Glück", async () => {
  const a = annyMock({ post: () => antwort(500, { message: "Server Error" }) });
  await assert.rejects(bucheZeitraum(SITZUNG, JOB, WUNSCH, {}, SAAL), /Unklar/);
  assert.equal(a.post.length, 1);
});

test("nurWunschplaetze: ist keiner frei, wird nichts gebucht", async () => {
  const a = annyMock({ verfuegbar: { 1: belegt, 2: belegt } });
  await assert.rejects(bucheZeitraum(SITZUNG, JOB, WUNSCH, { nurWunschplaetze: true }, SAAL), /kein Platz mehr frei/);
  assert.deepEqual(a.post, []);
});

// --- lokaler Buchungsstand ---
let ordner;
beforeEach(() => {
  ordner = mkdtempSync(join(tmpdir(), "bib-test-"));
});
afterEach(() => rmSync(ordner, { recursive: true, force: true }));

test("Buchungsstand: wird gespeichert, deckt den Zeitraum, merkt sich offene Meldungen", () => {
  const pfad = join(ordner, "gebucht.json");
  const g = new Gebucht(pfad);
  const e = g.eintragen({ start: JOB.start, end: JOB.end, id: 5, nummer: "BB9", platz: "A2.186" });
  assert.equal(new Gebucht(pfad).deckt(JOB)?.nummer, "BB9");
  assert.equal(g.deckt({ start: "2026-12-19T23:00:00+01:00", end: "2026-12-19T23:45:00+01:00" }), null);
  assert.equal(new Gebucht(pfad).offeneMeldungen().length, 1);
  g.markiereGemeldet(e);
  assert.equal(new Gebucht(pfad).offeneMeldungen().length, 0);
});

test("Buchungsstand: alte Einträge werden aufgeräumt", () => {
  const g = new Gebucht(join(ordner, "gebucht.json"));
  g.eintragen({ start: "2026-12-01T10:00:00+01:00", end: "2026-12-01T12:00:00+01:00" });
  g.eintragen({ start: JOB.start, end: JOB.end });
  g.bereinigen(Date.parse("2026-12-16T12:00:00+01:00"));
  assert.equal(g.liste.length, 1);
});

// --- Sperre ---
test("Sperre: eine zweite wird abgewiesen, eine alte übernommen", () => {
  const pfad = join(ordner, ".lauf.lock");
  sperren(pfad, { jetzt: 1_000_000 });
  assert.throws(() => sperren(pfad, { jetzt: 1_000_000 + 60_000 }), /läuft schon/);
  assert.doesNotThrow(() => sperren(pfad, { jetzt: 1_000_000 + 7 * 60_000 }));
  entsperren(pfad);
  assert.equal(existsSync(pfad), false);
  assert.doesNotThrow(() => sperren(pfad));
});

// --- Sitzung ---
const jwt = (exp) => `x.${Buffer.from(JSON.stringify({ exp, aud: "client" })).toString("base64url")}.y`;
const sitzungsDatei = (zugang, cookies = []) => {
  const pfad = join(ordner, "sitzung.json");
  const jetzt = Math.floor(Date.now() / 1000);
  const c = (name, value, expires) => ({ name, value, domain: "anny.eu", path: "/", expires, httpOnly: false, secure: true, sameSite: "Lax" });
  writeFileSync(pfad, JSON.stringify({ cookies: [...(zugang ? [c("anny_shop_jwt", zugang, jetzt + 10)] : []), c("anny_shop_refresh_token", "alt", jetzt + 86400), ...cookies], origins: [] }));
  return pfad;
};
const tokenMock = (status = 200) => {
  const n = { aufrufe: 0 };
  globalThis.fetch = async (url, opts) => {
    n.aufrufe++;
    assert.match(String(url), /auth\.anny\.eu\/oauth\/token/);
    assert.equal(JSON.parse(opts.body).refresh_token, "alt");
    return status === 200 ? antwort(200, { access_token: jwt(Math.floor(Date.now() / 1000) + 3600), refresh_token: "neu", expires_in: 3600 }) : antwort(status, { error: "invalid_grant" });
  };
  return n;
};

test("Sitzung: erneuert den abgelaufenen Schlüssel, speichert den neuen Erneuerungsschlüssel und erneuert nicht ohne Not", async () => {
  const pfad = sitzungsDatei(jwt(Math.floor(Date.now() / 1000) + 10));
  const n = tokenMock();
  const s = new Sitzung(pfad);
  const t = await s.token();
  assert.ok(t.startsWith("x."));
  const datei = JSON.parse(readFileSync(pfad, "utf8"));
  assert.equal(decodeURIComponent(datei.cookies.find((c) => c.name === "anny_shop_refresh_token").value), "neu");
  assert.ok(existsSync(`${pfad}.bak`));
  assert.equal(existsSync(`${pfad}.lock`), false);
  await s.token();
  assert.equal(n.aufrufe, 1);
});

test("Sitzung: fehlt der Zugangsschlüssel ganz, wird er neu angelegt statt abzustürzen", async () => {
  const pfad = sitzungsDatei(null);
  tokenMock();
  const s = new Sitzung(pfad);
  await s.token();
  assert.ok(JSON.parse(readFileSync(pfad, "utf8")).cookies.some((c) => c.name === "anny_shop_jwt"));
});

test("Sitzung: hat ein anderer Lauf schon erneuert, wird dessen Stand genommen statt ein zweites Mal zu erneuern", async () => {
  const pfad = sitzungsDatei(jwt(Math.floor(Date.now() / 1000) + 10));
  const n = tokenMock();
  const s = new Sitzung(pfad);
  // ein anderer Lauf schreibt zwischendurch einen frischen Schlüssel
  const datei = JSON.parse(readFileSync(pfad, "utf8"));
  datei.cookies.find((c) => c.name === "anny_shop_jwt").value = jwt(Math.floor(Date.now() / 1000) + 3000);
  writeFileSync(pfad, JSON.stringify(datei));
  await s.token();
  assert.equal(n.aufrufe, 0);
});

test("Sitzung: lehnt anny die Erneuerung ab, kommt SitzungAbgelaufen und die Datei bleibt unverändert", async () => {
  const pfad = sitzungsDatei(jwt(Math.floor(Date.now() / 1000) + 10));
  const vorher = readFileSync(pfad, "utf8");
  tokenMock(400);
  await assert.rejects(new Sitzung(pfad).token(), SitzungAbgelaufen);
  assert.equal(readFileSync(pfad, "utf8"), vorher);
  assert.equal(existsSync(`${pfad}.lock`), false);
});

test("Sitzung: eine alte, übrig gebliebene Erneuerungssperre blockiert nicht", async () => {
  const pfad = sitzungsDatei(jwt(Math.floor(Date.now() / 1000) + 10));
  writeFileSync(`${pfad}.lock`, String(Date.now() - 5 * 60_000));
  utimesSync(`${pfad}.lock`, new Date(), new Date());
  tokenMock();
  await new Sitzung(pfad).token();
  assert.equal(existsSync(`${pfad}.lock`), false);
});
