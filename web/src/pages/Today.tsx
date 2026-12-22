import type { Briefing } from "../lib/types";
import { useApi } from "../lib/useApi";
import { BriefingBody, WeatherBadge } from "../components/BriefingView";
import { ErrorBox, PageHead } from "../components/ui";
import { PageSkeleton } from "../components/Skeleton";
import { useStore } from "../lib/store";

function greeting(name: string) {
  const h = new Date().getHours();
  const g = h < 5 ? "Gute Nacht" : h < 11 ? "Guten Morgen" : h < 17 ? "Hallo" : h < 22 ? "Guten Abend" : "Gute Nacht";
  return name ? `${g}, ${name}` : g;
}

export function Today() {
  const { name } = useStore();
  const { data, error, reload } = useApi<{ briefing: Briefing }>("/today");
  const b = data?.briefing;
  return (
    <>
      <PageHead title={greeting(name)} sub={b?.dateLabel}>
        {b && (
          <div className="hero">
            <WeatherBadge w={b.weather} />
          </div>
        )}
      </PageHead>
      {error && !b && <ErrorBox error={error} onRetry={reload} />}
      {!b && !error && <PageSkeleton />}
      {b && <BriefingBody b={b} live />}
    </>
  );
}
