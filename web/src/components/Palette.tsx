import { useEffect, useMemo, useRef, useState } from "react";
import { act, api, post } from "../lib/api";
import { navigate } from "../lib/router";
import { useStore } from "../lib/store";
import { useDebounced } from "../lib/useApi";
import { IconSearch } from "./Icons";
import { isOwner } from "./nav";
import { Sheet } from "./ui";
import { openPracticeSheet } from "./PracticeSheet";

interface Hit {
  type: "task" | "topic" | "subject" | "exam" | "note" | "file";
  id: number | string;
  title: string;
  sub: string;
  href: string;
  external?: boolean;
  subjectId: number | null;
  done?: boolean;
}

interface Item {
  key: string;
  title: string;
  sub?: string;
  hint?: string;
  color?: string;
  run: () => void | Promise<unknown>;
}

/** Name, Adresse, Tastenkürzel/Suchwörter und ob die Seite nur im Hauptkonto existiert (Freunde haben kein Notion und kein ILIAS) */
const PAGES: [string, string, string, boolean?][] = [
  ["Heute", "/", "1"],
  ["Lernen", "/lernen", "2"],
  ["Zeit", "/zeit", "3"],
  ["Aufgaben", "/aufgaben", "4"],
  ["Mensa", "/mensa", "5"],
  ["Lernplan", "/lernen/plan", ""],
  ["Wochenrückblick", "/rueckblick", ""],
  ["Karteikarten", "/karten", ""],
  ["Karteikarten lernen", "/karten/lernen", ""],
  ["Notion", "/mehr/notion", "", true],
  ["ILIAS-Dateien", "/mehr/ilias", "", true],
  ["Mitteilungen", "/mehr/benachrichtigungen", ""],
  ["Fächer und Klausuren", "/mehr/faecher", ""],
  ["Lernregeln", "/mehr/lernregeln", ""],
  ["Noten und ECTS", "/mehr/studium", "ects schnitt note semester"],
  ["Verbindungen", "/mehr/verbindungen", ""],
  ["Siri und Kurzbefehle", "/mehr/kurzbefehle", ""],
];

const TYPE_LABEL: Record<Hit["type"], string> = { task: "Aufgabe", topic: "Thema", subject: "Fach", exam: "Klausur", note: "Notion", file: "ILIAS" };

export const openPalette = () => window.dispatchEvent(new CustomEvent("orbit:palette"));

function norm(s: string) {
  return s.toLocaleLowerCase("de-DE").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

function typing(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  return Boolean(t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable));
}

function lastTimerChoice(subjects: { id: number }[]) {
  const v = localStorage.getItem("orbit.timer.subject");
  const subject_id = v === null ? (subjects[0]?.id ?? null) : Number(v) || null;
  return { subject_id, activity: localStorage.getItem("orbit.timer.activity") ?? "Lernen" };
}

/** Suche, Befehle und Tastenkürzel (vor allem für den Laptop). */
export function Palette() {
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const { running, startTimer, stopTimer, subjects } = useStore();

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector(".sheet-backdrop, .palette-backdrop")) return;
      const k = e.key;
      // Seiten mit eigener Tastatur (Karteikarten: Leertaste und 1 bis 4) behalten ihre Tasten
      if (document.querySelector("[data-own-keys]") && (k === " " || /^[1-5]$/.test(k) || k === "Enter")) return;
      if (k === "/") {
        e.preventDefault();
        setOpen(true);
      } else if (k === "?") {
        setHelp(true);
      } else if (k === "n") {
        e.preventDefault();
        navigate("/aufgaben");
        setTimeout(() => window.dispatchEvent(new CustomEvent("orbit:focus-quickadd")), 50);
      } else if (k === "t") {
        if (running) void stopTimer();
        else void startTimer(lastTimerChoice(subjects));
      } else if (/^[1-5]$/.test(k)) {
        navigate(PAGES[Number(k) - 1][1]);
      } else if (k === "r") {
        navigate("/rueckblick");
      } else if (k === "k") {
        navigate("/karten/lernen");
      }
    };
    window.addEventListener("orbit:palette", onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("orbit:palette", onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, [running, startTimer, stopTimer, subjects]);

  return (
    <>
      {open && <PaletteDialog onClose={() => setOpen(false)} onHelp={() => setHelp(true)} running={Boolean(running)} />}
      <Sheet open={help} onClose={() => setHelp(false)} title="Tastenkürzel">
        <div className="shortcut-list">
          {[
            ["Strg K oder /", "Suchen und Befehle"],
            ["N", "Neue Aufgabe"],
            ["T", "Timer starten oder stoppen (letztes Fach)"],
            ["1 bis 5", "Heute, Lernen, Zeit, Aufgaben, Mensa"],
            ["R", "Wochenrückblick"],
            ["K", "Karteikarten lernen"],
            ["Leertaste, dann 1 bis 4", "Karteikarte aufdecken und bewerten"],
            ["?", "Diese Übersicht"],
            ["Esc", "Fenster schließen"],
          ].map(([k, v]) => (
            <div key={k} className="hstack between" style={{ padding: "6px 0" }}>
              <span>{v}</span>
              <kbd>{k}</kbd>
            </div>
          ))}
        </div>
      </Sheet>
    </>
  );
}

function PaletteDialog({ onClose, onHelp, running }: { onClose: () => void; onHelp: () => void; running: boolean }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const dq = useDebounced(q, 150);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const { subjects, startTimer, stopTimer, colorOf } = useStore();

  useEffect(() => {
    input.current?.focus();
  }, []);

  useEffect(() => {
    if (!dq.trim()) {
      setHits([]);
      return;
    }
    let cancel = false;
    api<Hit[]>(`/search?q=${encodeURIComponent(dq)}`).then(
      (r) => !cancel && setHits(r),
      () => undefined,
    );
    return () => {
      cancel = true;
    };
  }, [dq]);

  const items: Item[] = useMemo(() => {
    const nq = norm(q.trim());
    const out: Item[] = [];
    const go = (to: string) => () => navigate(to);
    if (q.trim()) {
      out.push({
        key: "new-task",
        title: `Aufgabe anlegen: „${q.trim()}“`,
        sub: "Fach, Datum und Uhrzeit werden erkannt",
        hint: "↵",
        run: () => act(() => post("/tasks", { text: q.trim() }), "Aufgabe angelegt"),
      });
    }
    if (running) out.push({ key: "stop", title: "Timer stoppen", hint: "T", run: () => stopTimer() });
    for (const s of subjects) {
      if (!nq || norm(`${s.code} ${s.name} timer lernen`).includes(nq) || nq.split(" ").every((w) => norm(`timer ${s.code} ${s.name}`).includes(w))) {
        if (nq) out.push({ key: `timer-${s.id}`, title: `Timer starten: ${s.code}`, sub: s.name, color: colorOf(s.id), run: () => startTimer({ subject_id: s.id, activity: "Lernen" }) });
      }
      if (nq.length >= 3 && nq.split(" ").every((w) => norm(`altklausur eintragen ${s.code} ${s.name}`).includes(w))) {
        out.push({ key: `practice-${s.id}`, title: `Altklausur eintragen: ${s.code}`, sub: "Punkte und Notizen", color: colorOf(s.id), run: () => openPracticeSheet({ subjectId: s.id }) });
      }
    }
    for (const [label, to, key, ownerOnly] of PAGES) {
      if (ownerOnly && !isOwner()) continue;
      if (!nq || norm(label).includes(nq)) out.push({ key: `page-${to}`, title: label, sub: "Seite", hint: key || undefined, run: go(to) });
    }
    if (!nq || "tastenkurzel hilfe".includes(nq)) out.push({ key: "help", title: "Tastenkürzel", sub: "Übersicht", hint: "?", run: onHelp });
    const hitItems: Item[] = hits.map((h) => ({
      key: `${h.type}-${h.id}`,
      title: h.title,
      sub: h.sub,
      color: h.subjectId ? colorOf(h.subjectId) : undefined,
      hint: TYPE_LABEL[h.type],
      run: () => {
        if (h.external) window.open(h.href, "_blank", "noopener");
        else navigate(h.href);
      },
    }));
    // Treffer aus den Daten zuerst, wenn gesucht wird; "Aufgabe anlegen" bleibt als Rückfall darunter
    if (!nq) return out;
    const [create, ...rest] = out;
    return [...hitItems, ...rest.filter((i) => i.key !== "new-task"), create];
  }, [q, hits, running, subjects, colorOf, startTimer, stopTimer, onHelp]);

  useEffect(() => setSel(0), [q, hits.length]);
  useEffect(() => {
    list.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const runItem = async (i: Item) => {
    onClose();
    await i.run();
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Suchen und Befehle">
        <div className="palette-input">
          <IconSearch style={{ width: 20, height: 20, color: "var(--text2)", flex: "none" }} />
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Suchen, Seite öffnen oder Aufgabe anlegen …"
            aria-label="Suche"
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              else if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === "Enter" && items[sel]) {
                e.preventDefault();
                void runItem(items[sel]);
              }
            }}
          />
          <button className="btn ghost small" onClick={onClose}>
            Esc
          </button>
        </div>
        <div className="palette-list" ref={list}>
          {items.length === 0 && (
            <div className="muted small" style={{ padding: 16 }}>
              Nichts gefunden.
            </div>
          )}
          {items.map((it, i) => (
            <button key={it.key} data-i={i} className={`palette-item${i === sel ? " on" : ""}`} onMouseEnter={() => setSel(i)} onClick={() => void runItem(it)}>
              {it.color ? <span className="dot" style={{ background: it.color }} /> : <span className="dot" style={{ background: "transparent" }} />}
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t ellipsis">{it.title}</span>
                {it.sub && <span className="s ellipsis">{it.sub}</span>}
              </span>
              {it.hint && <kbd>{it.hint}</kbd>}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
