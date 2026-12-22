// Beste deutsche Stimme finden. Reine Funktionen ohne Browser (getestet in server/test/speech.test.ts).

/** Das, was wir von einer SpeechSynthesisVoice brauchen. */
export interface VoiceInfo {
  name: string;
  lang: string;
  voiceURI: string;
  localService: boolean;
}

export type Quality = "premium" | "enhanced" | "neural" | "natural" | "siri" | "online" | "local";

/** Rangstufe je Güte: höher ist besser. */
const TIER: Record<Quality, number> = { premium: 6, enhanced: 5, neural: 4, natural: 3, siri: 2, online: 1, local: 0 };

/** Bekannt gute Stimmen (iOS/macOS, Edge „Natural“, Chrome). Zählt innerhalb einer Stufe als Pluspunkt. */
const GOOD_NAMES = /\b(anna|helena|petra|markus|viktor|katja|conrad|amala|killian|florian|seraphina|ingrid|jonas|google deutsch)\b/i;
/** Spaß- und Kompaktstimmen, die man zum Vorlesen eher nicht will. */
const NOVELTY = /\b(grandma|grandpa|rocko|sandy|shelley|reed|eddy|flo|albert|fred|junior|kathy|ralph|whisper|zarvox|trinoids|bells|bubbles|cellos|organ|wobble|boing|bahh|deranged|hysterical|superstar|bad news|good news)\b/i;

/** Sprache „de“, „de-DE“, „de_AT“, auch „deu-DEU“ (ältere Android-Geräte). */
export function germanRegion(lang: string): "DE" | "AT" | "CH" | "other" | null {
  const m = /^(de|deu)(?:[-_]([a-z]+))?$/i.exec(lang.trim());
  if (!m) return null;
  const r = (m[2] ?? "").toUpperCase();
  if (r === "" || r === "DE" || r === "DEU") return "DE";
  if (r === "AT" || r === "AUT") return "AT";
  if (r === "CH" || r === "CHE") return "CH";
  return "other";
}

export function isGerman(v: VoiceInfo): boolean {
  return germanRegion(v.lang) !== null;
}

export function qualityOf(v: VoiceInfo): Quality {
  const n = v.name;
  if (/premium/i.test(n)) return "premium";
  if (/enhanced|erweitert|verbessert/i.test(n)) return "enhanced";
  if (/neural/i.test(n)) return "neural";
  if (/natural|natürlich/i.test(n)) return "natural";
  if (/siri/i.test(n)) return "siri";
  if (/online|google/i.test(n) || !v.localService) return "online";
  return "local";
}

/** Punkte einer Stimme: Güte vor Region vor Namen. */
export function scoreVoice(v: VoiceInfo): number {
  const region = germanRegion(v.lang);
  const regionScore = region === "DE" ? 3 : region === "AT" || region === "CH" ? 1 : 0;
  let score = TIER[qualityOf(v)] * 100 + regionScore * 10;
  if (GOOD_NAMES.test(v.name)) score += 5;
  if (/multilingual/i.test(v.name)) score += 1;
  if (NOVELTY.test(v.name)) score -= 8;
  return score;
}

/** Alle deutschen Stimmen, beste zuerst; doppelte Einträge (Chrome listet manche mehrfach) entfallen. */
export function rankVoices<T extends VoiceInfo>(voices: T[]): T[] {
  const seen = new Set<string>();
  const de = voices.filter((v) => {
    if (!isGerman(v)) return false;
    const key = v.voiceURI || `${v.name}|${v.lang}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  // stabil: bei gleichen Punkten bleibt die Reihenfolge des Geräts
  return de.map((v, i) => ({ v, i, s: scoreVoice(v) })).sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.v);
}

/**
 * Wählt die Stimme: die gemerkte, wenn es sie noch gibt, sonst die beste deutsche. Ohne Netz zählen nur
 * Stimmen auf dem Gerät (Online-Stimmen würden schweigen), solange es welche gibt.
 */
export function pickVoice<T extends VoiceInfo>(voices: T[], opts: { saved?: string | null; online?: boolean } = {}): T | undefined {
  const ranked = rankVoices(voices);
  if (opts.saved) {
    const hit = ranked.find((v) => v.voiceURI === opts.saved) ?? ranked.find((v) => v.name === opts.saved);
    if (hit && (opts.online !== false || hit.localService)) return hit;
  }
  if (opts.online === false) return ranked.find((v) => v.localService) ?? ranked[0];
  return ranked[0];
}

export const QUALITY_LABEL: Record<Quality, string> = {
  premium: "Premium",
  enhanced: "Erweitert",
  neural: "Neuronal",
  natural: "Natürlich",
  siri: "Siri",
  online: "Online",
  local: "Einfach",
};

/** Stufe des Geräts: wie gut ist die beste verfügbare deutsche Stimme? */
export type DeviceLevel = "none" | "basic" | "good" | "great";

export function deviceLevel(voices: VoiceInfo[]): DeviceLevel {
  const best = rankVoices(voices)[0];
  if (!best) return "none";
  const t = TIER[qualityOf(best)];
  return t >= TIER.natural ? "great" : t >= TIER.online ? "good" : "basic";
}

export type Platform = "ios" | "android" | "mac" | "windows" | "other";

export function platformOf(userAgent: string, maxTouchPoints = 0): Platform {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/i.test(userAgent) && maxTouchPoints > 1)) return "ios";
  if (/Android/i.test(userAgent)) return "android";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "mac";
  if (/Windows/i.test(userAgent)) return "windows";
  return "other";
}

/** Wo man auf dem Gerät bessere Stimmen herunterlädt. */
export const DOWNLOAD_HINT: Record<Platform, string> = {
  ios: "iPhone und iPad: Einstellungen → Bedienungshilfen → Gesprochene Inhalte → Stimmen → Deutsch. Dort „Anna (Premium)“ oder eine Stimme mit „Erweitert“ laden. Danach die Orbit-App einmal ganz schließen und neu öffnen.",
  android: "Android: Einstellungen → System → Sprache → Text-in-Sprache-Ausgabe → Google Sprachausgabe → Stimmen installieren → Deutsch. Eine Stimme mit Netz-Zeichen klingt am natürlichsten.",
  mac: "Mac: Systemeinstellungen → Bedienungshilfen → Gesprochene Inhalte → Systemstimme → Stimmen verwalten → Deutsch. „Premium“ und „Erweitert“ laden, dann den Browser neu starten.",
  windows: "Windows: Einstellungen → Zeit und Sprache → Sprachausgabe → Stimmen hinzufügen → Deutsch. Die natürlichsten Stimmen („Natural“) bietet Microsoft Edge.",
  other: "Installiere in den Systemeinstellungen deines Geräts eine zusätzliche deutsche Stimme (Bedienungshilfen oder Sprachausgabe) und starte den Browser neu.",
};

/** Kurzer Anzeigename: „Microsoft Katja Online (Natural) - German (Germany)“ → „Katja“, „Anna (Premium)“ → „Anna“. */
export function voiceTitle(name: string): string {
  const t = name
    .replace(/^Microsoft\s+/i, "")
    .replace(/\s*-\s*(German|Deutsch).*$/i, "")
    .replace(/\s*\((?:Deutsch|German)(?:\s*\([^)]*\))?\)/gi, "")
    .replace(/\s*Online\s*\(Natural\)/i, "")
    .replace(/\s*\((?:Premium|Erweitert|Enhanced|Verbessert|Natural|Neural)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  return t || name;
}

export const REGION_LABEL: Record<"DE" | "AT" | "CH" | "other", string> = { DE: "Deutschland", AT: "Österreich", CH: "Schweiz", other: "Deutsch" };
