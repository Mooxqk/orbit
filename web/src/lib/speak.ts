// Briefing vorlesen mit der Sprachausgabe des Geräts (iPhone, Mac, Windows, Android: alle haben deutsche Stimmen).

export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
}

function germanVoice(): SpeechSynthesisVoice | undefined {
  const de = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith("de"));
  // natürlichere Stimmen zuerst (iOS „Erweitert“/„Premium“, Google, Microsoft Online)
  return de.find((v) => /premium|enhanced|erweitert|natural|online|google/i.test(v.name)) ?? de.find((v) => /anna|helena|petra|markus|katja/i.test(v.name)) ?? de[0];
}

/** Macht Abkürzungen hörbar: „3 h 40 min“ → „3 Stunden 40 Minuten“, „09:45“ → „9:45“. */
export function speechText(text: string): string {
  return text
    .replace(/(\d+) h (\d+) min\b/g, "$1 Stunden $2 Minuten")
    .replace(/(\d+) h\b/g, "$1 Stunden")
    .replace(/(\d+) min\b/g, "$1 Minuten")
    .replace(/\b1 Stunden\b/g, "eine Stunde")
    .replace(/\b1 Minuten\b/g, "eine Minute")
    .replace(/\b0(\d):(\d\d)\b/g, "$1:$2")
    .replace(/(\d+) ?%/g, "$1 Prozent")
    .replace(/°C|°/g, " Grad")
    .replace(/[[\]„“"]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

let current: SpeechSynthesisUtterance | null = null;

export function speak(text: string, onEnd: () => void) {
  if (!canSpeak()) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(speechText(text));
  u.lang = "de-DE";
  const v = germanVoice();
  if (v) u.voice = v;
  u.rate = 1.02;
  u.onend = () => {
    if (current === u) current = null;
    onEnd();
  };
  u.onerror = u.onend;
  current = u;
  synth.speak(u);
}

export function stopSpeaking() {
  if (!canSpeak()) return;
  current = null;
  window.speechSynthesis.cancel();
}
