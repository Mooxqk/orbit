import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, flushOutbox, post, refreshAll, toast, errorText, QueuedError } from "./api";
import { readOutbox } from "./outbox";
import type { Subject, TimeEntry } from "./types";
import { NO_SUBJECT_COLOR, dur } from "./format";
import { themed } from "./palette";
import { openPracticeSheet } from "./practice";
import { finishedText, openBlockDoneSheet, type BlockDoneRequest } from "./blocks";
import { LONG_TIMER_MINUTES, openLongTimerSheet } from "./longTimer";

interface StartOpts {
  subject_id?: number | null;
  activity?: string;
  block_id?: number | null;
  task_id?: number | null;
  topic_id?: number | null;
  pomodoro?: number;
}

interface Store {
  name: string;
  subjects: Subject[];
  subject: (id: number | null | undefined) => Subject | undefined;
  colorOf: (id: number | null | undefined) => string;
  activities: string[];
  running: TimeEntry | null;
  startTimer: (o: StartOpts) => Promise<void>;
  stopTimer: () => Promise<void>;
  reloadSubjects: () => Promise<void>;
}

const Ctx = createContext<Store | null>(null);

const LOCAL_RUNNING = "orbit.running.local";
function localRunning(): TimeEntry | null {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_RUNNING) ?? "null");
  } catch {
    return null;
  }
}

export function StoreProvider({ name, children }: { name: string; children: ReactNode }) {
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [activities, setActivities] = useState<string[]>(["Lernen"]);
  const [running, setRunning] = useState<TimeEntry | null>(null);

  const reloadSubjects = useCallback(async () => {
    try {
      setSubjects(await api<Subject[]>("/subjects"));
    } catch {
      /* offline: alter Stand bleibt */
    }
  }, []);
  const reloadRunning = useCallback(async () => {
    // Timer ohne Netz gestartet oder gestoppt: bis zum Senden gilt der Stand auf dem Gerät
    const pending = readOutbox().filter((i) => i.path === "/time/start" || i.path === "/time/stop");
    if (pending.length) {
      setRunning(pending[pending.length - 1].path === "/time/start" ? localRunning() : null);
      return;
    }
    try {
      setRunning(await api<TimeEntry | null>("/time/running"));
    } catch {
      /* ignorieren */
    }
  }, []);

  useEffect(() => {
    void reloadSubjects();
    void reloadRunning();
    api<string[]>("/time/activities").then(setActivities, () => undefined);
    const h = () => {
      void reloadRunning();
      void reloadSubjects();
    };
    const v = () => document.visibilityState === "visible" && h();
    window.addEventListener("orbit:refresh", h);
    document.addEventListener("visibilitychange", v);
    return () => {
      window.removeEventListener("orbit:refresh", h);
      document.removeEventListener("visibilitychange", v);
    };
  }, [reloadSubjects, reloadRunning]);

  const value = useMemo<Store>(() => {
    const byId = new Map(subjects.map((s) => [s.id, s]));
    return {
      name,
      subjects,
      subject: (id) => (id ? byId.get(id) : undefined),
      colorOf: (id) => themed(id ? (byId.get(id)?.color ?? NO_SUBJECT_COLOR) : NO_SUBJECT_COLOR),
      activities,
      running,
      reloadSubjects,
      startTimer: async (o) => {
        try {
          const e = await post<TimeEntry>("/time/start", o);
          setRunning(e);
          if ("vibrate" in navigator) navigator.vibrate?.(15);
          refreshAll();
        } catch (err) {
          if (err instanceof QueuedError) {
            const e: TimeEntry = {
              id: -1,
              subject_id: o.subject_id ?? null,
              activity: o.activity ?? "Lernen",
              topic_id: o.topic_id ?? null,
              task_id: o.task_id ?? null,
              block_id: o.block_id ?? null,
              start_at: new Date().toISOString(),
              end_at: null,
              note: null,
              source: "timer",
              pomodoro: o.pomodoro ?? 0,
            };
            localStorage.setItem(LOCAL_RUNNING, JSON.stringify(e));
            setRunning(e);
            toast("Timer läuft. Gemerkt, Orbit bucht ihn, sobald die Verbindung steht.");
            return;
          }
          toast(errorText(err));
        }
      },
      stopTimer: async () => {
        // Wurde der Timer offline gestartet, muss der Start zuerst beim Server ankommen, sonst läuft er dort danach unbemerkt weiter
        if (readOutbox().length) await flushOutbox().catch(() => undefined);
        try {
          const r = await post<{ stopped: TimeEntry | null; discarded?: boolean; finishedTopics?: string[]; settled?: BlockDoneRequest & { status: "done" | "partial" } }>("/time/stop");
          setRunning(null);
          if (r.discarded) toast("Unter einer Minute, nicht gespeichert");
          else if (r.stopped?.end_at) {
            const mins = (new Date(r.stopped.end_at).getTime() - new Date(r.stopped.start_at).getTime()) / 60000;
            // Sehr lange gelaufen: wahrscheinlich vergessen, also gleich nachfragen statt „394:30 h gespeichert“
            if (mins >= LONG_TIMER_MINUTES) openLongTimerSheet(r.stopped);
            else {
              toast(`Gespeichert: ${dur(mins)}.${finishedText(r.finishedTopics)}`);
              // Block nur teilweise geschafft: nachfragen, ob er früher fertig war
              if (r.settled?.status === "partial" && r.stopped.activity !== "Altklausur") openBlockDoneSheet(r.settled);
              // Nach einer gerechneten Altklausur gleich nach den Punkten fragen
              if (r.stopped.activity === "Altklausur" && r.stopped.subject_id && mins >= 30) {
                openPracticeSheet({ subjectId: r.stopped.subject_id, blockId: r.stopped.block_id ?? undefined, minutes: mins });
              }
            }
          }
          refreshAll();
        } catch (err) {
          if (err instanceof QueuedError) {
            setRunning(null);
            toast("Gestoppt. Gemerkt, Orbit bucht es, sobald die Verbindung steht.");
            return;
          }
          toast(errorText(err));
        }
      },
    };
  }, [name, subjects, activities, running, reloadSubjects]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStore() {
  const s = useContext(Ctx);
  if (!s) throw new Error("StoreProvider fehlt");
  return s;
}
