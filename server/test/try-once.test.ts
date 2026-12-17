import { describe, expect, it, vi } from "vitest";

vi.mock("../src/services/push.js", () => ({ sendPush: async () => ({ sent: 0, failed: 0 }), inQuietHours: () => false }));
const { Db } = await import("../src/db.js");
const { tryOnce } = await import("../src/services/jobs.js");

describe("tryOnce: einmal pro Tag, bei Fehlern begrenzt wiederholt", () => {
  it("führt die Aktion pro Tag nur einmal aus", async () => {
    const db = new Db(":memory:");
    const fn = vi.fn();
    await tryOnce(db, "x", "2027-01-11", "Test", fn);
    await tryOnce(db, "x", "2027-01-11", "Test", fn);
    expect(fn).toHaveBeenCalledTimes(1);
    await tryOnce(db, "x", "2027-01-12", "Test", fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("versucht es nach einem Fehler beim nächsten Takt erneut, höchstens dreimal am Tag", async () => {
    const db = new Db(":memory:");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fn = vi.fn().mockRejectedValue(new Error("Google nicht erreichbar"));
    for (let i = 0; i < 6; i++) await tryOnce(db, "x", "2027-01-11", "Test", fn);
    expect(fn).toHaveBeenCalledTimes(3);
    // am nächsten Tag zählt neu
    await tryOnce(db, "x", "2027-01-12", "Test", fn);
    expect(fn).toHaveBeenCalledTimes(4);
  });

  it("hört nach dem ersten Erfolg auf", async () => {
    const db = new Db(":memory:");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fn = vi.fn().mockRejectedValueOnce(new Error("kurz weg")).mockResolvedValue(undefined);
    for (let i = 0; i < 5; i++) await tryOnce(db, "x", "2027-01-11", "Test", fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
