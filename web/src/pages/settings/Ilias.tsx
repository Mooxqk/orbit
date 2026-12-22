import { useEffect, useState } from "react";
import type { IliasFile, IliasKind, NotionStatus, PferdStatus } from "../../lib/types";
import { act, post, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { useStore } from "../../lib/store";
import { hm, relDay } from "../../lib/format";
import { Empty, PageHead, Spinner, Toggle } from "../../components/ui";
import { BusyButton } from "../../components/Busy";

import { IconFile, IconRefresh } from "../../components/Icons";

function size(b: number) {
  if (b > 1e6) return `${(b / 1e6).toFixed(1).replace(".", ",")} MB`;
  return `${Math.max(1, Math.round(b / 1e3))} KB`;
}

const KIND_LABEL: Record<IliasKind, string> = {
  slides: "Folien",
  script: "Skript",
  sheet: "Übungsblatt",
  sheet_solution: "Lösung",
  exam: "Klausur",
  exam_solution: "Klausurlösung",
  tutorial: "Tutorium",
  link: "Link",
  other: "Sonstiges",
};

const FILTERS: { id: IliasKind | ""; label: string }[] = [
  { id: "", label: "Alle" },
  { id: "slides", label: "Folien" },
  { id: "sheet", label: "Blätter" },
  { id: "sheet_solution", label: "Lösungen" },
  { id: "exam", label: "Klausuren" },
];

const when = (iso: string) => `${relDay(iso)} um ${hm(iso)} Uhr`;

function dateCount(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

/** Eine Zeile zum letzten PFERD-Lauf: „Zuletzt heute um 09:12 Uhr geprüft: 2 neue Dateien“ */
function lastRunLine(s: PferdStatus) {
  if (!s.finishedAt) return null;
  const news = [s.added && dateCount(s.added, "neue Datei", "neue Dateien"), s.changed && dateCount(s.changed, "geänderte Datei", "geänderte Dateien"), s.deleted && dateCount(s.deleted, "gelöschte Datei", "gelöschte Dateien")].filter(Boolean) as string[];
  return `Zuletzt ${when(s.finishedAt)} bei ILIAS nachgesehen: ${news.length ? news.join(", ") : "nichts Neues"}.`;
}

function StatusCard({ s }: { s: PferdStatus }) {
  const running = s.state === "laeuft";
  const [busy, setBusy] = useState(false);
  // Während PFERD läuft, alle paar Sekunden nachsehen
  useEffect(() => {
    if (!running && !s.runRequested) return;
    const t = setInterval(() => window.dispatchEvent(new CustomEvent("orbit:refresh")), 5000);
    return () => clearInterval(t);
  }, [running, s.runRequested]);

  const start = async () => {
    setBusy(true);
    await act(() => post("/ilias/run"), "PFERD startet gleich");
    setBusy(false);
  };
  const line = lastRunLine(s);
  return (
    <div className="card" style={{ marginBottom: 14 }}>
      <div className="hstack between" style={{ alignItems: "flex-start", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div className="card-title" style={{ marginBottom: 4 }}>
            PFERD
            {s.state === "wartet" && s.ok && <span className="chip" style={{ marginLeft: 8 }}>läuft nach Plan</span>}
            {running && <span className="chip" style={{ marginLeft: 8 }}>läuft gerade</span>}
            {s.runRequested && !running && <span className="chip" style={{ marginLeft: 8 }}>startet gleich</span>}
          </div>
          {running && s.startedAt && <div className="meta">Seit {hm(s.startedAt)} Uhr unterwegs. Neue Dateien erscheinen danach hier.</div>}
          {!running && line && <div className="meta">{line}</div>}
          {!running && s.state === "wartet" && s.nextRunAt && <div className="meta">Nächster Lauf {when(s.nextRunAt)}{s.trigger === "manuell" ? "" : "."}</div>}
          {s.state === "pausiert" && <div className="meta">Pausiert, bis du die Zugangsdaten änderst oder „Jetzt prüfen“ drückst.</div>}
        </div>
        <button className="btn small" disabled={busy || running || s.runRequested || s.state === "ohne-config"} onClick={() => void start()}>
          <IconRefresh style={{ width: 16, height: 16, marginRight: 6, verticalAlign: -3 }} />
          Jetzt prüfen
        </button>
      </div>
      {s.problem && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--line, rgba(127,127,127,.25))" }}>
          <div className="status-bad" style={{ fontWeight: 600 }}>
            {s.problem.title}
          </div>
          <div className="meta" style={{ marginTop: 4 }}>
            {s.problem.hint}
          </div>
          {s.tail.length > 0 && (
            <details style={{ marginTop: 8 }}>
              <summary className="meta" style={{ cursor: "pointer" }}>
                Meldung von PFERD
              </summary>
              <pre className="meta" style={{ whiteSpace: "pre-wrap", wordBreak: "break-word", margin: "6px 0 0", fontSize: 12 }}>
                {s.tail.slice(-12).join("\n")}
              </pre>
            </details>
          )}
        </div>
      )}
      {s.textBacklog > 0 && (
        <div className="meta" style={{ marginTop: 10 }}>
          Orbit liest gerade die Texte der PDFs für die Suche ({s.textBacklog} noch offen).
        </div>
      )}
    </div>
  );
}

export function Ilias() {
  const [unread, setUnread] = useState(true);
  const [kind, setKind] = useState<IliasKind | "">("");
  const qs = [unread ? "unread=1" : "", kind ? `kind=${kind}` : ""].filter(Boolean).join("&");
  const { data } = useApi<{ files: IliasFile[]; configured: boolean; lastScan: { at: string } | null; unmatched?: { course: string; files: number }[] }>(`/ilias/files${qs ? `?${qs}` : ""}`);
  const { data: pferd } = useApi<PferdStatus>("/ilias/status");
  const { colorOf } = useStore();
  const { data: notion } = useApi<NotionStatus>("/notion/status");
  const notionReady = Boolean(notion?.configured && notion.notes);
  const groups = new Map<string, IliasFile[]>();
  for (const f of data?.files ?? []) groups.set(f.course, [...(groups.get(f.course) ?? []), f]);

  const makeSheet = async (f: IliasFile) => {
    const r = await act(() => post<{ created: boolean; sheet: { title: string; due_at: string | null } }>(`/ilias/files/${f.id}/sheet`));
    if (r) {
      const due = r.sheet.due_at ? `, Abgabe ${relDay(r.sheet.due_at)}` : "";
      toast(r.created ? `${r.sheet.title} angelegt${due}` : `${r.sheet.title} gibt es schon${due}`);
    }
  };

  return (
    <>
      <PageHead title="ILIAS-Dateien" sub={data?.lastScan ? `Ordner zuletzt eingelesen ${new Date(data.lastScan.at).toLocaleString("de-DE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : undefined}>
        {!pferd?.available && (
          <BusyButton className="icon-btn" op="POST /ilias/scan" aria-label="Ordner neu einlesen" onClick={() => void act(() => post("/ilias/scan"), "Ordner eingelesen")}>
            <IconRefresh />
          </BusyButton>
        )}
      </PageHead>
      {pferd?.available && <StatusCard s={pferd} />}
      {!data ? (
        <Spinner />
      ) : !data.configured ? (
        <div className="card">
          <Empty>Kein ILIAS-Ordner eingebunden. PFERD auf dem Server einrichten und den Ordner in docker-compose als /ilias einbinden (siehe docs/EINRICHTUNG.md).</Empty>
        </div>
      ) : (
        <>
          {(data.unmatched?.length ?? 0) > 0 && (
            <div className="card" style={{ marginBottom: 14 }}>
              <div className="meta">
                Keinem Fach zugeordnet: {data.unmatched!.map((u) => `${u.course} (${dateCount(u.files, "Datei", "Dateien")})`).join(", ")}. Trag den Ordnernamen beim Fach unter „ILIAS-Ordner erkennen“ ein, dann gibt es Mitteilungen und Blätter auch dafür.
              </div>
            </div>
          )}
          <div className="hstack between card" style={{ marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
            <span className="seg" role="group" aria-label="Art der Datei" style={{ overflowX: "auto", maxWidth: "100%" }}>
              {FILTERS.map((f) => (
                <button key={f.id} className={kind === f.id ? "on" : ""} onClick={() => setKind(f.id)}>
                  {f.label}
                </button>
              ))}
            </span>
            <span className="hstack">
              <span>Nur ungelesene</span>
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
                            {f.kind && f.kind !== "other" ? `${KIND_LABEL[f.kind]} · ` : ""}
                            {f.rel_path.split("/").slice(1, -1).join(" / ") || "–"} · {size(f.size)} · {relDay(f.first_seen)}
                          </div>
                        </div>
                      </a>
                      {f.kind === "sheet" && f.subject_id && (
                        <button className="chip" title="Aus dieser Datei ein Übungsblatt in Orbit anlegen (mit Abgabetermin, wenn er im Blatt steht)" onClick={() => void makeSheet(f)}>
                          + Blatt
                        </button>
                      )}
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
