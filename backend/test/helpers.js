import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.js";
export async function fixture(run, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govinsight-api-"));
  const app = createApp({
    ...options,
    config: {
      dataDir: dir,
      dbPath: path.join(dir, "test.db"),
      apiKey: "",
      ...options.config,
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/workspace`;
  const post = async (route, body) => {
    const response = await fetch(base + route, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, data: await response.json() };
  };
  const upload = async (csv, name = "private.csv", documents = []) => {
    const form = new FormData();
    form.set("file", new Blob([csv], { type: "text/csv" }), name);
    documents.forEach((doc) =>
      form.append(
        "documents",
        new Blob([doc.buffer], { type: "application/pdf" }),
        doc.name,
      ),
    );
    const response = await fetch(base + "/uploads", {
      method: "POST",
      body: form,
    });
    return { status: response.status, data: await response.json() };
  };
  try {
    return await run({ app, base, post, upload, dir });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    app.locals.store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
