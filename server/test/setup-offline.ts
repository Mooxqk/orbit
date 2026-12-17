// Tests gehen nie ins Netz: Briefing, Widget und Co. fragen sonst echt Mensa und Wetter ab (je nach Netz und Last
// über 5 Sekunden, dann läuft der Test in die Zeitüberschreitung). Nur der eigene Rechner (die Notion-Attrappe) bleibt
// erreichbar. Tests, die eine Antwort aus dem Netz brauchen, ersetzen fetch selbst (vi.stubGlobal); alles andere
// scheitert sofort wie bei fehlender Verbindung.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const host = new URL(url).hostname;
  if (host === "127.0.0.1" || host === "localhost" || host === "[::1]") return realFetch(input, init);
  throw new TypeError(`fetch failed (Test ohne Netz): ${url}`);
}) as typeof fetch;
