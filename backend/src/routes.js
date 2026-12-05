import express from "express";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { createWorkspace, workspaceOverview } from "./workspace.js";
import { createGenerator, createEmbedder } from "./provider.js";
import { createDocuments } from "./documents.js";
import { answerWorkspace } from "./rag.js";

export const selectionSchema = z.object({
  dataset_id: z.string().min(1).max(100),
  tracking_token: z.string().max(150).optional(),
});
const questionSchema = selectionSchema.extend({
  question: z.string().trim().min(2).max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      }),
    )
    .max(12)
    .default([]),
});
export function validate(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new ApiError(
      422,
      result.error.issues
        .map((i) => `${i.path.join(".") || "request"}: ${i.message}`)
        .join("; "),
    );
  return result.data;
}
export function createLimiter() {
  const events = new Map();
  return (action, limit, windowMs) => (req, res, next) => {
    const key = req.ip + ":" + action,
      now = Date.now();
    if (!events.has(key) && events.size >= 10000) {
      for (const [k, v] of events) if (v.expires <= now) events.delete(k);
      if (events.size >= 10000)
        return next(
          new ApiError(429, "Request capacity reached. Try again shortly."),
        );
    }
    const entry = events.get(key),
      times = (entry?.times || []).filter((t) => t > now - windowMs);
    if (times.length >= limit) {
      res.set("Retry-After", String(Math.ceil(windowMs / 1000)));
      return next(
        new ApiError(429, "Too many requests. Please try again shortly."),
      );
    }
    events.set(key, { times: [...times, now], expires: now + windowMs });
    next();
  };
}
async function multipart(req, allowed) {
  if (!req.is("multipart/form-data"))
    throw new ApiError(422, "Submit files as multipart form data.");
  let form;
  try {
    form = await new Response(req.body, {
      headers: { "Content-Type": req.headers["content-type"] },
    }).formData();
  } catch {
    throw new ApiError(422, "Malformed multipart file upload.");
  }
  if (![...form.keys()].every((key) => allowed.includes(key)))
    throw new ApiError(422, "Unexpected upload field.");
  return form;
}
function pdfFiles(form, config) {
  const files = form.getAll("documents");
  if (
    files.length > config.maxDocuments ||
    files.some((file) => typeof file?.arrayBuffer !== "function")
  )
    throw new ApiError(
      422,
      `Choose at most ${config.maxDocuments} supporting PDF files.`,
    );
  return files;
}
export function createWorkspaceRouter(config, store, options = {}) {
  const router = express.Router(),
    workspace = createWorkspace(config, store),
    limit = createLimiter(),
    generate = options.generate || createGenerator(config),
    embed = options.embed || createEmbedder(config),
    documents = createDocuments(
      config,
      store,
      workspace,
      embed,
      options.extractPdf,
    ),
    uploadLimit =
      config.maxUploadBytes + config.maxPdfBytes * config.maxDocuments + 65536;
  router.get("/catalog", (req, res) => res.json(workspace.catalog()));
  router.post(
    "/uploads",
    limit("upload", 30, 3600000),
    express.raw({ type: () => true, limit: uploadLimit }),
    async (req, res) => {
      const form = await multipart(req, ["file", "documents"]);
      const files = form.getAll("file");
      if (files.length !== 1 || typeof files[0]?.arrayBuffer !== "function")
        throw new ApiError(422, "Upload exactly one CSV file.");
      const file = files[0];
      if (file.size > config.maxUploadBytes)
        throw new ApiError(413, "CSV exceeds the upload size limit.");
      const pdfs = pdfFiles(form, config);
      const result = workspace.upload(
        Buffer.from(await file.arrayBuffer()),
        file.name,
      );
      const attached = pdfs.length
        ? await documents.upload(result.id, result.tracking_token, pdfs)
        : { documents: [], errors: [] };
      res
        .status(201)
        .json({
          ...result,
          review: { ...result.review, documents: attached.documents },
          documents: attached.documents,
          document_errors: attached.errors,
        });
    },
  );
  router.post(
    "/documents",
    limit("documents", 30, 3600000),
    express.raw({ type: () => true, limit: uploadLimit }),
    async (req, res) => {
      const form = await multipart(req, [
        "dataset_id",
        "tracking_token",
        "documents",
      ]);
      if (
        form.getAll("dataset_id").length !== 1 ||
        form.getAll("tracking_token").length > 1
      )
        throw new ApiError(422, "Provide one dataset selection.");
      const q = validate(selectionSchema, {
        dataset_id: form.get("dataset_id"),
        tracking_token: form.get("tracking_token") ?? undefined,
      });
      res
        .status(201)
        .json(
          await documents.upload(
            q.dataset_id,
            q.tracking_token,
            pdfFiles(form, config),
          ),
        );
    },
  );
  router.post("/documents/list", (req, res) => {
    const q = validate(selectionSchema, req.body);
    res.json({ documents: documents.list(q.dataset_id, q.tracking_token) });
  });
  router.post(
    "/documents/index",
    limit("index", 30, 3600000),
    async (req, res) => {
      const q = validate(
        selectionSchema.extend({
          document_id: z.string().regex(/^[a-f0-9]{32}$/),
        }),
        req.body,
      );
      res.json({
        document: await documents.index(
          q.dataset_id,
          q.tracking_token,
          q.document_id,
        ),
      });
    },
  );
  router.post("/review", (req, res) => {
    const q = validate(selectionSchema, req.body);
    res.json({
      ...workspace.review(q.dataset_id, q.tracking_token),
      documents: documents.list(q.dataset_id, q.tracking_token),
    });
  });
  router.post("/overview", (req, res) => {
    const q = validate(selectionSchema, req.body);
    res.json(workspaceOverview(workspace, q.dataset_id, q.tracking_token));
  });
  router.post("/suggestions", (req, res) => {
    const q = validate(selectionSchema, req.body);
    const r = workspace.review(q.dataset_id, q.tracking_token);
    res.json({ dataset: r.dataset, suggestions: r.suggestions });
  });
  router.post("/assistant", limit("assistant", 20, 60000), async (req, res) => {
    const q = validate(questionSchema, req.body);
    res.json(
      await answerWorkspace(workspace, store, config, generate, embed, q),
    );
  });
  return router;
}
