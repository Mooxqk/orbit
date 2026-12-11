// Nimmt die Daten für die Beispielansicht auf (nur für Entwickler, braucht playwright-core und Chrome).
//
//   BASE=http://localhost:8100 PASSWORD=demo NOW=2027-01-12T10:05:00+01:00 node beispiel/aufnehmen.mjs
//
// BASE ist ein laufender Orbit-Server mit Demo-Daten (server/scripts/seed-demo.ts), dessen Uhr auf NOW
// steht. Das Skript klickt sich wie ein iPhone durch alle Seiten, merkt sich jede Antwort auf GET /api/…
// und schreibt beispiel/demo-data.json. NOW muss zu VITE_DEMO_NOW in .env.demo passen.
import fs from "node:fs";
import { chromium } from "playwright-core";

const base = process.env.BASE ?? "http://localhost:8100";
const now = process.env.NOW ?? "2027-01-12T10:05:00+01:00";
const out = process.env.OUT ? new URL(`file://${process.env.OUT}`) : new URL("./demo-data.json", import.meta.url);

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox", "--lang=de-DE"] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: "dark", timezoneId: "Europe/Berlin", locale: "de-DE" });
const page = await ctx.newPage();
await page.clock.install({ time: new Date(now) });
await page.route(/open-meteo|sw-ka/, (r) => r.abort());

const responses = {};
const pending = new Set();
page.on("response", (res) => {
  const req = res.request();
  const u = new URL(res.url());
  if (req.method() !== "GET" || !u.pathname.startsWith("/api/") || res.status() !== 200) return;
  if (!(res.headers()["content-type"] ?? "").includes("json")) return;
  const p = res
    .json()
    .then((j) => (responses[u.pathname + u.search] = j))
    .catch(() => undefined)
    .finally(() => pending.delete(p));
  pending.add(p);
});

await page.goto(base + "/");
await page.fill("input[type=password]", process.env.PASSWORD ?? "demo");
await page.click("button.primary");
await page.waitForTimeout(1500);

const visit = async (p, wait = 1500) => {
  await page.goto(base + p);
  await page.waitForTimeout(wait);
};

const subjects = await page.evaluate(() => fetch("/api/subjects?all=1").then((r) => r.json()));
const pages = [
  "/", "/lernen", "/lernen/plan", "/lernen/plan?vorschau=1", "/zeit", "/aufgaben", "/mensa", "/rueckblick", "/karten", "/karten/lernen",
  "/mehr", "/mehr/verbindungen", "/mehr/benachrichtigungen", "/mehr/faecher", "/mehr/lernregeln", "/mehr/mensa", "/mehr/kurzbefehle",
  "/mehr/ilias", "/mehr/briefings", "/mehr/wetter", "/mehr/notion", "/mehr/einrichtung", "/mehr/sicherung",
  ...subjects.flatMap((s) => [`/lernen/fach/${s.id}`, `/karten/fach/${s.id}`]),
];
for (const p of pages) await visit(p);

// Umschalter und Varianten, die erst durch Tippen geladen werden
const extra = [
  "/time/stats?range=7d", "/time/stats?range=month", "/time/stats?range=semester", "/tasks?done=1", "/ilias/files", "/ilias/files?unread=1",
  ...subjects.flatMap((s) => [`/cards/queue?subject=${s.id}`, `/practice/files?subject=${s.id}`, `/practice/suggest?subject=${s.id}`, `/practice?subject=${s.id}`, `/subjects/${s.id}/template`, `/subjects/${s.id}/suggestions`]),
  ...["tgi", "wt", "os", "ro", "pse", "blatt", "klausur", "altklausur", "pumping", "turing", "mensa", "karte", "bib"].map((q) => `/search?q=${q}`),
];
const briefings = responses["/api/briefings?limit=60"] ?? [];
for (const b of briefings.slice(0, 10)) extra.push(`/briefings/${b.id}`);
const review = responses["/api/review/week"];
if (review?.weekStart) {
  const start = new Date(review.weekStart + "T12:00:00");
  for (let i = 1; i <= 4; i++) {
    const d = new Date(start.getTime() - i * 7 * 86400000);
    extra.push(`/review/week?start=${d.toISOString().slice(0, 10)}`);
  }
  for (const d of [new Date(start.getTime() + 7 * 86400000)]) extra.push(`/review/week?start=${d.toISOString().slice(0, 10)}`);
}
for (const p of extra) await page.evaluate((u) => fetch("/api" + u).then((r) => r.text()), p);
await page.waitForTimeout(800);
await Promise.all(pending);

const keys = Object.keys(responses).sort();
fs.writeFileSync(out, JSON.stringify({ recordedAt: now, responses: Object.fromEntries(keys.map((k) => [k, responses[k]])) }));
console.log(`${keys.length} Antworten, ${Math.round(fs.statSync(out).size / 1024)} KB -> ${out.pathname}`);
await browser.close();
