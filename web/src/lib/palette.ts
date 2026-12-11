// Fächerfarben: geprüfte Kategorie-Palette (farbenblind-sicher in fester Reihenfolge).
// Gespeichert wird der Ton für den dunklen Hintergrund; im hellen Modus wird auf den hellen Ton umgeschaltet.

export const PALETTE: { name: string; dark: string; light: string }[] = [
  { name: "Blau", dark: "#338ced", light: "#257de0" },
  { name: "Orange", dark: "#e76624", light: "#f47230" },
  { name: "Türkis", dark: "#00a888", light: "#00b894" },
  { name: "Gelb", dark: "#d28e05", light: "#f2a600" },
  { name: "Magenta", dark: "#e24d8b", light: "#ee7fac" },
  { name: "Grün", dark: "#0aac23", light: "#008a17" },
  { name: "Violett", dark: "#9887ef", light: "#6a4ce2" },
  { name: "Rot", dark: "#eb6263", light: "#ec4647" },
];

const lightOf = new Map(PALETTE.map((p) => [p.dark.toLowerCase(), p.light]));

const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: light)") : null;

/** Farbe für die aktuelle Darstellung (hell/dunkel). Eigene Farben bleiben unverändert. */
export function themed(hex: string) {
  if (media?.matches) return lightOf.get(hex.toLowerCase()) ?? hex;
  return hex;
}

/** Sequenzielle Rampe (ein Farbton) für Heatmaps: 0 = Fläche, 1 = volles Blau. */
export function heatColor(t: number) {
  if (t <= 0) return "var(--card2)";
  const pct = Math.round(22 + 78 * Math.min(1, t));
  return `color-mix(in oklab, ${themed("#338ced")} ${pct}%, var(--card2))`;
}
