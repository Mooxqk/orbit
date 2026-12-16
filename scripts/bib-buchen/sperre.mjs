// Sperrdatei: verhindert, dass zwei Läufe gleichzeitig buchen (oder gleichzeitig die Sitzung erneuern).
// Angelegt wird sie atomar (Flag „wx“). Eine Sperre, die älter als `alterMs` ist, gilt als übrig geblieben (Lauf abgestürzt) und wird übernommen.
// Eine Prozessnummer taugt hier nicht, weil die Läufe in getrennten Docker-Containern mit gleichen Nummern laufen.

import { writeFileSync, readFileSync, unlinkSync } from "node:fs";

export const ALTER_STANDARD_MS = 6 * 60_000;

export function sperren(pfad, { jetzt = Date.now(), alterMs = ALTER_STANDARD_MS } = {}) {
  for (let versuch = 0; versuch < 2; versuch++) {
    try {
      writeFileSync(pfad, String(jetzt), { flag: "wx" });
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let seit = 0;
      try {
        seit = Number(readFileSync(pfad, "utf8"));
      } catch {}
      // Leere Datei: der andere Lauf legt sie gerade erst an, also nicht als veraltet löschen
      if (!seit) seit = jetzt;
      if (jetzt - seit < alterMs) throw new Error(`Es läuft schon ein Lauf (${pfad}, jünger als ${Math.round(alterMs / 60_000)} Minuten).`);
      try {
        unlinkSync(pfad);
      } catch {}
    }
  }
  throw new Error(`Die Sperrdatei ${pfad} konnte nicht angelegt werden.`);
}

export function entsperren(pfad) {
  try {
    unlinkSync(pfad);
  } catch {}
}
