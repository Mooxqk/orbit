// Text fürs Vorlesen aufbereiten. Reine Funktionen ohne Browser und ohne Importe, damit sie sich testen lassen
// (server/test/speech.test.ts). Die Sprachausgabe selbst steht in speak.ts, die Stimmenwahl in speech-voice.ts.

const ONES = ["null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn"];
const TENS = ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];

function below100(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o === 0 ? TENS[t] : `${o === 1 ? "ein" : ONES[o]}und${TENS[t]}`;
}

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  if (h === 0) return below100(r);
  const head = h === 1 ? "hundert" : `${ONES[h]}hundert`;
  return r === 0 ? head : head + below100(r);
}

export type Form = "eins" | "ein" | "eine";

/** 0 bis 999 999 in Worten. `form` ist die Endung der Eins: „eins“, vor Hauptwörtern „ein“ bzw. „eine“. */
export function cardinal(n: number, form: Form = "eins"): string {
  if (!Number.isInteger(n) || n < 0 || n > 999_999) return String(n);
  let s: string;
  if (n < 1000) s = below1000(n);
  else {
    const th = Math.floor(n / 1000);
    const r = n % 1000;
    s = (th === 1 ? "tausend" : `${below1000(th).replace(/eins$/, "ein")}tausend`) + (r ? below1000(r) : "");
  }
  if (form !== "eins" && s.endsWith("eins")) s = s.slice(0, -1) + (form === "eine" ? "e" : "");
  return s;
}

/** Jahreszahlen: 2027 → „zweitausendsiebenundzwanzig“, 1998 → „neunzehnhundertachtundneunzig“. */
export function yearWords(y: number): string {
  if (y >= 1100 && y < 2000) {
    const h = Math.floor(y / 100);
    const r = y % 100;
    return `${below100(h)}hundert${r ? below100(r) : ""}`;
  }
  return cardinal(y);
}

/** Ordnungszahl 1 bis 31 und darüber: ersten, dritten, zehnten … `ending` ist „er“ (der zehnter), „en“ (am zehnten) oder „es“ (drittes). */
export function ordinal(n: number, ending: "er" | "en" | "es" = "er"): string {
  const special: Record<number, string> = { 1: "erst", 3: "dritt", 7: "siebt", 8: "acht" };
  let stem: string;
  if (special[n]) stem = special[n];
  else if (n === 2) stem = "zweit";
  else if (n < 20) stem = cardinal(n) + "t";
  else {
    const w = cardinal(n);
    stem = w.replace(/eins$/, "ein") + "st";
    // 21 → einundzwanzigst; 100 → hundertst
  }
  return stem + ending;
}

const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const WEEKDAYS: Record<string, string> = { Mo: "Montag", Di: "Dienstag", Mi: "Mittwoch", Do: "Donnerstag", Fr: "Freitag", Sa: "Samstag", So: "Sonntag" };

/** Uhrzeit in Worten: 14:15 → „vierzehn Uhr fünfzehn“, 9:00 → „neun Uhr“. */
export function timeWords(h: number, m: number): string {
  const hour = `${cardinal(h, "ein")} Uhr`;
  return m === 0 ? hour : `${hour} ${cardinal(m)}`;
}

const LETTERS: Record<string, string> = {
  A: "A", B: "Beh", C: "Zeh", D: "Deh", E: "Eh", F: "Eff", G: "Geh", H: "Ha", I: "I", J: "Jott", K: "Ka", L: "Ell", M: "Emm", N: "Enn", O: "Oh", P: "Peh", Q: "Ku", R: "Err", S: "Ess", T: "Teh", U: "U", V: "Fau", W: "Weh", X: "Iks", Y: "Üpsilon", Z: "Zett", Ä: "Ä", Ö: "Ö", Ü: "Ü",
};

/** Kürzel, die als Wort gesprochen werden und nicht buchstabiert. */
const SPOKEN_AS_WORD = new Set(["ILIAS", "PFERD", "NASA", "OK", "PDF", "WLAN", "BAFÖG", "MINT", "AN", "IM", "ES", "ER", "SIE", "DER", "DIE", "DAS", "UND", "ODER", "NEU", "ALLE", "NEIN", "HEUTE", "JETZT", "MORGEN"]);

/** „ECTS“ → „E Zeh Teh Ess“. */
export function spellOut(word: string): string {
  return [...word].map((c) => LETTERS[c] ?? c).join(" ");
}

const NOUN_EINE = "Stunde|Minute|Sekunde|Woche|Karte|Aufgabe|Klausur|Frist|Serie|Folie|Prüfung|Übung|Vorlesung|Seite|Abgabe|Pause|Sitzung|Einheit|Lerneinheit|Wiederholung|Zeile|Mail|Nachricht|Lücke";
const NOUN_EIN = "Tag|Block|Punkt|Termin|Monat|Platz|Kurs|Blatt|Übungsblatt|Fach|Modul|Thema|Semester|Mal|Lernblock|Kapitel|Treffen|Gericht|Essen|Ziel|Jahr|Test|Zettel|Tipp|Projekt";

const NUM = String.raw`\d+(?:,\d+)?`;

/** Zahl mit optionalen Nachkommastellen: „2,5“ → „zwei Komma fünf“. */
function numberWords(s: string, form: Form = "eins"): string {
  const [int, frac] = s.split(",");
  const n = Number(int);
  if (!frac) return cardinal(n, form);
  return `${cardinal(n)} Komma ${[...frac].map((d) => ONES[Number(d)]).join(" ")}`;
}

function plural(s: string, one: string, many: string): string {
  return s === "1" ? one : many;
}

/** Zahl plus Einheit in Worten, oder null, wenn die Einheit nicht bekannt ist. */
function withUnit(num: string, unit: string): string | null {
  const one = num === "1";
  switch (unit) {
    case "h":
    case "Std":
    case "Std.":
      return `${numberWords(num, one ? "eine" : "eins")} ${plural(num, "Stunde", "Stunden")}`;
    case "min":
      return `${numberWords(num, one ? "eine" : "eins")} ${plural(num, "Minute", "Minuten")}`;
    case "%":
      return `${numberWords(num, one ? "ein" : "eins")} Prozent`;
    case "°C":
      return `${numberWords(num, one ? "ein" : "eins")} Grad Celsius`;
    case "°":
      return `${numberWords(num, one ? "ein" : "eins")} Grad`;
    case "km/h":
      return `${numberWords(num, one ? "ein" : "eins")} Kilometer pro Stunde`;
    case "km":
      return `${numberWords(num, one ? "ein" : "eins")} Kilometer`;
    case "kg":
      return `${numberWords(num, one ? "ein" : "eins")} Kilogramm`;
    case "mm":
      return `${numberWords(num, one ? "ein" : "eins")} Millimeter`;
    case "cm":
      return `${numberWords(num, one ? "ein" : "eins")} Zentimeter`;
    case "€":
    case "Euro": {
      const [euro, cent] = num.split(",");
      const e = `${cardinal(Number(euro), "ein")} Euro`;
      if (!cent) return e;
      const c = Number(cent.length === 1 ? cent + "0" : cent.slice(0, 2));
      return c === 0 ? e : `${e} ${cardinal(c)}`;
    }
    default:
      return null;
  }
}

/** Entfernt Emojis, Symbole und Markdown, die eine Stimme nur stolpern lassen. */
function stripSymbols(t: string): string {
  return t
    .replace(/\s?[→←↑↓⇒➜➔►▶•·▪●○|]\s?/g, ", ")
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, "$1") // Markdown-Link → Text
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\u200B-\u200D\uFE0E\uFE0F\u20E3\u{1F3FB}-\u{1F3FF}\u{E0020}-\u{E007F}]/gu, "")
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]/gu, "")
    .replace(/[\u2713-\u2717\u25A0-\u25FF\u2600-\u27BF]/g, "");
}

const ABBREVIATIONS: [RegExp, string][] = [
  [/\bz\.\s?B\./g, "zum Beispiel"],
  [/\bd\.\s?h\./g, "das heißt"],
  [/\bu\.\s?a\./g, "unter anderem"],
  [/\bs\.\s?o\./g, "siehe oben"],
  [/\bs\.\s?u\./g, "siehe unten"],
  [/\bi\.\s?d\.\s?R\./g, "in der Regel"],
  [/\bProf\./g, "Professor"],
  [/\bDr\./g, "Doktor"],
  [/\bbzw\./g, "beziehungsweise"],
  [/\bca\./g, "circa"],
  [/\bggf\./g, "gegebenenfalls"],
  [/\bevtl\./g, "eventuell"],
  [/\binkl\./g, "inklusive"],
  [/\bexkl\./g, "exklusive"],
  [/\bmax\./g, "maximal"],
  [/\bNr\./g, "Nummer"],
  [/\bVL\b/g, "Vorlesung"],
  [/\bÜB\b/g, "Übungsblatt"],
  [/\bWS(?=\s?\d)/g, "Wintersemester"],
  [/\bSS(?=\s?\d)/g, "Sommersemester"],
  // Mensa-Linien: [pizza]werk, [kœri]werk
  [/\[?k[œo]e?ri\]?\s?werk/gi, "Curry-Werk"],
  [/\[?pizza\]?\s?werk/gi, "Pizza-Werk"],
];

/** Abkürzungen, die am Satzende stehen können: dann bleibt der Punkt. */
const SENTENCE_END_ABBR: [string, string][] = [
  ["usw", "und so weiter"],
  ["etc", "et cetera"],
];

/**
 * Macht aus Anzeigetext etwas, das eine Stimme gut spricht: Uhrzeiten, Daten, Zahlen mit Einheit, Abkürzungen
 * in Worten, ohne Emojis und Zeichenkram. Ein Absatz (kein Zeilenumbruch) rein, ein Absatz raus.
 */
export function prepareSpeech(input: string): string {
  let t = stripSymbols(input).replace(/\u00A0|\u202F/g, " ");

  for (const [abbr, words] of SENTENCE_END_ABBR) {
    t = t.replace(new RegExp(String.raw`\b${abbr}\.(?=\s+[A-ZÄÖÜ]|\s*$)`, "g"), `${words}.`).replace(new RegExp(String.raw`\b${abbr}\.`, "g"), words);
  }
  for (const [re, words] of ABBREVIATIONS) t = t.replace(re, words);

  // Wochentag-Kürzel vor Datum oder Uhrzeit: „Mo 9:45“ → „Montag, …“
  t = t.replace(/\b(Mo|Di|Mi|Do|Fr|Sa|So)\.?,?(?=\s+\d{1,2}[.:]\d)/g, (_all, d: string) => `${WEEKDAYS[d]},`);

  // Uhrzeiten, auch als Spanne („14:15–15:45“)
  const TIME = String.raw`(\d{1,2}):(\d{2})`;
  const time = (h: string, m: string) => (Number(h) < 24 && Number(m) < 60 ? timeWords(Number(h), Number(m)) : null);
  t = t.replace(new RegExp(String.raw`(?<![\d:.,])${TIME}(?:\s?(?:Uhr|h)\b)?\s?(?:[–—-]|bis)\s?${TIME}(?:\s?(?:Uhr|h)\b)?(?![\d:])`, "g"), (all, h1, m1, h2, m2) => {
    const a = time(h1, m1);
    const b = time(h2, m2);
    return a && b ? `${a} bis ${b}` : all;
  });
  t = t.replace(new RegExp(String.raw`(?<![\d:.,])${TIME}(?:\s?(?:Uhr|h)\b)?(?![\d:])`, "g"), (all, h, m) => time(h, m) ?? all);

  // Daten: 2027-01-12, 12.01.2027, 10.1.
  const PREP = String.raw`\b(am|bis|ab|vom|zum|seit|nach|vor|gegen|zwischen|und|von)\s+`;
  const dateWords = (d: number, mo: number, y: string | undefined, prep: string | undefined) => {
    if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
    const ending = prep && /^(am|bis|ab|vom|zum|seit|nach|vor|gegen|zwischen|von)$/.test(prep) ? "en" : "er";
    const year = y ? ` ${yearWords(y.length === 2 ? 2000 + Number(y) : Number(y))}` : "";
    return `${ordinal(d, ending)} ${MONTHS[mo - 1]}${year}`;
  };
  t = t.replace(/(?<![\d.])(\d{4})-(\d{2})-(\d{2})(?![\d-])/g, (all, y, mo, d) => dateWords(Number(d), Number(mo), y, undefined) ?? all);
  t = t.replace(new RegExp(String.raw`(?:${PREP})?(?<![\d.])(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2}))?(?![\d:])`, "g"), (all, prep, d, mo, y) => {
    const w = dateWords(Number(d), Number(mo), y, prep);
    return w ? `${prep ? prep + " " : ""}${w}` : all;
  });
  // „3. Februar“, „am 3. Februar“
  t = t.replace(new RegExp(String.raw`(?:${PREP})?(?<![\d.])(\d{1,2})\.\s(${MONTHS.join("|")})`, "g"), (_all, prep, d, mo) => {
    const ending = prep && /^(am|bis|ab|vom|zum|seit|nach|vor|gegen|zwischen|von)$/.test(prep) ? "en" : "er";
    return `${prep ? prep + " " : ""}${ordinal(Number(d), ending)} ${mo}`;
  });
  // „3. Semester“
  t = t.replace(/(?:\b(im|vom|zum|seit|nach|vor)\s+)?(?<![\d.])(\d{1,2})\.\s(?=Semester\b)/g, (_all, prep: string | undefined, n: string) => `${prep ? prep + " " : ""}${ordinal(Number(n), prep ? "en" : "es")} `);

  // Minus und Plus vor Gradangaben
  t = t.replace(new RegExp(String.raw`(?<![\p{L}\d])[-−](?=${NUM}\s?°)`, "gu"), "minus ");
  t = t.replace(new RegExp(String.raw`(?<![\p{L}\d])\+(?=${NUM}\s?°)`, "gu"), "plus ");

  // Zahlenbereiche: 10–12 → 10 bis 12
  t = t.replace(/(?<![\d.,:])(\d+)\s?[–—-]\s?(\d+)(?![\d.,:])/g, "$1 bis $2");

  // Zahl mit Einheit: „3 h 40 min“, „45 min“, „18 °C“, „50 %“, „3,50 €“
  t = t.replace(/(?<![\d,.])(\d+) ?(?:h|Std\.?) (\d+) ?min\b/g, (_all, h, m) => `${withUnit(h, "h")} ${withUnit(m, "min")}`);
  t = t.replace(new RegExp(String.raw`(?<![\d,.])(${NUM}) ?(km/h|°C|°|%|€|\bEuro\b|km|kg|mm|cm|min|Std\.|Std|h)(?![\p{L}\d])`, "gu"), (all, n: string, u: string, at: number) => {
    const w = withUnit(n, u);
    if (!w) return all;
    // „2 Std.“ am Satzende: der Punkt gehört dem Satz
    return u === "Std." && /^(\s+[A-ZÄÖÜ]|\s*$)/.test(t.slice(at + all.length)) ? `${w}.` : w;
  });

  // „1 Tag“ → „ein Tag“, „1 Stunde“ → „eine Stunde“
  t = t.replace(new RegExp(String.raw`(?<![\d,.])1 (${NOUN_EINE})\b`, "g"), "eine $1");
  t = t.replace(new RegExp(String.raw`(?<![\d,.])1 (${NOUN_EIN})\b`, "g"), "ein $1");

  // Kürzel in Großbuchstaben buchstabieren (ECTS, KIT, TGI), außer bekannte Wörter
  t = t.replace(/(?<![\p{L}\d])[A-ZÄÖÜ]{2,5}(?![\p{L}\d])/gu, (w) => (SPOKEN_AS_WORD.has(w) ? w : spellOut(w)));

  // Zeichen, die eine Stimme verschluckt oder falsch liest
  t = t
    .replace(/&/g, " und ")
    .replace(/(?<=\d)\s?\+\s?(?=\d)/g, " plus ")
    .replace(/\s\+\s/g, " plus ")
    .replace(/×/g, " mal ")
    .replace(/≈|~/g, " circa ")
    .replace(/#(?=\d)/g, "Nummer ")
    .replace(/\s[–—]\s/g, ", ")
    .replace(/[–—]/g, " ")
    .replace(/(?<=[\p{L}\d])\/(?=[\p{L}\d])/gu, " ")
    .replace(/…/g, ".")
    .replace(/\(\s*/g, ", ")
    .replace(/\s*\)/g, ",")
    .replace(/[*_`~^<>{}[\]\\„“”"‚‘«»#]/g, "");

  // Satzzeichen aufräumen
  return t
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/,(\s*,)+/g, ",")
    .replace(/,\s*([.!?])/g, "$1")
    .replace(/^[\s,;:]+/, "")
    .replace(/([.!?]){2,}/g, "$1")
    .replace(/([.!?]),/g, "$1")
    .trim();
}

export interface Chunk {
  text: string;
  /** Pause danach in Millisekunden (am Satz- bzw. Absatzende) */
  pause: number;
}

/** Ein Satz pro Eintrag; Punkte nach Zahlen oder Kürzeln trennen nicht (die sind vorher schon ausgeschrieben). */
export function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Teilt einen zu langen Satz an Kommas, Strichpunkten, „und“ und zuletzt an Leerzeichen. */
function splitLong(sentence: string, maxLen: number): string[] {
  if (sentence.length <= maxLen) return [sentence];
  const parts = sentence.split(/(?<=[,;:])\s+/);
  const out: string[] = [];
  let cur = "";
  for (const p of parts) {
    if (p.length > maxLen) {
      if (cur) out.push(cur);
      cur = "";
      out.push(...splitAtSpaces(p, maxLen));
    } else if (cur && cur.length + 1 + p.length > maxLen) {
      out.push(cur);
      cur = p;
    } else cur = cur ? `${cur} ${p}` : p;
  }
  if (cur) out.push(cur);
  return out;
}

function splitAtSpaces(s: string, maxLen: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf(" ", maxLen);
    if (cut < maxLen / 2) cut = rest.indexOf(" ", maxLen);
    if (cut <= 0) break;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut + 1);
  }
  if (rest) out.push(rest);
  return out;
}

export const PAUSE_SENTENCE = 120;
export const PAUSE_PARAGRAPH = 520;

/**
 * Text → kurze Äußerungen. Chrome bricht lange Äußerungen nach etwa 15 Sekunden ab, deshalb höchstens
 * `maxLen` Zeichen (ein bis zwei Sätze). Zeilenumbrüche trennen Absätze und geben eine längere Pause.
 */
export function speechChunks(text: string, maxLen = 170): Chunk[] {
  const chunks: Chunk[] = [];
  for (const raw of text.split(/\n+/)) {
    let para = prepareSpeech(raw);
    if (!/[\p{L}\d]/u.test(para)) continue;
    if (!/[.!?:;]$/.test(para)) para += ".";
    const pieces = splitSentences(para).flatMap((s) => splitLong(s, maxLen));
    let cur = "";
    for (const p of pieces) {
      if (cur && cur.length + 1 + p.length > maxLen) {
        chunks.push({ text: cur, pause: PAUSE_SENTENCE });
        cur = p;
      } else cur = cur ? `${cur} ${p}` : p;
    }
    if (cur) chunks.push({ text: cur, pause: PAUSE_PARAGRAPH });
  }
  if (chunks.length) chunks[chunks.length - 1].pause = 0;
  return chunks;
}

/** Grobe Dauer einer Äußerung in Millisekunden (für die Zeitüberwachung): etwa 14 Zeichen pro Sekunde bei Tempo 1. */
export function estimateMs(text: string, rate = 1): number {
  return Math.round((text.length / (14 * Math.max(0.3, rate))) * 1000);
}
