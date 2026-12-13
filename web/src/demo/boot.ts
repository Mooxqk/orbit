/**
 * Beispielansicht (npm run build:demo): Orbit ohne Server, mit aufgenommenen Daten aus der Demo.
 * - Die Uhr steht auf dem Zeitpunkt der Aufnahme und läuft von dort weiter.
 * - Lesende Anfragen kommen aus demo-data.json. Timer, Lernblöcke, Aufgaben und Karten lassen sich
 *   im Arbeitsspeicher ausprobieren (state.ts), alles andere lehnt die Beispielansicht freundlich ab.
 * - Speicher (localStorage) nur im Arbeitsspeicher, damit jeder Besuch frisch beginnt.
 * Dieses Modul muss als erstes geladen werden (main.tsx).
 */
import { demoMutation } from "./state";

export const DEMO = import.meta.env.VITE_DEMO === "1";

interface DemoData {
  responses: Record<string, unknown>;
}

export const DEMO_NOTE = "Das geht in der Beispielansicht nicht, auf deinem Server schon.";

let dataPromise: Promise<DemoData> | null = null;
export let demoLabel = "";

function installClock(nowIso: string) {
  const RealDate = Date;
  const offset = RealDate.parse(nowIso) - RealDate.now();
  class DemoDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [string]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  (globalThis as { Date: DateConstructor }).Date = DemoDate as unknown as DateConstructor;
}

function installMemoryStorage() {
  const m = new Map<string, string>();
  const mem: Storage = {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: (i) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
  try {
    Object.defineProperty(window, "localStorage", { value: mem, configurable: true });
  } catch {
    /* bleibt beim echten Speicher */
  }
  mem.setItem("orbit.authed", "1");
  mem.setItem("orbit.name", "Max");
  // Hinweise zu Pi, Installation und Mitteilungen gehören nicht in die Beispielansicht
  for (const k of ["setup", "install", "push"]) mem.setItem(`orbit.hint.${k}`, "1");
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function lookup(d: DemoData, path: string, search: string): unknown {
  const r = d.responses;
  if (`${path}${search}` in r) return r[`${path}${search}`];
  if (path === "/api/search") return [];
  if (path in r) return r[path];
  // gleiche Adresse mit anderen Parametern (z. B. andere Woche): die erste Aufnahme nehmen
  const key = Object.keys(r).find((k) => k.split("?")[0] === path);
  return key ? r[key] : undefined;
}

function installFetch() {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!url.startsWith("/api")) {
      // eigene Dateien relativ laden (die Seite liegt nicht unter /)
      return realFetch(url.startsWith("/") ? `.${url}` : input, init);
    }
    const d = await dataPromise!;
    const u = new URL(url, "http://demo");
    const method = (init?.method ?? "GET").toUpperCase();
    await new Promise((r) => setTimeout(r, 120));
    if (method === "GET") {
      const hit = lookup(d, u.pathname, u.search);
      return hit === undefined ? json(404, { error: "Das ist in der Beispielansicht nicht enthalten." }) : json(200, hit);
    }
    let body: Record<string, unknown> = {};
    try {
      body = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    } catch {
      /* kein JSON */
    }
    const done = demoMutation(d.responses, method, u.pathname, body);
    return done ? json(done[0], done[1]) : json(403, { error: DEMO_NOTE });
  };
}

if (DEMO) {
  installMemoryStorage();
  // Einzeldatei (orbit-beispiel.html): Daten stehen in der Seite, sonst neben der Seite als demo-data.json
  const inline = document.getElementById("demo-data")?.textContent;
  dataPromise = inline ? Promise.resolve(JSON.parse(inline) as DemoData) : fetch("./demo-data.json").then((r) => r.json() as Promise<DemoData>);
  // Die Uhr muss stehen, bevor die App rechnet (Zeitpunkt der Aufnahme, beim Bauen festgelegt)
  const now = import.meta.env.VITE_DEMO_NOW as string | undefined;
  if (now) installClock(now);
  demoLabel = (import.meta.env.VITE_DEMO_LABEL as string | undefined) ?? "";
  installFetch();
}
