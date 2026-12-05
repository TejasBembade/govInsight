import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export function normalizeVector(values, dimensions) {
  if (
    !Array.isArray(values) ||
    values.length !== dimensions ||
    values.some((v) => typeof v !== "number" || !Number.isFinite(v))
  )
    throw new Error("Invalid embedding dimensions or values.");
  const length = Math.hypot(...values);
  if (!Number.isFinite(length) || length === 0)
    throw new Error("Empty embedding.");
  return values.map((value) => value / length);
}
const encode = (vector) => Buffer.from(new Float32Array(vector).buffer);
const decode = (blob) => {
  const bytes = Buffer.from(blob);
  return Array.from({ length: bytes.length / 4 }, (_, i) =>
    bytes.readFloatLE(i * 4),
  );
};
export function cosineSimilarity(a, b) {
  if (a.length !== b.length) throw new Error("Embedding dimensions differ.");
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return aa && bb ? Math.max(-1, Math.min(1, dot / Math.sqrt(aa * bb))) : 0;
}

export function createDocumentStore(db, config) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_documents (
      id TEXT PRIMARY KEY, dataset_id TEXT NOT NULL, filename TEXT NOT NULL,
      file_path TEXT NOT NULL, file_hash TEXT NOT NULL,
      page_count INTEGER NOT NULL, chunk_count INTEGER NOT NULL,
      status TEXT NOT NULL, error TEXT NOT NULL DEFAULT '',
      embedding_model TEXT NOT NULL, dimensions INTEGER NOT NULL,
      created_at TEXT NOT NULL, UNIQUE(dataset_id, file_hash)
    );
    CREATE INDEX IF NOT EXISTS workspace_documents_dataset ON workspace_documents(dataset_id);
    CREATE TABLE IF NOT EXISTS workspace_document_chunks (
      id INTEGER PRIMARY KEY, document_id TEXT NOT NULL
        REFERENCES workspace_documents(id) ON DELETE CASCADE,
      page INTEGER NOT NULL, ordinal INTEGER NOT NULL, text TEXT NOT NULL,
      embedding BLOB, UNIQUE(document_id, ordinal)
    );
    CREATE INDEX IF NOT EXISTS workspace_chunks_document ON workspace_document_chunks(document_id);
  `);
  let engine = "javascript",
    version = null;
  try {
    if (config.vectorSearch !== "javascript") {
      require("sqlite-vec").load(db);
      version = db.prepare("SELECT vec_version() AS version").get().version;
      // Exercise the exact scalar function used in retrieval, not just loading.
      db.prepare("SELECT vec_distance_cosine(?, ?) AS distance").get(
        encode([1, 0]),
        encode([1, 0]),
      );
      engine = "sqlite-vec";
    }
  } catch {
    // The ordinary BLOB table stays readable if native loading is unavailable.
  } finally {
    try {
      db.enableLoadExtension(false);
    } catch {}
  }
  const raw = (id, datasetId) =>
    db
      .prepare("SELECT * FROM workspace_documents WHERE id=? AND dataset_id=?")
      .get(id, datasetId);
  const publicDocument = (doc) => ({
    id: doc.id,
    name: doc.filename,
    page_count: doc.page_count,
    chunk_count: doc.chunk_count,
    status: doc.status,
    error: doc.error,
    created_at: doc.created_at,
    needs_reindex:
      doc.status !== "ready" ||
      doc.embedding_model !== config.embeddingModel ||
      doc.dimensions !== config.embeddingDimensions,
  });
  return {
    get engine() {
      return engine;
    },
    version,
    list(datasetId) {
      return db
        .prepare(
          "SELECT * FROM workspace_documents WHERE dataset_id=? ORDER BY created_at,id",
        )
        .all(datasetId)
        .map(publicDocument);
    },
    findHash(datasetId, hash) {
      const doc = db
        .prepare(
          "SELECT * FROM workspace_documents WHERE dataset_id=? AND file_hash=?",
        )
        .get(datasetId, hash);
      return doc ? publicDocument(doc) : null;
    },
    get: raw,
    chunks(id, datasetId) {
      return db
        .prepare(
          `SELECT c.id,c.page,c.text FROM workspace_document_chunks c
        JOIN workspace_documents d ON d.id=c.document_id
        WHERE d.id=? AND d.dataset_id=? ORDER BY c.ordinal`,
        )
        .all(id, datasetId);
    },
    insert(doc, chunks) {
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare(
          `INSERT INTO workspace_documents
          (id,dataset_id,filename,file_path,file_hash,page_count,chunk_count,status,embedding_model,dimensions,created_at)
          VALUES (?,?,?,?,?,?,?,'pending',?,?,?)`,
        ).run(
          doc.id,
          doc.dataset_id,
          doc.filename,
          doc.file_path,
          doc.file_hash,
          doc.page_count,
          chunks.length,
          config.embeddingModel,
          config.embeddingDimensions,
          doc.created_at,
        );
        const insert = db.prepare(
          "INSERT INTO workspace_document_chunks(document_id,page,ordinal,text) VALUES(?,?,?,?)",
        );
        chunks.forEach((chunk, i) =>
          insert.run(doc.id, chunk.page, i, chunk.text),
        );
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    fail(id, datasetId, status, error) {
      db.prepare(
        "UPDATE workspace_documents SET status=?,error=? WHERE id=? AND dataset_id=?",
      ).run(status, error, id, datasetId);
    },
    ready(id, datasetId, chunks, embeddings) {
      if (chunks.length !== embeddings.length)
        throw new Error("Incomplete embeddings.");
      const vectors = embeddings.map((v) =>
        encode(normalizeVector(v, config.embeddingDimensions)),
      );
      db.exec("BEGIN IMMEDIATE");
      try {
        const update =
          db.prepare(`UPDATE workspace_document_chunks SET embedding=?
          WHERE id=? AND document_id=? AND EXISTS
          (SELECT 1 FROM workspace_documents WHERE id=? AND dataset_id=?)`);
        chunks.forEach((chunk, i) =>
          update.run(vectors[i], chunk.id, id, id, datasetId),
        );
        db.prepare(
          `UPDATE workspace_documents SET status='ready',error='',embedding_model=?,dimensions=?
          WHERE id=? AND dataset_id=?`,
        ).run(config.embeddingModel, config.embeddingDimensions, id, datasetId);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    search(datasetId, vector, limit = 5) {
      vector = normalizeVector(vector, config.embeddingDimensions);
      const sql = `FROM workspace_document_chunks c JOIN workspace_documents d ON d.id=c.document_id
        WHERE d.dataset_id=? AND d.status='ready' AND d.embedding_model=? AND d.dimensions=? AND c.embedding IS NOT NULL`;
      const args = [
        datasetId,
        config.embeddingModel,
        config.embeddingDimensions,
      ];
      const fields =
        "c.id AS chunk_id,c.document_id,c.page,c.text,d.filename AS name";
      const top = Math.min(5, Math.max(1, limit));
      if (engine === "sqlite-vec") {
        try {
          return db
            .prepare(
              `SELECT ${fields},1-vec_distance_cosine(c.embedding,?) AS similarity ${sql}
            ORDER BY similarity DESC,c.id LIMIT ?`,
            )
            .all(encode(vector), ...args, top);
        } catch {
          engine = "javascript";
        }
      }
      return db
        .prepare(`SELECT ${fields},c.embedding ${sql}`)
        .all(...args)
        .map(({ embedding, ...chunk }) => ({
          ...chunk,
          similarity: cosineSimilarity(vector, decode(embedding)),
        }))
        .sort((a, b) => b.similarity - a.similarity || a.chunk_id - b.chunk_id)
        .slice(0, top);
    },
  };
}
