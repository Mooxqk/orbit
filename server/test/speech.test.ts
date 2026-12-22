import { describe, expect, it } from "vitest";
// Vorlese-Logik der Web-App: reine Funktionen ohne Browser (web/src/lib/speech-*.ts)
import { cardinal, estimateMs, ordinal, prepareSpeech, speechChunks, splitSentences, spellOut, timeWords, yearWords } from "../../web/src/lib/speech-text.js";
import { deviceLevel, germanRegion, pickVoice, platformOf, qualityOf, rankVoices, voiceTitle, type VoiceInfo } from "../../web/src/lib/speech-voice.js";

describe("Zahlen in Worten", () => {
  it("schreibt Grundzahlen aus", () => {
    expect(cardinal(0)).toBe("null");
    expect(cardinal(1)).toBe("eins");
    expect(cardinal(1, "ein")).toBe("ein");
    expect(cardinal(1, "eine")).toBe("eine");
    expect(cardinal(11)).toBe("elf");
    expect(cardinal(21)).toBe("einundzwanzig");
    expect(cardinal(37)).toBe("siebenunddreißig");
    expect(cardinal(100)).toBe("hundert");
    expect(cardinal(101)).toBe("hunderteins");
    expect(cardinal(101, "ein")).toBe("hundertein");
    expect(cardinal(1000)).toBe("tausend");
    expect(cardinal(2027)).toBe("zweitausendsiebenundzwanzig");
    expect(cardinal(21_000)).toBe("einundzwanzigtausend");
    expect(cardinal(1_000_000)).toBe("1000000");
  });
  it("kennt Ordnungszahlen und Jahre", () => {
    expect(ordinal(1)).toBe("erster");
    expect(ordinal(3, "en")).toBe("dritten");
    expect(ordinal(7)).toBe("siebter");
    expect(ordinal(8)).toBe("achter");
    expect(ordinal(10)).toBe("zehnter");
    expect(ordinal(12, "en")).toBe("zwölften");
    expect(ordinal(20)).toBe("zwanzigster");
    expect(ordinal(21)).toBe("einundzwanzigster");
    expect(ordinal(31, "en")).toBe("einunddreißigsten");
    expect(ordinal(3, "es")).toBe("drittes");
    expect(yearWords(2027)).toBe("zweitausendsiebenundzwanzig");
    expect(yearWords(1998)).toBe("neunzehnhundertachtundneunzig");
  });
  it("sagt Uhrzeiten", () => {
    expect(timeWords(14, 15)).toBe("vierzehn Uhr fünfzehn");
    expect(timeWords(9, 0)).toBe("neun Uhr");
    expect(timeWords(1, 5)).toBe("ein Uhr fünf");
    expect(timeWords(0, 30)).toBe("null Uhr dreißig");
  });
  it("buchstabiert Kürzel", () => {
    expect(spellOut("ECTS")).toBe("Eh Zeh Teh Ess");
    expect(spellOut("KIT")).toBe("Ka I Teh");
  });
});

describe("Text fürs Vorlesen aufbereiten", () => {
  it("liest Uhrzeiten aus", () => {
    expect(prepareSpeech("Vorlesung um 14:15 Uhr.")).toBe("Vorlesung um vierzehn Uhr fünfzehn.");
    expect(prepareSpeech("Start 09:45")).toBe("Start neun Uhr fünfundvierzig");
    expect(prepareSpeech("Treffen 8:00 h")).toBe("Treffen acht Uhr");
    expect(prepareSpeech("Mensa 11:30–13:00")).toBe("Mensa elf Uhr dreißig bis dreizehn Uhr");
    expect(prepareSpeech("von 14:15 Uhr – 15:45 Uhr")).toBe("von vierzehn Uhr fünfzehn bis fünfzehn Uhr fünfundvierzig");
    // keine Uhrzeit: bleibt stehen
    expect(prepareSpeech("Ergebnis 25:99")).toBe("Ergebnis 25:99");
  });

  it("liest Daten aus", () => {
    expect(prepareSpeech("Die Klausur ist am 10.1.")).toBe("Die Klausur ist am zehnten Januar");
    expect(prepareSpeech("Frist 3.2. endet")).toBe("Frist dritter Februar endet");
    expect(prepareSpeech("bis 31.12.2026")).toBe("bis einunddreißigsten Dezember zweitausendsechsundzwanzig");
    expect(prepareSpeech("Abgabe 2027-01-12")).toBe("Abgabe zwölfter Januar zweitausendsiebenundzwanzig");
    expect(prepareSpeech("am 3. Februar")).toBe("am dritten Februar");
    expect(prepareSpeech("im 3. Semester")).toBe("im dritten Semester");
    expect(prepareSpeech("3. Semester Informatik")).toBe("drittes Semester Informatik");
    expect(prepareSpeech("Mo 12.1., 9:00")).toBe("Montag, zwölfter Januar, neun Uhr");
    // kein Datum
    expect(prepareSpeech("Version 3.14")).toBe("Version 3.14");
  });

  it("liest Zahlen mit Einheit aus", () => {
    expect(prepareSpeech("3 h 40 min")).toBe("drei Stunden vierzig Minuten");
    expect(prepareSpeech("1 h 1 min")).toBe("eine Stunde eine Minute");
    expect(prepareSpeech("45 min Pause")).toBe("fünfundvierzig Minuten Pause");
    expect(prepareSpeech("noch 1 Tag")).toBe("noch ein Tag");
    expect(prepareSpeech("noch 37 Tage")).toBe("noch 37 Tage");
    expect(prepareSpeech("1 Karte offen")).toBe("eine Karte offen");
    expect(prepareSpeech("Regen 80 %")).toBe("Regen achtzig Prozent");
    expect(prepareSpeech("Es hat 18°C und 5° im Schatten")).toBe("Es hat achtzehn Grad Celsius und fünf Grad im Schatten");
    expect(prepareSpeech("Heute -3°")).toBe("Heute minus drei Grad");
    expect(prepareSpeech("Wind 25 km/h")).toBe("Wind fünfundzwanzig Kilometer pro Stunde");
    expect(prepareSpeech("Note 1,7")).toBe("Note 1,7");
    expect(prepareSpeech("2,5 h Lernzeit")).toBe("zwei Komma fünf Stunden Lernzeit");
    expect(prepareSpeech("Kostet 3,50 €")).toBe("Kostet drei Euro fünfzig");
    expect(prepareSpeech("Kostet 2 €")).toBe("Kostet zwei Euro");
    expect(prepareSpeech("Dauer 2 Std. Danach Pause")).toBe("Dauer zwei Stunden. Danach Pause");
    expect(prepareSpeech("Seite 10–12")).toBe("Seite 10 bis 12");
  });

  it("schreibt Abkürzungen aus", () => {
    expect(prepareSpeech("6 ECTS")).toBe("6 Eh Zeh Teh Ess");
    expect(prepareSpeech("KIT und TGI")).toBe("Ka I Teh und Teh Geh I");
    expect(prepareSpeech("Prof. Dr. Müller")).toBe("Professor Doktor Müller");
    expect(prepareSpeech("z. B. Mathe, d.h. Zahlen, bzw. ca. zehn")).toBe("zum Beispiel Mathe, das heißt Zahlen, beziehungsweise circa zehn");
    expect(prepareSpeech("Mathe, Physik usw. Dann Pause")).toBe("Mathe, Physik und so weiter. Dann Pause");
    expect(prepareSpeech("Mathe, Physik usw. und mehr")).toBe("Mathe, Physik und so weiter und mehr");
    expect(prepareSpeech("WS 26/27")).toBe("Wintersemester 26 27");
    // Wörter in Großbuchstaben, die gesprochen werden
    expect(prepareSpeech("Neu in ILIAS")).toBe("Neu in ILIAS");
    expect(prepareSpeech("[pizza]werk und [kœri]werk")).toBe("Pizza-Werk und Curry-Werk");
  });

  it("entfernt Emojis, Symbole und Markdown", () => {
    expect(prepareSpeech("Guten Morgen ☀️ Max 🎉")).toBe("Guten Morgen Max");
    expect(prepareSpeech("Gelernt ✅ 3 Blöcke 🔥🔥")).toBe("Gelernt 3 Blöcke");
    expect(prepareSpeech("**Wichtig:** `Code` _kursiv_")).toBe("Wichtig: Code kursiv");
    expect(prepareSpeech("Mehr unter https://orbit.example/briefing und [hier](https://x.de)")).toBe("Mehr unter und hier");
    expect(prepareSpeech("Mathe → Physik · Chemie")).toBe("Mathe, Physik, Chemie");
    expect(prepareSpeech("Mathe – und Physik")).toBe("Mathe, und Physik");
    expect(prepareSpeech("Tee & Kaffee")).toBe("Tee und Kaffee");
    expect(prepareSpeech("Mo/Mi")).toBe("Mo Mi");
    expect(prepareSpeech("Foo (bar) baz.")).toBe("Foo, bar, baz.");
    expect(prepareSpeech("„Zitat“")).toBe("Zitat");
    expect(prepareSpeech("Das war es …")).toBe("Das war es.");
  });
});

describe("Sätze und Äußerungen", () => {
  it("teilt in Sätze", () => {
    expect(splitSentences("Eins. Zwei! Drei? Vier")).toEqual(["Eins.", "Zwei!", "Drei?", "Vier"]);
  });

  it("macht kurze Äußerungen mit Pausen", () => {
    const c = speechChunks("Guten Morgen.\nHeute um 14:15 Uhr ist Vorlesung. Danach Mensa");
    expect(c.map((x) => x.text)).toEqual(["Guten Morgen.", "Heute um vierzehn Uhr fünfzehn ist Vorlesung. Danach Mensa."]);
    expect(c[0].pause).toBeGreaterThan(300); // Absatz
    expect(c[1].pause).toBe(0); // Ende
  });

  it("teilt lange Texte unter der Grenze (Chrome bricht lange Äußerungen ab)", () => {
    const long = Array.from({ length: 30 }, (_, i) => `Das ist Satz Nummer ${i} mit einigen Wörtern, damit er nicht zu kurz ist`).join(". ") + ".";
    const c = speechChunks(long, 170);
    expect(c.length).toBeGreaterThan(5);
    for (const x of c) expect(x.text.length).toBeLessThanOrEqual(170);
    // nichts geht verloren
    expect(c.map((x) => x.text).join(" ").replace(/\s+/g, " ")).toContain("Satz Nummer 29");
  });

  it("zerlegt auch einen einzelnen riesigen Satz ohne Satzzeichen", () => {
    const wall = Array.from({ length: 80 }, () => "wort").join(" ");
    const c = speechChunks(wall, 100);
    expect(c.length).toBeGreaterThan(2);
    for (const x of c) expect(x.text.length).toBeLessThanOrEqual(101);
  });

  it("überspringt Leeres und reine Symbole", () => {
    expect(speechChunks("")).toEqual([]);
    expect(speechChunks("🎉🎉\n\n  \n→")).toEqual([]);
  });

  it("schätzt die Dauer", () => {
    expect(estimateMs("x".repeat(14), 1)).toBe(1000);
    expect(estimateMs("x".repeat(14), 2)).toBe(500);
  });
});

const v = (name: string, lang: string, localService: boolean, voiceURI = name): VoiceInfo => ({ name, lang, voiceURI, localService });

describe("Stimmenwahl", () => {
  it("erkennt deutsche Sprachcodes", () => {
    expect(germanRegion("de-DE")).toBe("DE");
    expect(germanRegion("de_AT")).toBe("AT");
    expect(germanRegion("de-CH")).toBe("CH");
    expect(germanRegion("de")).toBe("DE");
    expect(germanRegion("deu-DEU")).toBe("DE");
    expect(germanRegion("en-US")).toBeNull();
    expect(germanRegion("da-DK")).toBeNull();
  });

  it("stuft die Güte nach dem Namen ein", () => {
    expect(qualityOf(v("Anna (Premium)", "de-DE", true))).toBe("premium");
    expect(qualityOf(v("Anna (Erweitert)", "de-DE", true))).toBe("enhanced");
    expect(qualityOf(v("Anna (Enhanced)", "de-DE", true))).toBe("enhanced");
    expect(qualityOf(v("Microsoft Katja Online (Natural) - German (Germany)", "de-DE", false))).toBe("natural");
    expect(qualityOf(v("Siri Voice 1", "de-DE", true))).toBe("siri");
    expect(qualityOf(v("Google Deutsch", "de-DE", false))).toBe("online");
    expect(qualityOf(v("Microsoft Hedda - German (Germany)", "de-DE", true))).toBe("local");
  });

  it("ordnet: Premium vor Erweitert vor Natural vor Siri vor Online vor lokal", () => {
    const list = [
      v("Microsoft Hedda - German (Germany)", "de-DE", true),
      v("Google Deutsch", "de-DE", false),
      v("Siri Voice 2", "de-DE", true),
      v("Microsoft Katja Online (Natural) - German (Germany)", "de-DE", false),
      v("Anna (Erweitert)", "de-DE", true),
      v("Helena (Premium)", "de-DE", true),
      v("Alex", "en-US", true),
    ];
    expect(rankVoices(list).map((x) => x.name)).toEqual(["Helena (Premium)", "Anna (Erweitert)", "Microsoft Katja Online (Natural) - German (Germany)", "Siri Voice 2", "Google Deutsch", "Microsoft Hedda - German (Germany)"]);
  });

  it("nimmt de-DE vor de-AT und de-CH bei gleicher Güte", () => {
    const list = [v("Jonas Online (Natural)", "de-AT", false), v("Leni Online (Natural)", "de-CH", false), v("Katja Online (Natural)", "de-DE", false)];
    expect(rankVoices(list)[0].name).toBe("Katja Online (Natural)");
    // Güte schlägt Region
    expect(rankVoices([v("Anna", "de-DE", true), v("Ingrid (Premium)", "de-AT", true)])[0].name).toBe("Ingrid (Premium)");
  });

  it("bevorzugt bekannte gute Namen und meidet Spaßstimmen", () => {
    expect(rankVoices([v("Yannick", "de-DE", true), v("Anna", "de-DE", true)])[0].name).toBe("Anna");
    expect(rankVoices([v("Grandma (Deutsch (Deutschland))", "de-DE", true), v("Yannick", "de-DE", true)])[0].name).toBe("Yannick");
  });

  it("lässt doppelte Einträge weg und behält die Reihenfolge bei Gleichstand", () => {
    const list = [v("Zed", "de-DE", true, "a"), v("Zed", "de-DE", true, "a"), v("Yan", "de-DE", true, "b")];
    expect(rankVoices(list).map((x) => x.voiceURI)).toEqual(["a", "b"]);
  });

  it("nimmt die gemerkte Stimme, solange es sie gibt", () => {
    const list = [v("Anna (Premium)", "de-DE", true, "p"), v("Petra", "de-DE", true, "q")];
    expect(pickVoice(list, { saved: "q" })?.name).toBe("Petra");
    expect(pickVoice(list, { saved: "weg" })?.name).toBe("Anna (Premium)");
    expect(pickVoice(list)?.name).toBe("Anna (Premium)");
    expect(pickVoice([v("Alex", "en-US", true)])).toBeUndefined();
  });

  it("nimmt ohne Netz eine Stimme auf dem Gerät", () => {
    const list = [v("Katja Online (Natural)", "de-DE", false, "n"), v("Hedda", "de-DE", true, "l")];
    expect(pickVoice(list, { online: true })?.name).toBe("Katja Online (Natural)");
    expect(pickVoice(list, { online: false })?.name).toBe("Hedda");
    expect(pickVoice(list, { saved: "n", online: false })?.name).toBe("Hedda");
    // gibt es nur Online-Stimmen, besser die als keine
    expect(pickVoice([list[0]], { online: false })?.name).toBe("Katja Online (Natural)");
  });

  it("beurteilt das Gerät", () => {
    expect(deviceLevel([])).toBe("none");
    expect(deviceLevel([v("Alex", "en-US", true)])).toBe("none");
    expect(deviceLevel([v("Hedda", "de-DE", true)])).toBe("basic");
    expect(deviceLevel([v("Google Deutsch", "de-DE", false)])).toBe("good");
    expect(deviceLevel([v("Anna (Erweitert)", "de-DE", true)])).toBe("great");
  });

  it("erkennt das Gerät am User-Agent", () => {
    expect(platformOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("ios");
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5)).toBe("ios");
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0)).toBe("mac");
    expect(platformOf("Mozilla/5.0 (Linux; Android 14)")).toBe("android");
    expect(platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
  });

  it("kürzt Anzeigenamen", () => {
    expect(voiceTitle("Microsoft Katja Online (Natural) - German (Germany)")).toBe("Katja");
    expect(voiceTitle("Microsoft Hedda - German (Germany)")).toBe("Hedda");
    expect(voiceTitle("Anna (Premium)")).toBe("Anna");
    expect(voiceTitle("Eddy (Deutsch (Deutschland))")).toBe("Eddy");
    expect(voiceTitle("Google Deutsch")).toBe("Google Deutsch");
  });
});
