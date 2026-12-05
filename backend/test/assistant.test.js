import test from "node:test";
import assert from "node:assert/strict";
import { fixture } from "./helpers.js";
import { createGenerator, ProviderUnavailable } from "../src/provider.js";
import { planSchema, semanticPlan, validatePlan } from "../src/assistant.js";
import { numericColumns, parseCsv } from "../src/csv.js";
import { createConfig } from "../src/config.js";
const finance =
  "State,FY,Budget Allocated (INR),Actual Expenditure (INR),Funds Released (INR)\nMaharashtra,2024-25,100,50,80\nHaryana,2024-25,900,810,850\nKarnataka,2024-25,200,,100\nTamil Nadu,2024-25,,40,\n";
const query = (post, file, question, history = []) =>
  post("/assistant", {
    dataset_id: file.id,
    tracking_token: file.tracking_token,
    question,
    history,
  });

for (const [question, expected] of [
  ["What is the total expenditure?", 900],
  ["How much money was spent?", 900],
  ["What is the total budget allocation?", 1200],
  ["What is the total funds released?", 1030],
  ["What is the fund utilization percentage?", 86],
]) {
  test(question, () =>
    fixture(async ({ upload, post }) => {
      const f = (await upload(finance)).data;
      const r = await query(post, f, question);
      assert.equal(r.status, 200);
      assert.equal(
        r.data.result.rows[0][
          question.includes("utilization") ? "utilization" : "value"
        ],
        expected,
      );
      assert.equal(r.data.llm_used, false);
    }),
  );
}
test("selected-file isolation, missing tokens and explicit selection", () =>
  fixture(async ({ upload, post }) => {
    const one = (
      await upload(
        "State,FY,Expenditure (INR)\nOdisha,2024-25,1234\n",
        "one.csv",
      )
    ).data;
    const two = (
      await upload(
        "State,FY,Expenditure (INR)\nOdisha,2024-25,9876543\n",
        "two.csv",
      )
    ).data;
    const a = await query(post, one, "What is the total expenditure?");
    assert.equal(a.data.result.rows[0].value, 1234);
    assert.equal(a.data.sources.length, 1);
    assert.equal(a.data.sources[0].name, "one.csv");
    assert.ok(!JSON.stringify(a.data).includes("9876543"));
    assert.equal(
      (await post("/assistant", { question: "How many rows?" })).status,
      422,
    );
    assert.equal(
      (
        await post("/assistant", {
          dataset_id: "all-examples",
          question: "How many rows?",
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await post("/assistant", {
          dataset_id: one.id,
          tracking_token: two.tracking_token,
          question: "How many rows?",
        })
      ).status,
      403,
    );
  }));
test("ranking, comparisons and unavailable regions stay scoped", () =>
  fixture(async ({ upload, post }) => {
    const f = (await upload(finance)).data;
    const rank = await query(
      post,
      f,
      "Which state has the highest expenditure?",
    );
    assert.equal(rank.data.result.rows[0].State, "Haryana");
    assert.equal(rank.data.result.rows[0].value, 810);
    const compare = await query(
      post,
      f,
      "Compare expenditure in Maharashtra and Haryana",
    );
    assert.deepEqual(
      new Set(compare.data.result.rows.map((r) => r.State)),
      new Set(["Maharashtra", "Haryana"]),
    );
    const missing = await query(post, f, "What is the expenditure in Goa?");
    assert.equal(missing.data.result, null);
    assert.match(missing.data.answer, /no rows for Goa/);
  }));
test("follow-up period overrides old period without losing metric", () =>
  fixture(async ({ upload, post }) => {
    const f = (
      await upload(
        "State,FY,Expenditure (INR)\nOdisha,2023-24,30\nOdisha,2024-25,80\n",
      )
    ).data;
    const first = await query(post, f, "What is the expenditure in 2023-24?");
    assert.equal(first.data.result.rows[0].value, 30);
    const second = await query(post, f, "And in 2024-25?", [
      { role: "user", content: "What is the expenditure in 2023-24?" },
    ]);
    assert.equal(second.data.result.rows[0].value, 80);
  }));
test("generic totals, averages, column lists and missing counts work", () =>
  fixture(async ({ upload, post }) => {
    const f = (await upload("Product,Units,Score\nA,10,8\nB,20,\nA,5,6\n"))
      .data;
    assert.equal(
      (await query(post, f, "What is the total Units?")).data.result.rows[0]
        .value,
      35,
    );
    assert.equal(
      (await query(post, f, "What is the average Score?")).data.result.rows[0]
        .value,
      7,
    );
    assert.match(
      (await query(post, f, "What are the columns?")).data.answer,
      /Product, Units, Score/,
    );
    const q = await query(post, f, "Which columns have missing values?");
    assert.equal(q.data.result.rows[0].column, "Score");
    assert.equal(q.data.result.rows[0].missing, 1);
  }));
test("cumulative chat uses latest snapshot", () =>
  fixture(async ({ upload, post }) => {
    const f = (
      await upload(
        "State,FY,Houses Built\nOdisha,2023-24,100\nHaryana,2023-24,200\nOdisha,2024-25,110\nHaryana,2024-25,210\n",
        "cumulative_houses.csv",
      )
    ).data;
    const r = await query(post, f, "What is the total houses built?");
    assert.equal(r.data.result.rows[0].value, 320);
    assert.match(r.data.result.calculation, /latest snapshot/);
  }));
test("all-missing measures are never reported as zero", () =>
  fixture(async ({ upload, post }) => {
    const f = (await upload("State,FY,Funds Released (INR)\nOdisha,2024-25,\n"))
      .data;
    const r = await query(post, f, "What is the total funds released?");
    assert.equal(r.data.result.rows[0].value, null);
    assert.match(r.data.answer, /not reported/);
  }));
test("personal row samples never enter generated context", () =>
  fixture(
    async ({ upload, post }) => {
      const f = (
        await upload(
          "State,Person Name,Email,Expenditure (INR)\nOdisha,SecretAlice,private@example.invalid,100\n",
        )
      ).data;
      const r = await query(post, f, "Summarize this dataset");
      assert.equal(r.data.llm_used, true);
    },
    {
      config: { apiKey: "unit-test-placeholder" },
      generate: async (system, context) => {
        assert.ok(!context.includes("SecretAlice"));
        assert.ok(!context.includes("private@example.invalid"));
        return "This uploaded CSV contains 1 row.";
      },
    },
  ));
test("unsupported generated numbers fall back to calculated answer", () =>
  fixture(
    async ({ upload, post }) => {
      const f = (await upload("Product,Units\nA,10\nB,20\n")).data;
      const r = await query(post, f, "What is the total Units?");
      assert.equal(r.data.result.rows[0].value, 30);
      assert.equal(r.data.llm_used, false);
      assert.ok(!r.data.answer.includes("999999"));
    },
    {
      config: { apiKey: "unit-test-placeholder" },
      generate: async () => "The total is 999999.",
    },
  ));
test("built-in examples cannot be described as uploaded files", () =>
  fixture(
    async ({ post }) => {
      const r = await post("/assistant", {
        dataset_id: "sample:pmay",
        question: "Which state has the highest expenditure?",
      });
      assert.equal(r.data.llm_used, false);
      assert.ok(!r.data.answer.includes("uploaded"));
      assert.match(r.data.answer, /synthetic/);
    },
    {
      config: { apiKey: "unit-test-placeholder" },
      generate: async () => "Your uploaded CSV shows 5443200000 INR.",
    },
  ));
test("uploaded files are never assumed to be synthetic", () =>
  fixture(
    async ({ upload, post }) => {
      const f = (await upload("Product,Units\nA,10\nB,20\n")).data;
      const r = await query(post, f, "What is the total Units?");
      assert.equal(r.data.llm_used, false);
      assert.ok(!r.data.answer.includes("synthetic"));
    },
    {
      config: { apiKey: "unit-test-placeholder" },
      generate: async () => "This synthetic CSV has a total of 30.",
    },
  ));
test("semantic plans are bounded and arbitrary code/columns are rejected", async () => {
  const frame = parseCsv(
    "Period,Area,Funding\n2023,A,10\n2024,A,25\n",
    createConfig(),
  );
  const numeric = numericColumns(frame);
  const plan = await semanticPlan(
    "Resource development",
    frame,
    numeric,
    [],
    async () => ({
      operation: "trend",
      column: "Funding",
      group_by: "Period",
      limit: 100,
    }),
  );
  assert.equal(plan.limit, 20);
  assert.throws(() =>
    planSchema.parse({
      operation: "run_sql",
      sql: "DROP TABLE workspace_uploads",
    }),
  );
  assert.throws(() =>
    validatePlan(
      planSchema.parse({ operation: "aggregate", column: "not-present" }),
      frame,
      numeric,
    ),
  );
});
test("provider sends credentials only in header and handles failure safely", async () => {
  let body, headers;
  const config = createConfig({ apiKey: "unit-test-placeholder" });
  const generate = createGenerator(config, async (url, options) => {
    body = options.body;
    headers = options.headers;
    return {
      ok: true,
      json: async () => ({
        candidates: [{ content: { parts: [{ text: "Evidence" }] } }],
      }),
    };
  });
  assert.equal(await generate("System", "Context"), "Evidence");
  assert.equal(headers["x-goog-api-key"], "unit-test-placeholder");
  assert.ok(!body.includes("unit-test-placeholder"));
  assert.ok(!body.includes("temperature"));
  const failing = createGenerator(config, async () => {
    throw new Error("sensitive upstream detail");
  });
  await assert.rejects(
    () => failing("S", "C"),
    (e) => e instanceof ProviderUnavailable && !e.message.includes("sensitive"),
  );
});
