import { busy, busyKey, busyLabel, OUTBOX_KEY } from "./busy";
import { enqueue, newRequestId, queueLabel, readOutbox, removeFromOutbox, type Method, type OutboxItem } from "./outbox";

export class ApiError extends Error {
  /** Die Fehlermeldung steht schon in der Leiste oben (mit „Wiederholen“), ein Toast wäre doppelt. */
  reported = false;
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Die Aktion wurde ohne Netz gemerkt und wird später gesendet. */
export class QueuedError extends Error {
  constructor(public label: string) {
    super("Gemerkt. Orbit sendet es, sobald die Verbindung wieder steht.");
  }
}

/** Antwort, die nicht von Orbit selbst kommt (z. B. Fehlerseite des Tunnels, wenn der Pi aus ist). */
function unreachable(res: Response) {
  const ct = res.headers.get("content-type") ?? "";
  return res.status >= 500 && !ct.includes("application/json");
}

type ApiOpts = { method?: Method; body?: unknown };

/** Lange Aktionen (Planen, Abgleich, Sicherung …), die gerade laufen: ein zweites Antippen wartet auf dieselbe Antwort. */
const inflight = new Map<string, Promise<unknown>>();

/**
 * Ruft die API auf. Dauert die Anfrage länger als etwa 0,4 s, zeigt die Leiste oben das an (lib/busy.ts);
 * bei langen Aktionen mit Text, Sperre gegen Doppeltippen und „Wiederholen“ bei Fehlern.
 */
export function api<T = unknown>(path: string, opts: ApiOpts = {}): Promise<T> {
  const method: Method = opts.method ?? (opts.body !== undefined ? "POST" : "GET");
  const label = busyLabel(path, method);
  const key = busyKey(path, method);
  const same = label ? `${path}|${JSON.stringify(opts.body ?? null)}` : "";
  if (label) {
    const running = inflight.get(same);
    if (running) return running as Promise<T>;
  }
  const h = busy.begin(key, label);
  const p = send<T>(path, opts).then(
    (r) => {
      h.done();
      return r;
    },
    (e: unknown) => {
      if (e instanceof QueuedError) h.cancel();
      else {
        if (label && e instanceof ApiError) e.reported = true;
        h.fail(errorText(e), () => void api(path, opts).then(() => refreshAll(), () => undefined));
      }
      throw e;
    },
  );
  if (label) {
    inflight.set(same, p);
    const clear = () => void inflight.delete(same);
    p.then(clear, clear);
  }
  return p;
}

async function send<T>(path: string, opts: ApiOpts): Promise<T> {
  const method: Method = opts.method ?? (opts.body !== undefined ? "POST" : "GET");
  const rid = method === "GET" ? undefined : newRequestId();
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (rid) headers["x-orbit-request-id"] = rid;
  const label = rid ? queueLabel(path, method) : null;
  const remember = (): never => {
    const item: OutboxItem = { rid: rid!, path, method, body: opts.body, sentAt: new Date().toISOString(), label: label! };
    enqueue(item);
    throw new QueuedError(label!);
  };

  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, credentials: "same-origin" });
  } catch {
    if (label) remember();
    throw new ApiError(0, navigator.onLine ? "Orbit ist gerade nicht erreichbar. Läuft der Server?" : "Keine Verbindung. Bist du online?");
  }
  if (label && unreachable(res)) remember();
  if (res.status === 401 && !path.startsWith("/auth")) {
    window.dispatchEvent(new CustomEvent("orbit:unauthorized"));
  }
  const ct = res.headers.get("content-type") ?? "";
  const data = ct.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = typeof data === "object" && data && "error" in data ? String((data as { error: unknown }).error) : unreachable(res) ? "Orbit ist gerade nicht erreichbar. Läuft der Server?" : `Fehler ${res.status}`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>(path, { method: "POST", body });
export const put = <T = unknown>(path: string, body: unknown) => api<T>(path, { method: "PUT", body });
export const del = <T = unknown>(path: string) => api<T>(path, { method: "DELETE" });

/** Alle offenen Ansichten neu laden (z. B. nach einer Änderung). */
export function refreshAll() {
  window.dispatchEvent(new CustomEvent("orbit:refresh"));
}

export function toast(message: string) {
  window.dispatchEvent(new CustomEvent("orbit:toast", { detail: message }));
}

export function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

/** Zeigt einen Fehler als Toast, außer die Leiste oben meldet ihn schon (lange Aktionen). */
export function toastError(e: unknown) {
  if (e instanceof ApiError && e.reported) return;
  toast(errorText(e));
}

/** Ergebnis einer gemerkten Aktion: hat keine Daten, zählt aber als angenommen. */
export const QUEUED = Object.freeze({ queued: true });

/** Führt eine Aktion aus, zeigt Fehler als Toast und lädt danach alles neu. */
export async function act<T>(fn: () => Promise<T>, success?: string): Promise<T | undefined> {
  try {
    const r = await fn();
    if (success) toast(success);
    refreshAll();
    return r;
  } catch (e) {
    toastError(e);
    // Ohne Netz gemerkt: für den Aufrufer wie Erfolg (Eingabe leeren, Fenster schließen)
    if (e instanceof QueuedError) return QUEUED as T;
    return undefined;
  }
}

let flushing: Promise<number> | null = null;

/**
 * Sendet gemerkte Aktionen der Reihe nach. Bricht ab, sobald Orbit wieder nicht erreichbar ist.
 * Liefert die Zahl der übertragenen Aktionen.
 */
export function flushOutbox(): Promise<number> {
  if (flushing) return flushing;
  const h = busy.begin(OUTBOX_KEY, { text: "Gemerkte Änderungen werden gesendet …" });
  flushing = (async () => {
    let sent = 0;
    const failed: string[] = [];
    for (const item of readOutbox()) {
      let res: Response;
      try {
        res = await fetch(`/api${item.path}`, {
          method: item.method,
          headers: { "content-type": "application/json", "x-orbit-request-id": item.rid, "x-orbit-sent-at": item.sentAt },
          body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
          credentials: "same-origin",
        });
      } catch {
        break;
      }
      if (unreachable(res)) break;
      if (res.status === 401) {
        window.dispatchEvent(new CustomEvent("orbit:unauthorized"));
        break;
      }
      removeFromOutbox(item.rid);
      if (res.ok) sent++;
      else {
        let msg = `Fehler ${res.status}`;
        try {
          const j = await res.json();
          if (j?.error) msg = String(j.error);
        } catch {
          /* egal */
        }
        failed.push(`${item.label} (${msg})`);
      }
    }
    if (sent > 0) {
      toast(sent === 1 ? "Gemerkte Aktion gesendet" : `${sent} gemerkte Aktionen gesendet`);
      refreshAll();
    }
    if (failed.length) setTimeout(() => toast(`Nicht übernommen: ${failed.join(", ")}`), sent > 0 ? 3400 : 0);
    return sent;
  })().finally(() => {
    flushing = null;
    h.done();
  });
  return flushing;
}
