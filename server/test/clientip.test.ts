import { describe, expect, it } from "vitest";
import { clientIp } from "../src/lib/http.js";

const h = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

describe("Login-Bremse: Adresse des Aufrufers", () => {
  it("ignoriert einen selbst mitgeschickten cf-connecting-ip-Kopf", () => {
    expect(clientIp(h({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "203.0.113.7" }))).toBe("203.0.113.7");
    expect(clientIp(h({ "cf-connecting-ip": "1.2.3.4" }))).toBe("local");
  });
  it("nimmt bei mehreren Einträgen den letzten, den der Proxy angehängt hat", () => {
    expect(clientIp(h({ "x-forwarded-for": "6.6.6.6, 203.0.113.7" }))).toBe("203.0.113.7");
  });
  it("fällt ohne Proxy auf local zurück", () => {
    expect(clientIp(h({}))).toBe("local");
  });
});
