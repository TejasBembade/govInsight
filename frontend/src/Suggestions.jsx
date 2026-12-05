import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Lightbulb } from "lucide-react";
import { useWorkspace } from "./context";
import { useResource } from "./useResource";
import {
  Card,
  DatasetBadge,
  DatasetSelect,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
} from "./components";
export default function Suggestions() {
  const [params, setParams] = useSearchParams();
  const selected = params.get("dataset") || "sample:mgnrega";
  const { selection } = useWorkspace();
  const { data, loading, error, retry } = useResource(
    "/workspace/suggestions",
    selection(selected),
  );
  return (
    <>
      <PageTitle
        title="Suggestions"
        description="Up to 10 practical recommendations, with evidence and next steps from your CSV."
        action={
          <DatasetSelect
            value={selected}
            onChange={(id) => setParams({ dataset: id })}
          />
        }
      />
      <ErrorBox message={error} retry={retry} />
      {loading ? (
        <Loading />
      ) : (
        data && (
          <>
            <div className="scope-line">
              <strong>{data.dataset.name}</strong>
              <DatasetBadge isDemo={data.dataset.is_demo} />
              <span>
                {data.suggestions.length} recommendation
                {data.suggestions.length === 1 ? "" : "s"}
              </span>
            </div>
            <Card className="suggestion-intro">
              <Lightbulb size={24} aria-hidden="true" />
              <div>
                <h2>Where to focus</h2>
                <p>
                  Start with the highest priorities. Low spending can signal a
                  delivery or outreach gap; check the cause before choosing an
                  intervention.
                </p>
                <span className="suggestion-source">
                  Source: {data.dataset.filename}
                </span>
              </div>
              <Link
                className="button small"
                to={`/datasets?dataset=${encodeURIComponent(selected)}`}
              >
                Review this CSV <ArrowRight size={15} aria-hidden="true" />
              </Link>
            </Card>
            {data.suggestions.length === 0 && (
              <Empty
                title="No recommendations available"
                text="Review the CSV for usable figures, regions and reporting periods."
              />
            )}
            <ol className="suggestion-list" aria-label="Recommendations">
              {data.suggestions.map((item, index) => (
                <li key={item.title}>
                  <Card className="suggestion-card">
                    <span
                      className={`suggestion-icon ${item.priority}`}
                      aria-hidden="true"
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="suggestion-content">
                      <div className="suggestion-heading">
                        {item.category && (
                          <span className="suggestion-category">
                            {item.category}
                          </span>
                        )}
                        <span className={`priority ${item.priority}`}>
                          {item.priority === "high"
                            ? "Check first"
                            : item.priority === "low"
                              ? "Good to know"
                              : "Review"}
                        </span>
                      </div>
                      <h2>{item.title}</h2>
                      <p>{item.detail}</p>
                      <div className="evidence">
                        <strong>Evidence from this CSV</strong>
                        <span>{item.evidence}</span>
                      </div>
                      {item.action && (
                        <div className="suggestion-action">
                          <strong>Next step</strong>
                          <p>{item.action}</p>
                        </div>
                      )}
                    </div>
                  </Card>
                </li>
              ))}
            </ol>
            <p className="page-note">
              Recommendations use only this CSV. Fewer than 10 appear when the
              file supports fewer checks. Low utilization alone does not prove
              low awareness; surveys, application counts and local feedback can
              help establish the cause.
            </p>
          </>
        )
      )}
    </>
  );
}
