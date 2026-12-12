import { netErrorText, orStale } from "../lib/http.js";
import type { Db } from "../db.js";
import { config } from "../config.js";

export interface WeatherHour {
  time: string; // lokale ISO-Zeit "2026-12-10T07:00"
  temp: number;
  precipProb: number;
  precip: number;
  code: number;
}

export interface WeatherDay {
  date: string;
  max: number;
  min: number;
  precipSum: number;
  precipProbMax: number;
  code: number;
  sunrise: string;
  sunset: string;
}

export interface Weather {
  current: { time: string; temp: number; code: number; precip: number; wind: number; isDay: boolean };
  hourly: WeatherHour[];
  daily: WeatherDay[];
  /** Niederschlag in 15-Minuten-Schritten (mm), für die Regenwarnung; fehlt bei alten Ständen */
  quarter?: { time: string; precip: number }[];
}

interface OpenMeteoResponse {
  current: { time: string; temperature_2m: number; weather_code: number; precipitation: number; wind_speed_10m: number; is_day: number };
  hourly: { time: string[]; temperature_2m: number[]; precipitation_probability: number[]; precipitation: number[]; weather_code: number[] };
  minutely_15?: { time: string[]; precipitation: number[] };
  daily: {
    time: string[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_sum: number[];
    precipitation_probability_max: number[];
    weather_code: number[];
    sunrise: string[];
    sunset: string[];
  };
}

export function parseOpenMeteo(j: OpenMeteoResponse): Weather {
  return {
    current: {
      time: j.current.time,
      temp: j.current.temperature_2m,
      code: j.current.weather_code,
      precip: j.current.precipitation,
      wind: j.current.wind_speed_10m,
      isDay: j.current.is_day === 1,
    },
    hourly: j.hourly.time.map((t, i) => ({
      time: t,
      temp: j.hourly.temperature_2m[i],
      precipProb: j.hourly.precipitation_probability[i] ?? 0,
      precip: j.hourly.precipitation[i] ?? 0,
      code: j.hourly.weather_code[i],
    })),
    ...(j.minutely_15 ? { quarter: j.minutely_15.time.map((t, i) => ({ time: t, precip: j.minutely_15!.precipitation[i] ?? 0 })) } : {}),
    daily: j.daily.time.map((t, i) => ({
      date: t,
      max: j.daily.temperature_2m_max[i],
      min: j.daily.temperature_2m_min[i],
      precipSum: j.daily.precipitation_sum[i],
      precipProbMax: j.daily.precipitation_probability_max[i] ?? 0,
      code: j.daily.weather_code[i],
      sunrise: j.daily.sunrise[i],
      sunset: j.daily.sunset[i],
    })),
  };
}

export function weatherUrl(lat = config.location.lat, lon = config.location.lon): string {
  const p = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    current: "temperature_2m,weather_code,precipitation,wind_speed_10m,is_day",
    hourly: "temperature_2m,precipitation_probability,precipitation,weather_code",
    minutely_15: "precipitation",
    forecast_minutely_15: "24",
    daily: "temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,weather_code,sunrise,sunset",
    timezone: config.timezone,
    forecast_days: "3",
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

export async function refreshWeather(db: Db): Promise<Weather> {
  const res = await fetch(weatherUrl(), { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Wetter: HTTP ${res.status}`);
  const w = parseOpenMeteo((await res.json()) as OpenMeteoResponse);
  db.setCache("weather", w);
  return w;
}

export async function getWeather(db: Db, maxAgeMin = 30): Promise<{ weather: Weather | null; fetchedAt: string | null; error?: string }> {
  const cached = db.getCache<Weather>("weather");
  if (cached && Date.now() - cached.fetchedAt.getTime() < maxAgeMin * 60_000) {
    return { weather: cached.value, fetchedAt: cached.fetchedAt.toISOString() };
  }
  try {
    const refresh = refreshWeather(db);
    const w = cached ? await orStale(refresh, cached.value, 2500) : await refresh;
    return { weather: w, fetchedAt: w === cached?.value ? cached!.fetchedAt.toISOString() : new Date().toISOString() };
  } catch (e) {
    return { weather: cached?.value ?? null, fetchedAt: cached?.fetchedAt.toISOString() ?? null, error: netErrorText(e) };
  }
}

/** WMO-Wettercodes auf Deutsch. */
export function describeCode(code: number): { text: string; icon: string } {
  if (code === 0) return { text: "klar", icon: "sun" };
  if (code === 1) return { text: "überwiegend klar", icon: "sun" };
  if (code === 2) return { text: "teilweise bewölkt", icon: "cloud-sun" };
  if (code === 3) return { text: "bedeckt", icon: "cloud" };
  if (code === 45 || code === 48) return { text: "Nebel", icon: "fog" };
  if (code >= 51 && code <= 57) return { text: "Nieselregen", icon: "drizzle" };
  if (code >= 61 && code <= 67) return { text: code >= 66 ? "gefrierender Regen" : "Regen", icon: "rain" };
  if (code >= 71 && code <= 77) return { text: "Schnee", icon: "snow" };
  if (code >= 80 && code <= 82) return { text: "Regenschauer", icon: "rain" };
  if (code >= 85 && code <= 86) return { text: "Schneeschauer", icon: "snow" };
  if (code >= 95) return { text: "Gewitter", icon: "storm" };
  return { text: "wechselhaft", icon: "cloud" };
}

const WET = (h: WeatherHour) => h.precipProb >= 50 && h.precip >= 0.1;

/** Fasst Regenphasen eines Tages zusammen, z. B. "Regen 9–19 Uhr". */
export function rainWindows(hours: WeatherHour[], date: string, fromHour = 6, toHour = 22): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  for (const h of hours) {
    if (!h.time.startsWith(date)) continue;
    const hour = Number(h.time.slice(11, 13));
    if (hour < fromHour || hour > toHour) continue;
    if (WET(h)) {
      const last = out[out.length - 1];
      if (last && last.to === hour) last.to = hour + 1;
      else out.push({ from: hour, to: hour + 1 });
    }
  }
  return out;
}

export interface WeatherSummary {
  line: string;
  advice: string[];
  icon: string;
  temp: number;
  max: number;
  min: number;
  rain: { from: number; to: number }[];
}

export function summarizeWeather(w: Weather, date: string, fromHour?: number): WeatherSummary | null {
  const day = w.daily.find((d) => d.date === date);
  if (!day) return null;
  const desc = describeCode(day.code);
  // Für heute nur Regen, der noch kommt: um 10 Uhr interessiert der Schauer von 6 bis 7 nicht mehr
  const all = rainWindows(w.hourly, date);
  const rain = fromHour === undefined ? all : all.filter((r) => r.to > fromHour);
  const advice: string[] = [];
  const parts = [`${Math.round(day.min)} bis ${Math.round(day.max)} °C, ${desc.text}`];
  if (rain.length === 0) {
    parts.push(all.length ? "ab jetzt trocken" : "trocken");
    if (!all.length && day.max >= 5 && day.max <= 30) advice.push("Gutes Wetter fürs Rad.");
  } else {
    const fmt = rain.map((r) => `${r.from}–${r.to} Uhr`).join(", ");
    parts.push(`Regen ${fmt}`);
    advice.push("Schirm oder Regenjacke einpacken.");
  }
  if (day.min <= 0) advice.push("Frost: Vorsicht, glatte Wege.");
  if (day.max >= 30) advice.push("Hitze: genug trinken.");
  const current = w.current.time.startsWith(date) ? w.current.temp : day.max;
  return { line: parts.join(", "), advice, icon: desc.icon, temp: current, max: day.max, min: day.min, rain };
}

/**
 * Regenwarnung: Jetzt ist es trocken, in 10 bis 45 Minuten fängt es an. Nutzt die 15-Minuten-Werte,
 * sonst die Stundenwerte (Wahrscheinlichkeit ab 60 %). Liefert Beginn und ungefähres Ende.
 */
export function rainSoon(w: Weather, now: Date): { start: Date; end: Date; heavy: boolean } | null {
  const local = (t: string) => new Date(t.length === 16 ? `${t}:00` : t);
  if (w.current.precip >= 0.1) return null;
  const steps = w.quarter?.length
    ? w.quarter.map((q) => ({ at: local(q.time), len: 15, wet: q.precip >= 0.2, mm: q.precip }))
    : w.hourly.map((h) => ({ at: local(h.time), len: 60, wet: h.precipProb >= 60 && h.precip >= 0.3, mm: h.precip }));
  const from = now.getTime() + 10 * 60_000;
  const to = now.getTime() + 45 * 60_000;
  // Was gerade läuft oder in den nächsten 10 Minuten kommt, zählt nicht als „gleich“
  const nowStep = steps.find((x) => x.at.getTime() <= now.getTime() && x.at.getTime() + x.len * 60_000 > now.getTime());
  if (nowStep?.wet) return null;
  const i = steps.findIndex((x) => x.wet && x.at.getTime() >= from - 5 * 60_000 && x.at.getTime() <= to);
  if (i < 0) return null;
  let j = i;
  while (j + 1 < steps.length && steps[j + 1].wet) j++;
  const heavy = steps.slice(i, j + 1).some((x) => x.mm >= (x.len === 15 ? 1 : 4));
  return { start: steps[i].at, end: new Date(steps[j].at.getTime() + steps[j].len * 60_000), heavy };
}

export function rainSoonText(r: { start: Date; end: Date; heavy: boolean }, now: Date): string {
  const mins = Math.max(5, Math.round((r.start.getTime() - now.getTime()) / 60_000 / 5) * 5);
  const h = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const len = (r.end.getTime() - r.start.getTime()) / 60_000;
  const until = len <= 60 ? `, nur kurz bis etwa ${h(r.end)}` : `, voraussichtlich bis ${h(r.end)}`;
  return `In etwa ${mins} Minuten fängt es an zu ${r.heavy ? "schütten" : "regnen"}${until}. Schirm oder Kapuze bereithalten.`;
}

/** Frost zur Abfahrt: Temperatur zur vollen Stunde um `at`, wenn sie bei 1 °C oder darunter liegt (Scheiben kratzen). */
export function frostAt(w: Weather, at: Date): number | null {
  const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}T${String(at.getHours()).padStart(2, "0")}:00`;
  const h = w.hourly.find((x) => x.time.startsWith(key));
  return h && h.temp <= 1 ? Math.round(h.temp) : null;
}

/** Ab dieser Lufttemperatur (°C) kann die Autoscheibe in klaren Nächten zufrieren */
export const FROST_COVER_MAX = 2;

/**
 * Kälteste Stunde von 22 Uhr am Vorabend bis zur Abfahrt. Liefert die Temperatur (gerundet),
 * wenn sie bei FROST_COVER_MAX oder darunter liegt, sonst null.
 */
export function frostNight(w: Weather, leave: Date): number | null {
  const from = new Date(leave);
  from.setDate(from.getDate() - 1);
  from.setHours(22, 0, 0, 0);
  const local = (t: string) => new Date(t.length === 16 ? `${t}:00` : t);
  const temps = w.hourly.filter((h) => {
    const at = local(h.time).getTime();
    return at >= from.getTime() && at <= leave.getTime();
  });
  if (!temps.length) return null;
  const min = Math.round(Math.min(...temps.map((h) => h.temp)));
  return min <= FROST_COVER_MAX ? min : null;
}
