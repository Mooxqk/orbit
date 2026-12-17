import { netErrorText, orStale } from "../lib/http.js";
import * as cheerio from "cheerio";
import type { Db } from "../db.js";
import { isoWeek, ymd, addDays, startOfDay } from "../lib/time.js";

export interface MensaMeal {
  title: string;
  extra?: string;
  additives: string[];
  /** Preise in Euro: Studierende, Gäste, Bedienstete, Schüler. */
  prices: { student: number | null; guest: number | null; staff: number | null; pupil: number | null };
  tags: MealTag[];
}

export type MealTag = "vegan" | "vegetarisch" | "schwein" | "rind" | "gefluegel" | "fisch" | "regional";

export interface MensaLine {
  name: string;
  info?: string;
  meals: MensaMeal[];
  closed?: boolean;
}

export interface MensaDay {
  date: string; // YYYY-MM-DD
  lines: MensaLine[];
}

export interface MensaPrefs {
  favorites: string[];
  hiddenLines: string[];
  avoidTags: MealTag[];
  /** Wochentage, an denen man an der Uni isst (0 = Sonntag … 6 = Samstag). Nur dann gibt es Tipps und Mitteilungen. */
  uniDays: number[];
}

export const DEFAULT_MENSA_PREFS: MensaPrefs = {
  favorites: ["curry", "schnitzel", "pizza", "gnocchi"],
  hiddenLines: ["Linie 1", "Linie 2"],
  avoidTags: [],
  uniDays: [1, 2, 3, 4, 5],
};

/** Ist man an diesem Tag (YYYY-MM-DD) an der Uni? */
export function isUniDay(date: string, prefs: Pick<MensaPrefs, "uniDays">): boolean {
  return (prefs.uniDays ?? DEFAULT_MENSA_PREFS.uniDays).includes(new Date(`${date}T12:00:00`).getDay());
}

/** Synonyme, damit z. B. das [kœri]werk als Curry zählt. */
const SYNONYMS: Record<string, string[]> = {
  curry: ["curry", "kœri", "koeri", "köri"],
  schnitzel: ["schnitzel"],
  pizza: ["pizza"],
  gnocchi: ["gnocchi", "gnocci"],
};

const ICON_TAGS: [RegExp, MealTag][] = [
  [/vegan/i, "vegan"],
  [/vegetar/i, "vegetarisch"],
  [/schwein/i, "schwein"],
  [/regional/i, "regional"],
  [/rind/i, "rind"],
  [/gefl/i, "gefluegel"],
  [/msc|fisch/i, "fisch"],
];

function parsePrice(text: string): number | null {
  const m = text.replace(/\s/g, "").match(/(\d+),(\d{2})/);
  return m ? Number(`${m[1]}.${m[2]}`) : null;
}

/** Zerlegt die HTML-Seite des Studierendenwerks Karlsruhe in Tage, Linien und Gerichte. */
export function parseMensaHtml(html: string): MensaDay[] {
  const $ = cheerio.load(html);
  const dates = new Map<string, string>();
  $("a[id^=canteen_day_nav_]").each((_, el) => {
    const id = $(el).attr("id")!.replace("canteen_day_nav_", "");
    const rel = $(el).attr("rel");
    if (rel && /^\d{4}-\d{2}-\d{2}$/.test(rel)) dates.set(id, rel);
  });

  const days: MensaDay[] = [];
  $("div[id^=canteen_day_]").each((_, dayEl) => {
    const idx = $(dayEl).attr("id")!.replace("canteen_day_", "");
    const date = dates.get(idx);
    if (!date) return;
    const lines: MensaLine[] = [];
    $(dayEl)
      .find("tr.mensatype_rows")
      .each((_, row) => {
        const labelEl = $(row).find("td.mensatype div").first();
        const labelHtml = labelEl.html() ?? "";
        const parts = labelHtml
          .split(/<br\s*\/?>/i)
          .map((p) => cheerio.load(`<x>${p}</x>`)("x").text().trim())
          .filter(Boolean);
        const name = parts[0] ?? "Unbekannt";
        const info = parts.slice(1).join(" · ") || undefined;
        const meals: MensaMeal[] = [];
        $(row)
          .find("table.meal-detail-table > tbody > tr")
          .each((_, mealRow) => {
            const titleCell = $(mealRow).find("td.menu-title");
            if (titleCell.length === 0) return;
            const title = titleCell.find("b").first().text().trim();
            if (!title) return;
            const extra = titleCell.find("span.bg > span").first().text().trim() || undefined;
            const sup = titleCell.find("sup").first().text().trim();
            const additives = sup
              .replace(/[[\]]/g, "")
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
            const price = (n: number) => parsePrice($(mealRow).find(`span.price_${n}`).first().text());
            const tags = new Set<MealTag>();
            $(mealRow)
              .find("img.mealicon_2, td.mtd-icon img")
              .each((_, img) => {
                const t = `${$(img).attr("title") ?? ""} ${$(img).attr("src") ?? ""}`;
                for (const [re, tag] of ICON_TAGS) if (re.test(t)) tags.add(tag);
              });
            if (tags.has("vegan")) tags.delete("vegetarisch");
            meals.push({
              title,
              extra,
              additives,
              prices: { student: price(1), guest: price(2), staff: price(3), pupil: price(4) },
              tags: [...tags],
            });
          });
        const closedText = $(row).find("td.mensadata").text();
        const closed = meals.length === 0 && /geschlossen|kein angebot/i.test(closedText);
        lines.push({ name, info, meals, closed: closed || meals.length === 0 });
      });
    days.push({ date, lines });
  });
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

const norm = (x: string) => x.toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

/** „Salami-Pizza“ passt auch auf „Pizza Salami“: Alle Wörter des Lieblingsessens müssen vorkommen. */
function matchesFavorite(text: string, fav: string): boolean {
  const t = norm(text);
  const syn = SYNONYMS[fav.toLowerCase().trim()];
  if (syn) return syn.some((w) => t.includes(w));
  const words = norm(fav).trim().split(" ").filter(Boolean);
  return words.length > 0 && words.every((w) => t.includes(w));
}

/** Nachtisch und Süßes: steht im Speiseplan, wird aber nie als Mittagessen vorgeschlagen. */
const SWEET =
  /dessert|nachtisch|nachspeise|süßspeise|pudding|mousse|tiramisu|panna cotta|joghurt|jogurt|yoghurt|quarkspeise|obstsalat|kompott|grütze|sorbet|muffin|brownie|cookie|keks|donut|eisbecher|milchreis|grießbrei|griessbrei|kaiserschmarrn|dampfnudel|germknödel|waffel|(vanille|schoko|schokoladen|zitronen|mascarpone|quark|erdbeer|himbeer|kokos)creme\b|(?<!flamm|pfann|zwiebel|kartoffel|reibe|blech|gemüse|lauch|speck|fisch)kuchen\b|strudel\b|\beis\b|\bobst\b/i;
/** Linien, die nur Nachtisch, Kuchen, Beilagen oder Vorspeisen anbieten */
const SIDE_LINE = /dessert|nachtisch|süßes|kuchen|gebäck|beilagen?\b|vorspeisen?\b|salate\b/i;

export interface ScoredMeal extends MensaMeal {
  line: string;
  score: number;
  favorite: boolean;
  isMain: boolean;
}

/** Bewertet Gerichte eines Tages nach Vorlieben. Beilagen und Desserts zählen nicht als Hauptgericht. */
export function scoreDay(day: MensaDay, prefs: MensaPrefs): ScoredMeal[] {
  const out: ScoredMeal[] = [];
  for (const line of day.lines) {
    if (prefs.hiddenLines.some((h) => h.toLowerCase() === line.name.toLowerCase())) continue;
    if (/spätausgabe|abendessen/i.test(line.name)) continue;
    const lineText = `${line.name} ${line.info ?? ""}`;
    const sideLine = SIDE_LINE.test(lineText);
    // Beilage oder Nachtisch in derselben Linie: deutlich billiger als das Hauptgericht dort
    const lineMax = Math.max(0, ...line.meals.map((m) => m.prices.student ?? 0));
    for (const meal of line.meals) {
      const price = meal.prices.student;
      if (price === null) continue;
      const text = `${meal.title} ${meal.extra ?? ""}`;
      if (sideLine || SWEET.test(meal.title) || price < lineMax * 0.6) continue;
      const byTitle = prefs.favorites.filter((f) => matchesFavorite(text, f));
      if (price < 2.2 && byTitle.length === 0) continue;
      // Die Linie zählt nur fürs [kœri]werk: Jedes Hauptgericht dort ist Curry. Im [pizza]werk muss „Pizza“ im Titel stehen.
      const matched = byTitle.length ? byTitle : prefs.favorites.filter((f) => f.trim().toLowerCase() === "curry" && matchesFavorite(lineText, f));
      const favorite = matched.length > 0;
      let score = 0;
      // Genauere Treffer zählen mehr: „Salami-Pizza“ (zwei Lieblingsbegriffe) schlägt eine einfache Pizza
      if (favorite) score += 10 + 2 * (matched.length - 1);
      if (meal.tags.some((t) => prefs.avoidTags.includes(t))) score -= 20;
      if (/buffet|je 100/i.test(text)) score -= 1;
      // Leicht bevorzugen: echte Hauptgerichte im mittleren Preisbereich
      if (price >= 3 && price <= 6) score += 1;
      out.push({ ...meal, line: lineLabel(line), score, favorite, isMain: true });
    }
  }
  return out.sort((a, b) => b.score - a.score || (a.prices.student ?? 99) - (b.prices.student ?? 99));
}

/**
 * Kurzer Name einer Linie für Texte, ohne Klammern und Uhrzeiten (die Texte setzen ihn oft selbst in Klammern):
 * „Cafeteria Heiße Theke“, „[pizza]werk Pizza“, „Linie 4“.
 */
export function lineLabel(line: Pick<MensaLine, "name" | "info">): string {
  const extra = (line.info ?? "")
    .split(" · ")
    .map((p) => p.trim())
    .filter((p) => p && !/\d{1,2}([:.]\d{2})?\s*(-|–|bis)\s*\d{1,2}|\bab\s+\d|uhr\b/i.test(p));
  return [line.name, ...extra].join(" ");
}

export function filterDay(day: MensaDay, prefs: MensaPrefs): MensaDay {
  return {
    date: day.date,
    lines: day.lines.filter((l) => !prefs.hiddenLines.some((h) => h.toLowerCase() === l.name.toLowerCase())),
  };
}

const CANTEEN_PATHS: Record<string, { name: string; path: string }> = {
  adenauerring: { name: "Mensa am Adenauerring", path: "/de/hochschulgastronomie/speiseplan/mensa_adenauerring/" },
  moltke: { name: "Mensa Moltkestraße", path: "/de/hochschulgastronomie/speiseplan/mensa_moltke/" },
  erzberger: { name: "Mensa Erzbergerstraße", path: "/de/hochschulgastronomie/speiseplan/mensa_erzberger/" },
  gottesaue: { name: "Mensa Schloss Gottesaue", path: "/de/hochschulgastronomie/speiseplan/mensa_gottesaue/" },
  holzgarten: { name: "Mensa Holzgartenstraße", path: "/de/hochschulgastronomie/speiseplan/mensa_holzgarten/" },
};

export function canteenInfo(id: string) {
  return CANTEEN_PATHS[id] ?? CANTEEN_PATHS.adenauerring;
}

export const MENSA_BASE = "https://www.sw-ka.de";

async function fetchWeek(path: string, kw?: number): Promise<MensaDay[]> {
  const url = `${MENSA_BASE}${path}${kw ? `?kw=${kw}` : ""}`;
  const res = await fetch(url, { headers: { "user-agent": "Orbit/0.1 (persoenlicher Speiseplan-Abruf)" }, signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Mensa: HTTP ${res.status}`);
  return parseMensaHtml(await res.text());
}

/** Holt aktuelle und nächste Woche und speichert sie im Cache. */
export async function refreshMensa(db: Db, now = new Date()): Promise<MensaDay[]> {
  const canteen = db.getSetting<string>("mensa.canteen", "adenauerring");
  const { path } = canteenInfo(canteen);
  const next = isoWeek(addDays(now, 7)).week;
  const [a, b] = await Promise.allSettled([fetchWeek(path), fetchWeek(path, next)]);
  const days = new Map<string, MensaDay>();
  for (const r of [a, b]) if (r.status === "fulfilled") for (const d of r.value) days.set(d.date, d);
  if (days.size === 0) {
    const err = a.status === "rejected" ? a.reason : b.status === "rejected" ? b.reason : new Error("Kein Speiseplan gefunden");
    throw err;
  }
  // Ältere, schon gecachte Tage der laufenden Woche behalten
  const old = db.getCache<MensaDay[]>(`mensa:${canteen}`)?.value ?? [];
  const today = ymd(startOfDay(now));
  for (const d of old) if (!days.has(d.date) && d.date >= today) days.set(d.date, d);
  const list = [...days.values()].sort((x, y) => x.date.localeCompare(y.date));
  db.setCache(`mensa:${canteen}`, list, now);
  return list;
}

export function getMensaPrefs(db: Db): MensaPrefs {
  return { ...DEFAULT_MENSA_PREFS, ...db.getSetting<Partial<MensaPrefs>>("mensa.prefs", {}) };
}

export async function getMensaDays(db: Db, opts: { maxAgeMin?: number; now?: Date } = {}): Promise<{ days: MensaDay[]; fetchedAt: string | null; error?: string }> {
  const canteen = db.getSetting<string>("mensa.canteen", "adenauerring");
  const cached = db.getCache<MensaDay[]>(`mensa:${canteen}`);
  const maxAge = (opts.maxAgeMin ?? 180) * 60_000;
  if (cached && Date.now() - cached.fetchedAt.getTime() < maxAge) {
    return { days: cached.value, fetchedAt: cached.fetchedAt.toISOString() };
  }
  try {
    const refresh = refreshMensa(db, opts.now);
    // Mit altem Stand im Cache nicht lange warten: der Abruf läuft im Hintergrund weiter
    const days = cached ? await orStale(refresh, cached.value, 2500) : await refresh;
    return days === cached?.value ? { days, fetchedAt: cached!.fetchedAt.toISOString() } : { days, fetchedAt: new Date().toISOString() };
  } catch (e) {
    return { days: cached?.value ?? [], fetchedAt: cached?.fetchedAt.toISOString() ?? null, error: netErrorText(e) };
  }
}

/** Grobe Art eines Gerichts, damit Tipps abwechseln (zuerst die Lieblingsessen, dann Gruppen). */
const MEAL_GROUPS: [string, RegExp][] = [
  ["Pizza", /pizza|flammkuchen/i],
  ["Curry", /curry|kœri|koeri|köri/i],
  ["Schnitzel", /schnitzel|cordon/i],
  ["Burger", /burger/i],
  ["Pasta", /pasta|nudel|spaghetti|penne|tortellini|ravioli|lasagne|maultasche|spätzle|tagliatelle|gnocchi|gnocci/i],
  ["Reis", /reis|risotto|paella|bowl|bami|nasi/i],
  ["Fisch", /fisch|lachs|seelachs|scholle|forelle|kabeljau/i],
  ["Wurst", /wurst|bratwurst|frikadelle|fleischkäse/i],
  ["Suppe", /suppe|eintopf|chili/i],
  ["Auflauf", /auflauf|gratin/i],
  ["Kartoffel", /kartoffel|pommes|rösti|wedges|püree/i],
];

export function mealGroup(meal: Pick<MensaMeal, "title" | "extra">, prefs: MensaPrefs): string | null {
  const text = `${meal.title} ${meal.extra ?? ""}`;
  const fav = prefs.favorites.find((f) => matchesFavorite(text, f));
  if (fav) return fav.toLowerCase();
  const g = MEAL_GROUPS.find(([, re]) => re.test(text));
  return g ? g[0].toLowerCase() : null;
}

export interface DayRecommendation {
  recommendation: ScoredMeal | null;
  alternatives: ScoredMeal[];
  /** Warum heute nicht das naheliegende Lieblingsessen: es kommt später in der Woche besser */
  note?: string;
}

const WEEKDAY = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];

/**
 * Tipps für mehrere Tage, die zusammenpassen:
 * - Ein Lieblingsessen wird an dem Tag der Woche vorgeschlagen, an dem es am besten passt (die Salami-Pizza
 *   am Mittwoch), nicht schon am Montag eine andere Pizza.
 * - Dieselbe Art Essen nicht zwei Tage hintereinander, und über die Woche möglichst verschieden (Abwechslung).
 * - Nachtisch, Beilagen und Dessert-Linien sind nie der Tipp (siehe scoreDay).
 * - Nur an Uni-Tagen (prefs.uniDays): Die Salami-Pizza wird für Mittwoch nur aufgehoben, wenn man mittwochs da ist.
 * Die Tage müssen aufsteigend sortiert sein; der erste Tag bekommt keinen Rückblick.
 */
export function recommendDays(days: MensaDay[], prefs: MensaPrefs, eaten: EatenMeal[] = []): Map<string, DayRecommendation> {
  const eatenKeys = eatenByKey(eaten, prefs);
  // Nur Tage, an denen man an der Uni ist: Dort wird aufgehoben und abgewechselt, die anderen bekommen keinen Tipp
  const scored = days.filter((d) => isUniDay(d.date, prefs)).map((d) => ({ date: d.date, meals: scoreDay(d, prefs) }));
  // Bester Tag je Lieblings-Art innerhalb derselben Kalenderwoche
  const best = new Map<string, { date: string; score: number; meal: ScoredMeal }>();
  for (const d of scored) {
    const wk = isoWeek(new Date(`${d.date}T12:00:00`));
    for (const m of d.meals) {
      if (!m.favorite) continue;
      const g = mealGroup(m, prefs);
      if (!g) continue;
      const key = `${wk.year}-${wk.week}:${g}`;
      const cur = best.get(key);
      if (!cur || m.score > cur.score) best.set(key, { date: d.date, score: m.score, meal: m });
    }
  }
  const out = new Map<string, DayRecommendation>();
  const recent: (string | null)[] = [];
  for (const d of scored) {
    const wk = isoWeek(new Date(`${d.date}T12:00:00`));
    let note: string | undefined;
    const adjusted = d.meals.map((m) => {
      const g = mealGroup(m, prefs);
      let s = m.score;
      const reserved = g ? best.get(`${wk.year}-${wk.week}:${g}`) : undefined;
      // Nur für einen späteren Tag aufheben, an dem es dieses Essen wirklich besser gibt (Salami-Pizza statt Margherita)
      if (reserved && reserved.date > d.date && reserved.score > m.score) {
        s -= 12;
        if (m === d.meals[0] && reserved.date > d.date) {
          const day = WEEKDAY[new Date(`${reserved.date}T12:00:00`).getDay()];
          note = `${g![0].toUpperCase()}${g!.slice(1)} heb dir für ${day} auf: ${reserved.meal.title} (${reserved.meal.line}).`;
        }
      }
      // Was du wirklich gegessen hast, zählt wie ein Tipp, der schon dran war: gestern dasselbe kostet viel, vorgestern etwas.
      // Was du in den letzten Wochen oft gegessen hast, bekommt dagegen einen kleinen Bonus (Orbit lernt, was dir schmeckt).
      s += eatenAdjustment(eatenKeys, g ?? norm(m.title), d.date);
      // Abwechslung: gestern dasselbe kostet viel, vorgestern etwas, und jedes weitere Mal in den letzten 5 Tagen ein bisschen
      if (g) {
        if (recent.at(-1) === g) s -= 10;
        else if (recent.at(-2) === g) s -= 3;
        s -= recent.slice(-5).filter((x) => x === g).length;
      }
      return { m, s };
    });
    adjusted.sort((a, b) => b.s - a.s || (a.m.prices.student ?? 99) - (b.m.prices.student ?? 99));
    const top = adjusted[0]?.m ?? null;
    out.set(d.date, { recommendation: top, alternatives: adjusted.slice(1, 4).map((x) => x.m), ...(note && top && mealGroup(top, prefs) !== mealGroup(d.meals[0], prefs) ? { note } : {}) });
    recent.push(top ? mealGroup(top, prefs) : null);
  }
  return out;
}

/** Ein eingetragenes Essen (aus dem Speiseplan oder frei eingetippt) */
export interface EatenMeal {
  id?: number;
  date: string;
  title: string;
  line?: string | null;
}

/** Schlüssel eines Gerichts für den Vergleich: Art (Pizza, Curry …) oder der normalisierte Titel */
export function mealKey(meal: { title: string; extra?: string }, prefs: MensaPrefs): string {
  return mealGroup(meal, prefs) ?? norm(meal.title);
}

function eatenByKey(eaten: EatenMeal[], prefs: MensaPrefs): { date: string; key: string }[] {
  return eaten.map((e) => ({ date: e.date, key: mealKey({ title: e.title }, prefs) }));
}

const DAY_MS = 86_400_000;
const dayNum = (date: string) => Math.round(new Date(`${date}T12:00:00Z`).getTime() / DAY_MS);

/** Aufschlag oder Abschlag auf die Wertung eines Gerichts am Tag `date`, abhängig von dem, was vorher gegessen wurde. */
export function eatenAdjustment(eaten: { date: string; key: string }[], key: string, date: string): number {
  const today = dayNum(date);
  let s = 0;
  let recentCount = 0;
  for (const e of eaten) {
    if (e.key !== key) continue;
    const ago = today - dayNum(e.date);
    if (ago <= 0 || ago > 60) continue;
    if (ago === 1) s -= 10;
    else if (ago === 2) s -= 3;
    else if (ago <= 5) s -= 1;
    recentCount++;
  }
  // Lieblings-Wirkung nur, wenn es nicht gerade erst dran war
  const justHad = eaten.some((e) => e.key === key && today - dayNum(e.date) >= 1 && today - dayNum(e.date) <= 2);
  return s + (justHad ? 0 : Math.min(3, recentCount * 0.5));
}

/**
 * Kürzt einen Gerichtsnamen für kurze Texte (Heute, Mitteilungen): Zusätze in Klammern und nach „mit“ / „an“ / „auf“ fallen weg,
 * wenn er sonst zu lang wäre; zuletzt wird an einer Wortgrenze mit „…“ gekürzt.
 */
export function shortTitle(title: string, max = 38): string {
  const full = title.replace(/\s+/g, " ").trim();
  let t = full.replace(/\s*\([^)]*\)/g, "").trim();
  if (full.length <= max) return t;
  // Der Name war zu lang: auch die Beilagen nach „mit“ / „an“ weglassen, selbst wenn er ohne Klammern gerade noch passt
  const cut = t.search(/\s+(mit|an|auf|dazu|vom|in)\s+/i);
  if (cut > 8) t = t.slice(0, cut).trim();
  if (t.length <= max) return t;
  const words = t.split(" ");
  let out = "";
  for (const w of words) {
    if ((out + " " + w).trim().length > max - 1) break;
    out = (out + " " + w).trim();
  }
  return (out || t.slice(0, max - 1)) + "…";
}

// ---------- Gegessenes eintragen ----------

export function logMeal(db: Db, m: { date: string; title: string; line?: string | null }, now = new Date()): EatenMeal {
  const title = m.title.trim().slice(0, 120);
  const line = m.line?.trim().slice(0, 80) || null;
  const dup = db.get<{ id: number }>("SELECT id FROM meal_log WHERE date = ? AND title = ?", m.date, title);
  if (dup) return { id: dup.id, date: m.date, title, line };
  const r = db.run("INSERT INTO meal_log (date, title, line, created_at) VALUES (?, ?, ?, ?)", m.date, title, line, now.toISOString());
  return { id: Number(r.lastInsertRowid), date: m.date, title, line };
}

export function removeMeal(db: Db, id: number): boolean {
  return db.run("DELETE FROM meal_log WHERE id = ?", id).changes > 0;
}

/** Eingetragene Gerichte der letzten `days` Tage bis einschließlich `to` (YYYY-MM-DD), neueste zuerst */
export function eatenMeals(db: Db, to: string, days = 60): EatenMeal[] {
  const from = ymd(addDays(new Date(`${to}T12:00:00`), -days));
  return db.all<EatenMeal>("SELECT id, date, title, line FROM meal_log WHERE date >= ? AND date <= ? ORDER BY date DESC, id DESC", from, to);
}
