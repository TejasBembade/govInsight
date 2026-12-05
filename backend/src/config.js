import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
dotenv.config({ path: path.join(ROOT, ".env"), quiet: true });

export function createConfig(overrides = {}) {
  const url = process.env.DATABASE_URL || "sqlite:///./data/govinsight.db";
  let dbPath = process.env.DATABASE_PATH;
  if (!dbPath) {
    if (!url.startsWith("sqlite:///"))
      throw new Error(
        "Use a SQLite DATABASE_URL or DATABASE_PATH for the local Node backend.",
      );
    const name = url.slice("sqlite:///".length);
    dbPath = path.isAbsolute(name) ? name : path.resolve(ROOT, name);
  }
  return {
    root: ROOT,
    dataDir: path.join(ROOT, "data"),
    dbPath,
    port: Number(process.env.BACKEND_PORT || 8000),
    corsOrigins: (
      process.env.CORS_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173"
    )
      .split(",")
      .map((v) => v.trim()),
    apiKey: process.env.GEMINI_API_KEY || "",
    model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    embeddingModel:
      process.env.GEMINI_EMBEDDING_MODEL || "gemini-embedding-001",
    embeddingDimensions: 768,
    vectorSearch: process.env.RAG_VECTOR_SEARCH || "auto",
    maxPdfBytes: Number(process.env.MAX_PDF_BYTES || 10485760),
    maxDocuments: 5,
    maxPdfPages: 200,
    maxPdfCharacters: 240000,
    maxPdfChunks: 240,
    minSimilarity: 0.25,
    maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 10485760),
    maxRows: Number(process.env.MAX_ROWS || 50000),
    lowUtilization: Number(process.env.LOW_UTILIZATION_THRESHOLD || 60),
    disparityThreshold: Number(process.env.REGIONAL_DISPARITY_THRESHOLD || 30),
    ...overrides,
  };
}
