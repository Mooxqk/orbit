import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { seedIfEmpty } from "../src/services/subjects.js";
import { createTask } from "../src/services/tasks.js";
import { addTopics } from "../src/services/subjects.js";
import { norm, search } from "../src/services/search.js";

describe("Suche", () => {
  it("ignoriert Groß-/Kleinschreibung und Umlaute", () => {
    expect(norm("Übungsblatt_8 Lösung")).toBe("ubungsblatt 8 losung");
    expect(norm("Maß")).toBe("mass");
  });

  it("findet Aufgaben, Themen, Fächer, Notizen und Dateien", () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const tgi = db.get<{ id: number }>("SELECT id FROM subjects WHERE code = 'TGI'")!.id;
    createTask(db, { title: "Übungsblatt 8 abgeben", subject_id: tgi });
    createTask(db, { title: "Wäsche waschen" });
    addTopics(db, tgi, [{ title: "Pumping-Lemma", minutes: 60 }]);
    db.run("INSERT INTO notion_pages(id, title, url, subject_id, kind, edited_at, created_at) VALUES('n1', 'Reguläre Sprachen', 'https://notion.so/n1', ?, 'Vorlesung', '2026-12-01', '2026-12-01')", tgi);
    db.run("INSERT INTO ilias_files(rel_path, course, name, size, mtime, first_seen, subject_id) VALUES('TGI/Blatt08.pdf', 'TGI', 'Blatt08.pdf', 1, 'x', 'x', ?)", tgi);

    const a = search(db, "ubungsblatt");
    expect(a.map((h) => h.type)).toEqual(["task"]);
    expect(a[0].href).toMatch(/^\/aufgaben\?edit=\d+$/);

    expect(search(db, "pumping").map((h) => h.title)).toEqual(["Pumping-Lemma"]);
    expect(search(db, "regulär")[0]).toMatchObject({ type: "note", external: true });
    expect(search(db, "blatt08")[0]).toMatchObject({ type: "file" });
    // mehrere Wörter: alle müssen passen
    expect(search(db, "tgi blatt").map((h) => h.type).sort()).toEqual(["file", "task"]);
    expect(search(db, "theoretische")[0]).toMatchObject({ type: "subject", href: `/lernen/fach/${tgi}` });
    expect(search(db, "   ")).toEqual([]);
  });
});
