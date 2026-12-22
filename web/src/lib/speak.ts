// Vorlesen mit der Sprachausgabe des Geräts (Web Speech API). Nur was der Browser bietet, keine Cloud.
// Text aufbereiten: speech-text.ts, Stimmenwahl: speech-voice.ts.
//
// Was dieses Modul gegen die Eigenheiten der Browser tut:
// - Chrome bricht lange Äußerungen ab → der Text wird in kurze Äußerungen (Sätze) geteilt.
// - Die Stimmenliste ist anfangs leer (Chrome, iOS) → `loadVoices` wartet auf `voiceschanged`.
// - iOS kommt nach pause()/resume() oft nicht mehr in Gang → „Pause“ bricht ab und beginnt den Satz neu.
// - Manchmal feuert `onend` nie (Chrome, Netz-Stimmen) → Zeitüberwachung springt zum nächsten Satz.
// - Äußerungen, auf die nichts mehr zeigt, räumt Chrome weg → die laufende Äußerung bleibt im Lauf gespeichert.

import { estimateMs, speechChunks, type Chunk } from "./speech-text";
import { pickVoice, rankVoices } from "./speech-voice";

export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

// ---------- Einstellungen (nur auf diesem Gerät: jedes Gerät hat andere Stimmen) ----------

export interface SpeechPrefs {
  /** voiceURI der gewählten Stimme; null = automatisch die beste */
  voice: string | null;
  rate: number;
  pitch: number;
  volume: number;
}

export const DEFAULT_PREFS: SpeechPrefs = { voice: null, rate: 1, pitch: 1, volume: 1 };
export const PREF_LIMITS = { rate: [0.6, 1.5], pitch: [0.7, 1.3], volume: [0.2, 1] } as const;
const KEY = "orbit.speech";

const clamp = (n: unknown, [lo, hi]: readonly [number, number], dflt: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt);

export function getSpeechPrefs(): SpeechPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SpeechPrefs>;
    return {
      voice: typeof raw.voice === "string" && raw.voice ? raw.voice : null,
      rate: clamp(raw.rate, PREF_LIMITS.rate, DEFAULT_PREFS.rate),
      pitch: clamp(raw.pitch, PREF_LIMITS.pitch, DEFAULT_PREFS.pitch),
      volume: clamp(raw.volume, PREF_LIMITS.volume, DEFAULT_PREFS.volume),
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function setSpeechPrefs(p: Partial<SpeechPrefs>): SpeechPrefs {
  const next = { ...getSpeechPrefs(), ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* privater Modus: Einstellung gilt nur bis zum Neuladen nicht */
  }
  return next;
}

// ---------- Stimmen ----------

/** Alle deutschen Stimmen des Geräts, beste zuerst. Leer, solange der Browser noch lädt. */
export function germanVoices(): SpeechSynthesisVoice[] {
  if (!canSpeak()) return [];
  return rankVoices(window.speechSynthesis.getVoices());
}

let loading: Promise<SpeechSynthesisVoice[]> | null = null;

/** Wartet, bis die Stimmenliste da ist (Chrome und iOS füllen sie verspätet), höchstens ~3 Sekunden. */
export function loadVoices(): Promise<SpeechSynthesisVoice[]> {
  if (!canSpeak()) return Promise.resolve([]);
  const synth = window.speechSynthesis;
  if (synth.getVoices().length) return Promise.resolve(germanVoices());
  loading ??= new Promise<SpeechSynthesisVoice[]>((resolve) => {
    let tries = 0;
    const done = () => {
      synth.removeEventListener("voiceschanged", check);
      clearInterval(poll);
      loading = null;
      resolve(germanVoices());
    };
    const check = () => {
      if (synth.getVoices().length) done();
    };
    synth.addEventListener("voiceschanged", check);
    // manche Browser melden voiceschanged nie → nachsehen
    const poll = setInterval(() => {
      if (++tries >= 12) done();
      else check();
    }, 250);
  });
  return loading;
}

/** Meldet sich, wenn sich die Stimmenliste ändert (Download einer Stimme, spätes Laden). */
export function onVoicesChanged(cb: () => void): () => void {
  if (!canSpeak()) return () => undefined;
  const synth = window.speechSynthesis;
  synth.addEventListener("voiceschanged", cb);
  return () => synth.removeEventListener("voiceschanged", cb);
}

/** Die Stimme, die jetzt gesprochen würde (gewählte oder automatisch beste). */
export function currentVoice(prefs = getSpeechPrefs()): SpeechSynthesisVoice | undefined {
  if (!canSpeak()) return undefined;
  return pickVoice(window.speechSynthesis.getVoices(), { saved: prefs.voice, online: navigator.onLine });
}

// ---------- Sprechen ----------

export interface SpeakOptions {
  /** Stimme nur für diesen Aufruf (Hörprobe), sonst die gewählte */
  voice?: string | null;
  /** Einstellungen nur für diesen Aufruf (Hörprobe während des Schiebens) */
  prefs?: Partial<SpeechPrefs>;
}

interface Run {
  chunks: Chunk[];
  idx: number;
  state: "speaking" | "paused";
  onEnd: () => void;
  opts: SpeakOptions;
  /** hält die Äußerung fest, damit Chrome sie nicht wegräumt */
  utter: SpeechSynthesisUtterance | null;
  timers: { start?: ReturnType<typeof setTimeout>; max?: ReturnType<typeof setTimeout>; gap?: ReturnType<typeof setTimeout> };
}

let run: Run | null = null;

function clearTimers(r: Run) {
  clearTimeout(r.timers.start);
  clearTimeout(r.timers.max);
  clearTimeout(r.timers.gap);
  r.timers = {};
}

function finish(r: Run) {
  clearTimers(r);
  if (run === r) run = null;
  r.onEnd();
}

function playChunk(r: Run, retry = 0) {
  if (run !== r || r.state !== "speaking") return;
  const chunk = r.chunks[r.idx];
  if (!chunk) return finish(r);
  const synth = window.speechSynthesis;
  const prefs = { ...getSpeechPrefs(), ...r.opts.prefs };
  const voice = pickVoice(synth.getVoices(), { saved: r.opts.voice !== undefined ? r.opts.voice : prefs.voice, online: navigator.onLine });

  const u = new SpeechSynthesisUtterance(chunk.text);
  u.lang = voice?.lang ?? "de-DE";
  if (voice) u.voice = voice;
  u.rate = prefs.rate;
  u.pitch = prefs.pitch;
  u.volume = prefs.volume;
  r.utter = u;

  let started = false;
  let over = false;
  const next = () => {
    if (over) return;
    over = true;
    // Spätes Ereignis einer abgebrochenen Äußerung (Pause, dann gleich Weiter): gehört nicht mehr zu diesem Satz
    if (r.utter !== u) return;
    clearTimers(r);
    if (run !== r || r.state !== "speaking") return;
    r.idx++;
    if (r.idx >= r.chunks.length) return finish(r);
    if (chunk.pause > 0) r.timers.gap = setTimeout(() => playChunk(r), chunk.pause);
    else playChunk(r);
  };
  const markStarted = () => {
    if (started || over || r.utter !== u) return;
    started = true;
    clearTimeout(r.timers.start);
    // Zeitüberwachung: dauert es mehr als doppelt so lang wie geschätzt, hängt die Ausgabe
    r.timers.max = setTimeout(() => {
      synth.cancel();
      next();
    }, estimateMs(chunk.text, prefs.rate) * 2 + 4000);
  };
  u.onstart = markStarted;
  u.onboundary = markStarted;
  u.onend = next;
  u.onerror = (e) => {
    if (over || r.utter !== u || run !== r || r.state !== "speaking") return;
    // Ohne Erlaubnis (kein Fingertipp davor) hilft Weitermachen nicht
    if (e.error === "not-allowed") {
      over = true;
      synth.cancel();
      return finish(r);
    }
    next();
  };

  // iOS: nach einer Pause bleibt die Ausgabe manchmal angehalten
  if (synth.paused) synth.resume();
  synth.speak(u);

  // Startet nichts (iOS nach Abbruch, Chrome nach langer Ruhe): einmal neu versuchen, dann den Satz auslassen
  r.timers.start = setTimeout(() => {
    if (started || over) return;
    // Manche Browser melden „start“ nicht, sprechen aber: dann nicht abbrechen
    if (synth.speaking && !synth.paused) return markStarted();
    synth.cancel();
    if (retry < 1) {
      over = true;
      r.timers.gap = setTimeout(() => playChunk(r, retry + 1), 200);
    } else next();
  }, 5000);
}

function startRun(r: Run) {
  const synth = window.speechSynthesis;
  // Nach cancel() braucht Chrome einen Moment, sonst wird die neue Äußerung verschluckt
  if (synth.speaking || synth.pending) {
    synth.cancel();
    r.timers.gap = setTimeout(() => playChunk(r), 80);
  } else playChunk(r);
}

/** Liest den Text vor. `onEnd` kommt am Ende, beim Abbruch und wenn ein neuer Text übernimmt. */
export function speak(text: string, onEnd: () => void, opts: SpeakOptions = {}) {
  if (!canSpeak()) return;
  if (run) {
    const old = run;
    run = null;
    clearTimers(old);
    old.onEnd();
  }
  const chunks = speechChunks(text);
  if (!chunks.length) return onEnd();
  const r: Run = { chunks, idx: 0, state: "speaking", onEnd, opts, utter: null, timers: {} };
  run = r;
  // Stimmenliste noch leer (erster Klick gleich nach dem Start): kurz warten, sonst spräche die Standardstimme
  if (!window.speechSynthesis.getVoices().length) {
    void loadVoices().then(() => startRun(r));
    return;
  }
  startRun(r);
}

export function stopSpeaking() {
  if (!canSpeak()) return;
  const r = run;
  run = null;
  if (r) clearTimers(r);
  window.speechSynthesis.cancel();
  r?.onEnd();
}

/** Pause: bricht die Äußerung ab und merkt sich den Satz; `resumeSpeaking` beginnt ihn neu (native Pause hängt auf iOS). */
export function pauseSpeaking() {
  if (!canSpeak() || !run || run.state !== "speaking") return;
  run.state = "paused";
  run.utter = null;
  clearTimers(run);
  window.speechSynthesis.cancel();
}

export function resumeSpeaking() {
  if (!canSpeak() || !run || run.state !== "paused") return;
  run.state = "speaking";
  startRun(run);
}

export function isSpeaking(): boolean {
  return !!run;
}
