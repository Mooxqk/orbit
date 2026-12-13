import { useState } from "react";
import { post, errorText } from "../lib/api";

export function Login({ passwordConfigured, askName, onDone }: { passwordConfigured: boolean; askName?: boolean; onDone: () => void }) {
  const [pw, setPw] = useState("");
  const [name, setName] = useState(() => localStorage.getItem("orbit.loginName") ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <div className="login">
      <img src={`${import.meta.env.BASE_URL}icons/icon-512.png`} alt="Orbit-Logo" />
      <h1>Orbit</h1>
      {!passwordConfigured && (
        <div className="warn-box" style={{ maxWidth: 340 }}>
          Noch kein Passwort eingerichtet. Setze <code>ORBIT_PASSWORD</code> in der <code>.env</code> auf dem Server und starte Orbit neu.
        </div>
      )}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setErr(null);
          try {
            await post("/auth/login", askName && name.trim() ? { name: name.trim(), password: pw } : { password: pw });
            if (askName) localStorage.setItem("orbit.loginName", name.trim());
            onDone();
          } catch (x) {
            setErr(errorText(x));
          } finally {
            setBusy(false);
          }
        }}
      >
        {askName && <input className="input" autoComplete="username" placeholder="Dein Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus={!name} />}
        <input className="input" type="password" autoComplete="current-password" placeholder="Passwort" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus={!askName || Boolean(name)} />
        <button className="btn primary block" disabled={busy || !pw}>
          {busy ? "…" : "Anmelden"}
        </button>
        {err && <div className="status-bad small center">{err}</div>}
      </form>
    </div>
  );
}
