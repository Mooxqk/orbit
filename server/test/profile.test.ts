import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Db } from "../src/db.js";
import { hashPassword, syncPasswordFromEnv } from "../src/auth.js";
import { config } from "../src/config.js";
import { seedIfEmpty } from "../src/services/subjects.js";
import { installAccountConfig } from "../src/accounts.js";
import { MultiOrbit } from "../src/multi.js";
import { imageMime } from "../src/profile.js";

let dir: string;
let main: Db;
let orbit: MultiOrbit;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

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
    clear: () => jar.clear(),
  };
}

async function call(jar: ReturnType<typeof cookieJar>, method: string, p: string, body?: unknown, o = orbit) {
  const res = await o.fetch(new Request(`http://localhost${p}`, { method, headers: { "content-type": "application/json", cookie: jar.header() }, body: body === undefined ? undefined : JSON.stringify(body) }));
  jar.take(res);
  const type = res.headers.get("content-type") ?? "";
  if (type.startsWith("image/")) return { status: res.status, json: null as any, bytes: new Uint8Array(await res.arrayBuffer()), type, headers: res.headers };
  const text = await res.text();
  return { status: res.status, json: text && (text.startsWith("{") || text.startsWith("[")) ? JSON.parse(text) : text, bytes: null, type, headers: res.headers };
}

const max = cookieJar();
const max2 = cookieJar();
const lena = cookieJar();
let lenaId = "";
const envBefore = config.password;

beforeAll(async () => {
  installAccountConfig();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-profil-"));
  main = new Db(path.join(dir, "orbit.db"));
  seedIfEmpty(main);
  main.setSetting("auth.passwordHash", hashPassword("hauptpasswort"));
  orbit = new MultiOrbit(main, path.join(dir, "orbit.db"), { webDist: "/nonexistent" });
  await call(max, "POST", "/api/auth/login", { password: "hauptpasswort" });
  await call(max2, "POST", "/api/auth/login", { password: "hauptpasswort" });
  lenaId = (await call(max, "POST", "/api/accounts", { name: "Lena", password: "lenas-passwort" })).json.id;
  await call(lena, "POST", "/api/auth/login", { name: "Lena", password: "lenas-passwort" });
  await call(lena, "POST", "/api/social/requests", { to: "main" });
  await call(max, "POST", `/api/social/requests/${lenaId}/accept`);
});

afterAll(() => {
  config.password = envBefore;
  config.userName = "Max";
});

describe("Profil", () => {
  it("zeigt Name, Farbe und Bild des eigenen Kontos", async () => {
    const p = (await call(max, "GET", "/api/profile")).json;
    expect(p).toMatchObject({ id: "main", name: "Max", owner: true, avatar: null, color: null });
    expect((await call(lena, "GET", "/api/profile")).json).toMatchObject({ id: lenaId, name: "Lena", owner: false });
  });

  it("Name ändern: Anrede, Anmeldung und Freunde sehen den neuen Namen", async () => {
    expect((await call(max, "PUT", "/api/profile", { name: "lena" })).status).toBe(409);
    expect((await call(max, "PUT", "/api/profile", { name: "   " })).status).toBe(409);
    expect((await call(max, "PUT", "/api/profile", { name: "  Maximilian  " })).json.name).toBe("Maximilian");
    expect((await call(max, "GET", "/api/auth/status")).json.name).toBe("Maximilian");
    expect((await call(lena, "GET", "/api/social")).json.friends[0].name).toBe("Maximilian");
    // Lena heißt jetzt anders und meldet sich mit dem neuen Namen an
    expect((await call(lena, "PUT", "/api/profile", { name: "Lena K." })).json.name).toBe("Lena K.");
    const fresh = cookieJar();
    expect((await call(fresh, "POST", "/api/auth/login", { name: "Lena", password: "lenas-passwort" })).status).toBe(401);
    expect((await call(fresh, "POST", "/api/auth/login", { name: "lena k.", password: "lenas-passwort" })).status).toBe(200);
    expect((await call(fresh, "GET", "/api/profile")).json.id).toBe(lenaId);
    expect((await call(max, "GET", "/api/accounts")).json.accounts[0].name).toBe("Lena K.");
    // nach einem Neustart bleibt der Name des Hauptkontos
    const again = new MultiOrbit(main, path.join(dir, "orbit.db"), { webDist: "/nonexistent" });
    expect((await call(max, "GET", "/api/auth/status", undefined, again)).json.name).toBe("Maximilian");
  });

  it("Profilbild und Farbe, Freunde sehen das Bild", async () => {
    expect((await call(lena, "PUT", "/api/profile/avatar", { data: Buffer.from("<svg onload=alert(1)>").toString("base64") })).status).toBe(400);
    expect((await call(lena, "PUT", "/api/profile/avatar", { data: "kein base64!" })).status).toBe(400);
    const p = (await call(lena, "PUT", "/api/profile/avatar", { data: `data:image/png;base64,${PNG}` })).json;
    expect(p.avatar).toMatch(new RegExp(`^/api/profile/avatar/${lenaId}\\?v=`));
    const friend = (await call(max, "GET", "/api/social")).json.friends[0];
    expect(friend.avatar).toBe(p.avatar);
    const img = await call(max, "GET", p.avatar);
    expect(img.type).toBe("image/png");
    expect(img.headers.get("cache-control")).toContain("immutable");
    expect(Buffer.from(img.bytes!).toString("base64")).toBe(PNG);
    // ohne Anmeldung kein Bild
    expect((await call(cookieJar(), "GET", p.avatar)).status).toBe(401);
    expect((await call(lena, "PUT", "/api/profile", { color: "#ff6b8b" })).json.color).toBe("#ff6b8b");
    expect((await call(lena, "PUT", "/api/profile", { color: "red" })).status).toBe(400);
    expect((await call(lena, "DELETE", "/api/profile/avatar")).json.avatar).toBeNull();
    expect((await call(max, "GET", p.avatar)).status).toBe(404);
  });

  it("Passwort ändern: altes Passwort nötig, andere Geräte werden abgemeldet", async () => {
    expect((await call(max, "PUT", "/api/profile/password", { current: "falsch", next: "neues-passwort" })).status).toBe(403);
    expect((await call(max, "PUT", "/api/profile/password", { current: "hauptpasswort", next: "kurz" })).status).toBe(400);
    config.password = "hauptpasswort"; // so, als käme es aus der .env
    expect((await call(max, "PUT", "/api/profile/password", { current: "hauptpasswort", next: "neues-passwort" })).json.ok).toBe(true);
    expect((await call(max, "GET", "/api/profile")).status).toBe(200);
    expect((await call(max2, "GET", "/api/profile")).status).toBe(401);
    const fresh = cookieJar();
    expect((await call(fresh, "POST", "/api/auth/login", { password: "hauptpasswort" })).status).toBe(401);
    expect((await call(fresh, "POST", "/api/auth/login", { password: "neues-passwort" })).status).toBe(200);
    // Neustart mit derselben .env: das neue Passwort bleibt
    syncPasswordFromEnv(main);
    expect((await call(cookieJar(), "POST", "/api/auth/login", { password: "neues-passwort" })).status).toBe(200);
    // ORBIT_PASSWORD in der .env geändert: das gilt dann (Weg zurück, falls man es vergisst)
    config.password = "notfall-passwort";
    syncPasswordFromEnv(main);
    expect((await call(cookieJar(), "POST", "/api/auth/login", { password: "notfall-passwort" })).status).toBe(200);
    expect(main.getSetting("auth.envAtAppChange", null)).toBeNull();
  });

  it("erkennt Bildtypen an den ersten Bytes", () => {
    expect(imageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(imageMime(Buffer.from(PNG, "base64"))).toBe("image/png");
    expect(imageMime(Buffer.from("RIFF0000WEBPVP8 "))).toBe("image/webp");
    expect(imageMime(Buffer.from("GIF89a"))).toBeNull();
  });
});
