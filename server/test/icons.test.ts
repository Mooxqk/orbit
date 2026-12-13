import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Db } from "../src/db.js";
import { createApp } from "../src/app.js";

describe("App-Symbol", () => {
  it("liefert das Symbol auch für iOS (cross-site) aus, ohne Anmeldung", async () => {
    const dist = fs.mkdtempSync(path.join(os.tmpdir(), "orbit-web-"));
    fs.mkdirSync(path.join(dist, "icons"));
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    fs.writeFileSync(path.join(dist, "apple-touch-icon.png"), png);
    fs.writeFileSync(path.join(dist, "icons", "icon-192.png"), png);
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html>");
    const app = createApp(new Db(":memory:"), dist);
    for (const p of ["/apple-touch-icon.png?v=2", "/icons/icon-192.png"]) {
      const r = await app.request(p);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      expect(r.headers.get("cross-origin-resource-policy")).toBe("cross-origin");
    }
    // alles andere bleibt streng
    expect((await app.request("/")).headers.get("cross-origin-resource-policy")).toBe("same-origin");
  });
});
