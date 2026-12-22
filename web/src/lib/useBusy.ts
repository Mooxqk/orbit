import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { busy, type BusySnapshot } from "./busy";

/** Stand aller laufenden Anfragen (für die Leiste oben). */
export function useBusy(): BusySnapshot {
  return useSyncExternalStore(busy.subscribe, busy.getSnapshot);
}

/**
 * Läuft diese Anfrage gerade? Sofort, ohne Verzögerung (für Knöpfe).
 * `key` wie in `busyKey`, z. B. "POST /plan/sync", oder ein regulärer Ausdruck.
 */
export function useRunning(key?: string | RegExp): boolean {
  return useSyncExternalStore(busy.subscribe, () => (key ? busy.isRunning(key) : false));
}

/**
 * Führt eine Aktion aus und sperrt sie, solange sie läuft: ein zweites Antippen tut nichts.
 * `pending` für Spinner und `disabled` am Knopf.
 */
export function useAction() {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const run = useCallback(async <T>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined;
    lock.current = true;
    setPending(true);
    try {
      return await fn();
    } finally {
      lock.current = false;
      setPending(false);
    }
  }, []);
  return { run, pending };
}
