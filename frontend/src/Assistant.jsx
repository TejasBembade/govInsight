import React, { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Database,
  MessageSquare,
  Send,
  Sparkles,
  RefreshCw,
} from "lucide-react";
import { useWorkspace } from "./context";
import { api, columnLabel, errorText } from "./api";
import { useResource } from "./useResource";
import {
  Card,
  DatasetBadge,
  DatasetSelect,
  ErrorBox,
  Loading,
  PageTitle,
  PlainAnswer,
  Table,
} from "./components";

function Result({ value }) {
  if (!value?.rows?.length) return null;
  const columns = (value.columns || Object.keys(value.rows[0])).map((key) => ({
    key,
    label:
      key === "value"
        ? `Value${value.unit ? ` (${value.unit})` : ""}`
        : key === "allocation" || key === "expenditure"
          ? `${columnLabel(key)} (INR)`
          : key === "utilization"
            ? "Utilization (%)"
            : columnLabel(key),
  }));
  return (
    <details className="answer-result">
      <summary>View calculated evidence</summary>
      <Table rows={value.rows} columns={columns} pageSize={5} />
      {value.calculation && <p className="field-note">{value.calculation}</p>}
    </details>
  );
}
function Chat({ dataset, onSwitch }) {
  const { selection, health } = useWorkspace();
  const documents = useResource(
    "/workspace/documents/list",
    selection(dataset.id),
  );
  const documentCount = documents.data?.documents.length || 0;
  const [messages, setMessages] = useState([]),
    [question, setQuestion] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef(null),
    bottom = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy]);
  async function ask(text) {
    text = text.trim();
    if (!text || busy) return;
    const controller = new AbortController();
    request.current = controller;
    const history = messages
      .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }))
      .slice(-12);
    setMessages((old) => [...old, { role: "user", content: text }]);
    setQuestion("");
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(
        "/workspace/assistant",
        { ...selection(dataset.id), question: text, history },
        { signal: controller.signal },
      );
      if (!controller.signal.aborted)
        setMessages((old) => [
          ...old,
          { ...data, role: "assistant", content: data.answer },
        ]);
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const prompts = [
    "Summarize this dataset",
    "Are there missing values or duplicates?",
    "How many rows are there?",
    ...(documentCount ? ["What are the eligibility criteria?"] : []),
  ];
  return (
    <>
      <div className="selected-dataset">
        <div>
          <span className="file-icon">
            <Database size={21} />
          </span>
          <div>
            <strong>{dataset.name}</strong>
            <span>
              {documentCount
                ? `This CSV + ${documentCount} supporting PDF${documentCount === 1 ? "" : "s"}.`
                : "Answers use this CSV only."}
            </span>
          </div>
          <DatasetBadge isDemo={dataset.is_demo} />
        </div>
        <button className="button" onClick={onSwitch}>
          <RefreshCw size={16} />
          Switch dataset
        </button>
      </div>
      <Card className="chat-card">
        <div className="chat-toolbar">
          <span>
            <Sparkles size={18} />
            Dataset assistant
          </span>
          <span className="muted">
            {health?.llm_configured
              ? "AI + calculated evidence"
              : "Local calculations"}
          </span>
        </div>
        <div className="chat-messages">
          {!messages.length && (
            <div className="chat-welcome">
              <span className="welcome-icon">
                <MessageSquare size={29} />
              </span>
              <h2>What would you like to understand?</h2>
              <p>
                Ask for a summary, totals, comparisons or data-quality checks.
                {documentCount > 0 &&
                  " Ask about scheme rules in the supporting PDFs too."}
              </p>
              <div className="prompt-list">
                {prompts.map((prompt) => (
                  <button key={prompt} onClick={() => ask(prompt)}>
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((m, i) => (
            <article key={i} className={`chat-message ${m.role}`}>
              <div className="message-label">
                {m.role === "user" ? "You" : "GovInsight"}
                {m.role === "assistant" && (
                  <span>
                    {m.llm_used
                      ? "AI-assisted answer"
                      : m.answer_mode === "documents"
                        ? "PDF evidence"
                        : m.answer_mode === "combined"
                          ? "CSV + PDF evidence"
                          : "Calculated from CSV"}
                  </span>
                )}
              </div>
              <PlainAnswer text={m.content} />
              {m.role === "assistant" && (
                <>
                  <Result value={m.result} />
                  {m.evidence?.length > 0 && (
                    <details className="answer-result pdf-evidence">
                      <summary>
                        View PDF evidence ({m.evidence.length} passages)
                      </summary>
                      {m.evidence.map((chunk) => (
                        <div className="pdf-passage" key={chunk.chunk_id}>
                          <strong>
                            [{chunk.citation_id}] {chunk.name} · Page{" "}
                            {chunk.page}
                          </strong>
                          <blockquote>{chunk.text}</blockquote>
                        </div>
                      ))}
                    </details>
                  )}
                  {m.sources?.length > 0 && (
                    <div className="answer-source">
                      Source:{" "}
                      {m.sources
                        .map((s) => s.name + (s.page ? ` · p. ${s.page}` : ""))
                        .join(", ")}
                    </div>
                  )}
                  {m.notice && <p className="answer-notice">{m.notice}</p>}
                </>
              )}
            </article>
          ))}
          {busy && (
            <Loading text="Checking dataset evidence and preparing an answer…" />
          )}
          <div ref={bottom} />
        </div>
        <ErrorBox message={error} />
        <form
          className="chat-input"
          onSubmit={(e) => {
            e.preventDefault();
            ask(question);
          }}
        >
          <input
            aria-label="Ask about this dataset"
            value={question}
            maxLength={2000}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={
              documentCount
                ? "Ask about this CSV or its scheme documents…"
                : "Ask about the selected CSV…"
            }
          />
          <button
            className="button primary"
            aria-label="Send question"
            disabled={busy || !question.trim()}
          >
            <Send size={18} />
          </button>
        </form>
      </Card>
      <p className="page-note">
        Calculated numbers come from this CSV; scheme explanations cite its
        attached PDFs. Missing evidence stays unavailable. Switching datasets
        starts a new conversation.{" "}
        <Link to={`/datasets?dataset=${encodeURIComponent(dataset.id)}`}>
          Manage supporting PDFs
        </Link>
      </p>
    </>
  );
}
export default function Assistant() {
  const { datasets, catalog } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const selected = params.get("dataset") || "";
  const [choice, setChoice] = useState("");
  const dataset = datasets.find((item) => item.id === selected);
  return (
    <>
      <PageTitle
        title="AI Assistant"
        description="Choose a CSV, then ask a question about it."
      />
      {catalog.loading ? (
        <Loading />
      ) : dataset ? (
        <Chat
          key={dataset.id}
          dataset={dataset}
          onSwitch={() => {
            setChoice("");
            setParams({});
          }}
        />
      ) : (
        <Card className="dataset-chooser">
          <span className="welcome-icon">
            <Database size={28} />
          </span>
          <h2>Which dataset would you like to ask about?</h2>
          <p>Select an example or a CSV you uploaded.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (choice) setParams({ dataset: choice });
            }}
          >
            <DatasetSelect
              label="Choose dataset"
              value={choice}
              onChange={setChoice}
              placeholder
            />
            <button className="button primary" disabled={!choice}>
              Start chat
            </button>
          </form>
          <Link className="text-button" to="/datasets">
            Upload a different CSV
          </Link>
        </Card>
      )}
    </>
  );
}
