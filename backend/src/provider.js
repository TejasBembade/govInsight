export class ProviderUnavailable extends Error {}
import { normalizeVector } from "./document-store.js";

export function createEmbedder(config, fetcher = fetch) {
  return async function embed(texts, taskType = "RETRIEVAL_DOCUMENT") {
    if (!config.apiKey || !/^[a-zA-Z0-9._-]+$/.test(config.embeddingModel))
      throw new ProviderUnavailable(
        "Configure Gemini to index and search supporting PDFs.",
      );
    if (!["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"].includes(taskType))
      throw new ProviderUnavailable("Invalid embedding task.");
    const vectors = [];
    try {
      // Synchronous batches keep uploads bounded and avoid a burst of requests.
      for (let start = 0; start < texts.length; start += 32) {
        const batch = texts.slice(start, start + 32);
        const response = await fetcher(
          `https://generativelanguage.googleapis.com/v1beta/models/${config.embeddingModel}:batchEmbedContents`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": config.apiKey,
            },
            body: JSON.stringify({
              requests: batch.map((text) => ({
                model: `models/${config.embeddingModel}`,
                content: { parts: [{ text }] },
                taskType,
                outputDimensionality: config.embeddingDimensions,
              })),
            }),
            signal: AbortSignal.timeout(25000),
          },
        );
        if (!response.ok) throw new Error("Embedding request failed");
        const payload = await response.json();
        if (payload.embeddings?.length !== batch.length)
          throw new Error("Incomplete embeddings");
        vectors.push(
          ...payload.embeddings.map((item) =>
            normalizeVector(item.values, config.embeddingDimensions),
          ),
        );
      }
      return vectors;
    } catch {
      throw new ProviderUnavailable(
        "PDF embedding service is unavailable, timed out, or returned invalid vectors. Retry indexing shortly.",
      );
    }
  };
}

export function createGenerator(config, fetcher = fetch) {
  return async function generate(system, context, schema) {
    if (!config.apiKey)
      throw new ProviderUnavailable("Gemini is not configured.");
    if (!/^[a-zA-Z0-9._-]+$/.test(config.model))
      throw new ProviderUnavailable("Invalid Gemini model configuration.");
    const generationConfig = { maxOutputTokens: 4096 };
    if (schema)
      Object.assign(generationConfig, {
        responseMimeType: "application/json",
        responseSchema: schema,
      });
    try {
      const response = await fetcher(
        `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": config.apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [
              { role: "user", parts: [{ text: context.slice(0, 24000) }] },
            ],
            generationConfig,
          }),
          signal: AbortSignal.timeout(25000),
        },
      );
      if (!response.ok) throw new Error("Provider request failed");
      const payload = await response.json();
      const text = (payload.candidates?.[0]?.content?.parts || [])
        .filter((p) => !p.thought)
        .map((p) => p.text || "")
        .join("")
        .trim();
      if (!text) throw new Error("Empty response");
      return schema ? JSON.parse(text) : text;
    } catch {
      throw new ProviderUnavailable(
        "The AI provider is unavailable, timed out, or returned an invalid response.",
      );
    }
  };
}
