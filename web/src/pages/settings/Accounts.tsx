import { useState } from "react";
import { act, del, post, put, toast } from "../../lib/api";
import { useApi } from "../../lib/useApi";
import { relDay, shortDate } from "../../lib/format";
import { Empty, Field, PageHead, Sheet, Spinner } from "../../components/ui";
import { IconPlus } from "../../components/Icons";

interface Account {
  id: string;
  name: string;
  created_at: string;
  lastSeen: string | null;
}

/** Konten für Freunde: jedes mit eigener Datenbank auf deinem Server. */
export function AccountsPage() {
  const { data } = useApi<{ accounts: Account[]; url: string; googleTestUsers: boolean }>("/accounts");
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<Account | null>(null);

  return (
    <>
      <PageHead title="Konten für Freunde" backTo="/mehr">
        <button className="btn ghost small" onClick={() => setAdding(true)}>
          <IconPlus /> Konto
        </button>
      </PageHead>
      <div className="grid grid-2" style={{ alignItems: "start" }}>
        <div className="card flat">
          {!data ? (
            <Spinner />
          ) : data.accounts.length === 0 ? (
            <Empty>Noch keine Konten. Leg eins an, dann kann ein Freund Orbit mit eigenen Fächern, Lernplan und Kalender nutzen.</Empty>
          ) : (
            <div className="list">
              {data.accounts.map((a) => (
                <button key={a.id} className="row tap" style={{ background: "none", border: "none", width: "100%", textAlign: "left" }} onClick={() => setEdit(a)}>
                  <div className="grow">
                    <div className="title">{a.name}</div>
                    <div className="meta">
                      seit {shortDate(a.created_at)} · {a.lastSeen ? `zuletzt da ${relDay(a.lastSeen)}` : "noch nie angemeldet"}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-title">So geht's</div>
          <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.5 }}>
            <li>Konto mit Name und Startpasswort anlegen.</li>
            <li>
              Deinem Freund die Adresse <b>{data?.url ?? "…"}</b> schicken, dazu Name und Passwort. Auf der Anmeldeseite gibt er seinen Namen ein.
            </li>
            <li>Er richtet Fächer, Klausuren und Lernzeiten selbst ein und verbindet seinen eigenen Google Calendar.</li>
          </ol>
          <div className="small muted" style={{ marginTop: 10 }}>
            Jedes Konto hat eine eigene Datenbank. Dein Kalender, deine Fächer, ILIAS und Notion bleiben nur bei dir.
            {data?.googleTestUsers
              ? " Solange deine Google-App im Testmodus ist, kann sich nur anmelden, wer dort als Testnutzer steht: Google Cloud Console › Google Auth Platform › Zielgruppe › Testnutzer, seine Gmail-Adresse eintragen."
              : ""}
          </div>
        </div>
      </div>
      {adding && <AddSheet onClose={() => setAdding(false)} />}
      {edit && <EditSheet account={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function AddSheet({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  return (
    <Sheet open onClose={onClose} title="Neues Konto">
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Name" hint="Damit meldet er sich an, z. B. sein Vorname.">
          <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Startpasswort" hint="Mindestens 8 Zeichen. Schick es ihm nicht über eine öffentliche Gruppe.">
          <input className="input" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
        </Field>
        <button
          className="btn primary block"
          disabled={!name.trim() || pw.length < 8}
          onClick={async () => {
            const r = await act(() => post("/accounts", { name: name.trim(), password: pw }), `Konto für ${name.trim()} angelegt`);
            if (r) onClose();
          }}
        >
          Anlegen
        </button>
      </div>
    </Sheet>
  );
}

function EditSheet({ account, onClose }: { account: Account; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [sure, setSure] = useState(false);
  return (
    <Sheet open onClose={onClose} title={account.name}>
      <div className="stack" style={{ gap: 12 }}>
        <Field label="Neues Passwort" hint="Falls er seins vergessen hat. Er wird dabei auf allen Geräten abgemeldet.">
          <div className="hstack" style={{ flexWrap: "nowrap" }}>
            <input className="input" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
            <button
              className="btn"
              disabled={pw.length < 8}
              onClick={async () => {
                const r = await act(() => put(`/accounts/${account.id}/password`, { password: pw }));
                if (r) {
                  toast("Passwort geändert");
                  onClose();
                }
              }}
            >
              Setzen
            </button>
          </div>
        </Field>
        {!sure ? (
          <button className="btn ghost" style={{ color: "var(--bad)" }} onClick={() => setSure(true)}>
            Konto entfernen
          </button>
        ) : (
          <div className="stack" style={{ gap: 8 }}>
            <div className="small">
              {account.name} kann sich danach nicht mehr anmelden. Seine Daten bleiben als Datei auf dem Server liegen, gelöscht wird nichts.
            </div>
            <button
              className="btn"
              style={{ color: "var(--bad)" }}
              onClick={async () => {
                const r = await act(() => del(`/accounts/${account.id}`), `${account.name} entfernt`);
                if (r) onClose();
              }}
            >
              Ja, {account.name} entfernen
            </button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
