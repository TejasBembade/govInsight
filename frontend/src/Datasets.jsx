import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  FileSpreadsheet,
  UploadCloud,
  MessageSquare,
  Lightbulb,
  X,
} from "lucide-react";
import { useWorkspace } from "./context";
import { api, errorText, money, number, percent } from "./api";
import { useResource } from "./useResource";
import SupportingDocuments, { PdfField, pdfError } from "./Documents";
import {
  Card,
  DatasetBadge,
  Empty,
  ErrorBox,
  Loading,
  PageTitle,
  StatCards,
  Table,
} from "./components";

export function ReviewPanel({ datasetId, onClose }) {
  const { selection } = useWorkspace();
  const { data, loading, error, retry } = useResource(
    "/workspace/review",
    selection(datasetId),
  );
  return (
    <section className="review-panel" aria-label="Dataset review">
      <div className="section-toolbar">
        <h2>Dataset review</h2>
        {onClose && (
          <button className="button subtle" onClick={onClose}>
            <X size={16} />
            Close review
          </button>
        )}
      </div>
      <ErrorBox message={error} retry={retry} />
      {loading ? (
        <Loading />
      ) : (
        data && (
          <>
            <Card
              title={`${data.dataset.name} review`}
              action={<DatasetBadge isDemo={data.dataset.is_demo} />}
            >
              <p className="review-summary">{data.summary}</p>
              <div className="quality-strip">
                <span>
                  <b>{number(data.dataset.row_count)}</b> rows
                </span>
                <span>
                  <b>{number(data.dataset.column_count)}</b> columns
                </span>
                <span>
                  <b>{number(data.quality.missing_cells)}</b> missing cells
                </span>
                <span>
                  <b>{number(data.quality.duplicate_rows)}</b> duplicate rows
                </span>
              </div>
              {data.quality.issues?.length > 0 && (
                <div className="quality-notes">
                  {data.quality.issues.map((issue, i) => (
                    <p key={i}>{issue}</p>
                  ))}
                </div>
              )}
              {data.financial && (
                <div className="mini-stat-grid">
                  <div>
                    <span>Allocation</span>
                    <strong>{money(data.financial.allocation)}</strong>
                  </div>
                  <div>
                    <span>Expenditure</span>
                    <strong>{money(data.financial.expenditure)}</strong>
                  </div>
                  <div>
                    <span>Utilization</span>
                    <strong>{percent(data.financial.utilization)}</strong>
                  </div>
                </div>
              )}
              <div className="button-row">
                <Link
                  className="button primary"
                  to={`/assistant?dataset=${encodeURIComponent(datasetId)}`}
                >
                  <MessageSquare size={17} />
                  Ask about this CSV
                </Link>
                <Link
                  className="button"
                  to={`/suggestions?dataset=${encodeURIComponent(datasetId)}`}
                >
                  <Lightbulb size={17} />
                  View suggestions
                </Link>
                <Link
                  className="text-button"
                  to={`/?dataset=${encodeURIComponent(datasetId)}`}
                >
                  View overview
                </Link>
              </div>
            </Card>
            {data.metrics?.length > 0 && (
              <Card title="Main indicators">
                <div className="indicator-grid">
                  {data.metrics.slice(0, 6).map((m, i) => (
                    <div key={i}>
                      <span>{m.name}</span>
                      <strong>
                        {number(m.value)} <small>{m.unit}</small>
                      </strong>
                      <p>
                        {m.aggregation === "latest"
                          ? "Latest period"
                          : m.aggregation === "mean"
                            ? "Average"
                            : "Total"}
                      </p>
                    </div>
                  ))}
                </div>
              </Card>
            )}
            <Card title="CSV preview" subtitle="First 8 original rows">
              <Table rows={data.preview || []} />
            </Card>
            <p className="page-note">{data.calculation_note}</p>
            <SupportingDocuments datasetId={datasetId} />
          </>
        )
      )}
    </section>
  );
}

export default function Datasets() {
  const { catalog, uploads, addUpload, notify } = useWorkspace();
  const [params, setParams] = useSearchParams();
  const selected = params.get("dataset") || "";
  const [file, setFile] = useState(null),
    [pdfs, setPdfs] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function upload(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!file || busy) return;
    setError("");
    if (!file.name.toLowerCase().endsWith(".csv")) {
      setError("Choose a CSV file.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError("Choose a CSV smaller than 10 MB.");
      return;
    }
    const validation = pdfError(pdfs);
    if (validation) {
      setError(validation);
      return;
    }
    setBusy(true);
    const form = new FormData();
    form.append("file", file);
    pdfs.forEach((pdf) => form.append("documents", pdf));
    try {
      const { data } = await api.post("/workspace/uploads", form, {
        timeout: 300000,
      });
      addUpload(data);
      setParams({ dataset: data.id });
      setFile(null);
      setPdfs([]);
      formElement.reset();
      setError(
        (data.document_errors || [])
          .map((item) => `${item.name}: ${item.detail}`)
          .join(" "),
      );
      notify(
        "CSV ready. Review it or ask a question. Supporting PDF status appears below.",
      );
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        title="Datasets"
        description="Review an example in one click, or upload your own CSV."
      />
      <ErrorBox message={catalog.error} retry={catalog.retry} />
      {catalog.loading ? (
        <Loading />
      ) : (
        <div className="dataset-grid">
          {(catalog.data || []).map((item) => (
            <Card
              key={item.id}
              className={`dataset-card ${selected === item.id ? "selected" : ""}`}
            >
              <div className="dataset-card-top">
                <span className="file-icon">
                  <FileSpreadsheet size={22} />
                </span>
                <DatasetBadge isDemo />
              </div>
              <h2>{item.name}</h2>
              <p>{item.description}</p>
              <div className="dataset-card-bottom">
                <span>{number(item.row_count)} rows · CSV</span>
                <button
                  className="button small"
                  aria-label={`Review ${item.name}`}
                  onClick={() => setParams({ dataset: item.id })}
                >
                  Review CSV
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Card
        title="Upload a CSV"
        subtitle="Your file stays private to this browser's access token."
      >
        <ErrorBox message={error} />
        <form onSubmit={upload} className="upload-form">
          <label className="file-field">
            <UploadCloud size={22} />
            <span>{file ? file.name : "Choose a CSV file"}</span>
            <input
              aria-label="CSV file"
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              required
              disabled={busy}
            />
          </label>
          <PdfField files={pdfs} onChange={setPdfs} disabled={busy} />
          <button className="button primary" disabled={!file || busy}>
            {busy
              ? pdfs.length
                ? "Reading and indexing…"
                : "Reading CSV…"
              : "Upload CSV"}
          </button>
        </form>
        <p className="field-note">
          CSV up to 10 MB · optionally attach up to 5 PDFs, 10 MB each. PDF text
          is sent to Gemini for indexing and answers. Without Gemini, PDFs are
          saved for later indexing; CSV analysis works immediately.
        </p>
      </Card>
      {uploads.length > 0 && (
        <Card title="Your CSV files">
          <div className="uploaded-list">
            {uploads.map((item) => (
              <div className="uploaded-row" key={item.id}>
                <FileSpreadsheet size={20} />
                <div>
                  <strong>{item.name}</strong>
                  <span>
                    {item.row_count !== undefined
                      ? `${number(item.row_count)} rows · `
                      : ""}
                    Private CSV
                  </span>
                </div>
                <button
                  className="button small"
                  aria-label={`Review ${item.name}`}
                  onClick={() => setParams({ dataset: item.id })}
                >
                  Review CSV
                </button>
              </div>
            ))}
          </div>
        </Card>
      )}
      {selected && (
        <ReviewPanel
          key={selected}
          datasetId={selected}
          onClose={() => setParams({})}
        />
      )}
    </>
  );
}
