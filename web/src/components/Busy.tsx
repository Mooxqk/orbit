import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";
import { busy } from "../lib/busy";
import { useBusy, useRunning } from "../lib/useBusy";

/**
 * Schmale Leiste ganz oben, solange etwas länger als etwa 0,4 s lädt oder rechnet, mit Text bei langen Aktionen
 * („Lernplan wird berechnet …“). Darunter die Meldung, wenn etwas fertig ist oder schiefging (mit „Wiederholen“).
 * Der Bereich mit role="status" steht immer im Dokument, damit Vorlesehilfen Änderungen ansagen.
 */
export function BusyBar() {
  const { visible, text, slow, notice } = useBusy();

  // Die Seite gilt für Vorlesehilfen als „beschäftigt“, solange die Leiste läuft
  useEffect(() => {
    const main = document.querySelector("main");
    if (!main) return;
    if (visible) main.setAttribute("aria-busy", "true");
    else main.removeAttribute("aria-busy");
    return () => main.removeAttribute("aria-busy");
  }, [visible]);

  const shown = visible ? (slow ? `${text ?? "Lädt"} Das dauert länger als sonst.` : (text ?? "Lädt …")) : "";
  return (
    <>
      <div className={`busy-bar${visible ? " on" : ""}`} aria-hidden="true">
        <i />
      </div>
      <div className="busy-live" role="status" aria-live="polite">
        {notice ? (
          <div className={`busy-pill ${notice.kind}`}>
            <span>{notice.text}</span>
            {notice.retry && (
              <button
                className="btn small"
                onClick={() => {
                  const retry = notice.retry;
                  busy.dismissNotice();
                  retry?.();
                }}
              >
                Wiederholen
              </button>
            )}
            {notice.kind === "error" && (
              <button className="btn small ghost" onClick={() => busy.dismissNotice()}>
                Schließen
              </button>
            )}
          </div>
        ) : visible && text ? (
          <div className="busy-pill">
            <span className="busy-dot" aria-hidden="true" />
            <span>{slow ? `${text} Das dauert länger als sonst.` : text}</span>
          </div>
        ) : (
          <span className="sr-only">{shown}</span>
        )}
      </div>
    </>
  );
}

type BusyButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** Läuft gerade etwas (eigener Zustand) */
  busy?: boolean;
  /** Oder: diese Anfrage läuft, z. B. "POST /plan/sync" (siehe busyKey) */
  op?: string | RegExp;
  /** Text, solange es läuft (sonst bleibt der Text stehen) */
  busyText?: ReactNode;
  children?: ReactNode;
};

/** Knopf mit kleinem Spinner und Sperre, solange seine Aktion läuft. */
export function BusyButton({ busy: on, op, busyText, className = "btn", disabled, children, ...rest }: BusyButtonProps) {
  const running = useRunning(op);
  const wait = Boolean(on) || running;
  return (
    <button {...rest} className={`${className}${wait ? " busy" : ""}`} disabled={disabled || wait} aria-busy={wait || undefined}>
      {wait && <span className="btn-spin" aria-hidden="true" />}
      {wait ? (busyText ?? (className.includes("icon-btn") ? null : children)) : children}
    </button>
  );
}
