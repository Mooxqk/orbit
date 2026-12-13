import { hardHome } from "../lib/router";
import { Component, type ErrorInfo, type ReactNode } from "react";

/** Fängt Fehler beim Anzeigen einer Seite ab, damit nicht die ganze App leer bleibt. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[orbit] Anzeigefehler:", error, info.componentStack);
    // Nach einem Update fehlen alte Programmteile: einmal neu laden genügt
    if (/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(error.message) && !sessionStorage.getItem("orbit.reloaded")) {
      sessionStorage.setItem("orbit.reloaded", "1");
      location.reload();
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card" style={{ maxWidth: 520 }}>
        <b>Diese Seite ließ sich nicht anzeigen.</b>
        <div className="small muted mt">Deine Daten sind sicher. Meist hilft Neuladen. Wenn der Fehler bleibt, steht er im Log auf dem Server.</div>
        <pre className="tiny muted mt" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {this.state.error.message}
        </pre>
        <div className="hstack mt">
          <button className="btn primary small" onClick={() => location.reload()}>
            Neu laden
          </button>
          <button
            className="btn small"
            onClick={() => {
              this.setState({ error: null });
              hardHome();
            }}
          >
            Zur Startseite
          </button>
        </div>
      </div>
    );
  }
}
