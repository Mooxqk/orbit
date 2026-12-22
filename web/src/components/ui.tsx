import { useEffect, useState, type ReactNode } from "react";
import { IconBack, IconGear, IconSearch } from "./Icons";
import { back, Link } from "../lib/router";

export function PageHead({ title, sub, children, backTo, gear = true }: { title: ReactNode; sub?: ReactNode; children?: ReactNode; backTo?: string; gear?: boolean }) {
  return (
    <>
      {backTo && (
        <button className="btn ghost" style={{ marginLeft: -10, marginBottom: -6 }} onClick={() => back(backTo)}>
          <IconBack /> Zurück
        </button>
      )}
      <div className="page-head">
        <div style={{ minWidth: 0 }}>
          <h1>{title}</h1>
          {sub && <div className="sub">{sub}</div>}
        </div>
        <div className="head-actions">
          {children}
          {gear && !backTo && (
            <button className="icon-btn only-phone" aria-label="Suchen" onClick={() => window.dispatchEvent(new CustomEvent("orbit:palette"))}>
              <IconSearch />
            </button>
          )}
          {gear && !backTo && (
            <Link to="/mehr" className="icon-btn only-phone" aria-label="Mehr und Einstellungen">
              <IconGear />
            </Link>
          )}
        </div>
      </div>
    </>
  );
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Lädt" />;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="warn-box hstack between">
      <span>{error}</span>
      {onRetry && (
        <button className="btn small" onClick={onRetry}>
          Erneut
        </button>
      )}
    </div>
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <label className="toggle" aria-label={label}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span />
    </label>
  );
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg" role="tablist">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? "on" : ""} onClick={() => onChange(o.value)} role="tab" aria-selected={o.value === value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Dot({ color }: { color: string }) {
  return <span className="dot" style={{ background: color }} />;
}

export function SubjectChip({ code, color }: { code: string; color: string }) {
  return (
    <span className="chip">
      <Dot color={color} />
      {code}
    </span>
  );
}

export function Progress({ value, color }: { value: number; color?: string }) {
  return (
    <div className="progress">
      <div style={{ width: `${Math.max(0, Math.min(100, value * 100))}%`, background: color ?? "var(--text)" }} />
    </div>
  );
}

export function StatusChip({ status }: { status: "ok" | "knapp" | "rueckstand" }) {
  const map = { ok: ["Im Plan", "status-ok"], knapp: ["Knapp", "status-warn"], rueckstand: ["Rückstand", "status-bad"] } as const;
  const [label, cls] = map[status];
  return <span className={`chip ${cls}`}>{label}</span>;
}

export function Toaster() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const h = (e: Event) => {
      setMsg((e as CustomEvent<string>).detail);
      clearTimeout(t);
      t = setTimeout(() => setMsg(null), 3200);
    };
    window.addEventListener("orbit:toast", h);
    return () => window.removeEventListener("orbit:toast", h);
  }, []);
  return msg ? (
    <div className="toast" role="status" onClick={() => setMsg(null)}>
      {msg}
    </div>
  ) : null;
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title?: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", h);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="grab" />
        {title && <h2>{title}</h2>}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      {label}
      {children}
      {hint && <span className="small muted">{hint}</span>}
    </label>
  );
}
