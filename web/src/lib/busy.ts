/**
 * Zähler für laufende Anfragen, damit Orbit zeigen kann, wenn im Hintergrund etwas lädt oder rechnet.
 *
 * - Jede Anfrage des API-Clients meldet sich hier an (`begin`) und wieder ab (`done`/`fail`).
 * - Die Anzeige (BusyBar) erscheint erst, wenn eine Anfrage länger als `showAfter` (400 ms) dauert.
 *   Schnelle Anfragen lösen nichts aus, damit nichts flackert. Nach dem Ende bleibt sie kurz stehen.
 * - Knöpfe fragen dagegen mit `isRunning` ohne Verzögerung, ob ihre Aktion läuft (Spinner, Sperre).
 * - Lange Aktionen haben eine Beschriftung („Lernplan wird berechnet …“). Scheitert eine, bleibt eine
 *   Meldung mit „Wiederholen“ stehen, bis sie geschlossen wird.
 *
 * Absichtlich ohne Browser-Bezug (nur Timer), damit es sich testen lässt (server/test/busy.test.ts).
 */

export interface BusyLabel {
  /** Text während des Wartens, z. B. „Lernplan wird berechnet …“ */
  text: string;
  /** Meldung nach dem Ende, wenn die Aktion sichtbar lief. Ohne Angabe bleibt es still (die Seite meldet selbst). */
  done?: string;
  /** Bei Fehlern „Wiederholen“ anbieten (Standard: ja) */
  retry?: boolean;
  /** Anfang der Fehlermeldung, z. B. „Kalender-Abgleich fehlgeschlagen“ (sonst „<Text> ging nicht“) */
  failed?: string;
}

export interface Notice {
  id: number;
  kind: "done" | "error";
  text: string;
  retry?: () => void;
}

export interface BusySnapshot {
  /** Schlüssel aller laufenden Anfragen, sofort und ohne Verzögerung (für Knöpfe) */
  running: readonly string[];
  /** Mindestens eine Anfrage dauert länger als `showAfter` (oder ist eben erst fertig geworden) */
  visible: boolean;
  /** Beschriftung der zuletzt gestarteten sichtbaren Aktion */
  text: string | null;
  /** Etwas läuft schon auffällig lange */
  slow: boolean;
  /** Letzte Meldung (fertig oder fehlgeschlagen) */
  notice: Notice | null;
}

export interface BusyHandle {
  /** Die Anfrage ist fertig. */
  done(): void;
  /** Die Anfrage ist gescheitert. Hat sie eine Beschriftung, bleibt eine Meldung stehen. */
  fail(message: string, retry?: () => void): void;
  /** Die Anfrage zählt nicht (z. B. ohne Netz gemerkt), ohne Meldung. */
  cancel(): void;
}

export interface BusyTiming {
  showAfter: number;
  slowAfter: number;
  linger: number;
  doneFor: number;
}

export const DEFAULT_TIMING: BusyTiming = { showAfter: 400, slowAfter: 8000, linger: 350, doneFor: 3500 };

/** Schlüssel für das Senden gemerkter Änderungen (Offline-Warteschlange) */
export const OUTBOX_KEY = "outbox";

interface Op {
  key: string;
  label?: BusyLabel;
  shown: boolean;
  slow: boolean;
  seq: number;
  timers: ReturnType<typeof setTimeout>[];
}

export class BusyTracker {
  private ops = new Map<number, Op>();
  private nextId = 1;
  private noticeId = 1;
  private listeners = new Set<() => void>();
  private notice: Notice | null = null;
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  private lingerTimer: ReturnType<typeof setTimeout> | undefined;
  private lingering = false;
  private snap: BusySnapshot = { running: [], visible: false, text: null, slow: false, notice: null };

  constructor(private timing: BusyTiming = DEFAULT_TIMING) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  /** Stabiler Verweis, solange sich nichts ändert (für useSyncExternalStore). */
  getSnapshot = () => this.snap;

  isRunning(key: string | RegExp): boolean {
    return this.snap.running.some((k) => (typeof key === "string" ? k === key : key.test(k)));
  }

  begin(key: string, label?: BusyLabel): BusyHandle {
    const id = this.nextId++;
    const op: Op = { key, label, shown: false, slow: false, seq: id, timers: [] };
    this.ops.set(id, op);
    // Ein neuer Versuch räumt die alte Fehlermeldung zu derselben Aktion weg
    if (this.notice?.kind === "error" && this.noticeKey === key) this.setNotice(null);
    op.timers.push(
      setTimeout(() => {
        op.shown = true;
        this.lingering = false;
        this.emit();
      }, this.timing.showAfter),
      setTimeout(() => {
        op.slow = true;
        this.emit();
      }, this.timing.slowAfter),
    );
    this.emit();
    let ended = false;
    const end = (): Op | null => {
      if (ended) return null;
      ended = true;
      op.timers.forEach(clearTimeout);
      this.ops.delete(id);
      return op;
    };
    return {
      done: () => {
        const o = end();
        if (!o) return;
        if (o.shown && o.label?.done) this.setNotice({ id: this.noticeId++, kind: "done", text: o.label.done }, key, this.timing.doneFor);
        this.afterEnd(o);
      },
      fail: (message, retry) => {
        const o = end();
        if (!o) return;
        if (o.label) {
          const again = o.label.retry === false ? undefined : retry;
          this.setNotice({ id: this.noticeId++, kind: "error", text: `${o.label.failed ?? `${stripDots(o.label.text)} ging nicht`}: ${message}`, retry: again }, key);
        }
        this.afterEnd(o);
      },
      cancel: () => {
        const o = end();
        if (o) this.afterEnd(o);
      },
    };
  }

  dismissNotice() {
    this.setNotice(null);
  }

  private noticeKey = "";

  private setNotice(n: Notice | null, key = "", clearAfter?: number) {
    clearTimeout(this.noticeTimer);
    this.notice = n;
    this.noticeKey = key;
    if (n && clearAfter) {
      this.noticeTimer = setTimeout(() => {
        if (this.notice?.id === n.id) {
          this.notice = null;
          this.emit();
        }
      }, clearAfter);
    }
    this.emit();
  }

  /** Eine sichtbare Anfrage ist zu Ende: die Leiste bleibt noch kurz, damit sie nicht aufblitzt. */
  private afterEnd(o: Op) {
    if (o.shown && ![...this.ops.values()].some((x) => x.shown)) {
      this.lingering = true;
      clearTimeout(this.lingerTimer);
      this.lingerTimer = setTimeout(() => {
        this.lingering = false;
        this.emit();
      }, this.timing.linger);
    }
    this.emit();
  }

  private emit() {
    const ops = [...this.ops.values()];
    const shown = ops.filter((o) => o.shown);
    const labelled = shown.filter((o) => o.label).sort((a, b) => b.seq - a.seq)[0];
    const next: BusySnapshot = {
      running: ops.map((o) => o.key),
      visible: shown.length > 0 || this.lingering,
      text: labelled?.label?.text ?? null,
      slow: shown.some((o) => o.slow),
      notice: this.notice,
    };
    const s = this.snap;
    const same =
      s.visible === next.visible &&
      s.text === next.text &&
      s.slow === next.slow &&
      s.notice === next.notice &&
      s.running.length === next.running.length &&
      s.running.every((k, i) => k === next.running[i]);
    if (same) return;
    this.snap = next;
    this.listeners.forEach((fn) => fn());
  }
}

function stripDots(text: string) {
  return text.replace(/\s*(…|\.{3})\s*$/, "");
}

/** Der gemeinsame Zähler der App. */
export const busy = new BusyTracker();

type BusyMethod = "GET" | "POST" | "PUT" | "DELETE";

/** Aktionen, die Sekunden dauern können: mit Text in der Leiste und gegen Doppeltippen gesperrt. */
const LABELS: [BusyMethod, RegExp, BusyLabel][] = [
  // Lernplan: rechnen, mit Google Calendar abgleichen
  ["GET", /^\/plan\/preview$/, { text: "Lernplan wird berechnet …", retry: false, failed: "Lernplan konnte nicht berechnet werden" }],
  ["POST", /^\/plan\/apply$/, { text: "Lernplan wird berechnet und im Kalender eingetragen …", failed: "Lernplan konnte nicht übernommen werden" }],
  ["POST", /^\/plan\/sync$/, { text: "Kalender wird abgeglichen …", failed: "Kalender-Abgleich fehlgeschlagen" }],
  ["POST", /^\/plan\/rescue$/, { text: "Lernplan wird neu berechnet …", failed: "Lernplan konnte nicht neu berechnet werden" }],
  ["POST", /^\/plan\/extra-days$/, { text: "Lernplan wird neu berechnet …", failed: "Lernplan konnte nicht neu berechnet werden" }],
  ["POST", /^\/plan\/days-off$/, { text: "Lernplan wird neu berechnet …", failed: "Lernplan konnte nicht neu berechnet werden" }],
  ["POST", /^\/plan\/blocks\/\d+\/skip$/, { text: "Lernplan wird neu berechnet …", failed: "Lernplan konnte nicht neu berechnet werden" }],
  ["PUT", /^\/plan\/rules$/, { text: "Lernregeln werden gespeichert und der Plan angepasst …", failed: "Lernregeln konnten nicht gespeichert werden" }],
  ["GET", /^\/google\/calendars$/, { text: "Kalender werden bei Google abgefragt …", retry: false, failed: "Kalenderliste konnte nicht geladen werden" }],
  // Notion, ILIAS, Sicherung
  ["POST", /^\/notion\/sync$/, { text: "Notion wird abgeglichen …", failed: "Notion-Abgleich fehlgeschlagen" }],
  ["PUT", /^\/notion\/(notes|tasks)$/, { text: "Notion wird eingelesen …", failed: "Notion konnte nicht eingelesen werden" }],
  ["POST", /^\/ilias\/scan$/, { text: "ILIAS wird durchsucht …", failed: "ILIAS-Prüfung fehlgeschlagen" }],
  ["POST", /^\/backup$/, { text: "Sicherung wird erstellt …", failed: "Sicherung fehlgeschlagen" }],
  // Bib-Platz, Mensa
  ["POST", /^\/library\/anny\/run$/, { text: "Bib-Platz wird gesucht und gebucht …", failed: "Bib-Buchung fehlgeschlagen" }],
  ["PUT", /^\/library\/anny\/session$/, { text: "Anmeldung bei anny wird geprüft …", failed: "Anmeldung bei anny fehlgeschlagen" }],
  ["POST", /^\/mensa\/refresh$/, { text: "Speiseplan wird geladen …", failed: "Speiseplan konnte nicht geladen werden" }],
];

export function busyLabel(path: string, method: BusyMethod): BusyLabel | undefined {
  const p = path.split("?")[0];
  return LABELS.find(([m, re]) => m === method && re.test(p))?.[2];
}

/** Schlüssel einer Anfrage, auch für `<BusyButton op="POST /plan/sync">`. */
export function busyKey(path: string, method: BusyMethod): string {
  return `${method} ${path.split("?")[0]}`;
}
