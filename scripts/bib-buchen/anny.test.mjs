import { test } from "node:test";
import assert from "node:assert/strict";
import { platzCode, reihenfolge, annyZeit } from "./anny.mjs";
import { jwtAblauf } from "./anny-api.mjs";

const plaetze = ["A2.139 (Empore)", "A2.141 (Empore)", "A2.162 (Empore)", "A2.165 (Empore)", "A2.186 (Empore)"].map((name, i) => ({ id: 100 + i, name, code: platzCode(name) }));
const codes = (l) => l.map((p) => p.code);
const WUNSCH = ["A2.186", "A2.141", "A2.162", "A2.165"];

test("platzCode schneidet den Zusatz ab", () => assert.equal(platzCode("a2.186 (Empore)"), "A2.186"));

test("erst die Wunschplätze in deiner Reihenfolge, 165 als letzter Wunsch", () => {
  assert.deepEqual(codes(reihenfolge(plaetze, WUNSCH)).slice(0, 4), ["A2.186", "A2.141", "A2.162", "A2.165"]);
});

test("danach folgt der Rest, nichts doppelt", () => {
  const r = codes(reihenfolge(plaetze, WUNSCH));
  assert.equal(r.length, plaetze.length);
  assert.equal(new Set(r).size, plaetze.length);
  assert.equal(r.at(-1), "A2.139");
});

test("nurWunsch lässt den Rest weg", () => assert.deepEqual(codes(reihenfolge(plaetze, WUNSCH, true)), ["A2.186", "A2.141", "A2.162", "A2.165"]));

test("Wünsche, die es nicht gibt, werden übergangen", () => {
  assert.deepEqual(codes(reihenfolge(plaetze, ["A2.999", "a2.162"], true)), ["A2.162"]);
  assert.equal(reihenfolge(plaetze, ["A2.999"])[0].code, "A2.139");
});

test("ohne Wünsche gilt die Reihenfolge von anny", () => assert.deepEqual(codes(reihenfolge(plaetze, [])), codes(plaetze)));

test("jwtAblauf liest exp aus dem Schlüssel und fällt bei Müll auf 0", () => {
  const jwt = `x.${Buffer.from(JSON.stringify({ exp: 1800000000 })).toString("base64url")}.y`;
  assert.equal(jwtAblauf(jwt), 1800000000_000);
  assert.equal(jwtAblauf("kein-jwt"), 0);
});

test("annyZeit schreibt UTC ohne Millisekunden (sonst Serverfehler bei anny)", () => {
  assert.equal(annyZeit("2026-12-19T23:15:00+01:00"), "2026-12-19T22:15:00+00:00");
  assert.equal(annyZeit(new Date("2026-12-19T09:00:00.000Z")), "2026-12-19T09:00:00+00:00");
});
