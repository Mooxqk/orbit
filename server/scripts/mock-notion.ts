/**
 * Kleiner Nachbau der Notion-API (nur die Teile, die Orbit nutzt).
 * Für Tests und die Demo, damit kein echter Notion-Zugang nötig ist.
 *
 *   npx tsx scripts/mock-notion.ts 8091      startet mit Demo-Daten
 */
import http from "node:http";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface MockSource {
  id: string;
  title: string;
  databaseId: string;
  properties: Record<string, Json>;
  templates?: { id: string; name: string; is_default: boolean }[];
}

export interface MockPage {
  id: string;
  source: string | null;
  properties: Record<string, Json>;
  created_time: string;
  last_edited_time: string;
  in_trash?: boolean;
}

export interface MockState {
  token: string;
  sources: MockSource[];
  pages: MockPage[];
  blocks: Record<string, Json[]>;
  log: { method: string; path: string; body: Json }[];
}

const urlOf = (id: string) => `https://www.notion.so/${id.replace(/-/g, "")}`;
const text = (s: string) => [{ type: "text", text: { content: s }, plain_text: s }];

/** Eigenschaftswert in Lese-Form aus einfachen Werten. */
export function val(type: string, v: Json): Json {
  switch (type) {
    case "title":
      return { type, title: text(String(v)) };
    case "rich_text":
      return { type, rich_text: v ? text(String(v)) : [] };
    case "select":
      return { type, select: v ? { name: v } : null };
    case "status":
      return { type, status: v ? { name: v } : null };
    case "multi_select":
      return { type, multi_select: (v ?? []).map((name: string) => ({ name })) };
    case "checkbox":
      return { type, checkbox: Boolean(v) };
    case "date":
      return { type, date: v ? { start: v, end: null, time_zone: null } : null };
    default:
      return { type, [type]: v };
  }
}

export function schema(type: string, options?: string[], groups?: { name: string; options: string[] }[]): Json {
  const opts = (options ?? []).map((name, i) => ({ id: `opt${i}-${name}`, name, color: "default" }));
  const cfg: Json = options ? { options: opts } : {};
  if (groups) cfg.groups = groups.map((g, i) => ({ id: `grp${i}`, name: g.name, option_ids: opts.filter((o) => g.options.includes(o.name)).map((o) => o.id) }));
  return { type, [type]: cfg };
}

function pageJson(p: MockPage, state: MockState): Json {
  const src = state.sources.find((s) => s.id === p.source);
  return {
    object: "page",
    id: p.id,
    created_time: p.created_time,
    last_edited_time: p.last_edited_time,
    in_trash: Boolean(p.in_trash),
    archived: Boolean(p.in_trash),
    url: urlOf(p.id),
    parent: src ? { type: "data_source_id", data_source_id: src.id, database_id: src.databaseId } : { type: "workspace", workspace: true },
    properties: p.properties,
  };
}

function sourceJson(s: MockSource): Json {
  const properties: Json = {};
  for (const [name, def] of Object.entries(s.properties)) properties[name] = { id: name.slice(0, 4), name, ...def };
  return { object: "data_source", id: s.id, title: text(s.title), url: urlOf(s.databaseId), parent: { type: "database_id", database_id: s.databaseId }, properties };
}

function matches(p: MockPage, f: Json): boolean {
  if (!f) return true;
  if (f.and) return f.and.every((x: Json) => matches(p, x));
  if (f.or) return f.or.some((x: Json) => matches(p, x));
  if (f.timestamp) {
    const v = p[f.timestamp as "last_edited_time" | "created_time"];
    const c = f[f.timestamp];
    if (c.on_or_after) return v >= new Date(c.on_or_after).toISOString();
    if (c.after) return v > new Date(c.after).toISOString();
    return true;
  }
  const pv = p.properties[f.property];
  if (f.checkbox) return Boolean(pv?.checkbox) === f.checkbox.equals;
  for (const t of ["select", "status"]) {
    if (f[t]) {
      const name = pv?.[t]?.name ?? null;
      if ("equals" in f[t]) return name === f[t].equals;
      if ("does_not_equal" in f[t]) return name !== f[t].does_not_equal;
    }
  }
  return true;
}

/** Schreib-Form (wie Orbit sie schickt) in Lese-Form umwandeln. */
function applyProps(state: MockState, src: MockSource | undefined, target: Record<string, Json>, props: Record<string, Json>) {
  for (const [name, v] of Object.entries(props)) {
    const type = src?.properties[name]?.type ?? Object.keys(v).find((k) => k !== "type") ?? "rich_text";
    if (src && !src.properties[name]) throw Object.assign(new Error(`${name} is not a property that exists.`), { status: 400, code: "validation_error" });
    if (type === "title" || type === "rich_text") target[name] = { type, [type]: (v[type] ?? []).map((r: Json) => ({ ...r, plain_text: r.text?.content ?? "" })) };
    else if (type === "select" || type === "status") {
      target[name] = { type, [type]: v[type] ? { name: v[type].name } : null };
      const opts = src?.properties[name]?.[type]?.options;
      if (type === "select" && v[type] && opts && !opts.some((o: Json) => o.name === v[type].name)) opts.push({ id: randomUUID(), name: v[type].name });
      if (type === "status" && v[type] && opts && !opts.some((o: Json) => o.name === v[type].name)) throw Object.assign(new Error(`Status ${v[type].name} gibt es nicht.`), { status: 400, code: "validation_error" });
    } else if (type === "multi_select") target[name] = { type, multi_select: (v.multi_select ?? []).map((o: Json) => ({ name: o.name })) };
    else if (type === "checkbox") target[name] = { type, checkbox: Boolean(v.checkbox) };
    else if (type === "date") target[name] = { type, date: v.date ? { start: v.date.start, end: v.date.end ?? null, time_zone: null } : null };
    else target[name] = { type, ...v };
  }
  void state;
}

function block(type: string, s: string, extra: Json = {}): Json {
  return { object: "block", id: randomUUID(), type, has_children: false, [type]: { rich_text: text(s), ...extra } };
}

export function createMockState(token = "test-token"): MockState {
  return { token, sources: [], pages: [], blocks: {}, log: [] };
}

export function addPage(state: MockState, source: string | null, properties: Record<string, Json>, opts: { edited?: string; created?: string; id?: string; children?: Json[] } = {}): MockPage {
  const now = new Date().toISOString();
  const p: MockPage = { id: opts.id ?? randomUUID(), source, properties, created_time: opts.created ?? opts.edited ?? now, last_edited_time: opts.edited ?? now };
  state.pages.push(p);
  if (opts.children) state.blocks[p.id] = opts.children;
  return p;
}

export async function startMockNotion(state: MockState, port = 0): Promise<{ url: string; close: () => Promise<void>; state: MockState }> {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body: Json = null;
    try {
      body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
    } catch {
      body = null;
    }
    const u = new URL(req.url ?? "/", "http://x");
    const send = (status: number, json: Json) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(json));
    };
    const fail = (status: number, code: string, message: string) => send(status, { object: "error", status, code, message });
    state.log.push({ method: req.method ?? "GET", path: u.pathname, body });
    if (req.headers.authorization !== `Bearer ${state.token}`) return fail(401, "unauthorized", "API token is invalid.");
    if (!req.headers["notion-version"]) return fail(400, "missing_version", "Notion-Version header failed validation.");
    const parts = u.pathname.replace(/^\/v1\//, "").split("/");
    try {
      // GET /users/me
      if (parts[0] === "users" && parts[1] === "me") return send(200, { object: "user", id: "bot-1", type: "bot", name: "Orbit", bot: { workspace_name: "Max’ Notion" } });
      if (parts[0] === "search" && req.method === "POST") {
        const want = body?.filter?.value;
        const results = want === "page" ? state.pages.map((p) => pageJson(p, state)) : state.sources.map(sourceJson);
        return send(200, { object: "list", results, has_more: false, next_cursor: null });
      }
      if (parts[0] === "data_sources") {
        const src = state.sources.find((s) => s.id === parts[1]);
        if (!src) return fail(404, "object_not_found", `Could not find data_source with ID: ${parts[1]}.`);
        if (parts.length === 2 && req.method === "GET") return send(200, sourceJson(src));
        if (parts[2] === "templates") return send(200, { templates: src.templates ?? [], has_more: false, next_cursor: null });
        if (parts[2] === "query" && req.method === "POST") {
          let list = state.pages.filter((p) => p.source === src.id && !p.in_trash && matches(p, body?.filter));
          const sort = body?.sorts?.[0];
          if (sort?.timestamp) list = list.sort((a, b) => (a[sort.timestamp as "created_time"] < b[sort.timestamp as "created_time"] ? -1 : 1) * (sort.direction === "descending" ? -1 : 1));
          const start = Number(body?.start_cursor ?? 0);
          const size = Math.min(100, Number(body?.page_size ?? 100));
          const slice = list.slice(start, start + size);
          const more = start + size < list.length;
          return send(200, { object: "list", results: slice.map((p) => pageJson(p, state)), has_more: more, next_cursor: more ? String(start + size) : null });
        }
      }
      if (parts[0] === "databases" && req.method === "GET") {
        const src = state.sources.find((s) => s.databaseId === parts[1]);
        if (!src) return fail(404, "object_not_found", "Could not find database.");
        return send(200, { object: "database", id: src.databaseId, title: text(src.title), data_sources: [{ id: src.id, name: src.title }] });
      }
      if (parts[0] === "pages") {
        if (req.method === "POST" && parts.length === 1) {
          const sid = body?.parent?.data_source_id;
          const src = state.sources.find((s) => s.id === sid);
          if (!src) return fail(404, "object_not_found", "Could not find data_source.");
          if (body.template && body.template.type !== "none" && body.children) return fail(400, "validation_error", "children cannot be used with template.");
          const props: Record<string, Json> = {};
          applyProps(state, src, props, body.properties ?? {});
          const p = addPage(state, src.id, props, { children: body.children ?? [] });
          return send(200, pageJson(p, state));
        }
        const p = state.pages.find((x) => x.id === parts[1]);
        if (!p) return fail(404, "object_not_found", `Could not find page with ID: ${parts[1]}.`);
        if (req.method === "GET") return send(200, pageJson(p, state));
        if (req.method === "PATCH") {
          applyProps(state, state.sources.find((s) => s.id === p.source), p.properties, body?.properties ?? {});
          if (typeof body?.in_trash === "boolean") p.in_trash = body.in_trash;
          p.last_edited_time = new Date(Math.max(Date.now(), new Date(p.last_edited_time).getTime() + 1000)).toISOString();
          return send(200, pageJson(p, state));
        }
      }
      if (parts[0] === "blocks" && parts[2] === "children") {
        const list = state.blocks[parts[1]] ?? [];
        return send(200, { object: "list", results: list.map((b) => ({ ...b, has_children: Boolean(state.blocks[b.id]?.length) })), has_more: false, next_cursor: null });
      }
      return fail(404, "invalid_request_url", `Invalid request URL: ${u.pathname}`);
    } catch (e) {
      const err = e as Error & { status?: number; code?: string };
      return fail(err.status ?? 500, err.code ?? "internal_server_error", err.message);
    }
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  const addr = server.address() as { port: number };
  return { url: `http://127.0.0.1:${addr.port}`, state, close: () => new Promise((r) => server.close(() => r())) };
}

// ---------- Demo-Daten (angelehnt an eine typische Studi-Notion) ----------

export function demoState(now = new Date()): MockState {
  const s = createMockState("demo-token");
  const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  const ts = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString();
  s.sources.push({
    id: "11111111-1111-4111-8111-111111111111",
    databaseId: "10000000-0000-4000-8000-000000000001",
    title: "Notes",
    properties: {
      Titel: schema("title"),
      Modul: schema("select", ["PSE", "TGI", "OS", "RO", "WT"]),
      Typ: schema("select", ["Übung", "Meeting", "Zusammenfassung", "Tutorium", "Vorlesung"]),
      Bereich: schema("select", ["Fraunhofer", "Studium"]),
      Datum: schema("date"),
    },
    templates: [
      { id: "t-vl", name: "Vorlesungsnotizen", is_default: true },
      { id: "t-tut", name: "Tutoriumsnotizen", is_default: false },
    ],
  });
  s.sources.push({
    id: "22222222-2222-4222-8222-222222222222",
    databaseId: "20000000-0000-4000-8000-000000000002",
    title: "Aufgaben",
    properties: {
      Aufgabe: schema("title"),
      Status: schema("status", ["Offen", "In Arbeit", "Erledigt"], [
        { name: "To-do", options: ["Offen"] },
        { name: "In progress", options: ["In Arbeit"] },
        { name: "Complete", options: ["Erledigt"] },
      ]),
      Fällig: schema("date"),
      Fach: schema("select", ["TGI", "OS", "WT", "RO", "PSE"]),
    },
  });
  const notes: [string, string, string, number][] = [
    ["OS", "Vorlesung", "01_Einfuehrung", -50],
    ["OS", "Vorlesung", "02_Prozesse", -43],
    ["OS", "Vorlesung", "03_Prozess-Scheduling", -36],
    ["OS", "Vorlesung", "04_Threads", -29],
    ["OS", "Zusammenfassung", "05_Synchronisation", -22],
    ["WT", "Zusammenfassung", "Kapitel_01_Vom_Verstaendnis_zur_Formelsprache", -45],
    ["WT", "Zusammenfassung", "Kapitel_02_Kombinatorik", -38],
    ["WT", "Zusammenfassung", "Kapitel_03_Wahrscheinlichkeitsraeume", -30],
    ["WT", "Tutorium", "Tutorium 5: Bedingte Wahrscheinlichkeit", -9],
    ["TGI", "Vorlesung", "Endliche Automaten", -48],
    ["TGI", "Vorlesung", "Reguläre Sprachen und Pumping-Lemma", -41],
    ["TGI", "Übung", "Übungsblatt 6 Notizen", -6],
    ["PSE", "Meeting", "Kickoff – Erstes Treffen", -40],
    ["PSE", "Meeting", "Sprint 02 – Meeting: Pflichtenheft & TODOs", -20],
    ["PSE", "Meeting", "Sprint 03 – Meeting", -7],
    ["PSE", "Zusammenfassung", "Zielbestimmungen", -25],
    ["RO", "Vorlesung", "Zahlendarstellung", -44],
    ["RO", "Vorlesung", "Pipelining", -15],
  ];
  const notePages: Record<string, MockPage> = {};
  for (const [modul, typ, title, d] of notes) {
    notePages[title] = addPage(
      s,
      s.sources[0].id,
      { Titel: val("title", title), Modul: val("select", modul), Typ: val("select", typ), Bereich: val("select", "Studium"), Datum: val("date", day(d)) },
      { edited: ts(d + 1), created: ts(d) },
    );
  }
  // Eine Zusammenfassung im üblichen Aufbau (fette Begriffe, Tabelle, Quellen) für „Karten aus Notion“
  const bold = (b: string, rest: string) => [
    { type: "text", text: { content: b }, plain_text: b, annotations: { bold: true } },
    { type: "text", text: { content: rest }, plain_text: rest, annotations: { bold: false } },
  ];
  const para = (type: string, rich: Json[]) => ({ object: "block", id: randomUUID(), type, has_children: false, [type]: { rich_text: rich } });
  const tbl = { object: "block", id: randomUUID(), type: "table", has_children: true, table: { table_width: 2, has_column_header: true, has_row_header: false } };
  const tr = (a: string, b: string) => ({ object: "block", id: randomUUID(), type: "table_row", has_children: false, table_row: { cells: [text(a), text(b)] } });
  const pip = notePages["Pipelining"];
  s.blocks[pip.id] = [
    block("heading_2", "1. Grundidee"),
    para("paragraph", bold("Pipelining:", " Mehrere Befehle werden überlappend in Stufen ausgeführt. [V, S. 3]")),
    para("bulleted_list_item", bold("Durchsatz:", " Im Idealfall ein Befehl pro Takt.")),
    para("bulleted_list_item", bold("Latenz:", " Ein einzelner Befehl wird nicht schneller.")),
    block("heading_2", "2. Hazards"),
    tbl,
    block("heading_2", "Quellen"),
    para("bulleted_list_item", bold("[V]", " Vorlesung 9, Pipelining.pdf")),
  ];
  s.blocks[tbl.id] = [tr("Hazard", "Ursache"), tr("Strukturhazard", "Zwei Stufen brauchen dieselbe Ressource"), tr("Datenhazard", "Ergebnis ist noch nicht geschrieben"), tr("Kontrollhazard", "Sprungziel steht noch nicht fest")];
  // Eine Stoffliste als normale Seite
  const outline = addPage(s, null, { title: val("title", "Stoffliste RO") }, { id: "33333333-3333-4333-8333-333333333333" });
  const k1 = block("heading_2", "Zahlendarstellung und Arithmetik");
  const k2 = block("heading_2", "Befehlssatzarchitektur");
  const k3 = block("heading_2", "Pipelining");
  const k4 = block("heading_2", "Caches und Speicherhierarchie");
  const sub = block("bulleted_list_item", "Hazards und Forwarding");
  s.blocks[outline.id] = [k1, block("bulleted_list_item", "Gleitkomma nach IEEE 754"), k2, k3, sub, k4, block("paragraph", "Alles aus Kapitel 1 bis 6.")];
  s.blocks[sub.id] = [block("bulleted_list_item", "Daten-Hazards"), block("bulleted_list_item", "Kontroll-Hazards")];
  // Lernkarten als Toggles
  const karten = addPage(s, null, { title: val("title", "Karteikarten OS") }, { id: "44444444-4444-4444-8444-444444444444" });
  const t1 = block("toggle", "Was ist ein Prozess?");
  const t2 = block("toggle", "Was macht der Dispatcher?");
  const t3 = block("heading_3", "Was ist Round Robin?", { is_toggleable: true });
  s.blocks[karten.id] = [t1, t2, t3, block("paragraph", "Seitenwechsel :: Auslagern einer Seite auf den Hintergrundspeicher"), block("paragraph", "Nur ein Hinweis ohne Antwort")];
  s.blocks[t1.id] = [block("paragraph", "Ein Programm in Ausführung mit eigenem Adressraum.")];
  s.blocks[t2.id] = [block("paragraph", "Er führt den Kontextwechsel aus."), block("bulleted_list_item", "Register sichern und laden")];
  s.blocks[t3.id] = [block("paragraph", "Reihum je eine Zeitscheibe pro Prozess.")];
  // Aufgaben
  const tasks: [string, string, string | null, string | null][] = [
    ["PSE: Entwurfsdokument Abschnitt 3", "In Arbeit", day(3), "PSE"],
    ["Bücher zurückgeben (KIT-Bib)", "Offen", day(5), null],
    ["OS Altklausur 2024 rechnen", "Offen", null, "OS"],
  ];
  for (const [title, status, due, fach] of tasks) {
    addPage(s, s.sources[1].id, { Aufgabe: val("title", title), Status: val("status", status), Fällig: val("date", due), Fach: val("select", fach) }, { edited: ts(-1) });
  }
  return s;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.argv[2] ?? 8091);
  const m = await startMockNotion(demoState(), port);
  console.log(`Notion-Attrappe läuft auf ${m.url} (Token: demo-token)`);
}
