import { describe, expect, it } from "vitest";
import { parseOpenMeteo, summarizeWeather, rainWindows } from "../src/services/weather.js";

const hours = Array.from({ length: 24 }, (_, h) => `2026-12-10T${String(h).padStart(2, "0")}:00`);
const sample = {
  current: { time: "2026-12-10T07:00", temperature_2m: 6, weather_code: 61, precipitation: 0.1, wind_speed_10m: 15, is_day: 0 },
  hourly: {
    time: hours,
    temperature_2m: hours.map(() => 7),
    precipitation_probability: hours.map((_, h) => (h >= 9 && h < 19 ? 100 : 10)),
    precipitation: hours.map((_, h) => (h >= 9 && h < 19 ? 0.6 : 0)),
    weather_code: hours.map(() => 61),
  },
  daily: { time: ["2026-12-10"], temperature_2m_max: [9.6], temperature_2m_min: [4.7], precipitation_sum: [7.9], precipitation_probability_max: [100], weather_code: [61], sunrise: ["2026-12-10T08:09"], sunset: ["2026-12-10T16:28"] },
};

describe("Wetter", () => {
  const w = parseOpenMeteo(sample);
  it("findet Regenphasen", () => {
    expect(rainWindows(w.hourly, "2026-12-10")).toEqual([{ from: 9, to: 19 }]);
  });
  it("fasst den Tag zusammen", () => {
    const s = summarizeWeather(w, "2026-12-10")!;
    expect(s.line).toBe("5 bis 10 °C, Regen, Regen 9–19 Uhr");
    expect(s.advice[0]).toMatch(/Schirm/);
  });
  it("nennt heute nur Regen, der noch kommt", () => {
    expect(summarizeWeather(w, "2026-12-10", 12)!.rain).toEqual([{ from: 9, to: 19 }]);
    const late = summarizeWeather(w, "2026-12-10", 20)!;
    expect(late.rain).toEqual([]);
    expect(late.line).toBe("5 bis 10 °C, Regen, ab jetzt trocken");
    expect(late.advice).toEqual([]);
  });
});
