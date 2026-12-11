import { describe, expect, it } from "vitest";
import { cardsFromTree, stripCitations, texToText, type NBlock } from "../src/services/notion-cards.js";

const t = (content: string, bold = false) => ({ type: "text", plain_text: content, annotations: { bold } });
const eq = (expr: string, bold = false) => ({ type: "equation", plain_text: expr, equation: { expression: expr }, annotations: { bold } });
const p = (...rich: object[]): NBlock => ({ type: "paragraph", paragraph: { rich_text: rich } });
const li = (...rich: object[]): NBlock => ({ type: "bulleted_list_item", bulleted_list_item: { rich_text: rich } });
const h = (n: number, s: string): NBlock => ({ type: `heading_${n}`, [`heading_${n}`]: { rich_text: [t(s)] } });
const row = (...cells: string[]): NBlock => ({ type: "table_row", table_row: { cells: cells.map((c) => [t(c)]) } });
const table = (header: boolean, ...rows: NBlock[]): NBlock => ({ type: "table", table: { has_column_header: header }, children: rows });

describe("Karteikarten aus Notion-Zusammenfassungen", () => {
  // Aufbau wie in Max' Zusammenfassungen (fette Begriffe, Tabellen, Quellenangaben)
  const page: NBlock[] = [
    h(1, "Übungsblatt 1 – MIMA"),
    h(2, "1. Grundprinzip"),
    p(t("MIMA = mikroprogrammierte Minimalmaschine.", true), t(" Ein Maschinenbefehl wird durch ein Mikroprogramm ausgeführt. [T, S. 12 und 16]")),
    p(t("Von-Neumann-Architektur:", true), t(" Programme und Daten liegen im selben Hauptspeicher. [T, S. 5]")),
    li(t("Steuerwerk:", true), t(" Befehle holen, dekodieren und Ausführung steuern.")),
    li(t("Rechenwerk / ALU:", true), t(" arithmetische und logische Operationen.")),
    h(2, "2. Register"),
    table(true, row("Register", "Breite", "Funktion"), row("Akku", "24 Bit", "Zentraler Operand und Ergebnis"), row("IAR", "20 Bit", "Adresse des nächsten Befehls")),
    p(t("Alle Maschinenbefehle sind ", true), eq("24", true), t(" Bit lang:", true)),
    li(t("Normalformat: 4 Bit Opcode + 20 Bit Adresse.")),
    li(t("Erweitertes Format: 8 Bit Opcode. [Ü, S. 4]")),
    table(true, row("Takt", "Anweisung"), row("1", "IAR -> SAR"), row("2", "Eins -> Y")),
    p(t("Ein ganz normaler Satz ohne Fettes.")),
    p(t("Negation im Zweierkomplement:", true)),
    li(eq("x\\equiv\\operatorname{NOT}(x)+1\\pmod{2^{24}}")),
    h(2, "Quellen"),
    li(t("[T]", true), t(" RO Tut/Tutorium_01.pdf")),
    li(t("Skript:", true), t(" Kapitel 1 bis 3, Seite 4")),
  ];
  const cards = cardsFromTree(page);
  const byFront = (f: string) => cards.find((c) => c.front === f);

  it("macht aus fetten Begriffen Karten und entfernt Quellenangaben", () => {
    expect(byFront("MIMA")?.back).toBe("mikroprogrammierte Minimalmaschine. Ein Maschinenbefehl wird durch ein Mikroprogramm ausgeführt.");
    expect(byFront("Von-Neumann-Architektur")?.back).toBe("Programme und Daten liegen im selben Hauptspeicher.");
    expect(byFront("Steuerwerk")?.back).toBe("Befehle holen, dekodieren und Ausführung steuern.");
    expect(byFront("Rechenwerk / ALU")).toBeDefined();
  });

  it("nimmt bei einer fetten Einleitung mit Doppelpunkt die Liste darunter als Antwort", () => {
    expect(byFront("Alle Maschinenbefehle sind 24 Bit lang")?.back).toBe("• Normalformat: 4 Bit Opcode + 20 Bit Adresse.\n• Erweitertes Format: 8 Bit Opcode.");
    expect(byFront("Negation im Zweierkomplement")?.back).toBe("• x≡NOT(x)+1(mod 2^24)");
  });

  it("macht aus Tabellen mit Begriffen Karten, aus Zahlen-Tabellen nicht", () => {
    expect(byFront("Register Akku")?.back).toBe("Breite: 24 Bit\nFunktion: Zentraler Operand und Ergebnis");
    expect(byFront("Register IAR")).toBeDefined();
    expect(cards.some((c) => c.front.startsWith("Takt"))).toBe(false);
  });

  it("lässt normale Sätze, Überschriften und den Abschnitt Quellen weg", () => {
    expect(cards.some((c) => c.back.includes("ganz normaler Satz") || c.front.includes("ganz normaler"))).toBe(false);
    expect(cards.some((c) => c.front === "Skript" || c.front === "[T]")).toBe(false);
    expect(cards).toHaveLength(8);
  });

  it("liest weiterhin Toggles und „Begriff :: Erklärung“", () => {
    const toggle: NBlock = { type: "toggle", toggle: { rich_text: [t("Was ist ein Prozess?")] }, children: [p(t("Ein Programm in Ausführung."))] };
    expect(cardsFromTree([toggle, p(t("TLB :: Puffer für Adressübersetzungen"))])).toEqual([
      { front: "Was ist ein Prozess?", back: "Ein Programm in Ausführung." },
      { front: "TLB", back: "Puffer für Adressübersetzungen" },
    ]);
  });

  it("macht Formeln und Quellen lesbar", () => {
    expect(texToText("\\text{Akku}\\leftarrow\\langle a\\rangle")).toBe("Akku←⟨a⟩");
    expect(stripCitations("Text [T, S. 13; Ü, S. 4] weiter [A]. Ende")).toBe("Text weiter. Ende");
  });
});
