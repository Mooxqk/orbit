import { useState } from "react";
import type { IliasFile, NotionStatus } from "../../lib/types";
import { act, post } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useStore } from "../../lib/store";
import { relDay } from "../../lib/format";
import { Empty, PageHead, Spinner, Toggle } from "../../components/ui";
import { BusyButton } from "../../components/Busy";

import { IconFile, IconRefresh } from "../../components/Icons";

function size(b: number) {
  if (b > 1e6) return `${(b / 1e6).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}

export function Ilias() {
  const [unread, setUnread] = useState(true);
  const { data } = useApi<{ files: IliasFile[]; configured: boolean; lastScan: { at: string } | null }>(`/ilias/files${unread ? "?unread=1" : ""}`);
  const { colorOf } = useStore();
  const { data: notion } = useApi<NotionStatus>("/notion/status");
  const notionReady = Boolean(notion?.configured && notion.notes);
  const groups = new Map<string, IliasFile[]>();
  for (const f of data?.files ?? []) groups.set(f.course, [...(groups.get(f.course) ?? []), f]);
  return (
    <>
      <PageHead title="ILIAS-Dateien" sub={data?.lastScan ? `Zuletzt geprüft ${new Date(data.lastScan.at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : undefined}>
        <BusyButton className="icon-btn" op="POST /ilias/scan" aria-label="Jetzt prüfen" onClick={() => void act(() => post("/ilias/scan"), "Ordner geprüft")}>
          <IconRefresh />
        </BusyButton>
      </PageHead>
      {!data ? (
        <Spinner />
      ) : !data.configured ? (
        <div className="card">
          <Empty>Kein ILIAS-Ordner eingebunden. PFERD auf dem Server einrichten und den Ordner in docker-compose als /ilias einbinden (siehe docs/EINRICHTUNG.md).</Empty>
        </div>
      ) : (
        <>
          <div className="hstack between card" style={{ marginBottom: 14 }}>
            <span>Nur ungelesene</span>
            <span className="hstack">
              {unread && (data.files.length ?? 0) > 0 && (
                <button className="btn small" onClick={() => void act(() => post("/ilias/read", { all: true }), "Alles als gelesen markiert")}>
                  Alle gelesen
                </button>
              )}
              <Toggle checked={unread} onChange={setUnread} />
            </span>
          </div>
          {data.files.length === 0 && (
            <div className="card">
              <Empty>{unread ? "Nichts Neues." : "Keine Dateien gefunden."}</Empty>
            </div>
          )}
          <div className="grid grid-2" style={{ alignItems: "start" }}>
            {[...groups.entries()].map(([course, files]) => (
              <div key={course} className="card flat">
                <div className="card-title" style={{ padding: "14px 16px 0" }}>
                  <span className="hstack" style={{ gap: 6, flexWrap: "nowrap" }}>
                    {files[0].subject_id && <span className="dot" style={{ background: colorOf(files[0].subject_id) }} />}
                    {course}
                  </span>
                  <span>{files.length}</span>
                </div>
                <div className="list">
                  {files.slice(0, 40).map((f) => (
                    <div key={f.id} className="row">
                      <a className="file-link" href={`/api/ilias/files/${f.id}/download`} target="_blank" rel="noreferrer" onClick={() => setTimeout(() => window.dispatchEvent(new CustomEvent("orbit:refresh")), 800)}>
                        <IconFile style={{ width: 20, height: 20, flex: "none", color: f.read_at ? "var(--text3)" : "var(--text)" }} />
                        <div className="grow" style={{ minWidth: 0 }}>
                          <div className="title ellipsis" style={{ fontWeight: f.read_at ? 400 : 600 }}>
                            {f.name}
                          </div>
                          <div className="meta ellipsis">
                            {f.rel_path.split("/").slice(1, -1).join(" / ") || "–"} · {size(f.size)} · {relDay(f.first_seen)}
                          </div>
                        </div>
                      </a>
                      {notionReady &&
                        (f.notion_url ? (
                          <a className="chip" href={f.notion_url} target="_blank" rel="noreferrer" title="Notiz in Notion öffnen">
                            Notiz ↗
                          </a>
                        ) : (
                          <button className="chip" title="Zusammenfassung in Notion anlegen" onClick={() => void act(() => post("/notion/summary", { iliasFileId: f.id }), "Notiz in Notion angelegt")}>
                            + Notiz
                          </button>
                        ))}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
