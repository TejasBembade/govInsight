import React, { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CheckCircle2, Lightbulb } from "lucide-react";
import { useWorkspace } from "./context";
import { useResource } from "./useResource";
import {
  Card,
  DatasetBadge,
  DatasetSelect,
  ErrorBox,
  Loading,
  PageTitle,
} from "./components";
export default function Suggestions() {
  const [params] = useSearchParams();
  const [selected, setSelected] = useState(
    params.get("dataset") || "sample:mgnrega",
  );
  const { selection } = useWorkspace();
  const { data, loading, error, retry } = useResource(
    "/workspace/suggestions",
    selection(selected),
  );
  return (
    <>
      <PageTitle
        title="Suggestions"
        description="Practical checks based on the selected CSV."
        action={<DatasetSelect value={selected} onChange={setSelected} />}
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
                {data.suggestions.length} suggested check
                {data.suggestions.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="suggestion-list">
              {data.suggestions.map((item, index) => (
                <Card key={index} className="suggestion-card">
                  <span className={`suggestion-icon ${item.priority}`}>
                    {item.priority === "low" ? (
                      <CheckCircle2 size={22} />
                    ) : (
                      <Lightbulb size={22} />
                    )}
                  </span>
                  <div>
                    <div className="suggestion-heading">
                      <h2>{item.title}</h2>
                      <span className={`priority ${item.priority}`}>
                        {item.priority === "high"
                          ? "Check first"
                          : item.priority === "low"
                            ? "Good to know"
                            : "Review"}
                      </span>
                    </div>
                    <p>{item.detail}</p>
                    <div className="evidence">
                      <strong>Evidence</strong>
                      <span>{item.evidence}</span>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
            <p className="page-note">
              Suggestions highlight what to check. Spending patterns alone do
              not prove success, failure or wrongdoing.
            </p>
          </>
        )
      )}
    </>
  );
}
