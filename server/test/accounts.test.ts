import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Db } from "../src/db.js";
import { config } from "../src/config.js";
import { hashPassword } from "../src/auth.js";
import { seedIfEmpty } from "../src/services/subjects.js";
import { installAccountConfig, runAs } from "../src/accounts.js";
import { MultiOrbit } from "../src/multi.js";

let dir: string;
let main: Db;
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

async function call(jar: ReturnType<typeof cookieJar> | null, method: string, p: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await orbit.fetch(
    new Request(`http://localhost${p}`, {
      method,
      headers: { "content-type": "application/json", ...(jar ? { cookie: jar.header() } : {}), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  jar?.take(res);
  const text = await res.text();
  return { status: res.status, json: text && text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
}

beforeAll(() => {
  installAccountConfig();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-konten-"));
  main = new Db(path.join(dir, "orbit.db"));
  seedIfEmpty(main);
  main.setSetting("auth.passwordHash", hashPassword("hauptpasswort"));
  orbit = new MultiOrbit(main, path.join(dir, "orbit.db"), { webDist: "/nonexistent" });
});

describe("Mehrere Konten", () => {
  const max = cookieJar();
  const lena = cookieJar();

  it("Hauptkonto meldet sich wie bisher nur mit Passwort an und legt ein Freundeskonto an", async () => {
    expect((await call(max, "POST", "/api/auth/login", { password: "hauptpasswort" })).status).toBe(200);
    const st = await call(max, "GET", "/api/auth/status");
    expect(st.json).toMatchObject({ authenticated: true, owner: true, accounts: 0 });
    expect((await call(max, "POST", "/api/accounts", { name: "Lena", password: "kurz" })).status).toBe(400);
    const made = await call(max, "POST", "/api/accounts", { name: "Lena", password: "lenas-passwort" });
    expect(made.status).toBe(201);
    expect((await call(max, "POST", "/api/accounts", { name: " lena ", password: "lenas-passwort" })).status).toBe(409);
    const list = await call(max, "GET", "/api/accounts");
    expect(list.json.accounts.map((a: { name: string }) => a.name)).toEqual(["Lena"]);
    expect(fs.existsSync(path.join(dir, "konten", made.json.id, "orbit.db"))).toBe(true);
  });

  it("Freundin meldet sich mit Name und Passwort an und sieht nur ihre eigenen Daten", async () => {
    expect((await call(null, "GET", "/api/auth/status")).json.accounts).toBe(1);
    expect((await call(lena, "POST", "/api/auth/login", { name: "Lena", password: "falsch-falsch" })).status).toBe(401);
    expect((await call(lena, "POST", "/api/auth/login", { name: "Niemand", password: "lenas-passwort" })).status).toBe(401);
    expect((await call(lena, "POST", "/api/auth/login", { name: "lena", password: "lenas-passwort" })).status).toBe(200);
    const st = await call(lena, "GET", "/api/auth/status");
    expect(st.json).toMatchObject({ authenticated: true, owner: false, name: "Lena" });
    // keine Fächer von Max, keine Kontenverwaltung
    expect((await call(lena, "GET", "/api/subjects")).json).toEqual([]);
    expect((await call(max, "GET", "/api/subjects")).json.length).toBeGreaterThan(0);
    expect((await call(lena, "GET", "/api/accounts")).status).toBe(404);
    // eigenes Fach bleibt bei ihr
    await call(lena, "POST", "/api/subjects", { code: "LA", name: "Lineare Algebra", color: "#338ced" });
    expect((await call(lena, "GET", "/api/subjects")).json.map((s: { code: string }) => s.code)).toEqual(["LA"]);
    expect((await call(max, "GET", "/api/subjects")).json.some((s: { code: string }) => s.code === "LA")).toBe(false);
  });

  it("ein falsches Konto-Cookie hilft nicht: die Sitzung gilt nur im eigenen Konto", async () => {
    const mixed = cookieJar();
    mixed.take(new Response(null, { headers: [["set-cookie", `orbit_session=${max.header().match(/orbit_session=([^;]+)/)![1]}`], ["set-cookie", `orbit_acct=${(await call(max, "GET", "/api/accounts")).json.accounts[0].id}`]] }));
    expect((await call(mixed, "GET", "/api/subjects")).status).toBe(401);
  });

  it("Freunde bekommen kein Notion und keinen ILIAS-Ordner des Hauptkontos", () => {
    config.notion.token = "ntn_test";
    config.iliasDir = "/ilias";
    expect(runAs({ id: "x", name: "Lena", owner: false }, () => [config.notion.token, config.iliasDir, config.userName])).toEqual([undefined, undefined, "Lena"]);
    expect(runAs({ id: "main", name: "Max", owner: true }, () => [config.notion.token, config.iliasDir])).toEqual(["ntn_test", "/ilias"]);
    config.notion.token = undefined;
    config.iliasDir = undefined;
  });

  it("Abmelden löscht das Konto-Cookie, Max kann das Passwort zurücksetzen und das Konto entfernen", async () => {
    await call(lena, "POST", "/api/auth/logout");
    expect(lena.header()).not.toContain("orbit_acct");
    const id = (await call(max, "GET", "/api/accounts")).json.accounts[0].id;
    expect((await call(max, "PUT", `/api/accounts/${id}/password`, { password: "neues-passwort" })).json.ok).toBe(true);
    expect((await call(lena, "POST", "/api/auth/login", { name: "Lena", password: "neues-passwort" })).status).toBe(200);
    expect((await call(max, "DELETE", `/api/accounts/${id}`)).json.ok).toBe(true);
    // Daten bleiben als Datei liegen
    expect(fs.existsSync(path.join(dir, "konten", id, "orbit.db"))).toBe(true);
    expect((await call(null, "POST", "/api/auth/login", { name: "Lena", password: "neues-passwort" })).status).toBe(401);
  });
});
