import { useEffect, useState, type ReactNode } from "react";
import { api, errorText, refreshAll, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { Link } from "../../lib/router";
import { currentSubscription, enablePush, isIos, isStandalone, pushSupported } from "../../lib/push";
import { ErrorBox, PageHead, Progress, Spinner } from "../../components/ui";
import { IconCheck, IconChevron, IconX } from "../../components/Icons";

export type CheckStatus = "ok" | "todo" | "warn" | "optional";
export interface SetupCheck {
  id: string;
  group: "basis" | "daten" | "optional";
  title: string;
  status: CheckStatus;
  detail: string;
  to?: string;
  doc?: string;
}
export interface SetupStatus {
  checks: SetupCheck[];
  required: { done: number; total: number };
  probed: boolean;
}

const GROUPS = [
  ["basis", "Grundlagen"],
  ["daten", "Deine Daten"],
  ["optional", "Optional"],
] as const;

/** Prüfungen, die nur dieses Gerät betreffen (Installation, Mitteilungen hier). */
function useDeviceChecks(): SetupCheck[] {
  const [sub, setSub] = useState<boolean | null>(null);
  useEffect(() => {
    currentSubscription().then(
      (s) => setSub(Boolean(s)),
      () => setSub(false),
    );
  }, []);
  const out: SetupCheck[] = [];
  if (isIos()) {
    out.push({
      id: "install",
      group: "basis",
      title: "Auf dem Home-Bildschirm",
      status: isStandalone() ? "ok" : "todo",
      detail: isStandalone() ? "Orbit läuft als App." : "In Safari auf Teilen tippen, dann „Zum Home-Bildschirm“. Danach Orbit von dort öffnen.",
    });
  }
  if (sub !== null && pushSupported()) {
    out.push({
      id: "push-here",
      group: "basis",
      title: "Mitteilungen auf diesem Gerät",
      status: sub ? "ok" : Notification.permission === "denied" ? "warn" : "todo",
      detail: sub ? "Aktiv." : Notification.permission === "denied" ? "Blockiert. In den Systemeinstellungen unter Mitteilungen für Orbit erlauben." : "Noch nicht eingeschaltet.",
    });
  }
  return out;
}

function StatusIcon({ s }: { s: CheckStatus }) {
  if (s === "ok")
    return (
      <span className="setup-ico ok" aria-label="erledigt">
        <IconCheck />
      </span>
    );
  if (s === "warn")
    return (
      <span className="setup-ico warn" aria-label="Problem">
        !
      </span>
    );
  return <span className={`setup-ico ${s}`} aria-label={s === "todo" ? "offen" : "optional"} />;
}

/** Prüfungen vom Server plus die für dieses Gerät, ohne Doppelungen. */
function useSetup() {
  const api_ = useApi<SetupStatus>("/setup");
  const device = useDeviceChecks();
  const hasDevicePush = device.some((d) => d.id === "push-here");
  const checks = [...device, ...(api_.data?.checks ?? [])].filter((c) => !(c.id === "push" && hasDevicePush));
  const required = checks.filter((c) => c.group !== "optional");
  return { ...api_, checks, required, done: required.filter((c) => c.status === "ok").length };
}

export function SetupPage() {
  const { data, error, reload, setData, checks, required, done } = useSetup();
  const [probing, setProbing] = useState(false);

  const probe = async () => {
    setProbing(true);
    try {
      setData(await api<SetupStatus>("/setup?probe=1"));
    } catch (e) {
      toast(errorText(e));
    } finally {
      setProbing(false);
    }
  };

  return (
    <>
      <PageHead title="Einrichtung" sub="Was schon läuft und was noch fehlt" backTo="/mehr">
        <button className="btn small" disabled={probing} onClick={() => void probe()}>
          {probing ? "Prüft …" : "Prüfen"}
        </button>
      </PageHead>
      {error && !data && <ErrorBox error={error} onRetry={reload} />}
      {!data && !error && <Spinner />}
      {data && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="grid">
            <div className="card">
              <div className="hstack between">
                <b>
                  {done} von {required.length} erledigt
                </b>
                {done === required.length && <span className="chip status-ok">Fertig</span>}
              </div>
              <div className="mt">
                <Progress value={required.length ? done / required.length : 0} />
              </div>
              <div className="small muted mt">
                Die Schritte stehen ausführlich in <code>docs/EINRICHTUNG.md</code> im Orbit-Ordner. Auf dem Server zeigt <code>./scripts/einrichten.sh</code> dieselbe Liste im Terminal.
              </div>
            </div>
            {GROUPS.slice(0, 1).map(([g, label]) => (
              <Group key={g} label={label} checks={checks.filter((c) => c.group === g)} />
            ))}
          </div>
          <div className="grid">
            {GROUPS.slice(1).map(([g, label]) => (
              <Group key={g} label={label} checks={checks.filter((c) => c.group === g)} />
            ))}
          </div>
        </div>
      )}
    </>
  );
}

function Group({ label, checks }: { label: string; checks: SetupCheck[] }) {
  if (!checks.length) return null;
  return (
    <div className="card flat">
      <div className="card-title" style={{ padding: "14px 16px 0" }}>
        {label}
      </div>
      <div className="list">
        {checks.map((c) => (
          <CheckRow key={c.id} c={c} />
        ))}
      </div>
    </div>
  );
}

function CheckRow({ c }: { c: SetupCheck }) {
  const action =
    c.id === "push-here" && c.status === "todo" ? (
      <button
        className="btn small primary"
        onClick={async () => {
          try {
            await enablePush();
            toast("Mitteilungen aktiviert");
            refreshAll();
            setTimeout(() => location.reload(), 600);
          } catch (e) {
            toast(errorText(e));
          }
        }}
      >
        Einschalten
      </button>
    ) : null;
  const body = (
    <>
      <StatusIcon s={c.status} />
      <div className="grow">
        <div className="title">{c.title}</div>
        <div className="meta" style={{ whiteSpace: "normal" }}>
          {c.detail}
        </div>
        {c.status !== "ok" && c.doc && (
          <div className="tiny muted" style={{ marginTop: 4 }}>
            Anleitung: {c.doc}
          </div>
        )}
      </div>
      {action ?? (c.to ? <IconChevron className="chev" /> : null)}
    </>
  );
  if (c.to && !action)
    return (
      <Link to={c.to} className="row tap setup-row">
        {body}
      </Link>
    );
  return <div className="row setup-row">{body}</div>;
}

/** Hinweis auf „Heute“, solange Grundlagen fehlen. Lässt sich ausblenden. */
export function SetupBanner({ fallback }: { fallback?: ReactNode }) {
  const { data, checks, required, done } = useSetup();
  const [hidden, setHidden] = useState(() => localStorage.getItem("orbit.hint.setup") === "1");
  if (!data) return null;
  const open = checks.filter((c) => c.group === "basis" && c.status !== "ok");
  if (hidden || open.length === 0) return <>{fallback}</>;
  return (
    <div className="card hstack" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
      <Link to="/mehr/einrichtung" className="grow" style={{ flex: 1, color: "inherit" }}>
        <b>
          Einrichtung: {done} von {required.length} erledigt
        </b>
        <div className="small muted" style={{ marginTop: 4 }}>
          Noch offen: {open.map((c) => c.title).join(", ")}.
        </div>
        <span className="btn small primary mt">Weiter einrichten</span>
      </Link>
      <button
        className="icon-btn"
        style={{ width: 30, height: 30, background: "transparent" }}
        aria-label="Hinweis ausblenden"
        onClick={() => {
          localStorage.setItem("orbit.hint.setup", "1");
          setHidden(true);
        }}
      >
        <IconX />
      </button>
    </div>
  );
}
