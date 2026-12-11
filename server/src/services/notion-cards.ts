// Karteikarten aus Notion-Notizen, ohne KI: erkennt die üblichen Muster in Zusammenfassungen.
//   - aufklappbare Blöcke (Toggle, aufklappbare Überschrift): Frage = Titel, Antwort = Inhalt
//   - „Begriff :: Erklärung“ oder „Begriff | Erklärung“
//   - fett gesetzter Begriff am Anfang: „**Steuerwerk:** Befehle holen …“, „**MIMA = …** …“
//   - fette Einleitung mit Doppelpunkt und Liste darunter: „**Alle Befehle sind 24 Bit lang:**“ + Punkte
//   - Tabellen mit Kopfzeile: eine Karte pro Zeile (erste Spalte = Begriff), reine Zahlen-Tabellen nicht
// Der Abschnitt „Quellen“ und Quellenangaben wie „[T, S. 12]“ fallen weg.

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

export interface NBlock {
  id?: string;
  type: string;
  has_children?: boolean;
  children?: NBlock[];
  [k: string]: Json;
}

export interface NotionCard {
  front: string;
  back: string;
}

const LIST = ["bulleted_list_item", "numbered_list_item", "to_do"];
const CONTAINERS = ["column_list", "column", "callout", "synced_block", "quote"];
const SKIP_SECTIONS = /^(quellen|literatur|sources|referenzen)$/i;

/** Etwas LaTeX lesbar machen (Notion-Formeln kommen als Ausdruck) */
export function texToText(s: string): string {
  return s
    .replace(/\\(?:text|mathrm|operatorname|mathit|mathbf)\{([^}]*)\}/g, "$1")
    .replace(/\\leftarrow/g, "←")
    .replace(/\\rightarrow|\\to\b/g, "→")
    .replace(/\\Rightarrow/g, "⇒")
    .replace(/\\Leftrightarrow|\\iff/g, "⇔")
    .replace(/\\land|\\wedge/g, "∧")
    .replace(/\\lor|\\vee/g, "∨")
    .replace(/\\oplus/g, "⊕")
    .replace(/\\neg|\\lnot/g, "¬")
    .replace(/\\leq?/g, "≤")
    .replace(/\\geq?/g, "≥")
    .replace(/\\neq/g, "≠")
    .replace(/\\equiv/g, "≡")
    .replace(/\\cdot/g, "·")
    .replace(/\\times/g, "×")
    .replace(/\\infty/g, "∞")
    .replace(/\\in\b/g, "∈")
    .replace(/\\subseteq/g, "⊆")
    .replace(/\\cup/g, "∪")
    .replace(/\\cap/g, "∩")
    .replace(/\\emptyset/g, "∅")
    .replace(/\\sum/g, "Σ")
    .replace(/\\langle/g, "⟨")
    .replace(/\\rangle/g, "⟩")
    .replace(/\\lfloor/g, "⌊")
    .replace(/\\rfloor/g, "⌋")
    .replace(/\\pmod\{([^}]*)\}/g, "(mod $1)")
    .replace(/\\frac\{([^}]*)\}\{([^}]*)\}/g, "($1)/($2)")
    .replace(/\^\{([^}]*)\}/g, "^$1")
    .replace(/_\{([^}]*)\}/g, "_$1")
    .replace(/\\[,;!quad ]+/g, " ")
    .replace(/[{}]/g, "")
    .replace(/\\([a-zA-Z]+)/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/⟨\s+/g, "⟨")
    .replace(/\s+⟩/g, "⟩")
    .trim();
}

const runText = (r: Json): string => (r?.type === "equation" ? texToText(r.equation?.expression ?? r.plain_text ?? "") : (r?.plain_text ?? r?.text?.content ?? ""));
const richText = (rt: Json[] | undefined): string => (rt ?? []).map(runText).join("");

/** Quellenangaben wie „[T, S. 12 und 16]“, „[Ü, Aufgabe 3]“ oder „[A]“ entfernen */
export function stripCitations(s: string): string {
  return s
    .replace(/\s*\[(?:[A-ZÄÖÜ]{1,3})(?:\s*[,;][^\]]*)?\]/g, "")
    .replace(/\s+([.,;:])/g, "$1")
    .trim();
}

const clean = (s: string) => stripCitations(s.replace(/\s+/g, " ").trim());

/** Fett gesetzter Anfang eines Absatzes und der Rest */
function boldLead(rt: Json[] | undefined): { lead: string; rest: string } | null {
  const runs = rt ?? [];
  let i = 0;
  let lead = "";
  while (i < runs.length && (runs[i]?.annotations?.bold || (runs[i]?.type === "equation" && i > 0 && runs[i - 1]?.annotations?.bold && runs[i + 1]?.annotations?.bold))) {
    lead += runText(runs[i]);
    i++;
  }
  if (!lead.trim()) return null;
  return { lead: lead.trim(), rest: runs.slice(i).map(runText).join("").trim() };
}

function blockText(b: NBlock): string {
  return richText(b[b.type]?.rich_text);
}

/** Inhalt eines Blocks als Antworttext (Listen mit Punkten, eine Ebene eingerückt) */
function contentText(blocks: NBlock[], depth = 0): string[] {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.type === "table") {
      out.push(...tableLines(b));
      continue;
    }
    const t = b.type === "equation" ? texToText(b.equation?.expression ?? "") : blockText(b);
    if (t.trim()) out.push(`${"  ".repeat(depth)}${LIST.includes(b.type) ? "• " : ""}${clean(t)}`);
    if (b.children?.length && depth < 1) out.push(...contentText(b.children, depth + 1));
  }
  return out;
}

function tableRows(b: NBlock): string[][] {
  return (b.children ?? []).filter((r) => r.type === "table_row").map((r) => ((r.table_row?.cells ?? []) as Json[][]).map((c) => clean(richText(c))));
}

function tableLines(b: NBlock): string[] {
  return tableRows(b).map((r) => r.filter(Boolean).join(" | "));
}

/** Erste Spalte nur Zahlen, Bitmuster oder Formeln: als Karten nicht sinnvoll */
const numericCell = (s: string) => /^[\d\s.,:+\-–/()^_≤≥<>=]*$/.test(s);

function tableCards(b: NBlock): NotionCard[] {
  const rows = tableRows(b);
  if (rows.length < 2 || (rows[0]?.length ?? 0) < 2) return [];
  const header = b.table?.has_column_header ? rows[0] : null;
  const body = header ? rows.slice(1) : rows;
  if (body.every((r) => numericCell(r[0] ?? ""))) return [];
  const cards: NotionCard[] = [];
  for (const r of body) {
    const key = r[0];
    if (!key || numericCell(key)) continue;
    const others = r.slice(1).map((v, i) => ({ h: header?.[i + 1] ?? "", v })).filter((x) => x.v);
    if (!others.length) continue;
    const back = others.length === 1 ? others[0].v : others.map((x) => (x.h ? `${x.h}: ${x.v}` : x.v)).join("\n");
    const front = header?.[0] && !key.toLowerCase().includes(header[0].toLowerCase()) ? `${header[0]} ${key}` : key;
    cards.push({ front, back });
  }
  return cards;
}

/** Karten aus einem Blockbaum (Kinder schon geladen, siehe loadTree) */
export function cardsFromTree(blocks: NBlock[]): NotionCard[] {
  const cards: NotionCard[] = [];
  let skipLevel = 0; // in einem Abschnitt „Quellen“: bis zur nächsten gleich hohen Überschrift
  const visit = (list: NBlock[], depth: number) => {
    for (let i = 0; i < list.length; i++) {
      if (cards.length >= 500) return;
      const b = list[i];
      const data = b[b.type] ?? {};
      const text = blockText(b).trim();
      const level = b.type.startsWith("heading_") ? Number(b.type.slice(-1)) : 0;
      if (level) {
        if (skipLevel && level <= skipLevel) skipLevel = 0;
        if (SKIP_SECTIONS.test(text)) {
          skipLevel = level;
          continue;
        }
      }
      if (skipLevel) continue;

      const isToggle = b.type === "toggle" || (level > 0 && data.is_toggleable);
      if (isToggle && text) {
        const back = contentText(b.children ?? []).join("\n").trim();
        if (back) cards.push({ front: clean(text), back });
        continue;
      }
      if (b.type === "table") {
        cards.push(...tableCards(b));
        continue;
      }
      if (text && /::|\s\|\s/.test(text)) {
        const m = text.match(/^(.+?)\s*(?:::|\s\|\s)\s*(.+)$/);
        if (m) {
          cards.push({ front: clean(m[1]), back: clean(m[2]) });
          continue;
        }
      }
      if ((b.type === "paragraph" || LIST.includes(b.type)) && text) {
        const bl = boldLead(data.rich_text);
        if (bl && bl.lead.length <= 120) {
          let front = "";
          let back = "";
          const lead = bl.lead.replace(/\s+/g, " ");
          if (/:$/.test(lead)) {
            front = lead.replace(/:$/, "");
            back = bl.rest.replace(/^[:–-]\s*/, "");
            // „Einleitung:“ ohne Text: die Liste darunter (Kinder oder folgende Listenpunkte) ist die Antwort
            if (!back) {
              const kids = contentText(b.children ?? []);
              if (kids.length) back = kids.join("\n");
              else {
                const items: NBlock[] = [];
                for (let j = i + 1; j < list.length && LIST.includes(list[j].type); j++) items.push(list[j]);
                back = contentText(items).join("\n");
              }
            }
          } else if (/^[^=]{1,60}\s=\s/.test(lead)) {
            const k = lead.indexOf(" = ");
            front = lead.slice(0, k);
            back = `${lead.slice(k + 3).replace(/\.$/, "")}. ${bl.rest}`.trim();
          } else if (bl.rest.replace(/^[:–-]\s*/, "").length >= 8) {
            front = lead.replace(/[.:]$/, "");
            back = bl.rest.replace(/^[:–-]\s*/, "");
          }
          front = clean(front);
          back = back
            .split("\n")
            .map((l) => stripCitations(l))
            .filter(Boolean)
            .join("\n")
            .trim();
          if (front.length >= 2 && back.length >= 5) cards.push({ front, back });
        }
      }
      if (b.children?.length && depth < 3 && (LIST.includes(b.type) || CONTAINERS.includes(b.type))) visit(b.children, depth + 1);
    }
  };
  visit(blocks, 0);
  // gleiche Frage nur einmal
  const seen = new Set<string>();
  return cards.filter((c) => {
    const k = c.front.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Blockbaum laden: Kinder dort, wo sie für Karten zählen (begrenzt, damit große Seiten schnell bleiben). */
export async function loadTree(getChildren: (id: string) => Promise<NBlock[]>, rootId: string, budget = { calls: 80 }, depth = 0): Promise<NBlock[]> {
  budget.calls--;
  const list = await getChildren(rootId);
  for (const b of list) {
    if (!b.has_children || !b.id || budget.calls <= 0 || depth > 3) continue;
    const data = b[b.type] ?? {};
    const want = b.type === "toggle" || b.type === "table" || (b.type.startsWith("heading_") && data.is_toggleable) || LIST.includes(b.type) || CONTAINERS.includes(b.type);
    if (want) b.children = await loadTree(getChildren, b.id, budget, depth + 1);
  }
  return list;
}
