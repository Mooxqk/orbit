import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Db } from "../src/db.js";
import { config } from "../src/config.js";
import { AiError, MAX_CALLS_PER_DAY, aiEnabled, aiStatus, askAi, extractJson, setAi } from "../src/services/ai.js";
import { cardsFromSlides, cardsFromText, parseCards, parseSteps, slideText, suggestSteps } from "../src/services/ai-features.js";
import { flavor, keepsFacts, overlayAiStory, splitSentences, writeAiStory } from "../src/services/ai-briefing.js";
import { exportCopy } from "../src/services/backup.js";
import { createTask } from "../src/services/tasks.js";
import type { Briefing } from "../src/services/briefing.js";

const KEY = "sk-ant-test-0123456789abcdefghij";
const now = new Date("2027-01-11T07:00:00+01:00");

let replies: string[] = [];
let calls: { headers: Record<string, string>; body: { model: string; max_tokens: number; messages: { content: string }[] } }[] = [];
let status = 200;

beforeEach(() => {
  replies = [];
  calls = [];
  status = 200;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ headers: init.headers, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ content: [{ type: "text", text: replies.shift() ?? "" }], usage: { input_tokens: 100, output_tokens: 50 } }), { status });
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const db = new Db(":memory:");
  setAi(db, { key: KEY });
  return db;
}

describe("KI: Schlüssel und Aufrufe", () => {
  it("gibt den Schlüssel nie zurück und lehnt Falsches ab", () => {
    const db = new Db(":memory:");
    expect(aiStatus(db).configured).toBe(false);
    expect(aiEnabled(db, "steps")).toBe(false);
    expect(() => setAi(db, { key: "abc" })).toThrow(/Anthropic-Schlüssel/);
    setAi(db, { key: KEY });
    expect(JSON.stringify(aiStatus(db))).not.toContain(KEY);
    expect(aiStatus(db)).toMatchObject({ configured: true, steps: true, cards: true, briefing: true, model: "claude-haiku-5-5" });
    setAi(db, { steps: false });
    expect(aiEnabled(db, "steps")).toBe(false);
    setAi(db, { key: null });
    expect(aiStatus(db).configured).toBe(false);
  });

  it("schickt kurze Aufrufe mit dem Schlüssel des Kontos und zählt den Verbrauch", async () => {
    const db = setup();
    replies = ["Hallo"];
    expect(await askAi(db, { system: "s", user: "u", maxTokens: 50, now })).toBe("Hallo");
    expect(calls[0].headers["x-api-key"]).toBe(KEY);
    expect(calls[0].body).toMatchObject({ model: "claude-haiku-5-5", max_tokens: 50 });
    expect(aiStatus(db, now).usage).toEqual({ month: "2027-01", calls: 1, inputTokens: 100, outputTokens: 50 });
  });

  it("nennt Fehler auf Deutsch, ohne den Schlüssel", async () => {
    const db = setup();
    status = 401;
    const e = await askAi(db, { system: "s", user: "u", maxTokens: 10, now }).catch((x) => x);
    expect(e).toBeInstanceOf(AiError);
    expect(e.message).toMatch(/lehnt den Schlüssel ab/);
    expect(e.message).not.toContain(KEY);
    status = 429;
    expect((await askAi(db, { system: "s", user: "u", maxTokens: 10, now }).catch((x) => x)).message).toMatch(/Guthaben/);
  });

  it("stoppt nach dem Tageslimit", async () => {
    const db = setup();
    db.setSetting("ai.day", { date: "2027-01-11", calls: MAX_CALLS_PER_DAY });
    await expect(askAi(db, { system: "s", user: "u", maxTokens: 10, now })).rejects.toThrow(/Heute sind schon/);
    expect(calls).toHaveLength(0);
  });

  it("holt JSON auch aus Text mit Zäunen", () => {
    expect(extractJson('Hier: ```json\n["a","b"]\n```')).toEqual(["a", "b"]);
    expect(extractJson("nichts")).toBeNull();
  });

  it("nimmt den Schlüssel nicht in die heruntergeladene Sicherung", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-ai-"));
    const db = new Db(path.join(dir, "orbit.db"));
    setAi(db, { key: KEY, steps: false });
    const copy = exportCopy(db);
    const raw = new DatabaseSync(copy);
    const keys = (raw.prepare("SELECT key FROM settings").all() as { key: string }[]).map((r) => r.key);
    raw.close();
    db.close();
    expect(keys).not.toContain("ai.key");
    expect(keys).toContain("ai.settings");
    expect(fs.readFileSync(copy).includes(KEY)).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("KI: Aufgabe in Schritte teilen", () => {
  it("prüft die Antwort: gekürzt, ohne Doppelte und Nummern, höchstens 6", () => {
    expect(parseSteps('1. Blatt lesen\n["- Blatt lesen", "Aufgabe 1 anfangen"]')).toEqual(["Blatt lesen", "Aufgabe 1 anfangen"]);
    expect(parseSteps(JSON.stringify(["a", "b", "c", "d", "e", "f", "g"]))).toHaveLength(6);
    expect(parseSteps("keine Liste")).toEqual([]);
  });
  it("schickt nur die Aufgabe und liefert Schritte", async () => {
    const db = setup();
    const t = createTask(db, { title: "Übungsblatt 3 abgeben", notes: "Aufgabe 2 ist schwer" });
    replies = ['["Blatt öffnen und Aufgaben überfliegen", "Aufgabe 1 lösen", "Aufgabe 2 anfangen"]'];
    expect(await suggestSteps(db, t.id)).toHaveLength(3);
    expect(calls[0].body.messages[0].content).toBe("Aufgabe: Übungsblatt 3 abgeben\nNotizen: Aufgabe 2 ist schwer");
    expect(calls[0].body.max_tokens).toBeLessThanOrEqual(300);
  });
});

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

describe("KI: Karten aus Folien", () => {
  it("prüft die Antwort der KI", () => {
    const cards = parseCards('[{"front":"Was ist ein Prozess?","back":"Ein Programm in Ausführung."},{"front":"was ist ein prozess?","back":"doppelt"},{"front":"","back":"leer"}]');
    expect(cards).toEqual([{ front: "Was ist ein Prozess?", back: "Ein Programm in Ausführung." }]);
  });
  it("wählt Seiten und begrenzt den Text", () => {
    const pages = Array.from({ length: 40 }, (_, i) => `Inhalt ${i + 1}`);
    expect(slideText(pages, 2, 3)).toMatchObject({ from: 2, to: 3, truncated: false, text: "[Folie 2] Inhalt 2\n[Folie 3] Inhalt 3" });
    expect(slideText(pages, 1, 40)).toMatchObject({ from: 1, to: 15, truncated: true });
    expect(slideText(["x".repeat(5000), "y".repeat(5000)], 1, 2)).toMatchObject({ to: 1, truncated: true });
  });
  it("liest eine PDF aus dem ILIAS-Ordner und schickt nur die gewählten Seiten", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-ilias-"));
    fs.mkdirSync(path.join(dir, "Betriebssysteme"));
    fs.writeFileSync(path.join(dir, "Betriebssysteme", "Folien 3.pdf"), makePdf(["Ein Prozess ist ein Programm in Ausfuehrung und besitzt einen eigenen Adressraum", "Scheduling verteilt die Rechenzeit auf mehrere Prozesse nach einer Strategie", "Dritte Seite"]));
    const old = config.iliasDir;
    config.iliasDir = dir;
    try {
      const db = setup();
      const sid = db.run("INSERT INTO subjects (code, name, color, ilias_match) VALUES ('OS', 'Betriebssysteme', '#0aa', 'Betriebssysteme')").lastInsertRowid;
      const { scanIlias } = await import("../src/services/ilias.js");
      scanIlias(db, dir);
      const { slideFiles } = await import("../src/services/ai-features.js");
      const files = slideFiles(db, Number(sid), now);
      expect(files.map((f) => f.name)).toEqual(["Folien 3.pdf"]);
      replies = ['[{"front":"Was ist ein Prozess?","back":"Ein Programm in Ausführung."}]'];
      const r = await cardsFromSlides(db, files[0].id, 1, 2);
      expect(r).toMatchObject({ file: "Folien 3.pdf", pages: { from: 1, to: 2, of: 3 }, truncated: false });
      expect(r.cards).toHaveLength(1);
      const sent = calls[0].body.messages[0].content;
      expect(sent).toContain("[Folie 1] Ein Prozess ist ein Programm");
      expect(sent).toContain("[Folie 2] Scheduling");
      expect(sent).not.toContain("Dritte Seite");
      await expect(cardsFromSlides(db, files[0].id, 9)).rejects.toThrow(/nur 3 Seiten/);
    } finally {
      config.iliasDir = old;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it("macht Karten aus eingefügtem Text", async () => {
    const db = setup();
    replies = ['[{"front":"F","back":"A"}]'];
    expect((await cardsFromText(db, "Ein Deadlock entsteht, wenn Prozesse zyklisch aufeinander warten und keiner weiterkommt.")).cards).toHaveLength(1);
    await expect(cardsFromText(db, "kurz")).rejects.toThrow(/zu kurz/);
  });
});

describe("KI: Briefing in frischen Worten", () => {
  const brief = (story: string[]): Briefing => ({ kind: "morning", date: "2027-01-11", dateLabel: "Montag, 11. Januar", story }) as Briefing;
  const plain = ["Heute sind es 3 Grad und es regnet ab 14 Uhr.", "Um 9:45 beginnt dein Lernblock Betriebssysteme.", "Die WT-Klausur ist in 12 Tagen."];

  it("prüft, dass alle Zahlen und Uhrzeiten erhalten bleiben", () => {
    expect(keepsFacts(plain.join(" "), "Draußen sind 3 Grad, ab 14 Uhr Regen. Um 9:45 wartet Betriebssysteme, und in 12 Tagen ist WT.")).toBe(true);
    expect(keepsFacts(plain.join(" "), "Es regnet, um 9:45 geht es los, in 12 Tagen ist WT.")).toBe(false);
    expect(keepsFacts("Am 05.01. ist es so.", "Am 5.01. ist es so.")).toBe(true);
  });
  it("teilt in Sätze und wählt Stimmung und Witz je Tag stabil", () => {
    expect(splitSentences("Erster Satz. Zweiter Satz! „Dritter“ Satz?")).toEqual(["Erster Satz.", "Zweiter Satz!", "„Dritter“ Satz?"]);
    expect(flavor("2027-01-11", "morning")).toEqual(flavor("2027-01-11", "morning"));
    const jokes = Array.from({ length: 60 }, (_, i) => flavor(`2027-02-${String((i % 28) + 1).padStart(2, "0")}`, i % 2 ? "morning" : "evening").joke);
    expect(jokes.some(Boolean) && jokes.some((j) => !j)).toBe(true);
  });
  it("ersetzt das Briefing, speichert es und nutzt es ohne neuen Aufruf wieder", async () => {
    const db = setup();
    replies = ["Es nieselt kalte 3 Grad, ab 14 Uhr wird es richtig nass. Um 9:45 geht es mit Betriebssysteme los. In 12 Tagen ist die WT-Klausur, also fang ruhig an."];
    const b = brief(plain);
    expect(await writeAiStory(db, b, now)).toBe(true);
    expect(b).toMatchObject({ storyAi: true, storyPlain: plain });
    expect(b.story).toHaveLength(3);
    expect(calls[0].body.max_tokens).toBeLessThanOrEqual(300);
    expect(calls[0].body.messages[0].content).toContain("- Um 9:45 beginnt dein Lernblock Betriebssysteme.");
    // später gebaut: gleiche Fassung, kein zweiter Aufruf
    const again = brief(plain);
    overlayAiStory(db, again);
    expect(again.story).toEqual(b.story);
    expect(await writeAiStory(db, again, now)).toBe(false);
    expect(calls).toHaveLength(1);
    // nächster Tag beginnt anders
    const next = { ...brief(plain), date: "2027-01-12" } as Briefing;
    replies = ["Anderer Anfang mit 3 Grad und 14 Uhr Regen. Um 9:45 los. In 12 Tagen WT."];
    await writeAiStory(db, next, now);
    expect(calls[1].body.messages[0].content).toContain("Nicht wieder so anfangen: „Es nieselt kalte 3“");
  });
  it("behält den Originaltext, wenn Fakten fehlen oder die KI ausfällt", async () => {
    const db = setup();
    replies = ["Es regnet ein bisschen. Mach was draus."];
    const b = brief(plain);
    expect(await writeAiStory(db, b, now)).toBe(false);
    expect(b.story).toEqual(plain);
    expect(b.storyAi).toBeUndefined();
    status = 500;
    await expect(writeAiStory(db, brief(plain), now)).rejects.toThrow(AiError);
  });
});
