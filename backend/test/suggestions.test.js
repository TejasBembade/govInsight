import test from "node:test";
import assert from "node:assert/strict";
import { createConfig } from "../src/config.js";
import { parseCsv, readCsv, reviewFrame } from "../src/csv.js";

const config = createConfig({ apiKey: "" });
const review = (csv, filename = "test.csv") => {
  const frame = parseCsv(csv, config);
  return reviewFrame(
    frame,
    { name: filename, filename, is_demo: false },
    config,
  );
};
const find = (review, title) =>
  review.suggestions.find((s) => s.title.includes(title));

for (const [sample, state, rate] of [
  ["mgnrega", "Uttar Pradesh", "55.00%"],
  ["pmay", "Uttar Pradesh", "57.00%"],
  ["jjm", "Rajasthan", "58.00%"],
]) {
  test(`${sample} offers ten actionable recommendations from its own evidence`, () => {
    const filename = `synthetic_${sample}.csv`;
    const frame = readCsv(`${config.root}/data/samples/${filename}`, config);
    const r = reviewFrame(
      frame,
      { name: sample, filename, is_demo: true },
      config,
    );
    assert.equal(r.suggestions.length, 10);
    assert.equal(new Set(r.suggestions.map((s) => s.title)).size, 10);
    const focus = find(r, "large underused budget");
    assert.ok(focus.title.includes(state));
    assert.ok(focus.detail.includes(rate));
    assert.ok(focus.evidence.includes("INR"));
    const outreach = find(r, "awareness and application barriers");
    assert.match(outreach.detail, /not evidence of low awareness/);
    assert.match(outreach.action, /Survey eligible residents/);
    assert.ok(find(r, "persistent low utilization"));
    assert.ok(find(r, "spending per delivered output"));
    assert.ok(find(r, "delivery targets"));
    assert.ok(find(r, "still being missed"));
    assert.ok(r.suggestions.every((s) => s.action && s.evidence && s.category));
    const rank = { high: 0, medium: 1, low: 2 };
    assert.ok(
      r.suggestions.every(
        (s, i) => !i || rank[s.priority] >= rank[r.suggestions[i - 1].priority],
      ),
    );
  });
}

test("state findings use matched rows and exclude duplicate, missing and unknown-unit amounts", () => {
  const r = review(
    "State,Budget (INR),Expenditure (INR),Funding\n" +
      "Odisha,1000,200,10000\nOdisha,1000,200,10000\nOdisha,9000,,20000\nKerala,500,450,30000\n",
  );
  const focus = find(r, "large underused budget");
  assert.match(focus.title, /Odisha/);
  assert.match(focus.detail, /20\.00%/);
  assert.match(focus.evidence, /allocation INR 1,000; expenditure INR 200/);
  assert.ok(find(r, "Specify financial units"));
  assert.ok(find(r, "Complete missing entries"));
  assert.ok(find(r, "Check repeated records"));
  assert.doesNotMatch(focus.evidence, /10,000|20,000|30,000/);
});

test("release gap uses only rows with both release and expenditure", () => {
  const r = review(
    "State,Budget (INR),Expenditure (INR),Funds Released (INR)\n" +
      "Odisha,1000,200,900\nKerala,1000,,10000\nGoa,1000,500,\n",
  );
  const release = find(r, "released funds awaiting expenditure");
  assert.match(
    release.evidence,
    /INR 900 released − INR 200 expenditure = INR 700 across 1 comparable rows/,
  );
  assert.match(release.detail, /not a verified cash balance/);
});

test("cost per output uses matching positive output and expenditure rows", () => {
  const r = review(
    "State,Expenditure (INR),Houses Built\n" +
      "Odisha,100,10\nOdisha,10000,\nOdisha,,9000\nKerala,200,10\n",
  );
  const cost = find(r, "spending per delivered output");
  assert.match(
    cost.evidence,
    /Odisha: INR 10 per unit; Kerala: INR 20 per unit/,
  );
  assert.match(cost.detail, /not a finding of waste or efficiency/);
});

test("unknown units cannot produce utilization or outreach findings", () => {
  const r = review(
    "State,Budget,Expenditure\nOdisha,1000,100\nKerala,500,450\n",
  );
  assert.deepEqual(
    r.suggestions.map((s) => s.title),
    ["Specify financial units"],
  );
  assert.equal(r.financial, null);
});

test("ambiguous financial columns are not combined into a guessed allocation", () => {
  const r = review(
    "State,Budget (INR),Allocation (INR),Expenditure (INR)\nOdisha,1000,2000,100\n",
  );
  assert.ok(find(r, "Add comparable allocation and expenditure"));
  assert.equal(find(r, "awareness"), undefined);
});

test("changed regional coverage cannot create a budget growth or persistent-low trend", () => {
  const r = review(
    "State,FY,Budget (INR),Expenditure (INR)\n" +
      "Odisha,2023-24,1000,200\nOdisha,2024-25,2000,400\nKerala,2024-25,2000,400\n",
  );
  assert.equal(find(r, "budget growth"), undefined);
  assert.equal(find(r, "persistent low utilization"), undefined);
});

test("cumulative snapshots do not imply annual cost or spending trends", () => {
  const r = review(
    "State,FY,Budget (INR),Expenditure (INR),Houses Built\n" +
      "Odisha,2023-24,1000,200,10\nKerala,2023-24,500,400,50\nOdisha,2024-25,2000,400,20\nKerala,2024-25,1000,800,100\n",
    "cumulative_houses.csv",
  );
  assert.equal(find(r, "budget growth"), undefined);
  assert.equal(find(r, "spending per delivered output"), undefined);
  assert.match(
    find(r, "delivery targets").evidence,
    /120 in the latest snapshot/,
  );
  assert.match(
    find(r, "large underused budget").evidence,
    /allocation INR 2,000; expenditure INR 400/,
  );
});

test("existing target and coverage measures do not produce missing-measure recommendations", () => {
  const r = review(
    "State,Houses Built,Target Houses,Beneficiaries\nOdisha,10,20,10\nKerala,50,60,50\n",
  );
  assert.equal(find(r, "Add delivery targets"), undefined);
  assert.equal(find(r, "still being missed"), undefined);
});

test("healthy and sparse files are not padded with ten unsupported findings", () => {
  const healthy = review(
    "State,Budget (INR),Expenditure (INR),Funds Released (INR)\nOdisha,100,100,100\n",
  );
  assert.deepEqual(
    healthy.suggestions.map((s) => s.title),
    ["Ready for exploration"],
  );
  const sparse = review("Item,Count\nA,\nB,10\n");
  assert.deepEqual(
    sparse.suggestions.map((s) => s.title),
    ["Complete missing entries"],
  );
  assert.ok(sparse.suggestions[0].action);
});

test("known zero releases are retained for reconciliation", () => {
  const r = review(
    "State,Budget (INR),Expenditure (INR),Funds Released (INR)\nOdisha,1000,200,0\n",
  );
  const release = find(r, "expenditure above recorded releases");
  assert.match(release.evidence, /INR 200 expenditure versus INR 0 released/);
  assert.equal(find(r, "Track fund releases before"), undefined);
});

test("an awareness column is not incorrectly described as absent", () => {
  const r = review(
    "State,Budget (INR),Expenditure (INR),Awareness (%)\nOdisha,1000,200,80\n",
  );
  const outreach = find(r, "awareness and application barriers");
  assert.match(outreach.evidence, /spending ratio alone/);
  assert.doesNotMatch(outreach.evidence, /CSV does not establish/);
});

test("unavailable state labels cannot become spending-per-output comparisons", () => {
  const r = review(
    "State,Expenditure (INR),Houses Built\nOdisha,100,10\nnot available,200,10\n--,500,10\n",
  );
  assert.equal(find(r, "spending per delivered output"), undefined);
});

test("impossible financial-year ranges cannot create a budget growth claim", () => {
  const r = review(
    "State,FY,Budget (INR),Expenditure (INR)\nOdisha,2023-24,1000,200\nOdisha,2024-29,2000,400\n",
  );
  assert.equal(find(r, "budget growth"), undefined);
  assert.equal(find(r, "persistent low utilization"), undefined);
});

test("mixed FY labels select the latest snapshot without adding old balances", () => {
  const r = review(
    "State,FY,Budget (INR),Expenditure (INR),Funds Released (INR),Houses Built\nOdisha,FY 2022-23,100,20,90,10\nOdisha,2023-24,200,80,180,40\n",
    "cumulative.csv",
  );
  const focus = find(r, "Review low utilization in Odisha");
  assert.match(focus.detail, /40\.00%.*latest recorded snapshot/);
  assert.match(focus.evidence, /allocation INR 200; expenditure INR 80/);
  assert.match(
    find(r, "released funds awaiting expenditure").evidence,
    /INR 180 released − INR 80 expenditure = INR 100/,
  );
  assert.match(
    find(r, "delivery targets").evidence,
    /40 in the latest snapshot/,
  );
});

test("persistent-low evidence excludes rows from unrecognized periods", () => {
  const r = review(
    "State,FY,Budget (INR),Expenditure (INR)\nOdisha,2023-24,100,20\nOdisha,2024-25,100,20\nOdisha,unclassified,100,90\n",
  );
  const persistent = find(r, "persistent low utilization");
  assert.match(persistent.evidence, /2023-24 20\.00%, 2024-25 20\.00%/);
  assert.doesNotMatch(persistent.evidence, /43\.33/);
});

test("a missing snapshot period cannot supersede a known latest year", () => {
  const r = review(
    "State,FY,Budget (INR),Expenditure (INR),Houses Built\nOdisha,2024-25,200,80,40\nOdisha,NA,1000,10,999\n",
    "snapshot.csv",
  );
  assert.match(
    find(r, "Review low utilization in Odisha").evidence,
    /allocation INR 200; expenditure INR 80/,
  );
  assert.match(
    find(r, "delivery targets").evidence,
    /40 in the latest snapshot/,
  );
});
