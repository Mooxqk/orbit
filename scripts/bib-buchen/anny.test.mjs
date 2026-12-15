import { test } from "node:test";
import assert from "node:assert/strict";
import { buchungsAdresse, platzCode, waehlePlatz } from "./anny.mjs";

const frei = ["A2.139 (Empore)", "A2.162 (Empore)", "A2.165 (Empore)", "A2.186 (Empore)"].map((text, i) => ({ id: `list-item-${i}`, text, code: platzCode(text) }));

test("platzCode schneidet den Zusatz ab", () => assert.equal(platzCode("a2.186 (Empore)"), "A2.186"));

test("der beliebteste freie Platz gewinnt", () => assert.equal(waehlePlatz(frei, ["A2.186", "A2.141", "A2.162", "A2.165"]).code, "A2.186"));

test("ist der erste Wunsch weg, kommt der nächste", () => assert.equal(waehlePlatz(frei.filter((f) => f.code !== "A2.186"), ["A2.186", "A2.141", "A2.162", "A2.165"]).code, "A2.162"));

test("Platz 165 nur, wenn die anderen Wünsche weg sind", () => {
  const rest = frei.filter((f) => f.code === "A2.165" || f.code === "A2.139");
  assert.equal(waehlePlatz(rest, ["A2.186", "A2.141", "A2.162", "A2.165"]).code, "A2.165");
});

test("ohne Treffer nimmt er den ersten freien, außer nurWunsch", () => {
  assert.equal(waehlePlatz(frei, ["A2.999"]).code, "A2.139");
  assert.equal(waehlePlatz(frei, ["A2.999"], true), null);
});

test("ohne Wünsche der erste freie, ohne freie Plätze null", () => {
  assert.equal(waehlePlatz(frei, []).code, "A2.139");
  assert.equal(waehlePlatz([], ["A2.186"]), null);
});

test("Adresse trägt Start und Ende in UTC und löscht alte Parameter", () => {
  const u = new URL(buchungsAdresse("https://anny.eu/en/book/x?alt=1", { start: "2026-12-18T23:00:00+01:00", end: "2026-12-18T23:30:00+01:00" }));
  assert.equal(u.searchParams.get("start"), "2026-12-18T22:00:00+00:00");
  assert.equal(u.searchParams.get("end"), "2026-12-18T22:30:00+00:00");
  assert.equal(u.searchParams.get("alt"), null);
});
