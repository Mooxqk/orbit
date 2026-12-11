/**
 * Aktionen, die ohne Netz gemerkt und später gesendet werden (z. B. im Hörsaal ohne Empfang).
 * Gespeichert im localStorage, gesendet in der ursprünglichen Reihenfolge mit dem Zeitpunkt der
 * Eingabe (X-Orbit-Sent-At) und einer festen Anfrage-ID, damit nichts doppelt ankommt.
 */
export type Method = "GET" | "POST" | "PUT" | "DELETE";

export interface OutboxItem {
  rid: string;
  path: string;
  method: Method;
  body?: unknown;
  sentAt: string;
  label: string;
}

const KEY = "orbit.outbox";

const RULES: [RegExp, Method, string][] = [
  [/^\/tasks$/, "POST", "Aufgabe anlegen"],
  [/^\/tasks\/\d+\/complete$/, "POST", "Aufgabe abhaken"],
  [/^\/tasks\/\d+\/reopen$/, "POST", "Aufgabe wieder öffnen"],
  [/^\/time\/start$/, "POST", "Timer starten"],
  [/^\/time\/stop$/, "POST", "Timer stoppen"],
  [/^\/time\/entries$/, "POST", "Zeit nachtragen"],
  [/^\/topics\/\d+$/, "PUT", "Thema abhaken"],
  [/^\/plan\/blocks\/\d+$/, "PUT", "Lernblock abhaken"],
  [/^\/cards\/\d+\/review$/, "POST", "Karte bewerten"],
  [/^\/practice$/, "POST", "Altklausur eintragen"],
];

export function queueLabel(path: string, method: Method): string | null {
  const p = path.split("?")[0];
  for (const [re, m, label] of RULES) if (m === method && re.test(p)) return label;
  return null;
}

export function readOutbox(): OutboxItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function write(items: OutboxItem[]) {
  localStorage.setItem(KEY, JSON.stringify(items));
  window.dispatchEvent(new CustomEvent("orbit:outbox", { detail: items.length }));
}

/** Merkt eine Aktion. Dieselbe Aktion zweimal (z. B. zweimal abhaken) wird nur einmal gemerkt. */
export function enqueue(item: OutboxItem): boolean {
  const items = readOutbox();
  const same = items.some((i) => i.path === item.path && i.method === item.method && JSON.stringify(i.body ?? null) === JSON.stringify(item.body ?? null) && i.path !== "/time/start");
  if (same) return false;
  write([...items, item]);
  return true;
}

export function removeFromOutbox(rid: string) {
  write(readOutbox().filter((i) => i.rid !== rid));
}

export function newRequestId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
