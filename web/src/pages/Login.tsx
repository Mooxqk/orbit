import { useState } from "react";
import { post, errorText } from "../lib/api";

export function Login({ passwordConfigured, onDone }: { passwordConfigured: boolean; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <img src={`${import.meta.env.BASE_URL}icons/icon-512.png`} alt="Orbit-Logo" />
      <h1>Orbit</h1>
      {!passwordConfigured && (
        <div className="warn-box" style={{ maxWidth: 340 }}>
          Noch kein Passwort eingerichtet. Setze <code>ORBIT_PASSWORD</code> in der <code>.env</code> auf dem Pi und starte Orbit neu.
        </div>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            await post("/auth/login", { password: pw });
            onDone();
          } catch (x) {
            setErr(errorText(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        <input className="input" type="password" autoComplete="current-password" placeholder="Passwort" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <button className="btn primary block" disabled={busy || !pw}>
          {busy ? "…" : "Anmelden"}
        </button>
        {err && <div className="status-bad small center">{err}</div>}
      </form>
    </div>
  );
}
