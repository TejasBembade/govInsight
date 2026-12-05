import fs from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { ApiError } from "./errors.js";
import { extractPdf, chunkPages } from "./pdf.js";

export function createDocuments(
  config,
  store,
  workspace,
  embed,
  extract = extractPdf,
) {
  const active = new Map();
  function authorize(datasetId, token, mutate = false) {
    const selected = workspace.resolve(datasetId, token);
    if (mutate && selected.metadata.is_demo)
      throw new ApiError(
        422,
        "Attach supporting PDFs to your own uploaded CSV. Shared examples cannot be changed.",
      );
  }
  async function index(datasetId, token, id) {
    authorize(datasetId, token, true);
    const doc = store.documents.get(id, datasetId);
    if (!doc)
      throw new ApiError(404, "Supporting PDF not found in this dataset.");
    if (active.has(id)) return active.get(id);
    const job = (async () => {
      const chunks = store.documents.chunks(id, datasetId);
      try {
        const vectors = await embed(
          chunks.map((chunk) => chunk.text),
          "RETRIEVAL_DOCUMENT",
        );
        store.documents.ready(id, datasetId, chunks, vectors);
      } catch {
        store.documents.fail(
          id,
          datasetId,
          config.apiKey ? "failed" : "pending",
          config.apiKey
            ? "Gemini indexing failed or is unavailable. Retry indexing; the PDF text is saved."
            : "Add a Gemini API key and retry indexing. The PDF text is saved.",
        );
      }
      return store.documents.list(datasetId).find((item) => item.id === id);
    })();
    active.set(id, job);
    try {
      return await job;
    } finally {
      active.delete(id);
    }
  }
  return {
    list(datasetId, token) {
      authorize(datasetId, token);
      return store.documents.list(datasetId);
    },
    index,
    async upload(datasetId, token, files) {
      authorize(datasetId, token, true);
      if (!files.length || files.length > config.maxDocuments)
        throw new ApiError(
          422,
          `Choose between 1 and ${config.maxDocuments} supporting PDFs.`,
        );
      const errors = [];
      for (const file of files) {
        const name = path
          .basename(String(file.name).replaceAll("\\", "/"))
          .slice(0, 200);
        try {
          if (!name.toLowerCase().endsWith(".pdf"))
            throw new ApiError(422, "Supporting documents must be PDF files.");
          if (!file.size || file.size > config.maxPdfBytes)
            throw new ApiError(
              413,
              "PDF is empty or exceeds the upload size limit.",
            );
          const buffer = Buffer.from(await file.arrayBuffer());
          const hash = createHash("sha256").update(buffer).digest("hex");
          if (store.documents.findHash(datasetId, hash)) continue;
          if (store.documents.list(datasetId).length >= config.maxDocuments)
            throw new ApiError(
              422,
              `A dataset can have up to ${config.maxDocuments} supporting PDFs.`,
            );
          const result = await extract(buffer, config);
          const chunks = chunkPages(result.pages);
          if (!chunks.length || chunks.length > config.maxPdfChunks)
            throw new ApiError(
              422,
              `PDF must contain text and at most ${config.maxPdfChunks} text chunks. Split it into smaller documents.`,
            );
          // Recheck after extraction, which can overlap another upload request.
          if (store.documents.findHash(datasetId, hash)) continue;
          if (store.documents.list(datasetId).length >= config.maxDocuments)
            throw new ApiError(
              422,
              `A dataset can have up to ${config.maxDocuments} supporting PDFs.`,
            );
          const id = randomUUID().replaceAll("-", "");
          const folder = path.join(config.dataDir, "documents");
          fs.mkdirSync(folder, { recursive: true });
          const target = path.join(folder, id + ".pdf");
          fs.writeFileSync(target, buffer, { flag: "wx", mode: 0o600 });
          try {
            store.documents.insert(
              {
                id,
                dataset_id: datasetId,
                filename: name,
                file_hash: hash,
                file_path: target,
                page_count: result.page_count,
                created_at: new Date().toISOString(),
              },
              chunks,
            );
          } catch (error) {
            fs.unlinkSync(target);
            throw error;
          }
          await index(datasetId, token, id);
        } catch (error) {
          errors.push({
            name,
            detail:
              error instanceof ApiError
                ? error.message
                : "Could not save this PDF. Try again.",
          });
        }
      }
      return { documents: store.documents.list(datasetId), errors };
    },
  };
}
