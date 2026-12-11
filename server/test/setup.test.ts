import { describe, expect, it } from "vitest";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";
import { hashPassword } from "../src/auth.js";
import { addTopics, listSubjects, seedIfEmpty } from "../src/services/subjects.js";
import { netMessage, setupStatus } from "../src/services/setup.js";

const byId = (s: Awaited<ReturnType<typeof setupStatus>>) => Object.fromEntries(s.checks.map((c) => [c.id, c]));

describe("Einrichtungsprüfung", () => {
  it("zeigt, was beim ersten Start fehlt", async () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    const now = new Date("2026-12-11T10:00:00+01:00");
    let s = byId(await setupStatus(db, { now }));
    expect(s.password.status).toBe("todo");
    expect(s.https.status).toBe("todo");
    expect(s.https.detail).toMatch(/Cloudflare Tunnel/);
    expect(s.push.status).toBe("todo");
    expect(s.google.status).toBe("todo");
    expect(s.google.detail).toMatch(/GOOGLE_CLIENT_ID/);
    expect(s.exams.status).toBe("ok");
    expect(s.topics.status).toBe("todo");
    expect(s.topics.detail).toMatch(/WT/);
    expect(s.plan.status).toBe("todo");
    expect(s.ects.detail).toMatch(/WT 4,5/);
    expect(s.ects.detail).not.toMatch(/prüfen/);
    expect(s.notion.status).toBe("optional");
    expect(s.ilias.status).toBe("optional");

    db.setSetting("auth.passwordHash", hashPassword("ein-gutes-passwort"));
    for (const sub of listSubjects(db)) addTopics(db, sub.id, [{ title: "Kapitel 1", minutes: 60 }]);
    s = byId(await setupStatus(db, { now }));
    expect(s.password.status).toBe("ok");
    expect(s.topics.status).toBe("ok");
  });

  it("zählt nur Pflichtpunkte und liefert die Liste über die API", async () => {
    const db = new Db(":memory:");
    seedIfEmpty(db);
    db.setSetting("auth.passwordHash", hashPassword("geheim"));
    const app = createApp(db, "/nonexistent");
    const login = await app.request("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const r = await app.request("/api/setup", { headers: { cookie } });
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j.required.total).toBe(j.checks.filter((c: { group: string }) => c.group !== "optional").length);
    expect(j.probed).toBe(false);
    expect((await app.request("/api/setup")).status).toBe(401);
  });

  it("übersetzt Netzfehler", () => {
    expect(netMessage(Object.assign(new Error("fetch failed"), { cause: { code: "ENOTFOUND" } }))).toMatch(/nicht gefunden/);
    expect(netMessage(new TypeError("fetch failed"))).toBe("keine Verbindung");
    expect(netMessage(new Error("Mensa: HTTP 503"))).toBe("HTTP 503");
  });
});

describe("Fehlermeldungen", () => {
  it("erklärt ungültige Eingaben auf Deutsch", async () => {
    const { z } = await import("zod");
    const { issueText } = await import("../src/lib/http.js");
    const schema = z.object({ title: z.string().min(1), rating: z.number().int().max(4), status: z.enum(["done", "planned"]), subject_id: z.number() });
    const r = schema.safeParse({ title: "", rating: 7, status: "weg" });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map(issueText)).toEqual(["Titel darf nicht leer sein.", "Bewertung ist zu groß.", "Status: unbekannter Wert.", "Fach fehlt."]);
  });
});
