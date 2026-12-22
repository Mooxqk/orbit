import { useCallback, useEffect, useState } from "react";
import { PageHead } from "../../components/ui";
import { IconSpeaker, IconStop } from "../../components/Icons";
import { canSpeak, currentVoice, DEFAULT_PREFS, germanVoices, getSpeechPrefs, loadVoices, onVoicesChanged, PREF_LIMITS, setSpeechPrefs, speak, stopSpeaking, type SpeechPrefs } from "../../lib/speak";
import { deviceLevel, DOWNLOAD_HINT, germanRegion, platformOf, QUALITY_LABEL, qualityOf, REGION_LABEL, voiceTitle } from "../../lib/speech-voice";

const SAMPLE = "Guten Morgen! Heute um 14:15 Uhr hast du Vorlesung, danach 45 min Pause. Die Klausur ist am 10.1., noch 37 Tage. Das schaffst du.";

const de = (n: number, digits = 2) => n.toFixed(digits).replace(".", ",");

/** Vorlesestimme: Stimme wählen, Tempo, Tonhöhe, Lautstärke, Hörprobe. Gilt nur auf diesem Gerät. */
export function VoicePage() {
  const supported = canSpeak();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => germanVoices());
  const [loaded, setLoaded] = useState(() => germanVoices().length > 0);
  const [prefs, setPrefs] = useState<SpeechPrefs>(getSpeechPrefs);
  const [playing, setPlaying] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    const refresh = () => setVoices(germanVoices());
    void loadVoices().then(() => {
      refresh();
      setLoaded(true);
    });
    const off = onVoicesChanged(refresh);
    return () => {
      off();
      stopSpeaking();
    };
  }, [supported]);

  const play = useCallback((id: string, opts: Parameters<typeof speak>[2]) => {
    stopSpeaking();
    setPlaying(id);
    speak(SAMPLE, () => setPlaying((cur) => (cur === id ? null : cur)), opts);
  }, []);

  const change = (p: Partial<SpeechPrefs>) => setPrefs(setSpeechPrefs(p));

  if (!supported) {
    return (
      <>
        <PageHead title="Vorlesestimme" backTo="/mehr" />
        <div className="card">Dieser Browser kann nicht vorlesen. Auf iPhone, Mac, Windows und Android geht es mit Safari, Chrome oder Edge.</div>
      </>
    );
  }

  const level = deviceLevel(voices);
  const platform = platformOf(navigator.userAgent, navigator.maxTouchPoints);
  const auto = currentVoice({ ...prefs, voice: null });
  const chosen = prefs.voice ? voices.find((v) => v.voiceURI === prefs.voice) : undefined;
  const active = chosen ?? auto;
  const preview = () => play("sample", {});

  return (
    <>
      <PageHead title="Vorlesestimme" sub="Gilt nur auf diesem Gerät" backTo="/mehr" />

      {loaded && level !== "great" && (
        <div className="card" style={{ marginBottom: 14 }}>
          <div className="card-title">{level === "none" ? "Keine deutsche Stimme gefunden" : level === "basic" ? "Nur eine einfache Stimme vorhanden" : "Es geht noch natürlicher"}</div>
          <div className="small">
            {level === "none"
              ? "Auf diesem Gerät ist keine deutsche Stimme installiert. Orbit spricht dann mit der Standardstimme, oft mit fremdem Akzent."
              : level === "basic"
                ? "Auf diesem Gerät gibt es nur eine einfache deutsche Stimme. Bessere Stimmen klingen deutlich natürlicher, du kannst sie kostenlos laden."
                : "Die Stimme hier ist ordentlich. Eine „Premium“-, „Erweitert“- oder „Natural“-Stimme klingt noch weicher und ruhiger."}
          </div>
          <div className="small muted" style={{ marginTop: 8 }}>
            {DOWNLOAD_HINT[platform]}
          </div>
        </div>
      )}

      <div className="card flat list">
        <button className="row tap" style={rowBtn} onClick={() => change({ voice: null })} aria-pressed={!prefs.voice}>
          <Check on={!prefs.voice} />
          <div className="grow">
            <div className="title">Automatisch (empfohlen)</div>
            <div className="meta">{!loaded ? "Stimmen werden geladen …" : auto ? `Zurzeit: ${voiceTitle(auto.name)} · ${QUALITY_LABEL[qualityOf(auto)]}` : "Standardstimme des Geräts"}</div>
          </div>
        </button>
        {voices.map((v) => {
          const on = prefs.voice === v.voiceURI;
          const q = qualityOf(v);
          return (
            <div key={v.voiceURI || v.name} className="row" style={{ gap: 10 }}>
              <button className="grow hstack" style={{ ...rowBtn, padding: 0, gap: 10 }} onClick={() => change({ voice: v.voiceURI })} aria-pressed={on}>
                <Check on={on} />
                <div className="grow">
                  <div className="title">{voiceTitle(v.name)}</div>
                  <div className="meta">
                    {REGION_LABEL[germanRegion(v.lang) ?? "other"]} · {QUALITY_LABEL[q]} · {v.localService ? "auf dem Gerät" : "braucht Internet"}
                  </div>
                </div>
              </button>
              <button className="btn small" onClick={() => (playing === v.voiceURI ? (stopSpeaking(), setPlaying(null)) : play(v.voiceURI, { voice: v.voiceURI }))} aria-label={`${voiceTitle(v.name)} anhören`}>
                {playing === v.voiceURI ? <IconStop /> : <IconSpeaker />} {playing === v.voiceURI ? "Stopp" : "Anhören"}
              </button>
            </div>
          );
        })}
        {loaded && voices.length === 0 && (
          <div className="row">
            <div className="meta">Keine deutsche Stimme in der Liste.</div>
          </div>
        )}
      </div>

      <div className="card mt">
        <div className="card-title">Klang</div>
        <Slider label="Tempo" value={prefs.rate} range={PREF_LIMITS.rate} step={0.05} show={`${de(prefs.rate)}×`} onChange={(rate) => change({ rate })} onDone={preview} />
        <Slider label="Tonhöhe" value={prefs.pitch} range={PREF_LIMITS.pitch} step={0.05} show={de(prefs.pitch)} onChange={(pitch) => change({ pitch })} onDone={preview} />
        <Slider label="Lautstärke" value={prefs.volume} range={PREF_LIMITS.volume} step={0.05} show={`${Math.round(prefs.volume * 100)} %`} onChange={(volume) => change({ volume })} onDone={preview} />
        <div className="hstack mt" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className="btn primary small" onClick={() => (playing === "sample" ? (stopSpeaking(), setPlaying(null)) : preview())}>
            {playing === "sample" ? <IconStop /> : <IconSpeaker />} {playing === "sample" ? "Stopp" : "Hörprobe"}
          </button>
          <button className="btn small" onClick={() => change({ rate: DEFAULT_PREFS.rate, pitch: DEFAULT_PREFS.pitch, volume: DEFAULT_PREFS.volume })}>
            Klang zurücksetzen
          </button>
        </div>
        <div className="tiny muted" style={{ marginTop: 10 }}>
          {active ? `Es spricht ${voiceTitle(active.name)}.` : "Es spricht die Standardstimme des Geräts."} Uhrzeiten, Daten, Zahlen und Kürzel liest Orbit vorher in Worten aus, zum Beispiel „14:15“ als „vierzehn Uhr fünfzehn“.
        </div>
      </div>
    </>
  );
}

const rowBtn = { background: "none", border: "none", textAlign: "left", color: "inherit", font: "inherit", cursor: "pointer" } as const;

function Check({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden
      style={{ flex: "none", width: 20, height: 20, borderRadius: 999, border: `2px solid ${on ? "var(--accent)" : "var(--text2)"}`, display: "inline-grid", placeItems: "center" }}
    >
      {on && <span style={{ width: 10, height: 10, borderRadius: 999, background: "var(--accent)" }} />}
    </span>
  );
}

function Slider({ label, value, range, step, show, onChange, onDone }: { label: string; value: number; range: readonly [number, number]; step: number; show: string; onChange: (v: number) => void; onDone: () => void }) {
  return (
    <label className="hstack small" style={{ gap: 10, padding: "6px 0" }}>
      <span style={{ width: 82 }}>{label}</span>
      <input type="range" className="grow" min={range[0]} max={range[1]} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} onPointerUp={onDone} onKeyUp={onDone} aria-label={label} />
      <span className="num muted" style={{ width: 52, textAlign: "right" }}>
        {show}
      </span>
    </label>
  );
}
