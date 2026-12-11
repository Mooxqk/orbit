import type { Briefing } from "../../lib/types";
import { useApi } from "../../lib/useApi";
import { Link } from "../../lib/router";
import { BriefingBody } from "../../components/BriefingView";
import { Empty, PageHead, Spinner } from "../../components/ui";
import { IconChevron } from "../../components/Icons";

interface Item {
  id: number;
  date: string;
  kind: string;
  summary: string;
  dateLabel: string;
}

export function Briefings() {
  const { data } = useApi<Item[]>("/briefings?limit=60");
  return (
    <>
      <PageHead title="Briefing-Archiv" backTo="/mehr" />
      {!data ? (
        <Spinner />
      ) : data.length === 0 ? (
        <div className="card">
          <Empty>Noch keine Briefings. Das erste kommt morgen früh.</Empty>
        </div>
      ) : (
        <div className="card flat list">
          {data.map((b) => (
            <Link key={b.id} to={`/mehr/briefings/${b.id}`} className="row tap">
              <div className="grow">
                <div className="title">
                  {b.dateLabel} · {b.kind === "evening" ? "Abend" : "Morgen"}
                </div>
                <div className="meta" style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                  {b.summary}
                </div>
              </div>
              <IconChevron className="chev" />
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

export function BriefingDetail({ id }: { id: number }) {
  const { data } = useApi<Briefing>(`/briefings/${id}`);
  return (
    <>
      <PageHead title={data ? (data.kind === "evening" ? "Abendbriefing" : "Morgenbriefing") : "Briefing"} sub={data?.dateLabel} backTo="/mehr/briefings" />
      {!data ? <Spinner /> : <BriefingBody b={data} live={false} />}
    </>
  );
}
