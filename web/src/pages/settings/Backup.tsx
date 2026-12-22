import { useState } from "react";
import { act, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { relDay, hm } from "../../lib/format";
import { Empty, PageHead, Spinner } from "../../components/ui";
import { BusyButton } from "../../components/Busy";

import { IconDownload } from "../../components/Icons";

interface BackupInfo {
  name: string;
  bytes: number;
  at: string;
}

const mb = (bytes: number) => `${(bytes / 1_048_576).toFixed(1).replace(".", ",")} MB`;
const when = (iso: string) => `${relDay(iso)}, ${hm(iso)} Uhr`;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function BackupPage() {
  const { data } = useApi<{ last: BackupInfo | null; files: BackupInfo[]; keep: number }>("/backup");
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PageHead title="Sicherung" sub={data?.last ? `Zuletzt ${when(data.last.at)}` : undefined} backTo="/mehr" />
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="grid">
          <div className="card">
            <div className="card-title">Automatisch auf dem Server</div>
            <p className="small">
              Orbit sichert jede Nacht um 3:30 die ganze Datenbank (Zeiten, Themen, Karten, Aufgaben, Einstellungen) in den Ordner <code>data/backups</code> und behält{" "}
              {data?.keep ?? 14} Tage. Vor jedem Update, das die Datenbank umstellt, legt Orbit zusätzlich eine Kopie an.
            </p>
            <BusyButton
              className="btn mt"
              busy={busy}
              op="POST /backup"
              busyText="Sichere …"
              onClick={async () => {
                setBusy(true);
                await act(() => post("/backup"), "Gesichert");
                setBusy(false);
              }}
            >
              Jetzt sichern
            </BusyButton>
          </div>
          <div className="card">
            <div className="card-title">Kopie auf dieses Gerät</div>
            <p className="small">
              Gegen eine kaputte SD-Karte hilft nur eine Kopie woanders. Lade ab und zu eine herunter, am besten auf den Laptop oder in deine Cloud.
            </p>
            <a className="btn primary mt" href="/api/backup/download" download>
              <IconDownload /> Kopie herunterladen
            </a>
            <p className="tiny muted mt">
              Zurückspielen auf dem Server mit <code>./scripts/zurueckspielen.sh</code> (Anleitung: Einrichtung, Schritt 11). Der Stand davor bleibt dabei als Sicherung liegen.
            </p>
          </div>
        </div>
        <div className="card flat list">
          <div className="card-title" style={{ padding: "14px 16px 0" }}>
            Gespeicherte Sicherungen
          </div>
          {!data ? (
            <Spinner />
          ) : data.files.length === 0 ? (
            <div style={{ padding: "0 16px 14px" }}>
              <Empty>Noch keine Sicherung. Die erste entsteht beim nächsten Start oder heute Nacht, oder jetzt mit „Jetzt sichern“.</Empty>
            </div>
          ) : (
            data.files.map((f) => (
              <div key={f.name} className="row">
                <div className="grow">
                  <div className="title">{cap(when(f.at))}</div>
                  <div className="meta">
                    {f.name.startsWith("orbit-vor-update") ? "Vor einem Update" : f.name.startsWith("orbit-vor-zurueckspielen") ? "Vor dem Zurückspielen" : "Tagessicherung"} · {mb(f.bytes)}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}
