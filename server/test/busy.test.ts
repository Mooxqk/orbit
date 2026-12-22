import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// Der Zähler der Weboberfläche ist reine Logik ohne Browser-Bezug und lässt sich hier mit prüfen
import { BusyTracker, busyKey, busyLabel, DEFAULT_TIMING } from "../../web/src/lib/busy.js";

const T = DEFAULT_TIMING;

describe("Zähler für laufende Anfragen", () => {
  let t: BusyTracker;
  beforeEach(() => {
    vi.useFakeTimers();
    t = new BusyTracker();
  });
  afterEach(() => vi.useRealTimers());

  it("schnelle Anfragen lösen keine Anzeige aus", () => {
    const h = t.begin("GET /today");
    vi.advanceTimersByTime(T.showAfter - 50);
    expect(t.getSnapshot().visible).toBe(false);
    h.done();
    vi.advanceTimersByTime(T.linger + 1000);
    expect(t.getSnapshot().visible).toBe(false);
    expect(t.getSnapshot().running).toEqual([]);
  });

  it("zeigt erst nach 400 ms, merkt sich aber sofort, dass etwas läuft", () => {
    t.begin("POST /plan/sync");
    expect(t.getSnapshot().running).toEqual(["POST /plan/sync"]);
    expect(t.isRunning("POST /plan/sync")).toBe(true);
    expect(t.getSnapshot().visible).toBe(false);
    vi.advanceTimersByTime(T.showAfter);
    expect(t.getSnapshot().visible).toBe(true);
  });

  it("zählt mehrere Anfragen und bleibt sichtbar, bis die letzte fertig ist", () => {
    const a = t.begin("GET /a");
    const b = t.begin("GET /b");
    vi.advanceTimersByTime(T.showAfter);
    a.done();
    expect(t.getSnapshot().visible).toBe(true);
    expect(t.getSnapshot().running).toEqual(["GET /b"]);
    b.done();
    // bleibt noch kurz stehen, damit nichts aufblitzt
    expect(t.getSnapshot().visible).toBe(true);
    vi.advanceTimersByTime(T.linger);
    expect(t.getSnapshot().visible).toBe(false);
  });

  it("zweimal fertig melden zählt nur einmal", () => {
    const a = t.begin("GET /a");
    const b = t.begin("GET /b");
    a.done();
    a.done();
    a.fail("egal");
    expect(t.getSnapshot().running).toEqual(["GET /b"]);
    b.cancel();
    expect(t.getSnapshot().running).toEqual([]);
  });

  it("zeigt den Text der zuletzt gestarteten beschrifteten Aktion", () => {
    t.begin("GET /today");
    t.begin("POST /plan/apply", { text: "Lernplan wird berechnet …" });
    expect(t.getSnapshot().text).toBeNull(); // noch nicht sichtbar
    vi.advanceTimersByTime(T.showAfter);
    expect(t.getSnapshot().text).toBe("Lernplan wird berechnet …");
  });

  it("meldet, wenn etwas auffällig lange dauert", () => {
    t.begin("POST /backup", { text: "Sicherung wird erstellt …" });
    vi.advanceTimersByTime(T.showAfter);
    expect(t.getSnapshot().slow).toBe(false);
    vi.advanceTimersByTime(T.slowAfter);
    expect(t.getSnapshot().slow).toBe(true);
  });

  it("bei Fehlern einer beschrifteten Aktion bleibt eine Meldung mit Wiederholen stehen", () => {
    const retry = vi.fn();
    const h = t.begin("POST /plan/sync", { text: "Kalender wird abgeglichen …", failed: "Kalender-Abgleich fehlgeschlagen" });
    h.fail("Google antwortet nicht", retry);
    const n = t.getSnapshot().notice;
    expect(n?.kind).toBe("error");
    expect(n?.text).toBe("Kalender-Abgleich fehlgeschlagen: Google antwortet nicht");
    expect(n?.retry).toBe(retry);
    vi.advanceTimersByTime(60_000);
    expect(t.getSnapshot().notice).not.toBeNull(); // bleibt, bis man es schließt
    t.dismissNotice();
    expect(t.getSnapshot().notice).toBeNull();
  });

  it("ein neuer Versuch derselben Aktion räumt die Fehlermeldung weg", () => {
    t.begin("POST /plan/sync", { text: "Kalender wird abgeglichen …" }).fail("kaputt", () => undefined);
    expect(t.getSnapshot().notice).not.toBeNull();
    t.begin("POST /plan/sync", { text: "Kalender wird abgeglichen …" });
    expect(t.getSnapshot().notice).toBeNull();
  });

  it("ohne eigenen Fehlertext heißt es „ging nicht“", () => {
    t.begin("POST /x", { text: "Etwas wird erledigt …" }).fail("kaputt");
    expect(t.getSnapshot().notice?.text).toBe("Etwas wird erledigt ging nicht: kaputt");
  });

  it("Fehler ohne Beschriftung oder ohne Wiederholen", () => {
    t.begin("GET /today").fail("Fehler 500");
    expect(t.getSnapshot().notice).toBeNull();
    t.begin("GET /plan/preview", { text: "Lernplan wird berechnet …", retry: false }).fail("zu viele Themen", () => undefined);
    expect(t.getSnapshot().notice?.retry).toBeUndefined();
  });

  it("Erfolgsmeldung nur, wenn die Aktion sichtbar lief, und sie verschwindet von selbst", () => {
    const quick = t.begin("POST /backup", { text: "Sicherung wird erstellt …", done: "Gesichert" });
    quick.done();
    expect(t.getSnapshot().notice).toBeNull();
    const slow = t.begin("POST /backup", { text: "Sicherung wird erstellt …", done: "Gesichert" });
    vi.advanceTimersByTime(T.showAfter + 10);
    slow.done();
    expect(t.getSnapshot().notice).toMatchObject({ kind: "done", text: "Gesichert" });
    vi.advanceTimersByTime(T.doneFor);
    expect(t.getSnapshot().notice).toBeNull();
  });

  it("der Snapshot bleibt derselbe Verweis, solange sich nichts ändert", () => {
    const seen = vi.fn();
    t.subscribe(seen);
    const before = t.getSnapshot();
    vi.advanceTimersByTime(10_000);
    expect(t.getSnapshot()).toBe(before);
    expect(seen).not.toHaveBeenCalled();
  });

  it("Abmelden vom Zähler beendet die Benachrichtigung", () => {
    const seen = vi.fn();
    const off = t.subscribe(seen);
    t.begin("GET /a");
    expect(seen).toHaveBeenCalled();
    seen.mockClear();
    off();
    t.begin("GET /b");
    expect(seen).not.toHaveBeenCalled();
  });
});

describe("Beschriftungen langer Aktionen", () => {
  it("erkennt Planen, Abgleich und Sicherung", () => {
    expect(busyLabel("/plan/preview", "GET")?.text).toBe("Lernplan wird berechnet …");
    expect(busyLabel("/plan/sync", "POST")?.text).toBe("Kalender wird abgeglichen …");
    expect(busyLabel("/notion/sync", "POST")?.text).toBe("Notion wird abgeglichen …");
    expect(busyLabel("/ilias/scan", "POST")?.text).toBe("ILIAS wird durchsucht …");
    expect(busyLabel("/backup", "POST")?.text).toBe("Sicherung wird erstellt …");
    expect(busyLabel("/library/anny/run", "POST")?.text).toContain("Bib-Platz");
    expect(busyLabel("/plan/blocks/12/skip", "POST")?.text).toBe("Lernplan wird neu berechnet …");
  });
  it("normale Anfragen haben keinen Text", () => {
    expect(busyLabel("/today", "GET")).toBeUndefined();
    expect(busyLabel("/plan/sync", "GET")).toBeUndefined();
    expect(busyLabel("/backup", "GET")).toBeUndefined();
  });
  it("der Schlüssel enthält keine Abfrage", () => {
    expect(busyKey("/plan/preview?x=1", "GET")).toBe("GET /plan/preview");
  });
});
