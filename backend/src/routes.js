import express from "express";
import { z } from "zod";
import { ApiError } from "./errors.js";
import { createWorkspace, workspaceOverview } from "./workspace.js";
import { answerDataset } from "./assistant.js";
import { createGenerator } from "./provider.js";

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
export function createWorkspaceRouter(config, store, options = {}) {
  const router = express.Router(),
    workspace = createWorkspace(config, store),
    limit = createLimiter();
  router.get("/catalog", (req, res) => res.json(workspace.catalog()));
  router.post(
    "/uploads",
    limit("upload", 30, 3600000),
    express.raw({ type: () => true, limit: config.maxUploadBytes + 65536 }),
    async (req, res) => {
      if (!req.is("multipart/form-data"))
        throw new ApiError(422, "Submit one CSV file as multipart form data.");
      let form;
      try {
        form = await new Response(req.body, {
          headers: { "Content-Type": req.headers["content-type"] },
        }).formData();
      } catch {
        throw new ApiError(422, "Malformed multipart file upload.");
      }
      const files = form.getAll("file");
      if (
        files.length !== 1 ||
        ![...form.keys()].every((k) => k === "file") ||
        typeof files[0]?.arrayBuffer !== "function"
      )
        throw new ApiError(422, "Upload exactly one CSV file.");
      const file = files[0];
      if (file.size > config.maxUploadBytes)
        throw new ApiError(413, "CSV exceeds the upload size limit.");
      res
        .status(201)
        .json(
          workspace.upload(Buffer.from(await file.arrayBuffer()), file.name),
        );
    },
  );
  router.post("/review", (req, res) => {
    const q = validate(selectionSchema, req.body);
    res.json(workspace.review(q.dataset_id, q.tracking_token));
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
      await answerDataset(
        workspace,
        config,
        options.generate || createGenerator(config),
        q,
      ),
    );
  });
  return router;
}
