import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText } from "./api";

const cache = new Map<string, unknown>();

/** Leert den Zwischenspeicher (nach Abmelden oder abgelaufener Sitzung, damit kein fremder Stand sichtbar bleibt). */
export function clearApiCache() {
  cache.clear();
  if (typeof caches !== "undefined") void caches.delete("orbit-api").catch(() => false);
}

/** Lädt einen API-Pfad, hält den letzten Stand im Speicher und lädt bei "orbit:refresh" oder beim Zurückkehren in die App neu. */
export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | undefined>(() => (path ? (cache.get(path) as T | undefined) : undefined));
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const current = useRef(path);
  current.current = path;
  // Läuft eine ältere Abfrage länger als eine neuere, darf sie deren Ergebnis nicht überschreiben
  const latest = useRef(0);

  const reload = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    const mine = ++latest.current;
    try {
      const d = await api<T>(path);
      if (mine !== latest.current) return;
      cache.set(path, d);
      if (current.current === path) {
        setData(d);
        setError(null);
      }
    } catch (e) {
      if (mine === latest.current && current.current === path) setError(errorText(e));
    } finally {
      if (mine === latest.current && current.current === path) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    if (path && cache.has(path)) setData(cache.get(path) as T);
    else {
      setData(undefined);
      // Kaltstart: den letzten Stand aus dem Offline-Speicher sofort zeigen, frische Daten folgen gleich
      if (path && typeof caches !== "undefined") {
        void caches
          .match(`/api${path}`, { cacheName: "orbit-api" })
          .then((r) => (r ? r.json() : undefined))
          .then((d) => {
            if (d !== undefined && !cache.has(path) && current.current === path) setData(d as T);
          })
          .catch(() => undefined);
      }
    }
    void reload();
  }, [path, reload]);

  useEffect(() => {
    const onRefresh = () => void reload();
    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    window.addEventListener("orbit:refresh", onRefresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("orbit:refresh", onRefresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload]);

  return { data, error, loading, reload, setData };
}

/** Tickt jede Sekunde (oder im angegebenen Takt) und liefert die aktuelle Zeit. */
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function useMedia(query: string) {
  const [match, setMatch] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const m = window.matchMedia(query);
    const h = () => setMatch(m.matches);
    m.addEventListener("change", h);
    return () => m.removeEventListener("change", h);
  }, [query]);
  return match;
}

export function useDebounced<T>(value: T, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
