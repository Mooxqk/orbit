import { useApi } from "../../lib/useApi";
import { Link } from "../../lib/router";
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
      <PageHead title="Frühere Briefings" backTo="/briefing" />
      {!data ? (
        <Spinner />
      ) : data.length === 0 ? (
        <div className="card">
          <Empty>Noch keine Briefings. Das erste kommt morgen früh.</Empty>
        </div>
      ) : (
        <div className="card flat list">
          {data.map((b) => (
            <Link key={b.id} to={`/briefing/${b.id}`} className="row tap">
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
