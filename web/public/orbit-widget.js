// Orbit-Widget für Scriptable (iPhone und iPad)
// Zeigt den nächsten Termin oder Lernblock, den Klausur-Countdown und offene Aufgaben.
// Passt auf den Homescreen (klein, mittel, groß) und auf den Sperrbildschirm.
//
// Einrichtung: In Orbit unter Mehr > Siri und Kurzbefehle > Widget auf „Skript kopieren“ tippen,
// in Scriptable ein neues Skript anlegen, einfügen, fertig. Adresse und Zugang sind dann schon eingetragen.

const ORBIT_URL = "__ORBIT_URL__";
const ORBIT_TOKEN = "__ORBIT_TOKEN__";

const BG = new Color("#000000");
const FG = new Color("#ffffff");
const DIM = new Color("#9a9aa0");
const LINE = new Color("#2c2c2e");
const CACHE = FileManager.local().joinPath(FileManager.local().documentsDirectory(), "orbit-widget.json");

function pad(n) {
  return String(n).padStart(2, "0");
}
function hm(iso) {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function dur(min) {
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return h ? `${h}:${pad(m)} h` : `${m} min`;
}
function days(n) {
  if (n <= 0) return "heute";
  if (n === 1) return "morgen";
  return `in ${n} Tagen`;
}
const WD = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
function sameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}
/** Termine und Blöcke ab jetzt: auch mit älteren Daten (offline, iOS lädt selten neu) nichts Vergangenes zeigen */
function itemsNow(d, now) {
  const all = [d.current, ...(d.upcoming || [])].filter(Boolean).filter((i) => new Date(i.end) > now);
  if (all.length) return { items: all, tomorrow: false };
  const t = (d.tomorrow || []).filter((i) => new Date(i.end) > now);
  return { items: t, tomorrow: t.length > 0 };
}
/** Wann sich das Bild ändert: nächster Beginn oder nächstes Ende, höchstens 15 Minuten */
function nextRefresh(d, now) {
  let at = now.getTime() + 15 * 60 * 1000;
  const { items } = itemsNow(d, now);
  for (const i of items)
    for (const x of [i.start, i.end]) {
      const t = new Date(x).getTime() + 30 * 1000;
      if (t > now.getTime() && t < at) at = t;
    }
  return new Date(at);
}

async function load() {
  const fm = FileManager.local();
  try {
    if (ORBIT_URL.startsWith("__")) throw new Error("Adresse fehlt");
    const r = new Request(`${ORBIT_URL}/api/widget`);
    r.headers = { Authorization: `Bearer ${ORBIT_TOKEN}` };
    r.timeoutInterval = 15;
    const data = await r.loadJSON();
    if (r.response.statusCode !== 200) throw new Error(data && data.error ? data.error : `Fehler ${r.response.statusCode}`);
    fm.writeString(CACHE, JSON.stringify(data));
    return { data, stale: false };
  } catch (e) {
    if (fm.fileExists(CACHE)) return { data: JSON.parse(fm.readString(CACHE)), stale: true, error: String(e.message || e) };
    return { data: null, stale: true, error: String(e.message || e) };
  }
}

function text(stack, s, size, opts = {}) {
  const t = stack.addText(s);
  t.font = opts.bold ? Font.boldSystemFont(size) : opts.medium ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = opts.color || FG;
  t.lineLimit = opts.lines || 1;
  if (opts.min) t.minimumScaleFactor = opts.min;
  return t;
}

function itemLabel(it, now, tomorrow) {
  if (!it) return null;
  const running = new Date(it.start) <= now;
  const when = running ? `bis ${hm(it.end)}` : tomorrow ? `morgen ${hm(it.start)}` : hm(it.start);
  return { when, title: it.title, where: it.location, running, color: it.color };
}

function header(w, d) {
  const h = w.addStack();
  h.centerAlignContent();
  text(h, "ORBIT", 11, { bold: true, color: DIM });
  h.addSpacer();
  if (d && d.weather) text(h, `${d.weather.temp}°`, 11, { medium: true, color: DIM });
}

function small(w, d, now) {
  header(w, d);
  w.addSpacer(6);
  const { items, tomorrow } = itemsNow(d, now);
  const cur = itemLabel(items[0], now, tomorrow);
  if (d.timer) {
    text(w, "TIMER LÄUFT", 10, { bold: true, color: DIM });
    text(w, `${d.timer.code || "Ohne Fach"} · ${d.timer.activity}`, 15, { bold: true, lines: 2, min: 0.8 });
    text(w, `seit ${hm(d.timer.since)}`, 12, { color: DIM });
  } else if (cur) {
    text(w, cur.running ? "JETZT" : tomorrow ? "MORGEN" : "ALS NÄCHSTES", 10, { bold: true, color: DIM });
    text(w, cur.title, 15, { bold: true, lines: 3, min: 0.75 });
    text(w, (tomorrow ? hm(items[0].start) : cur.when) + (cur.where ? ` · ${cur.where}` : ""), 12, { color: DIM });
  } else {
    text(w, d.old ? "Keine aktuellen Daten" : "Heute nichts mehr", 15, { bold: true, lines: 2 });
  }
  w.addSpacer();
  if (d.exam) text(w, `${d.exam.code} ${days(d.exam.daysLeft)}`, 12, { medium: true });
  const open = d.tasks.overdue + d.tasks.today;
  if (open) text(w, `${open} ${open === 1 ? "Aufgabe" : "Aufgaben"} heute`, 11, { color: d.tasks.overdue ? new Color("#ff6b6b") : DIM });
}

function list(stack, d, now, max) {
  const all = itemsNow(d, now);
  const items = all.items.slice(0, max);
  if (!items.length) {
    text(stack, d.old ? "Keine aktuellen Termine, Orbit ist nicht erreichbar." : "Heute und morgen steht nichts an.", 13, { color: DIM, lines: 2 });
    return;
  }
  if (all.tomorrow) {
    text(stack, "HEUTE NICHTS MEHR · MORGEN", 10, { bold: true, color: DIM });
    stack.addSpacer(4);
    items.splice(max - 1);
  }
  for (const it of items) {
    const l = itemLabel(it, now);
    const row = stack.addStack();
    row.centerAlignContent();
    const bar = row.addStack();
    bar.size = new Size(3, 26);
    bar.cornerRadius = 1.5;
    bar.backgroundColor = l.color ? new Color(l.color) : LINE;
    row.addSpacer(7);
    const col = row.addStack();
    col.layoutVertically();
    text(col, l.title, 13, { medium: true });
    text(col, l.when + (l.where ? ` · ${l.where}` : ""), 11, { color: DIM });
    stack.addSpacer(5);
  }
}

function side(stack, d) {
  if (d.exam) {
    const n = Math.max(0, d.exam.daysLeft);
    if (n === 0) {
      text(stack, "Heute", 24, { bold: true, min: 0.8 });
      text(stack, `${d.exam.code}-Klausur ${d.exam.startsAt ? hm(d.exam.startsAt) : ""}`.trim(), 11, { color: DIM, lines: 2 });
    } else {
      text(stack, String(n), 30, { bold: true });
      text(stack, `${n === 1 ? "Tag" : "Tage"} bis ${d.exam.code}`, 11, { color: DIM });
    }
    stack.addSpacer(8);
  }
  if (d.old) return;
  const open = d.tasks.overdue + d.tasks.today;
  text(stack, `${open} ${open === 1 ? "Aufgabe" : "Aufgaben"}`, 12, { medium: true, color: d.tasks.overdue ? new Color("#ff6b6b") : FG });
  const cards = d.cards ? d.cards.due + d.cards.fresh : 0;
  if (cards) text(stack, `${cards} ${cards === 1 ? "Karte" : "Karten"} offen`, 11, { color: DIM });
  text(stack, `Lernzeit ${dur(d.timeTodayMinutes)}`, 11, { color: DIM });
  if (d.timer) text(stack, `Timer: ${d.timer.code || "–"}`, 11, { color: DIM });
}

function medium(w, d, now, max = 3) {
  header(w, d);
  w.addSpacer(8);
  const body = w.addStack();
  const left = body.addStack();
  left.layoutVertically();
  list(left, d, now, max);
  body.addSpacer();
  const right = body.addStack();
  right.layoutVertically();
  right.size = new Size(92, 0);
  side(right, d);
}

function large(w, d, now) {
  medium(w, d, now, 5);
  w.addSpacer(10);
  if (d.tasks.top.length) {
    text(w, "AUFGABEN", 10, { bold: true, color: DIM });
    for (const t of d.tasks.top) text(w, `○ ${t}`, 12);
    w.addSpacer(8);
  }
  if (d.mensa) {
    text(w, "MENSA", 10, { bold: true, color: DIM });
    text(w, `${d.mensa.title} (${d.mensa.line})`, 12, { lines: 2 });
  }
  if (d.exams.length > 1) {
    w.addSpacer(8);
    text(w, d.exams.map((e) => `${e.code} ${e.daysLeft} T`).join(" · "), 11, { color: DIM });
  }
}

function lockscreen(w, d, family, now) {
  const exam = d.exam ? `${d.exam.code} ${days(d.exam.daysLeft)}` : "";
  if (family === "accessoryInline") {
    text(w, exam || "Orbit", 12);
  } else if (family === "accessoryCircular") {
    w.addSpacer();
    const n = d.exam ? Math.max(0, d.exam.daysLeft) : null;
    const t1 = text(w, n === null ? "–" : n === 0 ? "heute" : String(n), n === 0 ? 13 : 20, { bold: true });
    t1.centerAlignText();
    const t2 = text(w, d.exam ? d.exam.code : "", 10);
    t2.centerAlignText();
    w.addSpacer();
  } else {
    const { items, tomorrow } = itemsNow(d, now);
    const cur = itemLabel(items[0], now, tomorrow);
    text(w, cur ? `${cur.when} ${cur.title}` : d.old ? "Orbit nicht erreichbar" : "Keine Termine mehr", 13, { bold: true });
    const open = d.tasks.overdue + d.tasks.today;
    text(w, [exam, open ? `${open} Aufg.` : ""].filter(Boolean).join(" · ") || " ", 12);
  }
}

/** Stand von einem früheren Tag (lange offline): Countdown nachrechnen, Tageswerte nicht als heutige ausgeben */
function age(d, now) {
  const at = new Date(d.generatedAt);
  const a = new Date(at.getFullYear(), at.getMonth(), at.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const shift = Math.round((b - a) / 86400000);
  if (shift <= 0) return d;
  const exams = d.exams.map((e) => ({ ...e, daysLeft: e.daysLeft - shift })).filter((e) => e.daysLeft >= 0);
  const exam = d.exam && d.exam.daysLeft - shift >= 0 ? { ...d.exam, daysLeft: d.exam.daysLeft - shift } : exams[0] || null;
  return { ...d, exam, exams, old: true, tasks: { overdue: 0, today: 0, top: [] }, timeTodayMinutes: 0, cards: null, mensa: null, timer: null, weather: null };
}

const now = new Date();
const family = config.widgetFamily || "medium";
const loaded = await load();
const { stale, error } = loaded;
const data = loaded.data ? age(loaded.data, now) : null;
const w = new ListWidget();
if (!family.startsWith("accessory")) {
  w.backgroundColor = BG;
  w.setPadding(14, 14, 14, 14);
}
if (!data) {
  text(w, "Orbit", 14, { bold: true });
  text(w, error || "Keine Daten", 11, { color: DIM, lines: 4 });
} else {
  w.url = data.url;
  if (family.startsWith("accessory")) lockscreen(w, data, family, now);
  else if (family === "small") small(w, data, now);
  else if (family === "large") large(w, data, now);
  else medium(w, data, now);
  if (stale && !family.startsWith("accessory")) {
    const at = new Date(data.generatedAt);
    w.addSpacer(2);
    text(w, `Offline, Stand ${sameDay(at, now) ? "" : WD[at.getDay()] + " "}${hm(data.generatedAt)}`, 9, { color: DIM });
  }
}
w.refreshAfterDate = data ? nextRefresh(data, now) : new Date(Date.now() + 15 * 60 * 1000);

if (config.runsInWidget) Script.setWidget(w);
else if (family === "small") await w.presentSmall();
else if (family === "large") await w.presentLarge();
else await w.presentMedium();
Script.complete();
