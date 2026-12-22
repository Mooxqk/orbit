import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { applySuggestion, applyTranscript, casStatus, connectCas, diffExams, disconnectCas, dismissSuggestion, parseWebcalUrl, previewTranscript, setCasEnabled, syncCas } from "../src/services/cas.js";
import { parseIcs } from "../src/services/cas-ics.js";
import { addModule, listModules } from "../src/services/grades.js";
import { exportCopy } from "../src/services/backup.js";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

// Alles hier ist erfunden: Link, Termine und Notenspiegel. Es gibt keinen Zugriff auf das echte Portal.
const SECRET = "geheimeskennzeichen123456";
const LINK = `https://campus.studium.kit.edu/ical/${SECRET}.ics`;
const NOW = new Date("2027-01-12T10:05:00+01:00");

const feed = (events: { uid: string; start: string; title: string; end?: string; loc?: string }[]) =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    ...events.flatMap((e) => ["BEGIN:VEVENT", `UID:${e.uid}`, `DTSTART;TZID=Europe/Berlin:${e.start}`, ...(e.end ? [`DTEND;TZID=Europe/Berlin:${e.end}`] : []), `SUMMARY:${e.title}`, ...(e.loc ? [`LOCATION:${e.loc}`] : []), "END:VEVENT"]),
    "END:VCALENDAR",
  ].join("\r\n");

const respond = (text: string, status = 200) => async () => new Response(text, { status, headers: { "content-type": "text/calendar" } });

function newDb() {
  const db = new Db(":memory:");
  db.run("INSERT INTO subjects(code, name, color, ects, ilias_match, position, kind) VALUES('TGI', 'Theoretische Grundlagen der Informatik', '#fff', 6, 'TGI', 0, 'exam')");
  return db;
}
const lastPush = (db: Db) => db.getSetting<{ title: string; body: string } | null>("push.lastSent", null);

describe("Kalender-Link", () => {
  it("nimmt nur Links vom Campus-Portal und macht aus webcal:// https://", () => {
    expect(parseWebcalUrl(`webcal://campus.studium.kit.edu/ical/${SECRET}`).url).toBe(`https://campus.studium.kit.edu/ical/${SECRET}`);
    expect(parseWebcalUrl(`  "${LINK}"  `).url).toBe(LINK);
    expect(parseWebcalUrl("https://evil.example/ical/abc").error).toMatch(/campus\.studium\.kit\.edu/);
    expect(parseWebcalUrl("https://campus.studium.kit.edu.evil.example/ical/abc").error).toBeTruthy();
    expect(parseWebcalUrl("https://user:pw@campus.studium.kit.edu/ical/abc").error).toBeTruthy();
    expect(parseWebcalUrl("https://campus.studium.kit.edu:8443/ical/abc").error).toBeTruthy();
    expect(parseWebcalUrl("https://campus.studium.kit.edu/").error).toMatch(/Startseite/);
    expect(parseWebcalUrl("").error).toBeTruthy();
    expect(parseWebcalUrl("zwei Wörter").error).toBeTruthy();
    // Fehlertexte nennen die Adresse nicht
    expect(parseWebcalUrl("https://evil.example/ical/" + SECRET).error).not.toContain(SECRET);
  });
});

describe("Verbinden, Abrufen, Trennen", () => {
  let db: Db;
  beforeEach(() => {
    db = newDb();
  });

  it("prüft den Link durch einen Probeabruf und gibt ihn nie zurück", async () => {
    const st = await connectCas(db, LINK, { fetcher: respond(feed([{ uid: "v1", start: "20270114T093000", title: "Vorlesung TGI", end: "20270114T110000" }])), now: NOW });
    expect(st).toMatchObject({ connected: true, enabled: true, events: 1, needsRelink: false, error: null });
    expect(JSON.stringify(st)).not.toContain(SECRET);
    expect(st.upcoming).toHaveLength(1);
  });

  it("speichert nichts, wenn der Link auf eine Webseite zeigt oder weiterleitet", async () => {
    await expect(connectCas(db, LINK, { fetcher: respond("<html>Anmelden</html>"), now: NOW })).rejects.toThrow(/kein Kalender/);
    await expect(connectCas(db, LINK, { fetcher: async () => new Response(null, { status: 302, headers: { location: "https://idp.scc.kit.edu/x" } }), now: NOW })).rejects.toThrow(/Anmeldung weiter/);
    await expect(connectCas(db, LINK, { fetcher: respond("", 404), now: NOW })).rejects.toThrow(/nicht \(mehr\)/);
    expect(casStatus(db, NOW).connected).toBe(false);
  });

  it("Netzfehler nennen die Adresse nicht", async () => {
    const boom = async () => {
      throw new Error(`fetch failed ${LINK}`);
    };
    const err = await connectCas(db, LINK, { fetcher: boom, now: NOW }).catch((e: Error) => e);
    expect((err as Error).message).not.toContain(SECRET);
    expect((err as Error).message).toMatch(/nicht erreichbar/);
  });

  it("Trennen löscht Link, Zwischenspeicher und Merker", async () => {
    await connectCas(db, LINK, { fetcher: respond(feed([{ uid: "v1", start: "20270114T093000", title: "Vorlesung TGI" }])), now: NOW });
    disconnectCas(db);
    expect(casStatus(db, NOW)).toMatchObject({ connected: false, events: 0, suggestions: [] });
    expect(db.get("SELECT * FROM settings WHERE key LIKE 'cas.%'")).toBeUndefined();
    expect(db.get("SELECT * FROM cache WHERE key LIKE 'cas.%'")).toBeUndefined();
  });

  it("Abschalten stoppt den Abruf, der Knopf geht weiter", async () => {
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: NOW });
    setCasEnabled(db, false);
    const f = vi.fn(respond(feed([])));
    expect((await syncCas(db, { fetcher: f, now: new Date(NOW.getTime() + 3_600_000) })).skipped).toBe(true);
    expect(f).not.toHaveBeenCalled();
    expect((await syncCas(db, { fetcher: f, now: new Date(NOW.getTime() + 3_600_000), manual: true })).ok).toBe(true);
    expect(f).toHaveBeenCalledOnce();
  });

  it("der Knopf wartet eine Minute zwischen zwei Abrufen", async () => {
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: NOW });
    const f = vi.fn(respond(feed([])));
    const r = await syncCas(db, { fetcher: f, now: new Date(NOW.getTime() + 10_000), manual: true });
    expect(r).toMatchObject({ ok: false, skipped: true });
    expect(f).not.toHaveBeenCalled();
  });

  it("ungültiger Link: einmal Bescheid, dann kein weiterer Abruf", async () => {
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: NOW });
    const later = new Date(NOW.getTime() + 6 * 3_600_000);
    const r = await syncCas(db, { fetcher: respond("", 404), now: later });
    expect(r.ok).toBe(false);
    expect(casStatus(db, later)).toMatchObject({ needsRelink: true });
    expect(lastPush(db)?.title).toBe("Campus-Kalender");
    const f = vi.fn(respond(feed([])));
    expect((await syncCas(db, { fetcher: f, now: new Date(later.getTime() + 6 * 3_600_000) })).skipped).toBe(true);
    expect(f).not.toHaveBeenCalled();
    // ein neuer Link hebt die Sperre auf
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: later });
    expect(casStatus(db, later).needsRelink).toBe(false);
  });

  it("vorübergehender Fehler: später wieder versuchen, kein Alarm", async () => {
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: NOW });
    const later = new Date(NOW.getTime() + 6 * 3_600_000);
    const r = await syncCas(db, { fetcher: respond("", 503), now: later });
    expect(r.ok).toBe(false);
    expect(casStatus(db, later)).toMatchObject({ needsRelink: false });
    expect(casStatus(db, later).error).toMatch(/503/);
    expect((await syncCas(db, { fetcher: respond(feed([])), now: new Date(later.getTime() + 6 * 3_600_000) })).ok).toBe(true);
    expect(casStatus(db, later).error).toBeNull();
  });
});

describe("Prüfungstermine", () => {
  const exam = (uid: string, start: string, title = "Klausur Theoretische Grundlagen der Informatik", extra: object = {}) => ({ uid, start, title, end: start.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 2).padStart(2, "0")}`), ...extra });

  it("neuer Prüfungstermin: Mitteilung mit Datum; beim ersten Abruf keine", async () => {
    const db = newDb();
    await connectCas(db, LINK, { fetcher: respond(feed([exam("k1", "20270312T080000")])), now: NOW });
    expect(lastPush(db)).toBeNull();
    const later = new Date(NOW.getTime() + 6 * 3_600_000);
    const r = await syncCas(db, { fetcher: respond(feed([exam("k1", "20270312T080000"), exam("k2", "20270320T140000", "Mündliche Prüfung Rechnernetze")])), now: later });
    expect(r.changes).toEqual(["„Mündliche Prüfung Rechnernetze“ steht neu im Campus-Kalender: Sa 20.03., 14:00 Uhr."]);
    expect(lastPush(db)).toMatchObject({ title: "Campus: Prüfungstermin" });
    expect(db.getSetting("cas.pending", [])).toEqual([]); // verschickt und geleert
  });

  it("verschobener Termin, auch wenn die UID wechselt; entfallene Termine", () => {
    const prev = parseIcs(feed([exam("a", "20270312T080000"), exam("b", "20270320T140000", "Klausur Analysis")]));
    const cur = parseIcs(feed([exam("a2", "20270315T080000")]));
    const out = diffExams(prev, cur, NOW);
    expect(out).toEqual([
      "„Klausur Theoretische Grundlagen der Informatik“ ist verschoben: von Fr 12.03., 08:00 Uhr auf Mo 15.03., 08:00 Uhr.",
      "„Klausur Analysis“ (Sa 20.03., 14:00 Uhr) steht nicht mehr im Campus-Kalender.",
    ]);
  });

  it("Vorlesungstermine lösen keine Prüfungsmeldung aus", () => {
    const prev = parseIcs(feed([]));
    const cur = parseIcs(feed([{ uid: "v", start: "20270114T093000", title: "Vorlesung TGI" }]));
    expect(diffExams(prev, cur, NOW)).toEqual([]);
  });

  it("in den Ruhezeiten wartet die Mitteilung bis zum nächsten Abruf", async () => {
    const db = newDb();
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: NOW });
    const night = new Date("2027-01-12T23:30:00+01:00");
    await syncCas(db, { fetcher: respond(feed([exam("k1", "20270312T080000")])), now: night });
    expect(lastPush(db)).toBeNull();
    await syncCas(db, { fetcher: respond(feed([exam("k1", "20270312T080000")])), now: new Date("2027-01-13T08:23:00+01:00") });
    expect(lastPush(db)?.title).toBe("Campus: Prüfungstermin");
  });

  it("Vorschlag: Klausur in Orbit weicht ab → übernehmen ändert die vorhandene, legt keine zweite an", async () => {
    const db = newDb();
    const sid = db.get<{ id: number }>("SELECT id FROM subjects WHERE code = 'TGI'")!.id;
    db.run("INSERT INTO exams(subject_id, title, starts_at, duration_min) VALUES(?, 'TGI', ?, 120)", sid, new Date("2027-03-10T08:00:00+01:00").toISOString());
    await connectCas(db, LINK, { fetcher: respond(feed([exam("k1", "20270312T080000", undefined, { loc: "Audimax" })])), now: NOW });
    const st = casStatus(db, NOW);
    expect(st.suggestions).toHaveLength(1);
    expect(st.suggestions[0]).toMatchObject({ kind: "abweichend", subjectCode: "TGI", unregistered: true });
    applySuggestion(db, st.suggestions[0].key, { markRegistered: true }, NOW);
    const exams = db.all<{ starts_at: string; location: string; registered: number; duration_min: number }>("SELECT * FROM exams");
    expect(exams).toHaveLength(1);
    expect(exams[0]).toMatchObject({ starts_at: "2027-03-12T07:00:00.000Z", location: "Audimax", registered: 1, duration_min: 120 });
    expect(casStatus(db, NOW).suggestions).toHaveLength(0);
  });

  it("Vorschlag: noch keine Klausur → anlegen; Ablehnen merkt sich den Termin", async () => {
    const db = newDb();
    await connectCas(db, LINK, { fetcher: respond(feed([exam("k1", "20270312T080000")])), now: NOW });
    const [s] = casStatus(db, NOW).suggestions;
    expect(s.kind).toBe("neu");
    expect(dismissSuggestion(db, s.key, NOW).suggestions).toHaveLength(0);
    // nach dem nächsten Abruf bleibt er abgelehnt
    await syncCas(db, { fetcher: respond(feed([exam("k1", "20270312T080000")])), now: new Date(NOW.getTime() + 6 * 3_600_000) });
    expect(casStatus(db, NOW).suggestions).toHaveLength(0);
    expect(db.all("SELECT * FROM exams")).toHaveLength(0);
  });

  it("Vorschlag nur für Fächer, die Orbit kennt, und nicht, wenn die Zeit schon stimmt", async () => {
    const db = newDb();
    const sid = db.get<{ id: number }>("SELECT id FROM subjects")!.id;
    db.run("INSERT INTO exams(subject_id, title, starts_at, duration_min) VALUES(?, 'TGI', ?, 120)", sid, new Date("2027-03-12T08:00:00+01:00").toISOString());
    await connectCas(db, LINK, { fetcher: respond(feed([exam("k1", "20270312T080000"), exam("k9", "20270401T090000", "Klausur Unbekanntes Fach")])), now: NOW });
    expect(casStatus(db, NOW).suggestions).toEqual([]);
    expect(() => applySuggestion(db, "gibt|es|nicht", {}, NOW)).toThrow(/nicht mehr/);
  });
});

describe("Notenspiegel übernehmen", () => {
  const text = [
    "Kennung\tBezeichnung\tSemester\tLP\tNote\tStatus",
    "M-BSP-100001\tAnalysis für Beispiel I\tWS 24/25\t8\t2,3\tbestanden",
    "M-BSP-100002\tProgrammieren Grundlagen\tWS 24/25\t6\t1,7\tbestanden",
    "M-BSP-100005\tVorlesung läuft noch\tWS 26/27\t4\t\tangemeldet",
    "T-BSP-200001\tTeilleistung Analysis\tWS 24/25\t8\t2,3\tbestanden",
  ].join("\n");

  it("legt Module an, ohne die Teilleistungen doppelt zu zählen", () => {
    const db = newDb();
    const p = previewTranscript(db, text, {}, NOW);
    expect(p.level).toBe("modul");
    expect(p.droppedByLevel).toBe(1);
    expect(p.rows.map((r) => r.action)).toEqual(["neu", "neu", "neu"]);
    const r = applyTranscript(db, text, {}, NOW);
    expect(r).toMatchObject({ created: 3, updated: 0 });
    const mods = listModules(db);
    expect(mods).toHaveLength(3);
    expect(mods.find((m) => m.title.startsWith("Analysis"))).toMatchObject({ ects: 8, grade: 2.3, status: "passed", semester: "WS 24/25" });
    expect(mods.find((m) => m.title.startsWith("Vorlesung"))).toMatchObject({ ects: 4, grade: null, status: "planned" });
  });

  it("zweiter Import desselben Textes ändert nichts und legt nichts doppelt an", () => {
    const db = newDb();
    applyTranscript(db, text, {}, NOW);
    const p = previewTranscript(db, text, {}, NOW);
    expect(p.counts).toEqual({ neu: 0, aktualisieren: 0, gleich: 3 });
    expect(applyTranscript(db, text, {}, NOW)).toMatchObject({ created: 0, updated: 0 });
    expect(listModules(db)).toHaveLength(3);
  });

  it("verbindet ein von Hand angelegtes Modul mit gleichem Titel und trägt die Note nach", () => {
    const db = newDb();
    const own = addModule(db, { semester: "WS 26/27", title: "Vorlesung läuft noch", ects: 4, status: "planned" }, NOW);
    const next = text.replace("M-BSP-100005\tVorlesung läuft noch\tWS 26/27\t4\t\tangemeldet", "M-BSP-100005\tVorlesung läuft noch\tWS 26/27\t4\t1,3\tbestanden");
    const p = previewTranscript(db, next, {}, NOW);
    const row = p.rows.find((r) => r.code === "M-BSP-100005")!;
    expect(row).toMatchObject({ action: "aktualisieren", moduleId: own.id });
    expect(row.changes).toContain("Note keine → 1,3");
    const r = applyTranscript(db, next, {}, NOW);
    expect(r).toMatchObject({ created: 2, updated: 1 });
    expect(r.notes).toContain("Vorlesung läuft noch: Note keine → 1,3");
    expect(listModules(db).find((m) => m.id === own.id)).toMatchObject({ grade: 1.3, status: "passed" });
    expect(listModules(db)).toHaveLength(3);
  });

  it("bemerkt eine geänderte Note und überschreibt nichts mit „offen“", () => {
    const db = newDb();
    applyTranscript(db, text, {}, NOW);
    const changed = text.replace("2,3\tbestanden\nM-BSP-100002", "2,0\tbestanden\nM-BSP-100002");
    const p = previewTranscript(db, changed, {}, NOW);
    expect(p.rows.find((r) => r.code === "M-BSP-100001")!.changes).toEqual(["Note 2,3 → 2,0"]);
    // Auszug sagt „angemeldet“, Orbit hat das Modul schon bestanden: bleibt
    const open = text.replace("M-BSP-100002\tProgrammieren Grundlagen\tWS 24/25\t6\t1,7\tbestanden", "M-BSP-100002\tProgrammieren Grundlagen\tWS 24/25\t6\t\tangemeldet");
    expect(previewTranscript(db, open, {}, NOW).rows.find((r) => r.code === "M-BSP-100002")!.action).toBe("gleich");
  });

  it("nur gewählte Zeilen; Zeilen ohne LP und unsichere Zeilen sind nicht vorgewählt", () => {
    const db = newDb();
    const mixed = ["M-BSP-100001 Analysis 8 LP 2,3 bestanden WS 24/25", "M-BSP-100009 Ohne Punkte bestanden WS 24/25", "Seminar 3 LP bestanden"].join("\n");
    const p = previewTranscript(db, mixed, {}, NOW);
    const by = Object.fromEntries(p.rows.map((r) => [r.title, r]));
    expect(by["Analysis"].selected).toBe(true);
    expect(by["Ohne Punkte"]).toMatchObject({ selected: false });
    expect(by["Ohne Punkte"].blocked).toMatch(/LP/);
    // ohne Semester im Text: geraten, daher nicht vorgewählt
    expect(by["Seminar"]).toMatchObject({ semesterGuessed: true, selected: false });
    const r = applyTranscript(db, mixed, { keys: [by["Seminar"].key] }, NOW);
    expect(r.created).toBe(1);
    expect(listModules(db)[0]).toMatchObject({ title: "Seminar", semester: "WS 26/27" });
  });

  it("Löschen eines Moduls entfernt die Verknüpfung, ein neuer Import legt es wieder an", () => {
    const db = newDb();
    applyTranscript(db, text, {}, NOW);
    const m = listModules(db).find((x) => x.title.startsWith("Analysis"))!;
    db.run("DELETE FROM modules WHERE id = ?", m.id);
    expect(db.all("SELECT * FROM cas_links WHERE module_id = ?", m.id)).toEqual([]);
    expect(previewTranscript(db, text, {}, NOW).counts.neu).toBe(1);
  });
});

describe("Routen", () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;
  let cookie = "";
  const call = async (method: string, p: string, b?: unknown) => {
    const res = await app.request(`/api${p}`, { method, headers: { "content-type": "application/json", cookie }, body: b === undefined ? undefined : JSON.stringify(b) });
    const t = await res.text();
    return { status: res.status, text: t, json: t ? JSON.parse(t) : null };
  };

  beforeEach(async () => {
    db = newDb();
    db.setSetting("auth.passwordHash", hashPassword("geheim"));
    app = createApp(db, "/nonexistent");
    const r = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
    cookie = r.headers.get("set-cookie")!.split(";")[0];
  });
  afterEach(() => vi.unstubAllGlobals());

  it("ohne Anmeldung keine Antwort", async () => {
    for (const [m, p] of [["GET", "/studies/cas"], ["PUT", "/studies/cas/webcal"], ["DELETE", "/studies/cas"], ["POST", "/studies/cas/transcript/preview"]] as const) {
      const res = await app.request(`/api${p}`, { method: m, headers: { "content-type": "application/json" }, body: m === "GET" || m === "DELETE" ? undefined : "{}" });
      expect(res.status).toBe(401);
    }
  });

  it("Link einfügen, Status, Abschalten, Trennen: der Link steht in keiner Antwort", async () => {
    vi.stubGlobal("fetch", async () => new Response(feed([{ uid: "v1", start: "20270114T093000", title: "Vorlesung TGI" }]), { status: 200 }));
    const bad = await call("PUT", "/studies/cas/webcal", { url: "https://evil.example/x/y" });
    expect(bad.status).toBe(400);
    expect(bad.text).not.toContain("evil.example/x/y");
    const ok = await call("PUT", "/studies/cas/webcal", { url: LINK });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ connected: true, enabled: true, host: "campus.studium.kit.edu" });
    for (const r of [ok, await call("GET", "/studies/cas"), await call("PUT", "/studies/cas", { enabled: false }), await call("POST", "/studies/cas/sync")]) {
      expect(r.text).not.toContain(SECRET);
    }
    expect((await call("GET", "/studies/cas")).json.enabled).toBe(false);
    const gone = await call("DELETE", "/studies/cas");
    expect(gone.json).toMatchObject({ connected: false });
    expect(db.get("SELECT * FROM settings WHERE value LIKE ?", `%${SECRET}%`)).toBeUndefined();
    expect(db.get("SELECT * FROM cache WHERE value LIKE ?", `%${SECRET}%`)).toBeUndefined();
  });

  it("Abschalten ohne Verbindung: verständlicher Fehler", async () => {
    const r = await call("PUT", "/studies/cas", { enabled: false });
    expect(r.status).toBe(400);
    expect(r.json.error).toMatch(/kein Campus-Kalender/);
  });

  it("Notenspiegel: Vorschau, Übernehmen, Fehler bei leerem Text", async () => {
    const t = "Kennung\tBezeichnung\tSemester\tLP\tNote\tStatus\nM-BSP-100001\tAnalysis\tWS 24/25\t8\t2,3\tbestanden";
    expect((await call("POST", "/studies/cas/transcript/preview", { text: "" })).status).toBe(400);
    expect((await call("POST", "/studies/cas/transcript/preview", { text: t, defaultSemester: "Herbst" })).status).toBe(400);
    const p = await call("POST", "/studies/cas/transcript/preview", { text: t });
    expect(p.json.rows[0]).toMatchObject({ action: "neu", selected: true });
    expect(listModules(db)).toHaveLength(0); // Vorschau ändert nichts
    const a = await call("POST", "/studies/cas/transcript/apply", { text: t });
    expect(a.status).toBe(201);
    expect(a.json).toMatchObject({ created: 1 });
    expect((await call("POST", "/studies/cas/transcript/apply", { text: t })).json).toMatchObject({ created: 0, updated: 0 });
    expect(listModules(db)).toHaveLength(1);
  });
});

describe("Sicherung zum Herunterladen", () => {
  it("enthält den Kalender-Link nicht", async () => {
    const file = path.join(fs.mkdtempSync(path.join(process.env.TEMP ?? "/tmp", "orbit-cas-")), "orbit.db");
    const db = new Db(file);
    await connectCas(db, LINK, { fetcher: respond(feed([])), now: NOW });
    const copy = exportCopy(db);
    try {
      const raw = new DatabaseSync(copy);
      expect(raw.prepare("SELECT COUNT(*) AS c FROM settings WHERE key = 'cas.webcal'").get()).toEqual({ c: 0 });
      raw.close();
      expect(fs.readFileSync(copy).includes(Buffer.from(SECRET))).toBe(false);
    } finally {
      db.close();
      fs.rmSync(path.dirname(copy), { recursive: true, force: true });
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });
});
