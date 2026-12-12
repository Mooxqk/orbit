// Vorlagen pro Fach: typische Themenliste mit Aufwand und ein Karteikarten-Startpaket.
// Grundlage: Max' Notion-Notizen (WT Kap. 1-3, OS Kap. 1-5, TGI bis Nerode) und der übliche Aufbau
// der jeweiligen KIT-Vorlesung. Alles ist nur ein Vorschlag, den man vor dem Übernehmen bearbeiten kann.

import type { Db } from "../db.js";
import { getSubject, listSubjects, listTopics } from "./subjects.js";

export interface SubjectTemplate {
  /** Fachkürzel, auf die die Vorlage passt */
  codes: string[];
  note: string;
  /** Titel und Aufwand in Minuten */
  topics: [string, number][];
  /** Frage und Antwort, je eine Zeile */
  cards: [string, string][];
}

export const TEMPLATES: SubjectTemplate[] = [
  {
    codes: ["TGI"],
    note: "Aufbau wie in TGI am KIT üblich: Automaten, Berechenbarkeit, Komplexität, Grammatiken, Informationstheorie. Reihenfolge und Umfang bitte mit deinen Folien abgleichen.",
    topics: [
      ["Endliche Automaten und reguläre Sprachen", 120],
      ["Reguläre Grammatiken und reguläre Ausdrücke", 90],
      ["Äquivalenzklassenautomat und Satz von Myhill-Nerode", 120],
      ["Pumping-Lemma für reguläre Sprachen", 90],
      ["Turingmaschinen und ihre Varianten", 120],
      ["Entscheidbarkeit, Halteproblem, Diagonalsprache", 150],
      ["Satz von Rice und Post'sches Korrespondenzproblem", 120],
      ["Komplexitätsklassen P und NP", 120],
      ["Polynomialzeitreduktion und Satz von Cook", 150],
      ["NP-vollständige Probleme (SAT, Clique, Vertex Cover, Hamiltonkreis, TSP, Subset Sum)", 180],
      ["Pseudopolynomiale Algorithmen und Approximation", 90],
      ["Grammatiken und Chomsky-Hierarchie", 90],
      ["Kontextfreie Sprachen: Chomsky-Normalform und CYK", 120],
      ["Pumping-Lemma für kontextfreie Sprachen, Abschlusseigenschaften", 90],
      ["Kellerautomaten", 120],
      ["Informationstheorie: Entropie und Huffman-Kodierung", 120],
      ["Kanalkodierung: Hamming-Abstand und Fehlerkorrektur", 90],
    ],
    cards: [
      ["Was ist ein deterministischer endlicher Automat (DEA)?", "Ein 5-Tupel (Q, Σ, δ, s, F): endliche Zustandsmenge Q, Alphabet Σ, Übergangsfunktion δ: Q × Σ → Q, Startzustand s ∈ Q, Endzustände F ⊆ Q."],
      ["Wie macht man aus einem NEA einen DEA?", "Potenzmengenkonstruktion: Die Zustände des DEA sind Mengen von NEA-Zuständen, im schlimmsten Fall 2^|Q| viele."],
      ["Satz von Myhill-Nerode", "L ist genau dann regulär, wenn die Nerode-Relation R_L endlichen Index hat. Der Index ist die Zustandszahl des minimalen DEA für L."],
      ["Pumping-Lemma für reguläre Sprachen", "Ist L regulär, gibt es ein n, sodass sich jedes w ∈ L mit |w| ≥ n als w = xyz mit |xy| ≤ n und |y| ≥ 1 schreiben lässt und xyⁱz ∈ L für alle i ≥ 0 gilt."],
      ["Wofür benutzt man das Pumping-Lemma?", "Um zu zeigen, dass eine Sprache nicht regulär (bzw. nicht kontextfrei) ist, per Widerspruch. Es ist nur eine notwendige Bedingung."],
      ["Chomsky-Hierarchie", "Typ 0: rekursiv aufzählbar (Turingmaschine). Typ 1: kontextsensitiv (linear beschränkter Automat). Typ 2: kontextfrei (Kellerautomat). Typ 3: regulär (endlicher Automat)."],
      ["Was ist die Chomsky-Normalform?", "Alle Regeln haben die Form A → BC oder A → a, dazu höchstens S → ε, wenn S auf keiner rechten Seite vorkommt."],
      ["Was leistet der CYK-Algorithmus?", "Er entscheidet für eine Grammatik in Chomsky-Normalform per dynamischer Programmierung in O(n³), ob ein Wort der Länge n zur Sprache gehört."],
      ["Abschlusseigenschaften kontextfreier Sprachen", "Abgeschlossen unter Vereinigung, Konkatenation und Kleene-Stern, nicht unter Schnitt und Komplement."],
      ["Entscheidbar und semi-entscheidbar", "Entscheidbar: Eine TM hält auf jeder Eingabe und akzeptiert genau L. Semi-entscheidbar: Eine TM akzeptiert genau L, darf sonst aber endlos laufen. L ist entscheidbar genau dann, wenn L und ihr Komplement semi-entscheidbar sind."],
      ["Ist das Halteproblem entscheidbar?", "Nein. Es ist semi-entscheidbar (simulieren und bei Halt akzeptieren), sein Komplement ist nicht semi-entscheidbar."],
      ["Satz von Rice", "Jede nicht-triviale Eigenschaft der von Turingmaschinen berechneten Funktionen (bzw. akzeptierten Sprachen) ist unentscheidbar."],
      ["Definition der Klasse NP", "Probleme, die eine nichtdeterministische TM in Polynomialzeit entscheidet. Gleichwertig: Zu jeder Ja-Instanz gibt es ein polynomial langes Zertifikat, das sich in Polynomialzeit prüfen lässt."],
      ["Wann ist ein Problem NP-vollständig?", "Wenn es in NP liegt und sich jedes Problem aus NP in Polynomialzeit darauf reduzieren lässt (es ist NP-schwer)."],
      ["Satz von Cook", "SAT ist NP-vollständig."],
      ["Wie zeigt man, dass ein Problem Π NP-vollständig ist?", "Π ∈ NP zeigen und ein bekanntes NP-vollständiges Problem Π' in Polynomialzeit auf Π reduzieren: Π' ≤p Π."],
      ["Entropie einer Quelle", "H = −Σ pᵢ · log₂ pᵢ Bit pro Zeichen. Untere Schranke für die mittlere Codewortlänge eines präfixfreien Codes."],
      ["Wie funktioniert die Huffman-Kodierung?", "Immer die beiden Zeichen bzw. Teilbäume mit der kleinsten Wahrscheinlichkeit zusammenfassen, bis ein Baum entsteht. Ergibt einen optimalen präfixfreien Code."],
      ["Hamming-Abstand und Fehlerkorrektur", "Ein Code mit Minimalabstand d erkennt bis zu d − 1 Fehler und korrigiert bis zu ⌊(d − 1)/2⌋ Fehler."],
    ],
  },
  {
    codes: ["WT"],
    note: "Kapitel 1 bis 3 wie in deinen Notion-Zusammenfassungen, danach der übliche Stoff: Wahrscheinlichkeitsrechnung und beschreibende Statistik mit kurzem Ausblick auf schließende Statistik. Altklausuren gibt es laut Institut für Stochastik im ILIAS-Klausurarchiv.",
    topics: [
      ["Vom Verständnis zur Formelsprache", 60],
      ["Merkmalräume und Ereignisse", 60],
      ["Wahrscheinlichkeitsräume und Axiome von Kolmogorov", 90],
      ["Laplace-Modelle und Kombinatorik (Urnenmodelle)", 120],
      ["Bedingte Wahrscheinlichkeit, totale Wahrscheinlichkeit, Bayes", 120],
      ["Stochastische Unabhängigkeit", 90],
      ["Zufallsvariablen und Verteilungen", 120],
      ["Erwartungswert, Varianz und Kovarianz", 120],
      ["Diskrete Verteilungen: Binomial, hypergeometrisch, geometrisch, Poisson", 120],
      ["Stetige Verteilungen: Dichten, Gleich-, Exponential-, Normalverteilung", 120],
      ["Gesetz großer Zahlen und Zentraler Grenzwertsatz", 120],
      ["Beschreibende Statistik: Lage- und Streuungsmaße, Diagramme", 90],
      ["Schließende Statistik: Schätzer, Konfidenzintervalle, Tests", 120],
    ],
    cards: [
      ["Axiome von Kolmogorov", "P(A) ≥ 0 für alle Ereignisse, P(Ω) = 1 und σ-Additivität: P(⋃ Aₙ) = Σ P(Aₙ) für paarweise disjunkte Aₙ."],
      ["Laplace-Wahrscheinlichkeit", "Bei endlich vielen gleich wahrscheinlichen Ergebnissen: P(A) = |A| / |Ω|, also günstige durch mögliche."],
      ["Anzahl der Möglichkeiten, k aus n zu ziehen", "Mit Reihenfolge, mit Zurücklegen: nᵏ. Mit Reihenfolge, ohne Zurücklegen: n!/(n−k)!. Ohne Reihenfolge, ohne Zurücklegen: (n über k). Ohne Reihenfolge, mit Zurücklegen: (n+k−1 über k)."],
      ["Bedingte Wahrscheinlichkeit", "P(A|B) = P(A ∩ B) / P(B), falls P(B) > 0."],
      ["Formel von der totalen Wahrscheinlichkeit", "Bilden B₁, …, Bₙ eine Zerlegung von Ω, dann P(A) = Σ P(A|Bᵢ) · P(Bᵢ)."],
      ["Formel von Bayes", "P(Bₖ|A) = P(A|Bₖ) · P(Bₖ) / Σᵢ P(A|Bᵢ) · P(Bᵢ)."],
      ["Wann sind zwei Ereignisse stochastisch unabhängig?", "Wenn P(A ∩ B) = P(A) · P(B). Für mehr als zwei Ereignisse muss das für jede Teilauswahl gelten."],
      ["Erwartungswert einer diskreten Zufallsvariable", "E(X) = Σ x · P(X = x), sofern die Reihe absolut konvergiert. Er ist linear: E(aX + bY) = a·E(X) + b·E(Y)."],
      ["Varianz und Verschiebungssatz", "V(X) = E((X − E X)²) = E(X²) − (E X)². Es gilt V(aX + b) = a² · V(X)."],
      ["Varianz einer Summe", "V(X + Y) = V(X) + V(Y) + 2·Cov(X, Y). Bei unabhängigen X, Y fällt die Kovarianz weg."],
      ["Binomialverteilung Bin(n, p)", "Anzahl Treffer in n unabhängigen Versuchen: P(X = k) = (n über k) · pᵏ · (1−p)ⁿ⁻ᵏ. E = np, V = np(1−p)."],
      ["Poisson-Verteilung Po(λ)", "P(X = k) = e^(−λ) · λᵏ / k!. E = V = λ. Näherung der Binomialverteilung für großes n und kleines p mit np = λ."],
      ["Geometrische Verteilung", "Wartezeit auf den ersten Treffer. Zählt man die Fehlversuche davor: P(X = k) = (1−p)ᵏ · p, E = (1−p)/p. Zählt man alle Versuche: E = 1/p."],
      ["Exponentialverteilung Exp(λ)", "Dichte λ·e^(−λx) für x ≥ 0, E = 1/λ, V = 1/λ². Sie ist gedächtnislos."],
      ["Normalverteilung N(μ, σ²)", "Dichte 1/(σ√(2π)) · e^(−(x−μ)²/(2σ²)). Standardisieren mit Z = (X − μ)/σ ~ N(0, 1)."],
      ["Ungleichung von Tschebyschow", "P(|X − E X| ≥ ε) ≤ V(X) / ε² für alle ε > 0."],
      ["Schwaches Gesetz großer Zahlen", "Für unabhängige, identisch verteilte X₁, X₂, … mit endlicher Varianz konvergiert das arithmetische Mittel stochastisch gegen E(X₁)."],
      ["Zentraler Grenzwertsatz", "Für unabhängige, identisch verteilte Xᵢ mit 0 < σ² < ∞ ist (Sₙ − nμ)/(σ√n) für großes n näherungsweise N(0, 1)-verteilt."],
      ["Median oder arithmetisches Mittel?", "Der Median teilt die geordnete Stichprobe in zwei Hälften und ist robust gegen Ausreißer, das arithmetische Mittel nicht."],
      ["Empirische Varianz", "s² = 1/(n−1) · Σ (xᵢ − x̄)². Manche Lehrbücher teilen durch n."],
    ],
  },
  {
    codes: ["OS", "BS"],
    note: "Kapitel 1 bis 5 wie in deinen Notion-Zusammenfassungen, danach der übliche Aufbau der Betriebssysteme-Vorlesung. Mit den Folien abgleichen.",
    topics: [
      ["Einführung und Systemaufrufe", 60],
      ["Prozesse", 90],
      ["Prozess-Scheduling", 120],
      ["Threads", 90],
      ["Segmentierung", 90],
      ["Paging und Seitentabellen", 120],
      ["Virtueller Speicher und Seitenersetzung", 120],
      ["Synchronisation: kritische Abschnitte und Locks", 120],
      ["Semaphore, Monitore, Bedingungsvariablen", 120],
      ["Deadlocks", 90],
      ["Interprozesskommunikation", 90],
      ["Dateisysteme: Schnittstelle und Implementierung", 150],
      ["Ein-/Ausgabe, Geräte und Hintergrundspeicher", 90],
    ],
    cards: [
      ["Was ist ein Prozess?", "Ein Programm in Ausführung mit eigenem Adressraum und Zustand: Register, Stack, offene Dateien, Rechte."],
      ["Unterschied zwischen Prozess und Thread?", "Threads eines Prozesses teilen sich Adressraum und Ressourcen, haben aber eigenen Stack und eigene Register."],
      ["Prozesszustände", "Neu, bereit, laufend, blockiert, beendet. Der Scheduler wechselt zwischen bereit und laufend, Warten auf E/A führt nach blockiert."],
      ["Was passiert bei einem Systemaufruf?", "Das Programm löst einen Trap aus, die CPU wechselt in den Kernmodus und springt an einen festen Einsprungpunkt im Kern. Der Kern erledigt den Dienst und kehrt in den Benutzermodus zurück."],
      ["Was ist ein Kontextwechsel?", "Der Zustand des laufenden Threads (Register, Befehlszähler, Stackzeiger) wird gesichert und der des nächsten geladen, beim Prozesswechsel zusätzlich der Adressraum."],
      ["FCFS, SJF und Round Robin", "FCFS: in Ankunftsreihenfolge. SJF: kürzester Job zuerst, minimiert die mittlere Wartezeit. Round Robin: Jeder bereite Thread bekommt reihum eine Zeitscheibe."],
      ["User-Threads und Kernel-Threads", "User-Threads verwaltet eine Bibliothek ohne den Kern: schneller Wechsel, aber ein blockierender Systemaufruf blockiert alle. Kernel-Threads plant der Kern einzeln ein, auch parallel auf mehreren Kernen."],
      ["Segmentierung", "Der Adressraum besteht aus Segmenten variabler Größe. Eine Adresse ist (Segment, Offset), die Hardware prüft den Offset gegen die Länge und addiert die Basis. Nachteil: externe Fragmentierung."],
      ["Paging", "Virtueller und physischer Speicher sind in Seiten bzw. Kacheln fester Größe geteilt, die Seitentabelle bildet Seiten auf Kacheln ab. Keine externe, nur interne Fragmentierung."],
      ["Wozu dient der TLB?", "Er ist ein Cache für Seitentabelleneinträge. Bei einem Treffer entfallen die Speicherzugriffe der Adressübersetzung."],
      ["Seitenersetzung: FIFO, LRU, Clock", "FIFO verdrängt die älteste Seite (Belady-Anomalie möglich), LRU die am längsten nicht benutzte, Clock nähert LRU mit Referenzbits an."],
      ["Was ist eine Race Condition?", "Das Ergebnis hängt davon ab, wie nebenläufige Zugriffe auf gemeinsame Daten zeitlich verzahnt sind."],
      ["Anforderungen an eine Lösung für kritische Abschnitte", "Wechselseitiger Ausschluss, Fortschritt und begrenztes Warten (kein Verhungern)."],
      ["Semaphor", "Ein Zähler mit den atomaren Operationen P (down, wait) und V (up, signal). P blockiert, solange der Zähler 0 ist."],
      ["Coffman-Bedingungen", "Wechselseitiger Ausschluss, Halten und Warten, keine Verdrängung, zyklisches Warten. Nur wenn alle vier gelten, kann ein Deadlock entstehen."],
      ["Was ist ein Inode?", "Die Datenstruktur mit den Metadaten einer Datei (Größe, Rechte, Zeiten) und den Verweisen auf ihre Datenblöcke. Der Dateiname steht im Verzeichnis, nicht im Inode."],
      ["Polling, Interrupt und DMA", "Polling fragt den Gerätestatus aktiv ab. Ein Interrupt meldet ein Ereignis an die CPU. DMA kopiert Daten zwischen Gerät und Speicher ohne die CPU."],
    ],
  },
  {
    codes: ["RO", "TI"],
    note: "Die Klausur Technische Informatik prüft Rechnerorganisation und Digitaltechnik (TI-1) zusammen, deshalb stehen hier auch die DT-Themen. Mit den Folien abgleichen.",
    topics: [
      ["Einführung und Leistungsbewertung (CPI, Amdahl)", 90],
      ["MIMA und Mikroprogrammierung", 120],
      ["Befehlssatzarchitektur und Assembler", 120],
      ["Unterprogramme, Stack und Aufrufkonventionen", 90],
      ["Rechnerarithmetik: Addierer, Multiplikation, Gleitkomma (IEEE 754)", 120],
      ["Mikroarchitektur: Datenpfad und Steuerwerk (Ein- und Mehrzyklus)", 150],
      ["Pipelining und Hazards (Forwarding, Stalls)", 150],
      ["Sprungvorhersage und Superskalarität", 90],
      ["Speicherhierarchie und Caches", 150],
      ["Virtueller Speicher und TLB", 90],
      ["Ein-/Ausgabe, Busse und Interrupts", 90],
      ["Parallelrechner und Mehrkernprozessoren", 60],
      ["DT: Zahlensysteme und Codes", 60],
      ["DT: Boolesche Algebra und Normalformen", 90],
      ["DT: Minimierung mit KV-Diagramm und Quine-McCluskey", 120],
      ["DT: Schaltnetze (Multiplexer, Decoder, Addierer)", 90],
      ["DT: Laufzeiteffekte und Hazards in Schaltnetzen", 60],
      ["DT: Flipflops und Schaltwerke (Register, Zähler)", 120],
      ["DT: Automatenentwurf (Mealy, Moore)", 120],
      ["DT: CMOS-Technik und Schaltungsrealisierung", 90],
      ["DT: Halbleiterspeicher (SRAM, DRAM, ROM)", 60],
      ["DT: Programmierbare Logik (PLA, PAL, FPGA)", 60],
    ],
    cards: [
      ["Amdahlsches Gesetz", "Speedup = 1 / ((1 − p) + p/s), wenn ein Anteil p der Laufzeit um den Faktor s beschleunigt wird."],
      ["CPU-Zeit eines Programms", "CPU-Zeit = Befehlsanzahl × CPI × Taktdauer, also Befehlsanzahl × CPI / Taktfrequenz."],
      ["Merkmale einer RISC-Architektur", "Wenige, einfache Befehle fester Länge, Load-Store-Architektur, viele Register. Gut für Pipelining."],
      ["Zweierkomplement bilden", "Alle Bits invertieren und 1 addieren. Wertebereich bei n Bit: −2ⁿ⁻¹ bis 2ⁿ⁻¹ − 1."],
      ["Aufbau einer IEEE-754-Zahl mit 32 Bit", "1 Vorzeichenbit, 8 Bit Exponent mit Bias 127, 23 Bit Mantisse mit impliziter führender 1 bei normalisierten Zahlen."],
      ["Die fünf Stufen der klassischen MIPS-Pipeline", "IF (Befehl holen), ID (dekodieren, Register lesen), EX (ausführen), MEM (Speicherzugriff), WB (zurückschreiben)."],
      ["Arten von Pipeline-Hazards", "Strukturhazards (Ressourcenkonflikt), Datenhazards (Ergebnis noch nicht geschrieben), Kontrollhazards (Sprünge)."],
      ["Was ist Forwarding?", "Ein Ergebnis wird direkt aus einem Pipelineregister an die ALU weitergereicht, statt auf das Zurückschreiben zu warten. Ein Load-Use-Hazard braucht trotzdem einen Stall."],
      ["Zeitliche und räumliche Lokalität", "Zeitlich: Gerade benutzte Daten werden bald wieder benutzt. Räumlich: Benachbarte Adressen werden bald benutzt. Darauf beruhen Caches."],
      ["Direkt abgebildeter, voll- und satzassoziativer Cache", "Direkt abgebildet: Jeder Block hat genau einen Platz. Vollassoziativ: Jeder Platz ist möglich. n-fach satzassoziativ: n Plätze in einem Satz."],
      ["Wie wird eine Adresse für den Cache-Zugriff aufgeteilt?", "In Tag, Index (wählt den Satz) und Block-Offset (Byte im Block)."],
      ["Write-through und Write-back", "Write-through schreibt sofort auch in den Hauptspeicher, Write-back erst beim Verdrängen eines veränderten (dirty) Blocks."],
      ["Die drei Arten von Cache-Misses", "Compulsory (erster Zugriff), Capacity (Cache zu klein), Conflict (Blöcke konkurrieren um denselben Satz)."],
      ["De Morgansche Regeln", "¬(a ∧ b) = ¬a ∨ ¬b und ¬(a ∨ b) = ¬a ∧ ¬b."],
      ["DNF und KNF", "DNF: Disjunktion von Konjunktionstermen (Minterme). KNF: Konjunktion von Disjunktionstermen (Maxterme)."],
      ["Wozu dient ein KV-Diagramm?", "Zur Minimierung boolescher Funktionen: Benachbarte Felder unterscheiden sich in genau einer Variable, Blöcke aus 2ᵏ Einsen ergeben vereinfachte Terme."],
      ["Halbaddierer und Volladdierer", "Halbaddierer: s = a ⊕ b, c = a ∧ b. Volladdierer: s = a ⊕ b ⊕ cᵢₙ, cₒᵤₜ = ab ∨ cᵢₙ(a ⊕ b)."],
      ["Mealy- und Moore-Automat", "Moore: Ausgabe hängt nur vom Zustand ab. Mealy: Ausgabe hängt von Zustand und Eingabe ab, braucht oft weniger Zustände."],
      ["Latch und Flipflop", "Ein Latch ist pegelgesteuert (transparent, solange der Takt aktiv ist), ein Flipflop flankengesteuert (übernimmt nur bei der Taktflanke)."],
      ["Wie ist ein CMOS-Gatter aufgebaut?", "Ein Pull-up-Netz aus p-Kanal-Transistoren und ein dazu komplementäres Pull-down-Netz aus n-Kanal-Transistoren. Im Ruhezustand fließt kaum Strom, NAND und NOR sind die natürlichen Grundgatter."],
    ],
  },
];

// Digitaltechnik als eigenes Fach (Teil der TI-Klausur): die DT-Themen und -Karten aus der RO/TI-Vorlage
{
  const roTi = TEMPLATES.find((t) => t.codes.includes("RO"))!;
  const firstDtCard = roTi.cards.findIndex(([q]) => q.startsWith("De Morgan"));
  TEMPLATES.push({
    codes: ["DT"],
    note: "Digitaltechnik (TI-1) aus dem Sommersemester, Teil der TI-Klausur. Reihenfolge und Umfang mit deinen Folien aus ILIAS abgleichen.",
    topics: roTi.topics.filter(([t]) => t.startsWith("DT: ")).map(([t, m]) => [t.slice(4), m] as [string, number]),
    cards: firstDtCard >= 0 ? roTi.cards.slice(firstDtCard) : [],
  });
}

export function templateFor(code: string): SubjectTemplate | undefined {
  const c = code.trim().toUpperCase();
  return TEMPLATES.find((t) => t.codes.includes(c));
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const STOP = new Set(["und", "oder", "der", "die", "das", "den", "dem", "des", "von", "vom", "mit", "fuer", "ueber", "ein", "eine", "einer", "zur", "zum", "im", "in", "am", "an", "auf", "teil", "grundlagen"]);

/** Wichtige Wörter eines Titels, grob auf den Wortstamm gekürzt („Verteilungen“ → „verteilung“). */
function words(v: string): Set<string> {
  const out = new Set<string>();
  for (const w of v.split(" ")) {
    if (w.length < 4 || STOP.has(w) || /^\d+$/.test(w)) continue;
    const stem = w.replace(/(en|er|e|n|s)$/, "");
    out.add(stem.length >= 4 ? stem : w);
  }
  return out;
}

/**
 * Ähnliche Titel erkennen: „Prozess-Scheduling“ = „03_Prozess-Scheduling“, und
 * „Erwartungswert und Varianz“ = „Erwartungswert, Varianz und Kovarianz“
 * (alle wichtigen Wörter des kürzeren Titels stecken im längeren).
 */
export function sameTopic(a: string, b: string): boolean {
  const strip = (v: string) => norm(v).replace(/^(kapitel |kap |vl |vorlesung )?\d+ /, "");
  const x = strip(a);
  const y = strip(b);
  if (!x || !y) return false;
  if (x === y || (x.length >= 8 && y.includes(x)) || (y.length >= 8 && x.includes(y))) return true;
  const wx = words(x);
  const wy = words(y);
  const [small, big] = wx.size <= wy.size ? [wx, wy] : [wy, wx];
  // Ein einzelnes Wort reicht nicht („Prozesse“ ist nicht „Prozess-Scheduling“)
  if (small.size < 2) return false;
  for (const w of small) if (!big.has(w)) return false;
  return true;
}

function minutesText(m: number): string {
  return m % 60 === 0 ? `${m / 60}h` : `${m}`;
}

export interface TemplateView {
  note: string;
  topics: { title: string; minutes: number; exists: boolean }[];
  cards: { front: string; back: string; exists: boolean }[];
  /** Noch fehlende Themen als Text für das Eingabefeld („Titel | 2h“) */
  topicsText: string;
  /** Noch fehlende Karten als Text („Frage | Antwort“) */
  cardsText: string;
}

/**
 * Vorlage für ein Fach in Orbit. Gibt es einen Teil schon als eigenes Fach (z. B. DT neben RO),
 * fallen dessen Themen („DT: …“) und Karten aus der Vorlage des Hauptfachs heraus.
 */
export function templateForSubject(db: Db, subjectId: number): SubjectTemplate | undefined {
  const s = getSubject(db, subjectId);
  const t = s ? templateFor(s.code) : undefined;
  if (!s || !t) return t;
  const others = listSubjects(db).filter((x) => x.id !== s.id && !t.codes.includes(x.code.toUpperCase()));
  let topics = t.topics;
  let cards = t.cards;
  for (const o of others) {
    const prefix = `${o.code.toUpperCase()}: `;
    if (!topics.some(([title]) => title.toUpperCase().startsWith(prefix))) continue;
    topics = topics.filter(([title]) => !title.toUpperCase().startsWith(prefix));
    const theirs = new Set((templateFor(o.code)?.cards ?? []).map(([f]) => f));
    cards = cards.filter(([f]) => !theirs.has(f));
  }
  return topics === t.topics ? t : { ...t, topics, cards };
}

export function templateView(db: Db, subjectId: number): TemplateView | null {
  const t = templateForSubject(db, subjectId);
  if (!t) return null;
  const existingTopics = listTopics(db, subjectId).map((x) => x.title);
  const existingCards = new Set(db.all<{ front: string }>("SELECT front FROM cards WHERE subject_id = ?", subjectId).map((c) => c.front.trim().toLowerCase()));
  const topics = t.topics.map(([title, minutes]) => ({ title, minutes, exists: existingTopics.some((e) => sameTopic(e, title)) }));
  const cards = t.cards.map(([front, back]) => ({ front, back, exists: existingCards.has(front.trim().toLowerCase()) }));
  return {
    note: t.note,
    topics,
    cards,
    topicsText: topics
      .filter((x) => !x.exists)
      .map((x) => `${x.title} | ${minutesText(x.minutes)}`)
      .join("\n"),
    cardsText: cards
      .filter((x) => !x.exists)
      .map((x) => `${x.front} | ${x.back}`)
      .join("\n"),
  };
}
