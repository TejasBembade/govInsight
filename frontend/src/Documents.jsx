import React, { useState } from "react";
import { FileText, UploadCloud } from "lucide-react";
import { useWorkspace } from "./context";
import { useResource } from "./useResource";
import { api, errorText } from "./api";
import { Card, ErrorBox, Loading } from "./components";

export function pdfError(files) {
  if (files.length > 5) return "Choose up to 5 supporting PDFs per dataset.";
  if (files.some((file) => !file.name.toLowerCase().endsWith(".pdf")))
    return "Supporting documents must be PDF files.";
  if (files.some((file) => !file.size || file.size > 10 * 1024 * 1024))
    return "Choose nonempty PDFs up to 10 MB each.";
  return "";
}
export function PdfField({
  files,
  onChange,
  disabled = false,
  label = "Supporting PDFs (optional)",
}) {
  return (
    <label className="file-field pdf-field">
      <FileText size={22} />
      <span>
        {files.length
          ? `${files.length} PDF${files.length === 1 ? "" : "s"}: ${files.map((file) => file.name).join(", ")}`
          : label}
      </span>
      <input
        aria-label={label}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        disabled={disabled}
        onChange={(event) => onChange(Array.from(event.target.files || []))}
      />
    </label>
  );
}

export default function SupportingDocuments({ datasetId }) {
  const { selection, notify, health } = useWorkspace();
  const resource = useResource(
    "/workspace/documents/list",
    selection(datasetId),
  );
  const [files, setFiles] = useState([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const editable = datasetId.startsWith("submission:");
  async function upload(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const validation = pdfError(files);
    if (validation) {
      setError(validation);
      return;
    }
    if (!files.length || busy) return;
    setError("");
    setBusy(true);
    const form = new FormData();
    for (const [key, value] of Object.entries(selection(datasetId)))
      form.append(key, value);
    files.forEach((file) => form.append("documents", file));
    try {
      const { data } = await api.post("/workspace/documents", form, {
        timeout: 300000,
      });
      setError(
        data.errors.map((item) => `${item.name}: ${item.detail}`).join(" "),
      );
      setFiles([]);
      formElement.reset();
      resource.retry();
      if (!data.errors.length)
        notify("Supporting PDFs saved. Check their indexing status below.");
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  async function index(id) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(
        "/workspace/documents/index",
        { ...selection(datasetId), document_id: id },
        { timeout: 300000 },
      );
      if (data.document.status !== "ready") setError(data.document.error);
      resource.retry();
    } catch (error) {
      setError(errorText(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      title="Supporting PDFs"
      subtitle="Optional scheme documents for this dataset's assistant."
    >
      <ErrorBox message={error || resource.error} />
      {resource.loading ? (
        <Loading />
      ) : (
        <>
          {!!resource.data?.documents.length && (
            <ul className="document-list">
              {resource.data.documents.map((doc) => (
                <li key={doc.id} className="document-row">
                  <FileText size={19} />
                  <div>
                    <strong>{doc.name}</strong>
                    <span>
                      {doc.page_count} pages · {doc.chunk_count} passages ·{" "}
                      {doc.status === "ready" && !doc.needs_reindex
                        ? "Ready for questions"
                        : "Indexing needed"}
                    </span>
                    {doc.error && <p className="field-note">{doc.error}</p>}
                  </div>
                  {editable && doc.needs_reindex && (
                    <button
                      className="button small"
                      disabled={busy || !health?.llm_configured}
                      aria-label={`Index ${doc.name}`}
                      onClick={() => index(doc.id)}
                    >
                      {busy ? "Indexing…" : "Retry indexing"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {!resource.data?.documents.length && (
            <p className="field-note">
              No supporting PDFs attached. CSV analysis works independently.
            </p>
          )}
        </>
      )}
      {editable && (
        <form className="upload-form document-upload" onSubmit={upload}>
          <PdfField
            files={files}
            onChange={setFiles}
            disabled={busy}
            label="Add supporting PDFs"
          />
          <button className="button" disabled={busy || !files.length}>
            <UploadCloud size={17} />
            {busy ? "Reading and indexing…" : "Add PDFs"}
          </button>
        </form>
      )}
      <p className="field-note">
        {editable
          ? "Up to 5 PDFs per dataset · 10 MB and 200 pages each · selectable text required. PDF text is sent to Gemini for indexing and answers; files and vectors stay private in local storage. CSV calculations and suggestions are unchanged."
          : "Upload your own CSV to attach private scheme documents. Shared examples stay unchanged."}
      </p>
    </Card>
  );
}
