import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDocumentStore } from "./document-store.js";

export function openStore(config) {
  if (config.dbPath !== ":memory:")
    fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
  fs.mkdirSync(path.join(config.dataDir, "uploads"), { recursive: true });
  const db = new DatabaseSync(config.dbPath, { allowExtension: true });
  db.exec(
    "PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;",
  );
  db.exec(`CREATE TABLE IF NOT EXISTS workspace_uploads (
    id TEXT PRIMARY KEY, tracking_token TEXT NOT NULL, filename TEXT NOT NULL,
    file_path TEXT NOT NULL, file_hash TEXT NOT NULL, metadata_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`);
  const hasLegacy = Boolean(
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='dataset_submissions'",
      )
      .get(),
  );
  const documents = createDocumentStore(db, config);
  return {
    db,
    documents,
    save(item) {
      db.prepare(
        "INSERT INTO workspace_uploads (id,tracking_token,filename,file_path,file_hash,metadata_json,created_at) VALUES (?,?,?,?,?,?,?)",
      ).run(
        item.id,
        item.tracking_token,
        item.filename,
        item.file_path,
        item.file_hash,
        JSON.stringify(item.metadata),
        item.created_at,
      );
    },
    get(id) {
      const item = db
        .prepare("SELECT * FROM workspace_uploads WHERE id=?")
        .get(id);
      if (item) return { ...item, metadata: JSON.parse(item.metadata_json) };
      // Existing Python-era CSV access tokens continue to work; original tables are never rewritten.
      if (hasLegacy) {
        const previous = db
          .prepare(
            "SELECT id,tracking_token,filename,file_path,identification_json FROM dataset_submissions WHERE id=?",
          )
          .get(id);
        if (previous) {
          let identity = {};
          try {
            identity = JSON.parse(previous.identification_json || "{}");
          } catch {}
          return {
            ...previous,
            metadata: { scheme: identity.suggested_name || "Not identified" },
          };
        }
      }
      return null;
    },
    close() {
      db.close();
    },
  };
}
