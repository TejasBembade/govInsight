import express from "express";
import cors from "cors";
import { createConfig } from "./config.js";
import { openStore } from "./storage.js";
import { createWorkspaceRouter } from "./routes.js";

export function createApp(options = {}) {
  const config = createConfig(options.config);
  const store = options.store || openStore(config);
  const app = express();
  app.disable("x-powered-by");
  app.use(
    cors({
      origin: config.corsOrigins,
      methods: ["GET", "POST"],
      allowedHeaders: ["Content-Type"],
    }),
  );
  app.use(express.json({ limit: "64kb" }));
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "no-store",
    });
    next();
  });
  app.get("/api/health", (req, res) =>
    res.json({
      status: "ok",
      llm_configured: Boolean(config.apiKey),
      runtime: "Node.js / Express",
      storage: "SQLite",
      rag: {
        vector_engine: store.documents.engine,
        vector_version: store.documents.version,
        embedding_model: config.embeddingModel,
      },
    }),
  );
  app.use("/api/workspace", createWorkspaceRouter(config, store, options));
  app.use((req, res) =>
    res.status(404).json({ detail: "Endpoint not found." }),
  );
  app.use((err, req, res, next) => {
    const status = err.status || 500;
    if (status === 500) console.error("Request failed:", err.name);
    res.status(status).json({
      detail:
        status === 500 ? "An unexpected server error occurred." : err.message,
    });
  });
  app.locals.config = config;
  app.locals.store = store;
  return app;
}
