/**
 * Legt eine Demo-Datenbank mit realistischen Beispieldaten an (für Screenshots und zum Ausprobieren).
 *
 *   ORBIT_DEMO_DIR=/tmp/orbit-demo npm run seed:demo
 *   danach: ORBIT_DB=/tmp/orbit-demo/orbit.db ORBIT_DEMO_EVENTS=/tmp/orbit-demo/events.json \
 *           ORBIT_ILIAS_DIR=/tmp/orbit-demo/ilias ORBIT_PASSWORD=demo ORBIT_DISABLE_JOBS=1 npm start
 *
 * Die echte Datenbank wird nie angefasst: das Skript verlangt einen Ordner mit "demo" im Namen.
 */
import fs from "node:fs";
import path from "node:path";

const dir = path.resolve(process.env.ORBIT_DEMO_DIR ?? "demo");
if (!/demo/i.test(path.basename(dir))) {
  console.error(`Abbruch: ${dir} enthält nicht "demo" im Namen.`);
  process.exit(1);
}
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
process.env.ORBIT_DB = path.join(dir, "orbit.db");
process.env.ORBIT_DEMO_EVENTS = path.join(dir, "events.json");
process.env.ORBIT_ILIAS_DIR = path.join(dir, "ilias");
process.env.ORBIT_DISABLE_JOBS = "1";

const { Db } = await import("../src/db.js");
const { seedIfEmpty, listSubjects, addTopics } = await import("../src/services/subjects.js");
const { parseMensaHtml } = await import("../src/services/mensa.js");
const { createTask } = await import("../src/services/tasks.js");
const { scanIlias } = await import("../src/services/ilias.js");
const { applyPlan } = await import("../src/services/study.js");
const { buildBriefing, saveBriefing } = await import("../src/services/briefing.js");
const { addDays, startOfDay, ymd, atMinutes } = await import("../src/lib/time.js");

const now = new Date();
const today = startOfDay(now);
const db = new Db(process.env.ORBIT_DB!);
seedIfEmpty(db);
const subjects = listSubjects(db);

// Klausurzeiten auf dieselbe Uhrzeit in der Zeitzone der Demo legen (die Demo kann mit verschobener TZ laufen)
const berlin = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
for (const e of db.all<{ id: number; starts_at: string }>("SELECT id, starts_at FROM exams")) {
  const p = Object.fromEntries(berlin.formatToParts(new Date(e.starts_at)).map((x) => [x.type, x.value]));
  const local = new Date(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
  db.run("UPDATE exams SET starts_at = ? WHERE id = ?", local.toISOString(), e.id);
}
const S = Object.fromEntries(subjects.map((s) => [s.code, s.id])) as Record<string, number>;

// Pseudozufall mit festem Startwert, damit die Demo reproduzierbar ist
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const at = (d: Date, h: number, m = 0) => atMinutes(d, h * 60 + m);

// ---------- Kalender: Vorlesungsplan (Demo) ----------
const lectures: [number, number, number, number, string, string][] = [
  // [Wochentag 1=Mo, Start h, Start m, Dauer min, Titel, Ort]
  [1, 9, 45, 90, "Betriebssysteme Vorlesung", "Audimax"],
  [1, 14, 0, 90, "TGI Vorlesung", "Gerthsen-Hörsaal"],
  [2, 11, 30, 90, "Rechnerorganisation Vorlesung", "HSaF"],
  [2, 15, 45, 90, "Digitaltechnik Vorlesung", "Audimax"],
  [3, 9, 45, 90, "TGI Vorlesung", "Gerthsen-Hörsaal"],
  [3, 14, 0, 90, "Wahrscheinlichkeitstheorie Vorlesung", "Benz-Hörsaal"],
  [4, 9, 45, 90, "Betriebssysteme Übung", "HSaF"],
  [4, 14, 0, 90, "TGI Tutorium", "Info-Bau -101"],
  [4, 15, 45, 90, "PSE Team-Meeting", "Discord"],
  [5, 11, 30, 90, "Rechnerorganisation Übung", "Audimax"],
];
const events: unknown[] = [];
const lectureEnd = new Date(2027, 1, 13);
for (let d = addDays(today, -21); d < addDays(today, 120); d = addDays(d, 1)) {
  const wd = d.getDay();
  const holiday = d >= new Date(2026, 11, 21) && d < new Date(2027, 0, 7);
  if (!holiday && d < lectureEnd) {
    for (const [w, h, m, dur, title, loc] of lectures) {
      if (w !== wd) continue;
      const start = at(d, h, m);
      events.push({ id: `${ymd(d)}-${title}`, calendarId: "demo", calendarName: "Uni", title, start: start.toISOString(), end: new Date(start.getTime() + dur * 60000).toISOString(), allDay: false, location: loc });
    }
  }
  const sleep = at(d, 23);
  events.push({ id: `${ymd(d)}-schlaf`, calendarId: "demo", calendarName: "Privat", title: "Schlaf", start: sleep.toISOString(), end: at(addDays(d, 1), 6, 30).toISOString(), allDay: false });
}
// ein privater Termin morgen Abend und ein ganztägiger
events.push({ id: "kino", calendarId: "demo", calendarName: "Privat", title: "Kino", start: at(addDays(today, 1), 19, 30).toISOString(), end: at(addDays(today, 1), 22, 0).toISOString(), allDay: false, location: "Schauburg" });
events.push({ id: "weihnachtsmarkt", calendarId: "demo", calendarName: "Privat", title: "Weihnachtsmarkt", start: at(addDays(today, 2), 0).toISOString(), end: at(addDays(today, 3), 0).toISOString(), allDay: true });
fs.writeFileSync(process.env.ORBIT_DEMO_EVENTS!, JSON.stringify(events));

// ---------- Mensa (echter Ausschnitt, auf heute/morgen verschoben) ----------
const html = fs.readFileSync(new URL("../test/fixtures/mensa-adenauerring.html", import.meta.url), "utf8");
const days = parseMensaHtml(html);
const dates = [today, addDays(today, 1)].map((d) => (d.getDay() === 0 ? addDays(d, 1) : d.getDay() === 6 ? addDays(d, 2) : d));
db.setCache(
  "mensa:adenauerring",
  days.map((d, i) => ({ ...d, date: ymd(dates[Math.min(i, dates.length - 1)]) })),
);

// ---------- Wetter (Beispiel: kalt, nachmittags Regen) ----------
const hourly = [];
const daily = [];
for (let i = 0; i < 7; i++) {
  const d = addDays(today, i);
  const base = 4 + Math.round(rnd() * 4);
  for (let h = 0; h < 24; h++) {
    const temp = base + 4 * Math.sin(((h - 8) / 24) * Math.PI * 2) * (h > 6 && h < 20 ? 1 : 0.4);
    const rainy = i === 0 ? h >= 14 && h <= 19 : rnd() < 0.15;
    hourly.push({ time: `${ymd(d)}T${String(h).padStart(2, "0")}:00`, temp: Math.round(temp * 10) / 10, precipProb: rainy ? 60 + Math.round(rnd() * 30) : Math.round(rnd() * 20), precip: rainy ? 0.4 : 0, code: rainy ? 61 : h > 9 && h < 14 ? 2 : 3 });
  }
  const temps = hourly.slice(-24).map((x) => x.temp);
  daily.push({ date: ymd(d), max: Math.max(...temps), min: Math.min(...temps), precipSum: i === 0 ? 3.2 : 0.4, precipProbMax: Math.max(...hourly.slice(-24).map((x) => x.precipProb)), code: i === 0 ? 61 : 3, sunrise: `${ymd(d)}T08:09`, sunset: `${ymd(d)}T16:28` });
}
const curH = hourly.find((x) => x.time === `${ymd(today)}T${String(now.getHours()).padStart(2, "0")}:00`)!;
db.setCache("weather", { current: { time: curH.time, temp: curH.temp, code: 3, precip: 0, wind: 11, isDay: true }, hourly, daily });

// ---------- Themen ----------
const topicLists: Record<string, [string, number][]> = {
  WT: [["Wahrscheinlichkeitsräume, Laplace", 90], ["Bedingte Wahrscheinlichkeit und Bayes", 120], ["Zufallsvariablen und Verteilungen", 120], ["Erwartungswert und Varianz", 90], ["Diskrete Verteilungen", 90], ["Stetige Verteilungen", 120], ["Gesetz der großen Zahlen", 90], ["Zentraler Grenzwertsatz", 120], ["Markov-Ketten", 150]],
  TGI: [["Endliche Automaten", 120], ["Reguläre Ausdrücke", 90], ["Pumping-Lemma", 90], ["Kontextfreie Grammatiken", 120], ["Kellerautomaten", 120], ["CYK-Algorithmus", 60], ["Turingmaschinen", 150], ["Entscheidbarkeit und Halteproblem", 150], ["P und NP", 120], ["NP-Vollständigkeit und Reduktionen", 180], ["Approximationsalgorithmen", 120]],
  OS: [["Prozesse und Threads", 90], ["Scheduling", 120], ["Synchronisation, Semaphore", 150], ["Deadlocks", 90], ["Speicherverwaltung", 120], ["Paging und virtueller Speicher", 150], ["Dateisysteme", 120], ["I/O und Treiber", 90]],
  RO: [["Zahlendarstellung", 90], ["Boolesche Algebra", 90], ["Schaltnetze und KV-Diagramme", 150], ["Schaltwerke und Automaten", 150], ["MIPS-Befehlssatz", 180], ["Pipelining und Hazards", 180], ["Caches", 150], ["Speicherhierarchie", 90], ["CMOS-Technik", 120], ["Ein- und Ausgabe", 90]],
};
const doneCount: Record<string, number> = { WT: 4, TGI: 5, OS: 2, RO: 3 };
for (const [code, list] of Object.entries(topicLists)) {
  const created = addTopics(db, S[code], list.map(([title, minutes]) => ({ title, minutes })), "manual");
  created.slice(0, doneCount[code]).forEach((t, i) => db.run("UPDATE topics SET done_at = ? WHERE id = ?", addDays(today, -30 + i * 6).toISOString(), t.id));
}

// ---------- Zeiterfassung: 8 Wochen Verlauf ----------
const weights: [string, number][] = [["TGI", 0.3], ["RO", 0.22], ["OS", 0.18], ["WT", 0.14], ["PSE", 0.16]];
const pick = () => {
  let r = rnd();
  for (const [c, w] of weights) if ((r -= w) <= 0) return c;
  return "TGI";
};
const acts = (code: string) => (code === "PSE" ? ["Programmieren", "Programmieren", "Meeting"] : ["Lernen", "Übungsblatt", "Lernen", "Wiederholung", "Vorlesung"]);
const ins = (sid: number | null, act: string, s: Date, e: Date, source = "timer") =>
  db.run("INSERT INTO time_entries(subject_id, activity, start_at, end_at, source) VALUES(?, ?, ?, ?, ?)", sid, act, s.toISOString(), e.toISOString(), source);
for (let i = 56; i >= 1; i--) {
  const d = addDays(today, -i);
  const weekend = d.getDay() === 0 || d.getDay() === 6;
  const ramp = 0.6 + (56 - i) / 56; // gegen Semesterende mehr
  const n = weekend ? (rnd() < 0.5 ? 1 : 0) : Math.round(1 + rnd() * 2.4 * ramp);
  let t = at(d, weekend ? 11 : 9 + Math.floor(rnd() * 3), rnd() < 0.5 ? 0 : 30);
  for (let k = 0; k < n; k++) {
    const code = pick();
    const a = acts(code)[Math.floor(rnd() * acts(code).length)];
    const mins = 35 + Math.round(rnd() * 95 * ramp);
    const end = new Date(t.getTime() + mins * 60000);
    if (end > at(d, 22)) break;
    ins(S[code], a, t, end);
    t = new Date(end.getTime() + (60 + rnd() * 180) * 60000);
  }
}
// heute schon gelernt (nur, was zur aktuellen Uhrzeit schon vorbei ist)
if (at(today, 9, 32) < now) ins(S.TGI, "Übungsblatt", at(today, 8, 5), at(today, 9, 32));
if (at(today, 8, 0) < now) ins(null, "Sonstiges", at(today, 7, 40), at(today, 8, 0), "manual");

// ---------- vergangene Lernblöcke (für Plan und Ist) ----------
const pastBlocks: [number, string, number, number, string][] = [
  [-6, "TGI", 10, 90, "done"],
  [-6, "RO", 16, 90, "partial"],
  [-5, "WT", 11, 90, "done"],
  [-4, "OS", 13, 90, "missed"],
  [-4, "TGI", 16, 90, "done"],
  [-3, "RO", 10, 90, "done"],
  [-2, "WT", 16, 90, "done"],
  [-1, "OS", 12, 90, "partial"],
  [-1, "TGI", 17, 90, "done"],
];
for (const [off, code, h, dur, status] of pastBlocks) {
  const s = at(addDays(today, off), h);
  db.run(
    "INSERT INTO study_blocks(subject_id, topic_id, kind, title, start_at, end_at, status, created_at) VALUES(?, NULL, 'learn', ?, ?, ?, ?, ?)",
    S[code],
    `${code}: Lernblock`,
    s.toISOString(),
    new Date(s.getTime() + dur * 60000).toISOString(),
    status,
    addDays(today, -7).toISOString(),
  );
}

// ---------- Aufgaben ----------
const fri = addDays(today, (5 - today.getDay() + 7) % 7 || 7);
createTask(db, { title: "TGI Übungsblatt 8 abgeben", subject_id: S.TGI, due_at: at(fri, 12).toISOString(), all_day: false, priority: 1 });
createTask(db, { title: "OS Blatt 6: Aufgabe 3 nachrechnen", subject_id: S.OS, due_at: today.toISOString(), all_day: true });
createTask(db, { title: "Bibliotheksbuch zurückgeben", due_at: addDays(today, -1).toISOString(), all_day: true });
createTask(db, { title: "PSE Sprint-Review vorbereiten", subject_id: S.PSE, due_at: at(addDays(today, 1), 10).toISOString(), all_day: false });
createTask(db, { title: "WT Altklausur 2024 rechnen", subject_id: S.WT, due_at: addDays(today, 5).toISOString(), all_day: true });
createTask(db, { title: "PSE Team-Meeting", subject_id: S.PSE, due_at: at(addDays(today, (8 - today.getDay()) % 7 || 7), 14).toISOString(), all_day: false, recurrence: "weekly" });
createTask(db, { title: "Rückmeldung Sommersemester bezahlen", due_at: addDays(today, 20).toISOString(), all_day: true, priority: 2 });
createTask(db, { title: "Lerngruppe für RO finden" });

// ---------- ILIAS-Ordner wie von PFERD ----------
const iliasFiles = [
  "Theoretische Grundlagen der Informatik/Vorlesung/TGI-Folien-01-Endliche-Automaten.pdf",
  "Theoretische Grundlagen der Informatik/Vorlesung/TGI-Folien-07-Turingmaschinen.pdf",
  "Theoretische Grundlagen der Informatik/Übung/Blatt08.pdf",
  "Betriebssysteme/Vorlesung/OS-VL-09-Paging.pdf",
  "Betriebssysteme/Übung/Uebung06-Loesung.pdf",
  "Rechnerorganisation/Folien/Kapitel-5-Pipelining.pdf",
  "Rechnerorganisation/Folien/Kapitel-6-Caches.pdf",
  "Wahrscheinlichkeitstheorie/Skript/WT-Skript-2026.pdf",
  "Praxis der Softwareentwicklung/Pflichtenheft-Vorlage.docx",
  // Altklausuren (erscheinen auf der Fachseite unter „Im ILIAS-Ordner“)
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_WS21-22.pdf",
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_SS22.pdf",
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_WS22-23.pdf",
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_WS22-23_Loesung.pdf",
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_SS23.pdf",
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_SS23_Loesung.pdf",
  "Wahrscheinlichkeitstheorie/Klausuren/Klausur_WS23-24.pdf",
  "Theoretische Grundlagen der Informatik/Altklausuren/TGI_Klausur_WS22-23.pdf",
  "Theoretische Grundlagen der Informatik/Altklausuren/TGI_Klausur_WS22-23_Loesung.pdf",
  "Theoretische Grundlagen der Informatik/Altklausuren/TGI_Klausur_WS23-24.pdf",
];
for (const f of iliasFiles) {
  const p = path.join(process.env.ORBIT_ILIAS_DIR!, f);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, "%PDF-1.4\n% Orbit Demo\n" + "x".repeat(Math.round(20000 + rnd() * 900000)));
}
scanIlias(db);
for (const f of ["Kapitel-6-Caches.pdf", "OS-VL-09-Paging.pdf", "Blatt08.pdf"]) db.run("UPDATE ilias_files SET read_at = NULL, first_seen = ? WHERE name = ?", now.toISOString(), f);

// ---------- Ziele, Plan, Briefings ----------
// Notion: nur wenn eine (Attrappen-)API angegeben ist, z. B. scripts/mock-notion.ts
if (process.env.NOTION_TOKEN && process.env.NOTION_API_URL) {
  const n = await import("../src/services/notion.js");
  const sources = await n.listSources();
  const notesSrc = sources.find((s) => s.title === "Notes");
  const tasksSrc = sources.find((s) => s.title === "Aufgaben");
  if (notesSrc) db.setSetting("notion.notes", n.suggestNotesMapping(notesSrc, listSubjects(db)));
  if (tasksSrc) {
    const m = n.suggestTasksMapping(tasksSrc, listSubjects(db));
    if (m) db.setSetting("notion.tasks", m);
  }
  db.setSetting("notion.bot", await n.botInfo());
  const r = await n.syncNotion(db);
  console.log(`Notion: ${r.notes} Notizen, ${r.tasks?.imported ?? 0} Aufgaben${r.error ? `, Fehler: ${r.error}` : ""}`);
}

// ---------- Karteikarten mit drei Wochen Wiederholungsverlauf ----------
{
  const { addCards, queue, review } = await import("../src/services/cards.js");
  const decks: Record<string, [string, string][]> = {
    OS: [
      ["Was ist ein Prozess?", "Ein Programm in Ausführung mit eigenem Adressraum und Zustand (Register, Stack, offene Dateien)."],
      ["Unterschied Prozess und Thread?", "Threads teilen sich den Adressraum ihres Prozesses, haben aber eigenen Stack und eigene Register."],
      ["Was ist ein Kontextwechsel?", "Zustand des laufenden Threads sichern und den des nächsten laden."],
      ["Round Robin", "Jeder bereite Prozess bekommt reihum eine feste Zeitscheibe."],
      ["Was ist ein Deadlock?", "Zyklisches Warten: Jeder Prozess hält ein Betriebsmittel und wartet auf eines, das ein anderer hält."],
      ["Coffman-Bedingungen", "• Wechselseitiger Ausschluss\n• Hold and Wait\n• Keine Verdrängung\n• Zyklisches Warten"],
      ["Was ist ein TLB?", "Cache für Adressübersetzungen (virtuelle Seite → Kachel)."],
      ["Was passiert bei einem Seitenfehler?", "Trap ins Betriebssystem, Seite vom Hintergrundspeicher laden, Seitentabelle anpassen, Befehl wiederholen."],
      ["Interne Fragmentierung", "Verschnitt innerhalb eines zugeteilten Blocks, z. B. die halb leere letzte Seite."],
      ["Externe Fragmentierung", "Freier Speicher zerfällt in viele kleine Lücken zwischen belegten Bereichen."],
      ["Semaphor", "Zähler mit den atomaren Operationen P (down) und V (up) zur Synchronisation."],
      ["Was ist ein kritischer Abschnitt?", "Code, der auf gemeinsame Daten zugreift. Darin darf höchstens ein Thread gleichzeitig sein."],
      ["Belady-Anomalie", "Bei FIFO kann mehr Hauptspeicher zu mehr Seitenfehlern führen."],
      ["LRU", "Verdrängt die Seite, die am längsten nicht benutzt wurde."],
      ["Was ist ein Systemaufruf?", "Kontrollierter Übergang vom User- in den Kernel-Modus, um einen Dienst des Betriebssystems zu nutzen."],
      ["Inode", "Metadaten einer Datei (Rechte, Größe, Blockadressen), aber ohne den Namen."],
      ["Hard Link oder Symlink?", "Hard Link: weiterer Name für denselben Inode.\nSymlink: eigene Datei, die einen Pfad enthält."],
      ["Busy Waiting", "Aktives Warten in einer Schleife, das CPU-Zeit verbraucht."],
    ],
    TGI: [
      ["DFA", "Endlicher Automat mit genau einem Folgezustand pro Zustand und Zeichen."],
      ["Pumping-Lemma für reguläre Sprachen", "Jedes Wort z ∈ L mit |z| ≥ n lässt sich zerlegen in z = uvw mit |uv| ≤ n, |v| ≥ 1 und uvⁱw ∈ L für alle i ≥ 0."],
      ["Chomsky-Normalform", "Alle Regeln haben die Form A → BC oder A → a."],
      ["CYK-Algorithmus", "Entscheidet das Wortproblem für kontextfreie Grammatiken in Chomsky-Normalform in O(n³)."],
      ["Halteproblem", "Unentscheidbar: Kein Algorithmus entscheidet für jedes Programm und jede Eingabe, ob es hält."],
      ["Satz von Rice", "Jede nicht-triviale Eigenschaft der berechneten Funktion ist unentscheidbar."],
      ["Was heißt NP-vollständig?", "Liegt in NP, und jedes Problem aus NP lässt sich polynomiell darauf reduzieren."],
      ["Satz von Cook", "SAT ist NP-vollständig."],
      ["Myhill-Nerode", "L ist genau dann regulär, wenn die Nerode-Relation endlichen Index hat."],
      ["Kellerautomat", "Endlicher Automat mit Stack. Erkennt genau die kontextfreien Sprachen."],
      ["Polynomielle Reduktion A ≤p B", "In Polynomialzeit berechenbares f mit x ∈ A ⇔ f(x) ∈ B."],
      ["Entscheidbar oder semi-entscheidbar?", "Entscheidbar: Die TM hält immer.\nSemi-entscheidbar: Die TM hält genau auf den Wörtern der Sprache."],
    ],
    WT: [
      ["Laplace-Wahrscheinlichkeit", "P(A) = |A| / |Ω| bei gleich wahrscheinlichen Ergebnissen."],
      ["Bedingte Wahrscheinlichkeit", "P(A | B) = P(A ∩ B) / P(B) für P(B) > 0"],
      ["Satz von Bayes", "P(A | B) = P(B | A) · P(A) / P(B)"],
      ["Unabhängigkeit von A und B", "P(A ∩ B) = P(A) · P(B)"],
      ["Erwartungswert der Binomialverteilung", "E[X] = n · p"],
      ["Varianz (Verschiebungssatz)", "Var(X) = E[X²] − E[X]²"],
      ["Markov-Ungleichung", "P(X ≥ a) ≤ E[X] / a für X ≥ 0 und a > 0"],
      ["Tschebyscheff-Ungleichung", "P(|X − E[X]| ≥ a) ≤ Var(X) / a²"],
    ],
    RO: [
      ["Daten-Hazard", "Ein Befehl braucht ein Ergebnis, das ein vorheriger Befehl in der Pipeline noch nicht geschrieben hat."],
      ["Forwarding", "Das Ergebnis wird direkt aus einer späteren Pipelinestufe an die ALU weitergereicht."],
      ["Zeitliche und räumliche Lokalität", "Zeitlich: Benutztes wird bald wieder benutzt.\nRäumlich: Benachbartes wird bald benutzt."],
      ["Direkt abgebildeter Cache", "Jeder Speicherblock passt in genau eine Cachezeile."],
      ["Write-back oder Write-through?", "Write-through schreibt sofort in den Speicher, Write-back erst beim Verdrängen (Dirty-Bit)."],
      ["IEEE 754, einfache Genauigkeit", "1 Bit Vorzeichen, 8 Bit Exponent (Bias 127), 23 Bit Mantisse"],
      ["−5 im Zweierkomplement (8 Bit)", "1111 1011"],
      ["Amdahlsches Gesetz", "Speedup = 1 / ((1 − p) + p / s)"],
    ],
  };
  const startDay: Record<string, number> = { OS: -18, TGI: -14, RO: -9, WT: -3 };
  for (const [code, cards] of Object.entries(decks)) {
    addCards(db, S[code], cards.map(([front, back]) => ({ front, back })), code === "OS" ? "notion" : "manual", at(addDays(today, startDay[code]), 9));
  }
  db.setSetting("cards.newPerDay", 4);
  for (let d = -18; d < 0; d++) {
    if (rnd() < 0.25) continue; // nicht jeden Tag gelernt
    const t = at(addDays(today, d), 19, 30);
    let k = 0;
    for (const card of queue(db, {}, t)) {
      const x = rnd();
      review(db, card.id, x < 0.12 ? 1 : x < 0.27 ? 2 : x < 0.85 ? 3 : 4, new Date(t.getTime() + k++ * 40_000));
    }
  }
  db.setSetting("cards.newPerDay", 10);
  // heute frisch angelegt, noch nie gesehen
  const fresh: [string, [string, string][]][] = [
    [
      "WT",
      [
        ["Erwartungswert ist linear", "E[aX + bY] = a · E[X] + b · E[Y], auch ohne Unabhängigkeit."],
        ["Geometrische Verteilung", "P(X = k) = (1 − p)^(k−1) · p, E[X] = 1 / p"],
        ["Poisson-Verteilung", "P(X = k) = e^(−λ) · λ^k / k!, E[X] = Var(X) = λ"],
        ["Kovarianz", "Cov(X, Y) = E[XY] − E[X] · E[Y]"],
        ["Schwaches Gesetz der großen Zahlen", "Das Stichprobenmittel konvergiert in Wahrscheinlichkeit gegen E[X]."],
        ["Zentraler Grenzwertsatz", "Die standardisierte Summe vieler unabhängiger, gleich verteilter Zufallsvariablen ist annähernd standardnormalverteilt."],
      ],
    ],
    [
      "PSE",
      [
        ["Pflichtenheft", "Beschreibt, was das Produkt leisten soll: Ziele, Funktionen, Qualitätsanforderungen, aus Sicht des Auftragnehmers."],
        ["Beobachter-Muster", "Subjekt benachrichtigt registrierte Beobachter bei Zustandsänderungen."],
        ["Model-View-Controller", "Trennt Daten (Model), Darstellung (View) und Steuerung (Controller)."],
      ],
    ],
  ];
  for (const [code, cards] of fresh) addCards(db, S[code], cards.map(([front, back]) => ({ front, back })), "manual", at(today, 8));
}

// ---------- Altklausuren mit Verlauf ----------
{
  const { addPractice } = await import("../src/services/practice.js");
  const list: [string, string, number, number | null, number, number | null, string | null][] = [
    // Fach, Titel, vor Tagen, Punkte, Max, Minuten, Notiz
    ["WT", "Klausur WS21-22", 16, 31, 60, 120, "Bedingte Wahrscheinlichkeit wiederholen"],
    ["WT", "Klausur SS22", 10, 38.5, 60, 110, null],
    ["WT", "Klausur WS22-23", 4, 45, 60, 100, "Erwartungswert sitzt jetzt"],
    ["TGI", "TGI Klausur WS22-23", 6, 52, 90, 120, "Automaten zu langsam"],
    ["TGI", "Probeklausur", 2, null, 90, 60, "nur Teil 1 gerechnet"],
  ];
  for (const [code, title, ago, points, max, minutes, notes] of list) {
    addPractice(db, { subject_id: S[code], title, done_at: at(addDays(today, -ago), 15).toISOString(), points, max_points: max, minutes, notes }, at(addDays(today, -ago), 17));
  }
}

db.setSetting("time.weeklyGoals", { TGI: 480, RO: 360, OS: 300, WT: 240, PSE: 300 });
const r = await applyPlan(db, now);
saveBriefing(db, await buildBriefing(db, "evening", at(addDays(today, -1), 21)));
saveBriefing(db, await buildBriefing(db, "morning", at(today, 7)));

console.log(`Demo angelegt in ${dir}: ${r.created} Lernblöcke geplant, ${events.length} Termine, ${iliasFiles.length} ILIAS-Dateien.`);
db.close();
