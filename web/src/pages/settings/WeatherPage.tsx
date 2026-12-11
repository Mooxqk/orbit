import type { WeatherResponse } from "../../lib/types";
import { useApi } from "../../lib/useApi";
import { shortDate } from "../../lib/format";
import { Columns, LineChart } from "../../components/Charts";
import { WeatherIcon } from "../../components/Icons";
import { ErrorBox, PageHead, Spinner } from "../../components/ui";

const CODE_ICON = (code: number) => (code <= 1 ? "sun" : code <= 3 ? "cloud-sun" : code <= 48 ? "fog" : code <= 57 ? "drizzle" : code <= 67 ? "rain" : code <= 77 ? "snow" : code <= 82 ? "rain" : code <= 86 ? "snow" : "storm");

export function WeatherPage() {
  const { data, error } = useApi<WeatherResponse>("/weather");
  const w = data?.weather;
  const nowKey = new Date();
  const next24 = (w?.hourly ?? []).filter((h) => new Date(h.time) >= new Date(nowKey.getTime() - 3600_000)).slice(0, 24);
  return (
    <>
      <PageHead title="Wetter" sub={data?.location} backTo="/mehr" />
      {error && !data && <ErrorBox error={error} />}
      {!data && !error && <Spinner />}
      {data && !w && <ErrorBox error={data.error ?? "Keine Wetterdaten"} />}
      {data && w && (
        <div className="grid grid-2" style={{ alignItems: "start" }}>
          <div className="grid">
            <div className="card hstack" style={{ gap: 16 }}>
              <WeatherIcon name={data.currentText?.icon} width={52} height={52} />
              <div>
                <div style={{ fontSize: 44, fontWeight: 300, lineHeight: 1 }}>{Math.round(w.current.temp)}°</div>
                <div className="muted">
                  {data.currentText?.text} · Wind {Math.round(w.current.wind)} km/h
                </div>
              </div>
            </div>
            {data.summary && (
              <div className="card">
                <div className="card-title">Heute</div>
                <div>{data.summary.line}</div>
                {data.summary.advice.map((a) => (
                  <div key={a} className="small muted">
                    {a}
                  </div>
                ))}
              </div>
            )}
            <div className="card">
              <div className="card-title">Temperatur, nächste 24 Stunden</div>
              <LineChart axis="number" format={(v) => `${Math.round(v)}°`} points={next24.map((h) => ({ label: `${new Date(h.time).getHours()}`, tipLabel: `${new Date(h.time).getHours()} Uhr`, value: h.temp }))} area={false} />
              <div className="card-title" style={{ marginTop: 14 }}>
                Regenwahrscheinlichkeit
              </div>
              <Columns max={100} format={(v) => `${Math.round(v)} %`} points={next24.map((h) => ({ label: `${new Date(h.time).getHours()}`, tipLabel: `${new Date(h.time).getHours()} Uhr`, value: h.precipProb }))} />
            </div>
          </div>
          <div className="card flat list">
            {w.daily.map((d) => (
              <div key={d.date} className="row">
                <div style={{ width: 70, fontWeight: 600 }}>{shortDate(d.date)}</div>
                <WeatherIcon name={CODE_ICON(d.code)} width={22} height={22} />
                <div className="grow small muted">{d.precipProbMax >= 30 ? `${d.precipProbMax} % Regen` : ""}</div>
                <div className="num">
                  <span className="muted">{Math.round(d.min)}°</span> / <b>{Math.round(d.max)}°</b>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
