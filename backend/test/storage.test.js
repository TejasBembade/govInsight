import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createConfig } from "../src/config.js";
import { openStore } from "../src/storage.js";

test("SQLite stores metadata across restart without external infrastructure", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govinsight-node-"));
  const config = createConfig({
    dataDir: dir,
    dbPath: path.join(dir, "test.db"),
    apiKey: "",
  });
  let store = openStore(config);
  store.save({
    id: "abc",
    tracking_token: "private",
    filename: "test.csv",
    file_path: path.join(dir, "test.csv"),
    file_hash: "hash",
    metadata: { scheme: "Test" },
    created_at: new Date().toISOString(),
  });
  store.close();
  store = openStore(config);
  assert.equal(store.get("abc").metadata.scheme, "Test");
  assert.equal(store.get("missing"), null);
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("legacy SQLAlchemy metadata remains readable without modifying old records", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govinsight-legacy-"));
  const config = createConfig({
    dataDir: dir,
    dbPath: path.join(dir, "legacy.db"),
    apiKey: "",
  });
  let first = openStore(config);
  first.db.exec(
    "CREATE TABLE dataset_submissions(id TEXT PRIMARY KEY,tracking_token TEXT,filename TEXT,file_path TEXT,identification_json TEXT)",
  );
  first.db
    .prepare("INSERT INTO dataset_submissions VALUES(?,?,?,?,?)")
    .run(
      "old",
      "token",
      "old.csv",
      "/old.csv",
      JSON.stringify({ suggested_name: "MGNREGA" }),
    );
  first.close();
  const store = openStore(config);
  assert.equal(store.get("old").metadata.scheme, "MGNREGA");
  assert.equal(
    store.db.prepare("SELECT COUNT(*) AS n FROM dataset_submissions").get().n,
    1,
  );
  store.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
