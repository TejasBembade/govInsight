import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fixture } from "./helpers.js";
import { makePdf } from "./pdf-fixture.js";
import { chunkPages, extractPdf } from "../src/pdf.js";
import {
  cosineSimilarity,
  normalizeVector,
  createDocumentStore,
} from "../src/document-store.js";
import { createConfig } from "../src/config.js";
import { openStore } from "../src/storage.js";
import { createEmbedder, ProviderUnavailable } from "../src/provider.js";

const csv =
  "State,FY,Budget Allocated (INR),Expenditure (INR)\nOdisha,2024-25,1000,200\nKerala,2024-25,500,450\n";
const eligibility =
  "Eligibility is restricted to landless rural households. Applicants must reside in the scheme area.";
const application =
  "Applications must be submitted to the village office with proof of residence and identification.";
export const fakeEmbed = async (texts) =>
  texts.map((text) =>
    /eligib|landless|income/i.test(text)
      ? [1, 0, 0]
      : /appli|residence|identification/i.test(text)
        ? [0, 1, 0]
        : [0, 0, 1],
  );
const fakeGenerate = async (system, context) => {
  const body = JSON.parse(context);
  if (body.passages) {
    const source = body.passages[0];
    return {
      statements: [
        {
          text: source.text,
          citations: [{ id: source.id, quote: source.text.slice(0, 150) }],
        },
      ],
    };
  }
  return { mode: "documents" };
};
const options = {
  config: { apiKey: "test-placeholder", embeddingDimensions: 3 },
  embed: fakeEmbed,
  generate: fakeGenerate,
};
const pdf = (name = "scheme.pdf", pages = [eligibility, application]) => ({
  name,
  buffer: makePdf(pages),
});
const selection = (file) => ({
  dataset_id: file.id,
  tracking_token: file.tracking_token,
});
async function attach(base, file, docs, token = file.tracking_token) {
  const form = new FormData();
  form.set("dataset_id", file.id);
  if (token) form.set("tracking_token", token);
  docs.forEach((doc) =>
    form.append(
      "documents",
      new Blob([doc.buffer], { type: "application/pdf" }),
      doc.name,
    ),
  );
  const response = await fetch(base + "/documents", {
    method: "POST",
    body: form,
  });
  return { status: response.status, data: await response.json() };
}
const ask = (post, file, question, history = []) =>
  post("/assistant", { ...selection(file), question, history });

test("real PDF extraction preserves original page numbers including a blank page", async () => {
  const result = await extractPdf(
    makePdf(["", eligibility, application]),
    createConfig(),
  );
  assert.equal(result.page_count, 3);
  assert.deepEqual(
    result.pages.map((page) => page.page),
    [2, 3],
  );
  assert.match(result.pages[0].text, /landless rural households/);
});
test("page-aware chunks overlap without crossing pages or dropping the tail", () => {
  const chunks = chunkPages([
    { page: 2, text: "alpha beta gamma ".repeat(220) },
    { page: 7, text: application },
  ]);
  assert.ok(chunks.length > 2);
  assert.ok(chunks.every((chunk) => chunk.text.length <= 1200));
  assert.equal(chunks.at(-1).page, 7);
  assert.equal(chunks.at(-1).text, application);
  assert.throws(() => chunkPages([], { size: 100, overlap: 100 }));
});
test("invalid, scanned and page-limited PDFs fail clearly", async () => {
  await assert.rejects(
    async () => extractPdf(Buffer.from("fake"), createConfig()),
    /not a valid PDF/,
  );
  await assert.rejects(
    extractPdf(makePdf([""]), createConfig()),
    /No extractable text/,
  );
  await assert.rejects(
    extractPdf(
      makePdf([eligibility, application]),
      createConfig({ maxPdfPages: 1 }),
    ),
    /page limit/,
  );
  await assert.rejects(
    extractPdf(Buffer.from("%PDF-corrupt"), createConfig()),
    /valid, unencrypted PDF/,
  );
});
test("CSV with multiple PDFs indexes immediately without changing CSV review or recommendations", () =>
  fixture(async ({ upload, post, app, dir }) => {
    const before = (await upload(csv, "baseline.csv")).data;
    const file = await upload(csv, "with-docs.csv", [
      pdf(),
      pdf("applications.pdf", [application]),
    ]);
    assert.equal(file.status, 201);
    assert.equal(file.data.documents.length, 2);
    assert.ok(file.data.documents.every((doc) => doc.status === "ready"));
    assert.deepEqual(file.data.review.financial, before.review.financial);
    assert.deepEqual(file.data.review.suggestions, before.review.suggestions);
    const review = await post("/review", selection(file.data));
    assert.equal(review.data.documents.length, 2);
    assert.ok(!JSON.stringify(review.data.documents).includes("file_path"));
    assert.equal(fs.readdirSync(path.join(dir, "documents")).length, 2);
    assert.equal(
      app.locals.store.documents.chunks(file.data.documents[0].id, file.data.id)
        .length,
      2,
    );
  }, options));
test("PDF-only question retrieves its selected PDF with a valid original-page citation", () =>
  fixture(async ({ upload, post }) => {
    const file = (
      await upload(csv, "data.csv", [pdf("rules.pdf", ["", eligibility])])
    ).data;
    const answer = await ask(post, file, "What are the eligibility criteria?");
    assert.equal(answer.status, 200);
    assert.equal(answer.data.answer_mode, "documents");
    assert.equal(answer.data.llm_used, true);
    assert.equal(answer.data.result, null);
    assert.match(answer.data.answer, /rules\.pdf, p\. 2/);
    assert.equal(answer.data.sources[0].page, 2);
    assert.equal(answer.data.evidence[0].page, 2);
  }, options));
test("numerical questions use unchanged calculations and never call PDF retrieval", () =>
  fixture(
    async ({ upload, post }) => {
      const file = (await upload(csv, "data.csv", [pdf()])).data;
      const answer = await ask(post, file, "What is the total expenditure?");
      assert.equal(answer.data.answer_mode, "csv");
      assert.equal(answer.data.result.rows[0].value, 650);
      assert.equal(answer.data.sources.length, 1);
    },
    {
      ...options,
      embed: async (texts, task) => {
        assert.equal(task, "RETRIEVAL_DOCUMENT");
        return fakeEmbed(texts);
      },
    },
  ));
test("combined questions preserve CSV totals and add cited scheme evidence", () =>
  fixture(async ({ upload, post }) => {
    const file = (await upload(csv, "data.csv", [pdf()])).data;
    const answer = await ask(
      post,
      file,
      "What is total expenditure and explain the scheme eligibility criteria?",
    );
    assert.equal(answer.data.answer_mode, "combined");
    assert.equal(answer.data.result.rows[0].value, 650);
    assert.match(answer.data.answer, /650/);
    assert.match(answer.data.answer, /landless/);
    assert.deepEqual(
      new Set(answer.data.sources.map((source) => source.name)),
      new Set(["data.csv", "scheme.pdf"]),
    );
  }, options));
test("routing distinguishes policy amounts, numerical scheme questions and follow-ups", () =>
  fixture(async ({ upload, post }) => {
    const file = (await upload(csv, "data.csv", [pdf()])).data;
    assert.equal(
      (await ask(post, file, "What is the maximum income for eligibility?"))
        .data.answer_mode,
      "documents",
    );
    assert.equal(
      (await ask(post, file, "What is total expenditure under this scheme?"))
        .data.answer_mode,
      "csv",
    );
    const follow = await ask(post, file, "And how can I apply?", [
      { role: "user", content: "Who is eligible?" },
    ]);
    assert.equal(follow.data.answer_mode, "documents");
  }, options));
test("all document endpoints enforce private tokens before extraction or provider access", () =>
  fixture(
    async ({ upload, post, base }) => {
      const one = (await upload(csv, "one.csv")).data;
      const two = (await upload(csv, "two.csv")).data;
      assert.equal((await attach(base, one, [pdf()], "")).status, 403);
      assert.equal(
        (await attach(base, one, [pdf()], two.tracking_token)).status,
        403,
      );
      assert.equal(
        (await post("/documents/list", { dataset_id: one.id })).status,
        403,
      );
      assert.equal(
        (
          await post("/documents/index", {
            dataset_id: one.id,
            document_id: "a".repeat(32),
          })
        ).status,
        403,
      );
      const response = await post("/assistant", {
        dataset_id: one.id,
        question: "Who is eligible?",
      });
      assert.equal(response.status, 403);
    },
    {
      ...options,
      embed: async () => {
        throw new Error("must not be called");
      },
    },
  ));
test("PDF list, reindex and retrieved content cannot cross dataset boundaries", () =>
  fixture(async ({ upload, post }) => {
    const one = (await upload(csv, "one.csv", [pdf("one.pdf")])).data;
    const two = (
      await upload(csv, "two.csv", [
        pdf("secret.pdf", [
          "Eligibility is restricted to SECRET-OTHER-DATASET households.",
        ]),
      ])
    ).data;
    const list = await post("/documents/list", selection(one));
    assert.deepEqual(
      list.data.documents.map((doc) => doc.name),
      ["one.pdf"],
    );
    assert.equal(
      (
        await post("/documents/index", {
          ...selection(one),
          document_id: two.documents[0].id,
        })
      ).status,
      404,
    );
    const answer = await ask(post, one, "Who is eligible?");
    assert.ok(!JSON.stringify(answer.data).includes("SECRET-OTHER-DATASET"));
    assert.ok(!JSON.stringify(answer.data).includes("secret.pdf"));
    assert.ok(
      answer.data.sources.every((source) => source.dataset_id === one.id),
    );
  }, options));
test("top five cosine matches are dataset-filtered and ordered on both search engines", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govinsight-vectors-"));
  const base = createConfig({
    dataDir: dir,
    dbPath: path.join(dir, "vectors.db"),
    embeddingDimensions: 3,
  });
  try {
    let store = openStore(base);
    const chunks = Array.from({ length: 7 }, (_, i) => ({
      page: i + 1,
      text: `Eligibility record ${i}`,
    }));
    for (const [id, dataset] of [
      ["one", "selected"],
      ["two", "other"],
    ]) {
      store.documents.insert(
        {
          id,
          dataset_id: dataset,
          filename: `${id}.pdf`,
          file_path: "/unused",
          file_hash: id,
          page_count: 7,
          created_at: "now",
        },
        chunks,
      );
      store.documents.ready(
        id,
        dataset,
        store.documents.chunks(id, dataset),
        chunks.map((_, i) => [1, i / 10, 0]),
      );
    }
    const native = store.documents.search("selected", [1, 0, 0]);
    assert.ok(["sqlite-vec", "javascript"].includes(store.documents.engine));
    assert.deepEqual(
      native.map((hit) => hit.page),
      [1, 2, 3, 4, 5],
    );
    assert.ok(native.every((hit) => hit.name === "one.pdf"));
    store.close();
    store = openStore({ ...base, vectorSearch: "javascript" });
    assert.equal(store.documents.engine, "javascript");
    const fallback = store.documents.search("selected", [1, 0, 0]);
    assert.deepEqual(
      fallback.map((hit) => hit.page),
      native.map((hit) => hit.page),
    );
    assert.ok(
      fallback.every(
        (hit, i) => Math.abs(hit.similarity - native[i].similarity) < 1e-6,
      ),
    );
    assert.equal(store.documents.search("missing", [1, 0, 0]).length, 0);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test("vectors are finite and nonzero; cosine handles unnormalized inputs", () => {
  assert.equal(cosineSimilarity([2, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 3]), 0);
  for (const value of [[0, 0], [NaN, 1], [Infinity, 1], [1]])
    assert.throws(() => normalizeVector(value, 2));
});
test("blocked native extension loading automatically retains working JavaScript retrieval", () => {
  const db = new DatabaseSync(":memory:");
  try {
    const documents = createDocumentStore(
      db,
      createConfig({ embeddingDimensions: 3, vectorSearch: "auto" }),
    );
    assert.equal(documents.engine, "javascript");
    documents.insert(
      {
        id: "one",
        dataset_id: "selected",
        filename: "rules.pdf",
        file_path: "/unused",
        file_hash: "one",
        page_count: 1,
        created_at: "now",
      },
      [{ page: 1, text: eligibility }],
    );
    documents.ready("one", "selected", documents.chunks("one", "selected"), [
      [1, 0, 0],
    ]);
    assert.equal(documents.search("selected", [1, 0, 0])[0].name, "rules.pdf");
  } finally {
    db.close();
  }
});
test("Gemini embedder batches, uses task types, protects its key and validates vectors", async () => {
  const calls = [];
  const config = createConfig({
    apiKey: "unit-test-placeholder",
    embeddingDimensions: 3,
  });
  const embed = createEmbedder(config, async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, ...options, body });
    return {
      ok: true,
      json: async () => ({
        embeddings: body.requests.map(() => ({ values: [2, 0, 0] })),
      }),
    };
  });
  assert.equal((await embed(Array(35).fill("eligibility"))).length, 35);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.requests.length, 32);
  assert.equal(calls[0].headers["x-goog-api-key"], config.apiKey);
  assert.ok(!JSON.stringify(calls[0].body).includes(config.apiKey));
  assert.equal(calls[0].body.requests[0].taskType, "RETRIEVAL_DOCUMENT");
  await embed(["query"], "RETRIEVAL_QUERY");
  assert.equal(calls.at(-1).body.requests[0].taskType, "RETRIEVAL_QUERY");
  const invalid = createEmbedder(config, async () => ({
    ok: true,
    json: async () => ({ embeddings: [{ values: [0, 0, 0] }] }),
  }));
  await assert.rejects(invalid(["x"]), ProviderUnavailable);
});
test("missing Gemini key saves PDF text for retry and keeps CSV calculations available", () =>
  fixture(async ({ upload, post }) => {
    const file = (await upload(csv, "data.csv", [pdf()])).data;
    assert.equal(file.documents[0].status, "pending");
    const answer = await ask(
      post,
      file,
      "What is total expenditure and explain scheme eligibility?",
    );
    assert.equal(answer.data.result.rows[0].value, 650);
    assert.match(answer.data.answer, /not indexed/);
    assert.ok(!answer.data.answer.includes("landless"));
  }));
test("provider failure persists retryable PDF and a later reindex succeeds", () => {
  let fail = true;
  return fixture(
    async ({ upload, post }) => {
      const file = (await upload(csv, "data.csv", [pdf()])).data;
      assert.equal(file.documents[0].status, "failed");
      fail = false;
      const index = await post("/documents/index", {
        ...selection(file),
        document_id: file.documents[0].id,
      });
      assert.equal(index.data.document.status, "ready");
      assert.equal(
        (await ask(post, file, "Who is eligible?")).data.llm_used,
        true,
      );
    },
    {
      ...options,
      embed: async (...args) => {
        if (fail) throw new Error("upstream secret");
        return fakeEmbed(...args);
      },
    },
  );
});
test("no PDFs and failed query embeddings gracefully retain combined CSV answers", () =>
  fixture(async ({ upload, post }) => {
    const file = (await upload(csv)).data;
    const missing = await ask(
      post,
      file,
      "What is total expenditure and explain scheme eligibility?",
    );
    assert.equal(missing.data.result.rows[0].value, 650);
    assert.match(missing.data.answer, /No supporting PDFs/);
    const plain = await ask(post, file, "What are the eligibility criteria?");
    assert.equal(plain.data.sources.length, 0);
  }, options));
test("bad generation, invented citations and invented numbers fall back to actual PDF excerpts", async () => {
  for (const response of [
    {
      statements: [
        { text: "Wrong", citations: [{ id: "D99", quote: eligibility }] },
      ],
    },
    {
      statements: [
        {
          text: "Wrong",
          citations: [{ id: "D1", quote: "This quote is not in any PDF" }],
        },
      ],
    },
    {
      statements: [
        {
          text: "All 99999 applicants qualify.",
          citations: [{ id: "D1", quote: eligibility }],
        },
      ],
    },
  ])
    await fixture(
      async ({ upload, post }) => {
        const file = (await upload(csv, "data.csv", [pdf()])).data;
        const answer = await ask(post, file, "Who is eligible?");
        assert.equal(answer.data.llm_used, false);
        assert.match(answer.data.answer, /closest PDF passages/);
        assert.match(answer.data.answer, /landless/);
        assert.ok(!answer.data.answer.includes("99999"));
        assert.ok(!answer.data.answer.includes("D99"));
      },
      { ...options, generate: async () => response },
    );
});
test("unsupported PDF questions abstain rather than answer from outside knowledge", () =>
  fixture(
    async ({ upload, post }) => {
      const file = (await upload(csv, "data.csv", [pdf()])).data;
      const answer = await ask(
        post,
        file,
        "What are the eligibility criteria?",
      );
      assert.match(answer.data.answer, /do not establish an answer/);
      assert.equal(answer.data.sources.length, 0);
      assert.ok(answer.data.evidence.length);
    },
    { ...options, generate: async () => ({ statements: [] }) },
  ));
test("bad and duplicate PDFs do not discard the CSV or create duplicate documents", () =>
  fixture(async ({ upload, post, base }) => {
    const good = pdf();
    const file = (
      await upload(csv, "data.csv", [
        good,
        { name: "broken.pdf", buffer: Buffer.from("not pdf") },
      ])
    ).data;
    assert.equal(file.documents.length, 1);
    assert.equal(file.document_errors.length, 1);
    const again = await attach(base, file, [good]);
    assert.equal(again.data.documents.length, 1);
    assert.equal(again.data.errors.length, 0);
    assert.equal(
      (await ask(post, file, "What is total expenditure?")).data.result.rows[0]
        .value,
      650,
    );
  }, options));
test("attachment limits and file formats are enforced, including shared examples", () =>
  fixture(async ({ upload, base, post }) => {
    const file = (await upload(csv)).data;
    const invalid = await attach(base, file, [
      { name: "bad.xlsx", buffer: Buffer.from("fake") },
    ]);
    assert.match(invalid.data.errors[0].detail, /must be PDF/);
    assert.equal(
      (
        await attach(
          base,
          file,
          Array.from({ length: 6 }, (_, i) => pdf(`${i}.pdf`)),
        )
      ).status,
      422,
    );
    assert.equal(
      (await attach(base, { id: "sample:pmay" }, [pdf()], "")).status,
      422,
    );
    assert.equal(
      (await post("/documents/list", { dataset_id: "sample:pmay" })).data
        .documents.length,
      0,
    );
  }, options));

test("a query-embedding outage keeps combined CSV evidence and never leaks provider details", () =>
  fixture(
    async ({ upload, post }) => {
      const file = (await upload(csv, "data.csv", [pdf()])).data;
      const answer = await ask(
        post,
        file,
        "What is total expenditure and explain scheme eligibility?",
      );
      assert.equal(answer.data.result.rows[0].value, 650);
      assert.match(answer.data.answer, /PDF search is temporarily unavailable/);
      assert.equal(answer.data.evidence.length, 0);
      assert.equal(answer.data.sources.length, 1);
      assert.ok(
        !JSON.stringify(answer.data).includes("sensitive upstream detail"),
      );
    },
    {
      ...options,
      embed: async (texts, task) => {
        if (task === "RETRIEVAL_QUERY")
          throw new Error("sensitive upstream detail");
        return fakeEmbed(texts);
      },
    },
  ));

test("irrelevant matches do not reach the answer generator", () =>
  fixture(
    async ({ upload, post }) => {
      const file = (await upload(csv, "data.csv", [pdf()])).data;
      const answer = await ask(
        post,
        file,
        "What are the eligibility criteria?",
      );
      assert.match(answer.data.answer, /No sufficiently relevant passages/);
      assert.equal(answer.data.evidence.length, 0);
      assert.equal(answer.data.sources.length, 0);
    },
    {
      ...options,
      embed: async (texts, task) =>
        task === "RETRIEVAL_QUERY" ? [[0, 0, 1]] : fakeEmbed(texts),
      generate: async () => {
        throw new Error("Irrelevant passages must not be sent");
      },
    },
  ));

test("changing embedding models requires explicit reindex before vectors are compared", () =>
  fixture(async ({ upload, post, app }) => {
    const file = (await upload(csv, "data.csv", [pdf()])).data;
    app.locals.config.embeddingModel = "another-embedding-model";
    const list = await post("/documents/list", selection(file));
    assert.equal(list.data.documents[0].needs_reindex, true);
    const before = await ask(post, file, "Who is eligible?");
    assert.match(before.data.answer, /not indexed/);
    const indexed = await post("/documents/index", {
      ...selection(file),
      document_id: file.documents[0].id,
    });
    assert.equal(indexed.data.document.needs_reindex, false);
    assert.equal(
      (await ask(post, file, "Who is eligible?")).data.llm_used,
      true,
    );
  }, options));

test("per-file size and per-dataset attachment limits leave the CSV and prior PDFs intact", () =>
  fixture(
    async ({ upload, base, post }) => {
      const file = (
        await upload(csv, "data.csv", [
          pdf("one.pdf", [eligibility]),
          pdf("two.pdf", [application]),
        ])
      ).data;
      const extra = await attach(base, file, [
        pdf("three.pdf", ["Other synthetic guidance."]),
      ]);
      assert.equal(extra.data.documents.length, 2);
      assert.match(extra.data.errors[0].detail, /up to 2 supporting PDFs/);
      assert.equal(
        (await ask(post, file, "What is total expenditure?")).data.result
          .rows[0].value,
        650,
      );
    },
    { ...options, config: { ...options.config, maxDocuments: 2 } },
  ));

test("oversized and excessive-text PDFs report errors without losing the new CSV token", () =>
  fixture(
    async ({ upload }) => {
      const file = await upload(csv, "data.csv", [
        pdf("large.pdf"),
        { name: "oversized.pdf", buffer: Buffer.alloc(5000) },
      ]);
      assert.equal(file.status, 201);
      assert.ok(file.data.tracking_token);
      assert.equal(file.data.documents.length, 0);
      assert.match(file.data.document_errors[0].detail, /character text limit/);
      assert.match(file.data.document_errors[1].detail, /size limit/);
    },
    {
      ...options,
      config: { ...options.config, maxPdfBytes: 4000, maxPdfCharacters: 10 },
    },
  ));
