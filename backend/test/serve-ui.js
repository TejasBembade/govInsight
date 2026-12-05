// Isolated browser-test server: real extraction/storage/retrieval, deterministic Gemini substitutes.
// Never touches the working database, saved uploads, or real provider credentials.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createApp } from "../src/app.js";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govinsight-rag-ui-"));
const app = createApp({
  config: {
    dataDir: dir,
    dbPath: path.join(dir, "test.db"),
    apiKey: "browser-test-placeholder",
    embeddingDimensions: 3,
  },
  embed: async (texts) =>
    texts.map((text) =>
      /eligib|landless/i.test(text) ? [1, 0, 0] : [0, 1, 0],
    ),
  generate: async (system, context, schema) => {
    const body = JSON.parse(context);
    if (body.passages) {
      const passage = body.passages[0];
      return {
        statements: [
          {
            text: passage.text,
            citations: [{ id: passage.id, quote: passage.text.slice(0, 150) }],
          },
        ],
      };
    }
    if (body.facts) return body.facts.calculated_answer;
    if (schema?.properties?.mode) return { mode: "documents" };
    return {
      operation: "clarify",
      clarification: "Choose a numeric column from this CSV.",
    };
  },
});
const server = app.listen(0, "127.0.0.1");
await new Promise((resolve, reject) => {
  server.once("listening", resolve);
  server.once("error", reject);
});
const port = process.env.E2E_FRONTEND_PORT || "15173";
const frontend = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "--host",
    "127.0.0.1",
    "--port",
    port,
    "--strictPort",
  ],
  {
    cwd: path.resolve(app.locals.config.root, "frontend"),
    env: {
      ...process.env,
      BACKEND_PORT: String(server.address().port),
      FRONTEND_PORT: port,
    },
    stdio: "inherit",
  },
);
console.log(
  `Isolated UI: http://127.0.0.1:${port} | ${app.locals.store.documents.engine} | provider stubs`,
);
let closing = false;
function stop() {
  if (closing) return;
  closing = true;
  frontend.kill("SIGTERM");
  server.close(() => {
    app.locals.store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
frontend.on("exit", stop);
