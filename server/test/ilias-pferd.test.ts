import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { config } from "../src/config.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { seedIfEmpty, listSubjects } from "../src/services/subjects.js";
import { scanIlias, unmatchedCourses } from "../src/services/ilias.js";
import { classifyIliasFile, findDueDate, sheetNumberFromName, sheetTitleFromName } from "../src/services/ilias-kind.js";
import { createSheetNow, newsPush, processIlias, syncIlias, watchPferd } from "../src/services/ilias-sync.js";
import { snippetAround } from "../src/services/ilias-text.js";
import { explainPferdError, pferdStatus, requestPferdRun } from "../src/services/pferd-status.js";
import { createSheet, listSheets } from "../src/services/sheets.js";
import { search } from "../src/services/search.js";

/** Kleine PDF-Datei mit einer Seite je Text (ohne saubere Verweistabelle, pdf.js baut sie neu auf). */
function makePdf(pages: string[]): Buffer {
  const objs: string[] = [];
  const kids = pages.map((_, i) => `${3 + i * 2} 0 R`).join(" ");
  objs.push("<< /Type /Catalog /Pages 2 0 R >>", `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  pages.forEach((t, i) => {
    const content = `BT /F1 18 Tf 50 700 Td (${t}) Tj ET`;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${4 + i * 2} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });
  let out = "%PDF-1.4\n";
  objs.forEach((o, i) => (out += `${i + 1} 0 obj\n${o}\nendobj\n`));
  out += `trailer\n<< /Root 1 0 R /Size ${objs.length + 1} >>\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

describe("Art der ILIAS-Dateien", () => {
  it("erkennt Folien, Blätter, Lösungen und Klausuren an Datei- und Ordnernamen", () => {
    const k = classifyIliasFile;
    expect(k("Betriebssysteme/Vorlesung/Folien_Kapitel_3.pdf")).toBe("slides");
    expect(k("Betriebssysteme/Skript.pdf")).toBe("script");
    expect(k("Betriebssysteme/Übung/Übungsblatt_05.pdf")).toBe("sheet");
    expect(k("Betriebssysteme/Übung/Uebungsblatt_05_Loesung.pdf")).toBe("sheet_solution");
    expect(k("Betriebssysteme/Übungsblätter/blatt3.pdf")).toBe("sheet");
    expect(k("Betriebssysteme/Übungsblätter/Lösungen/blatt3.pdf")).toBe("sheet_solution");
    expect(k("Betriebssysteme/Übung/Aufgaben.pdf")).toBe("sheet");
    expect(k("TGI/Klausuren/Klausur_WS22-23.pdf")).toBe("exam");
    expect(k("TGI/Klausuren/Klausur_WS22-23_Loesung.pdf")).toBe("exam_solution");
    expect(k("WT/Altklausur SS21.pdf")).toBe("exam");
    expect(k("Betriebssysteme/Tutorium/Tutoriumsfolien_2.pdf")).toBe("tutorial");
    expect(k("Betriebssysteme/Kurs.url")).toBe("link");
    expect(k("Betriebssysteme/Bild.png")).toBe("other");
    expect(k("Betriebssysteme/Allgemeines/Hinweise.pdf")).toBe("other");
  });

  it("Dateiname geht vor Ordner, Klausurtermine sind keine Klausur", () => {
    expect(classifyIliasFile("OS/Übung/Folien_Tutorium.pdf")).toBe("tutorial");
    expect(classifyIliasFile("OS/Übung/Folien_Kapitel_4.pdf")).toBe("slides");
    expect(classifyIliasFile("OS/Klausur/Klausurtermine.pdf")).toBe("other");
    expect(classifyIliasFile("OS/Klausur/Klausureinsicht.pdf")).toBe("other");
  });

  it("liest die Blattnummer und macht den Titel", () => {
    expect(sheetNumberFromName("Uebungsblatt_05.pdf")).toBe(5);
    expect(sheetNumberFromName("Übungsblatt 12 Aufgaben.pdf")).toBe(12);
    expect(sheetNumberFromName("Sheet-3.pdf")).toBe(3);
    expect(sheetNumberFromName("ÜB07.pdf")).toBe(7);
    expect(sheetNumberFromName("Aufgaben.pdf")).toBeNull();
    expect(sheetTitleFromName("Uebungsblatt_05.pdf")).toBe("Blatt 5");
    expect(sheetTitleFromName("Projektaufgabe_Gruppenarbeit.pdf")).toBe("Projektaufgabe Gruppenarbeit");
  });
});

describe("Abgabetermin im Blatt", () => {
  const ref = new Date("2026-10-20T10:00:00+02:00");
  const due = (t: string) => findDueDate(t, ref);

  it("liest Datum und Uhrzeit hinter „Abgabe“", () => {
    const d = due("Übungsblatt 3 Ausgabe: 20.10.2026 Abgabe: 03.11.2026, 12:00 Uhr Aufgabe 1 (5 Punkte)");
    expect(d).toMatchObject({ all_day: false });
    expect(new Date(d!.due_at).toLocaleString("sv-SE")).toBe("2026-11-03 12:00:00");
  });
  it("überspringt das Ausgabedatum", () => {
    const d = due("Ausgabe 20.10.2026 Abgabefrist 27.10.2026");
    expect(new Date(d!.due_at).toLocaleDateString("sv-SE")).toBe("2026-10-27");
    expect(d!.all_day).toBe(true);
    expect(due("Ausgabe: 20.10.2026")).toBeNull();
  });
  it("versteht Monatsnamen, englische Stichwörter und ISO-Daten", () => {
    expect(new Date(due("Abzugeben bis zum 3. November 2026 um 14 Uhr")!.due_at).toLocaleString("sv-SE")).toBe("2026-11-03 14:00:00");
    expect(new Date(due("Due: 2026-11-05 23:59")!.due_at).toLocaleString("sv-SE")).toBe("2026-11-05 23:59:00");
    expect(new Date(due("Deadline: Fr, 06.11.26")!.due_at).toLocaleDateString("sv-SE")).toBe("2026-11-06");
  });
  it("ergänzt ein fehlendes Jahr passend", () => {
    expect(new Date(due("Abgabe bis 03.11.")!.due_at).getFullYear()).toBe(2026);
    expect(new Date(findDueDate("Abgabe bis 10.01.", ref)!.due_at).getFullYear()).toBe(2027);
  });
  it("die Fundstelle beginnt am Stichwort", () => {
    expect(due("Blatt 3 Ausgabe 20.10.2026 Abgabe: 03.11.2026, 12:00 Uhr")!.source).toBe("Abgabe: 03.11.2026, 12:00 Uhr");
  });
  it("ohne Stichwort kein Termin", () => {
    expect(due("Vorlesung am 03.11.2026 im Raum 101")).toBeNull();
    expect(due("")).toBeNull();
  });
});

describe("Mitteilung zu neuen Dateien", () => {
  const f = (name: string, kind: Parameters<typeof newsPush>[0][number]["kind"], subject_id: number | null = 1, changed = false) => ({ id: 1, rel_path: `OS/${name}`, name, course: "OS", subject_id, kind, changed });
  const code = (id: number) => (id === 1 ? "OS" : "TGI");

  it("eine Datei: Art und Fach in der Überschrift", () => {
    expect(newsPush([f("Uebungsblatt_05.pdf", "sheet")], code)).toMatchObject({ title: "Neues Übungsblatt in OS", body: "Uebungsblatt 05" });
    expect(newsPush([f("Folien_3.pdf", "slides", 1, true)], code)).toMatchObject({ title: "Folien aktualisiert in OS" });
  });
  it("mehrere Dateien: gruppiert nach Fach", () => {
    const p = newsPush([f("a.pdf", "sheet"), f("b.pdf", "slides"), f("c.pdf", "slides"), f("d.pdf", "exam", 2)], code)!;
    expect(p.title).toBe("Neu in ILIAS");
    expect(p.body).toBe("OS: 1 Übungsblatt und 2 Foliensätze · TGI: 1 Klausur");
  });
  it("nichts bei Links, Sonstigem, ohne Fach und beim Neuabgleich", () => {
    expect(newsPush([f("x.url", "link"), f("y.png", "other"), f("z.pdf", "sheet", null)], code)).toBeNull();
    expect(newsPush(Array.from({ length: 41 }, () => f("a.pdf", "sheet")), code)).toBeNull();
  });
});

describe("Ordner einlesen und Blätter anlegen", () => {
  let dir: string;
  let db: Db;
  let os_: number;
  const old = config.iliasDir;
  /** Der erste Lauf mit Dateien gilt als Bestand (alles gelesen, keine Blätter) */
  const baseline = () => {
    write("Betriebssysteme/Folien_0.pdf", "alt");
    scanIlias(db, dir);
  };
  const write = (rel: string, data: Buffer | string = "x") => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, data);
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-ilias-"));
    config.iliasDir = dir;
    db = new Db(":memory:");
    seedIfEmpty(db);
    os_ = db.run("INSERT INTO subjects (code, name, color, ilias_match) VALUES ('BS', 'Betriebssysteme', '#0aa', 'Betriebssysteme')").lastInsertRowid as number;
  });
  afterEach(() => {
    config.iliasDir = old;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("ein Neuabgleich mit vielen Dateien auf einmal legt keine Blätter an und meldet nichts", async () => {
    baseline();
    for (let i = 1; i <= 45; i++) write(`Betriebssysteme/Uebungsblatt_${String(i).padStart(2, "0")}.pdf`, makePdf(["Abgabe: 03.11.2026"]));
    const r = scanIlias(db, dir);
    expect(r.fresh).toHaveLength(45);
    expect(newsPush(r.fresh, () => "BS")).toBeNull();
    expect((await processIlias(db, new Date(), 10)).sheets).toBe(0);
    expect(listSheets(db)).toHaveLength(0);
  });

  it("beim ersten Lauf ist alles gelesen und nichts neu, danach melden sich neue und geänderte Dateien", () => {
    write("Betriebssysteme/Folien_1.pdf", "alt");
    write("Betriebssysteme/Uebungsblatt_01.pdf", "alt");
    const a = scanIlias(db, dir);
    expect(a).toMatchObject({ scanned: 2, added: 0 });
    expect(db.all("SELECT * FROM ilias_files WHERE read_at IS NULL")).toHaveLength(0);
    // Blätter aus dem ersten Lauf werden nicht nachträglich angelegt
    expect(db.all("SELECT * FROM ilias_files WHERE auto_sheet IS NOT NULL")).toHaveLength(0);

    write("Betriebssysteme/Uebungsblatt_02.pdf", "neu");
    write("Betriebssysteme/Folien_1.pdf", "alt, aber länger");
    write("Fremdkurs/Skript.pdf", "x");
    const b = scanIlias(db, dir);
    expect(b.fresh.map((f) => `${f.name}:${f.kind}:${f.changed ? "geändert" : "neu"}:${f.subject_id === os_ ? "BS" : "–"}`).sort()).toEqual([
      "Folien_1.pdf:slides:geändert:BS",
      "Skript.pdf:script:neu:–",
      "Uebungsblatt_02.pdf:sheet:neu:BS",
    ]);
    expect(db.get<{ auto_sheet: string }>("SELECT auto_sheet FROM ilias_files WHERE name = 'Uebungsblatt_02.pdf'")!.auto_sheet).toBe("pending");
    expect(unmatchedCourses(db)).toEqual([{ course: "Fremdkurs", files: 1 }]);
    // nochmal ohne Änderung: nichts Neues
    expect(scanIlias(db, dir).fresh).toEqual([]);
  });

  it("legt aus einem neuen Übungsblatt ein Blatt mit Abgabetermin an, ohne Doppel", async () => {
    baseline();
    const now = new Date("2026-10-20T10:00:00+02:00");
    write("Betriebssysteme/Übung/Uebungsblatt_03.pdf", makePdf(["Uebungsblatt 3 Ausgabe 20.10.2026 Abgabe: 03.11.2026, 12:00 Uhr Aufgabe 1 Prozesse"]));
    write("Betriebssysteme/Übung/Uebungsblatt_03_Loesung.pdf", makePdf(["Loesung zu Blatt 3"]));
    write("Betriebssysteme/Folien_4.pdf", makePdf(["Scheduling verteilt Rechenzeit"]));
    scanIlias(db, dir, now);
    const r = await processIlias(db, now, 10);
    expect(r).toMatchObject({ indexed: 4, sheets: 1, remaining: 0 });
    const sheets = listSheets(db, os_);
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toMatchObject({ number: 3, title: "Blatt 3", status: "open", due_all_day: 0 });
    expect(new Date(sheets[0].due_at!).toLocaleString("sv-SE")).toBe("2026-11-03 12:00:00");
    expect(sheets[0].note).toMatch(/^Aus ILIAS: Betriebssysteme\/Übung\/Uebungsblatt_03\.pdf/);

    // zweiter Durchgang, geänderte Datei: kein zweites Blatt
    write("Betriebssysteme/Übung/Uebungsblatt_03.pdf", makePdf(["Uebungsblatt 3 korrigiert Abgabe: 04.11.2026"]));
    scanIlias(db, dir, now);
    await processIlias(db, now, 10);
    expect(listSheets(db, os_)).toHaveLength(1);
  });

  it("ein vorhandenes Blatt bleibt, nur der fehlende Termin wird ergänzt", async () => {
    baseline();
    const now = new Date("2026-10-20T10:00:00+02:00");
    const mine = createSheet(db, { subject_id: os_, number: 4, title: "Blatt 4", max_points: 20 }, now);
    write("Betriebssysteme/Uebungsblatt_04.pdf", makePdf(["Abgabe: 10.11.2026"]));
    scanIlias(db, dir, now);
    await processIlias(db, now, 10);
    const all = listSheets(db, os_);
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: mine.id, max_points: 20, due_all_day: 1 });
    expect(new Date(all[0].due_at!).toLocaleDateString("sv-SE")).toBe("2026-11-10");
  });

  it("kaputte PDF und Blatt ohne Text: Blatt ohne Termin, kein erneuter Versuch", async () => {
    baseline();
    write("Betriebssysteme/Uebungsblatt_05.pdf", "das ist keine PDF");
    write("Betriebssysteme/Uebungsblatt_06.docx", "Word");
    scanIlias(db, dir);
    const r = await processIlias(db, new Date(), 10);
    expect(r.sheets).toBe(2);
    expect(listSheets(db, os_).map((s) => [s.number, s.due_at])).toEqual([[5, null], [6, null]]);
    expect((await processIlias(db, new Date(), 10)).indexed).toBe(0);
  });

  it("aus Folien legt „+ Blatt“ kein Blatt an", async () => {
    baseline();
    write("Betriebssysteme/Folien_7.pdf", makePdf(["Abgabe: 03.11.2026"]));
    scanIlias(db, dir);
    const id = db.get<{ id: number }>("SELECT id FROM ilias_files WHERE name = 'Folien_7.pdf'")!.id;
    await expect(createSheetNow(db, id)).rejects.toThrow(/kein Übungsblatt/);
    expect(listSheets(db)).toHaveLength(0);
  });

  it("Dateien ohne Fach legen kein Blatt an", async () => {
    baseline();
    write("Fremdkurs/Uebungsblatt_01.pdf", makePdf(["Abgabe: 03.11.2026"]));
    scanIlias(db, dir);
    expect((await processIlias(db, new Date(), 10)).sheets).toBe(0);
    expect(listSheets(db)).toHaveLength(0);
  });

  it("syncIlias bündelt Einlesen und Textindex", async () => {
    write("Betriebssysteme/Folien_1.pdf", makePdf(["Semaphor schuetzt kritische Abschnitte"]));
    const r = await syncIlias(db);
    expect(r).toMatchObject({ scanned: 1, added: 0, sheets: 0 });
    expect(db.get<{ c: number }>("SELECT COUNT(*) AS c FROM ilias_text")!.c).toBe(1);
  });

  it("Suche findet Wörter im PDF-Text", async () => {
    write("Betriebssysteme/Folien_1.pdf", makePdf(["Der Semaphor schuetzt kritische Abschnitte vor Wettlauf"]));
    write("Betriebssysteme/Folien_2.pdf", makePdf(["Scheduling und Prozesse"]));
    await syncIlias(db);
    const hits = search(db, "semaphor kritische");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ type: "file", title: "Folien_1.pdf" });
    expect(hits[0].sub).toMatch(/im Text: .*semaphor schuetzt kritische/);
    // Treffer im Namen und im Text erscheinen nicht doppelt
    expect(search(db, "folien").filter((h) => h.type === "file")).toHaveLength(2);
    expect(search(db, "zz")).toEqual([]);
  });

  it("Schnipsel schneidet an Wortgrenzen", () => {
    const t = "aaa bbb ccc ddd eee fff ggg hhh iii jjj kkk lll mmm nnn ooo ppp qqq rrr sss ttt uuu vvv www xxx yyy zzz";
    const s = snippetAround(t, "kkk", 12, 12);
    expect(s).toMatch(/^…\S.*\S…$/);
    expect(s).toContain("kkk");
  });
});

describe("Status von PFERD", () => {
  let dir: string;
  const iso = (d: Date) => d.toISOString();
  const now = new Date("2026-12-22T12:00:00+01:00");
  const put = (o: Record<string, unknown>) => fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ version: 1, intervalMinutes: 180, ...o }));

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-pferd-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("ohne Ordner oder Status", () => {
    expect(pferdStatus(now, undefined)).toMatchObject({ available: false, state: "unbekannt", problem: null });
    const s = pferdStatus(now, dir);
    expect(s.available).toBe(true);
    expect(s.problem?.code).toBe("stumm");
  });

  it("erfolgreicher Lauf mit neuen Dateien", () => {
    put({ state: "wartet", exitCode: 0, startedAt: iso(new Date(+now - 600_000)), finishedAt: iso(new Date(+now - 500_000)), nextRunAt: iso(new Date(+now + 3_600_000)), trigger: "zeitplan", added: ["OS/Folien_5.pdf", "OS/Blatt_6.pdf"], changed: ["OS/Skript.pdf"], deleted: 1, tail: [] });
    expect(pferdStatus(now, dir)).toMatchObject({ state: "wartet", ok: true, added: 2, changed: 1, deleted: 1, trigger: "zeitplan", problem: null, addedFiles: ["OS/Folien_5.pdf", "OS/Blatt_6.pdf", "OS/Skript.pdf"] });
  });

  it("abgelaufenes Passwort: pausiert, Meldung auf Deutsch", () => {
    put({ state: "pausiert", exitCode: 1, blocked: "login", finishedAt: iso(now), tail: ["Error Invalid credentials"] });
    const s = pferdStatus(now, dir);
    expect(s).toMatchObject({ state: "pausiert", ok: false });
    expect(s.problem).toMatchObject({ code: "login", title: "ILIAS lehnt die Anmeldung ab" });
    expect(s.problem!.hint).toMatch(/Passwort/);
    expect(s.problem!.hint).toMatch(/login\.txt/);
  });

  it("übersetzt typische Fehler", () => {
    expect(explainPferdError(["Error Section 'crawl:X', key 'type': Unknown crawler type: 'bogus'"], 1).code).toBe("config");
    expect(explainPferdError(["Error No credential file at /config/login.txt"], 1).code).toBe("login-datei");
    expect(explainPferdError(["Error Cannot connect to host ilias.studium.kit.edu:443"], 1).code).toBe("netz");
    expect(explainPferdError(["Error ILIAS Shibboleth entitlements changed! Please log in once in your browser"], 1).code).toBe("freigabe");
    expect(explainPferdError(["Error PermissionError: [Errno 13] Permission denied: '/ilias/OS'"], 1).code).toBe("dateien");
    expect(explainPferdError(["irgendwas"], 1)).toMatchObject({ code: "fehler", title: "PFERD meldet einen Fehler (Code 1)" });
    expect(explainPferdError([], 1, true).code).toBe("zeit");
  });

  it("läuft gerade, hängt, ist überfällig", () => {
    put({ state: "laeuft", startedAt: iso(now), updatedAt: iso(new Date(+now - 30_000)) });
    expect(pferdStatus(now, dir).state).toBe("laeuft");
    put({ state: "laeuft", startedAt: iso(now), updatedAt: iso(new Date(+now - 10 * 60_000)) });
    expect(pferdStatus(now, dir)).toMatchObject({ state: "haengt" });
    put({ state: "wartet", exitCode: 0, finishedAt: iso(new Date(+now - 5 * 3_600_000)), nextRunAt: iso(new Date(+now - 3 * 3_600_000)) });
    expect(pferdStatus(now, dir)).toMatchObject({ state: "haengt", problem: { code: "ueberfaellig" } });
    put({ state: "ohne-config" });
    expect(pferdStatus(now, dir)).toMatchObject({ state: "ohne-config" });
  });

  it("„Jetzt prüfen“ legt den Auftrag ab, nicht doppelt während eines Laufs", () => {
    put({ state: "wartet", exitCode: 0, finishedAt: iso(now), nextRunAt: iso(new Date(+now + 3_600_000)) });
    requestPferdRun(dir, now);
    expect(fs.existsSync(path.join(dir, "run-now"))).toBe(true);
    expect(pferdStatus(now, dir).runRequested).toBe(true);
    put({ state: "laeuft", startedAt: iso(now), updatedAt: iso(now) });
    expect(() => requestPferdRun(dir, now)).toThrow(/läuft gerade/);
    expect(() => requestPferdRun(undefined, now)).toThrow(/nicht eingebunden/);
  });

  it("kaputte Statusdatei bricht nichts", () => {
    fs.writeFileSync(path.join(dir, "status.json"), "{kaputt");
    expect(pferdStatus(now, dir).problem?.code).toBe("stumm");
  });
});

describe("PFERD beobachten", () => {
  let dir: string;
  let ilias: string;
  const oldP = config.pferdDir;
  const oldI = config.iliasDir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-pferd-"));
    ilias = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-ilias-"));
    config.pferdDir = dir;
    config.iliasDir = ilias;
  });
  afterEach(() => {
    config.pferdDir = oldP;
    config.iliasDir = oldI;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(ilias, { recursive: true, force: true });
  });

  it("liest nach einem fertigen Lauf sofort ein und meldet ein Problem nur einmal", async () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const now = new Date("2026-12-22T12:00:00+01:00");
    fs.mkdirSync(path.join(ilias, "OS"));
    fs.writeFileSync(path.join(ilias, "OS", "Folien.pdf"), "x");
    fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: "wartet", exitCode: 0, finishedAt: now.toISOString(), nextRunAt: new Date(+now + 3_600_000).toISOString() }));
    await watchPferd(db, now);
    expect(db.get<{ c: number }>("SELECT COUNT(*) AS c FROM ilias_files")!.c).toBe(1);
    expect(db.getSetting<{ problem: string | null }>("pferd.seen", null)!.problem).toBeNull();

    fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: "pausiert", exitCode: 1, blocked: "login", finishedAt: new Date(+now + 60_000).toISOString(), tail: ["Error Invalid credentials"] }));
    await watchPferd(db, new Date(+now + 120_000));
    expect(db.getSetting<{ problem: string | null }>("pferd.seen", null)!.problem).toBe("login");
    const first = db.getSetting<{ at: string } | null>("push.lastSent", null);
    await watchPferd(db, new Date(+now + 180_000));
    expect(db.getSetting<{ at: string } | null>("push.lastSent", null)).toEqual(first);
  });
});

describe("API", () => {
  let dir: string;
  const oldP = config.pferdDir;
  let app: ReturnType<typeof createApp>;
  let cookie = "";
  const req = async (method: string, p: string, body?: unknown) => {
    const res = await app.request(p, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    try {
      return { status: res.status, json: JSON.parse(text) };
    } catch {
      return { status: res.status, json: text };
    }
  };

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-pferd-"));
    config.pferdDir = dir;
    const db = new Db(":memory:");
    seedIfEmpty(db);
    db.setSetting("auth.passwordHash", hashPassword("geheim"));
    app = createApp(db, "/nonexistent");
  });
  afterEach(() => {
    config.pferdDir = oldP;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("Status und „Jetzt prüfen“ nur angemeldet", async () => {
    expect((await req("GET", "/api/ilias/status")).status).toBe(401);
    expect((await req("POST", "/api/ilias/run")).status).toBe(401);
    expect((await req("POST", "/api/ilias/files/1/sheet")).status).toBe(401);
    expect((await req("GET", "/api/ilias/files/1/download")).status).toBe(401);
  });

  it("nach der Anmeldung", async () => {
    const login = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
    cookie = login.headers.get("set-cookie")?.split(";")[0] ?? "";
    expect(login.status).toBe(200);
    fs.writeFileSync(path.join(dir, "status.json"), JSON.stringify({ state: "wartet", exitCode: 0, finishedAt: new Date().toISOString(), nextRunAt: new Date(Date.now() + 3_600_000).toISOString(), added: ["OS/a.pdf"] }));
    const st = await req("GET", "/api/ilias/status");
    expect(st.json).toMatchObject({ available: true, state: "wartet", added: 1, textBacklog: 0 });
    expect((await req("POST", "/api/ilias/run")).json).toEqual({ ok: true });
    expect(fs.existsSync(path.join(dir, "run-now"))).toBe(true);
    const files = await req("GET", "/api/ilias/files?kind=sheet");
    expect(files.status).toBe(200);
    expect(files.json).toHaveProperty("unmatched");
    expect((await req("POST", "/api/ilias/files/999/sheet")).status).toBe(400);
    void listSubjects;
  });
});
