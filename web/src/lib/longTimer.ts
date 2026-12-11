import type { TimeEntry } from "./types";

/** Ab so vielen Minuten fragt Orbit nach dem Stoppen nach, ob der Timer vergessen wurde. */
export const LONG_TIMER_MINUTES = 240;

/** Fragt nach, ob ein sehr langer Timer wirklich so lange lief. */
export function openLongTimerSheet(entry: TimeEntry) {
  window.dispatchEvent(new CustomEvent<TimeEntry>("orbit:long-timer", { detail: entry }));
}
