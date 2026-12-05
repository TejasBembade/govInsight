import { Worker } from "node:worker_threads";
import { ApiError } from "./errors.js";

export function extractPdf(buffer, config) {
  if (!buffer.subarray(0, 5).equals(Buffer.from("%PDF-")))
    throw new ApiError(422, "The supporting file is not a valid PDF.");
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./pdf-worker.js", import.meta.url), {
      // Stdin/eval callers can pass flags that are invalid for a worker file.
      execArgv: [],
      workerData: {
        buffer,
        maxPages: config.maxPdfPages,
        maxCharacters: config.maxPdfCharacters,
      },
      resourceLimits: { maxOldGenerationSizeMb: 256 },
    });
    let received = false;
    const timeout = setTimeout(() => {
      worker.terminate();
      reject(
        new ApiError(422, "PDF text extraction timed out. Use a smaller PDF."),
      );
    }, 30000);
    worker.once("message", (data) => {
      received = true;
      clearTimeout(timeout);
      if (data.error) reject(new ApiError(422, data.error));
      else resolve(data);
    });
    worker.once("error", () => {
      clearTimeout(timeout);
      reject(
        new ApiError(
          422,
          "PDF extraction failed. Use a smaller, unencrypted PDF with selectable text.",
        ),
      );
    });
    worker.once("exit", (code) => {
      clearTimeout(timeout);
      if (!received || code !== 0)
        reject(new ApiError(422, "PDF extraction stopped before completion."));
    });
  });
}

export function chunkPages(pages, { size = 1200, overlap = 150 } = {}) {
  if (size < 50 || overlap < 0 || overlap >= size)
    throw new Error("Invalid chunk size.");
  const chunks = [];
  for (const { page, text } of pages) {
    const clean = text.replace(/\s+/g, " ").trim();
    for (let start = 0; start < clean.length;) {
      let end = Math.min(start + size, clean.length);
      if (end < clean.length) {
        const boundary = clean.lastIndexOf(" ", end);
        if (boundary > start + size * 0.6) end = boundary;
      }
      const content = clean.slice(start, end).trim();
      if (content) chunks.push({ page, text: content });
      if (end === clean.length) break;
      start = Math.max(start + 1, end - overlap);
    }
  }
  return chunks;
}
