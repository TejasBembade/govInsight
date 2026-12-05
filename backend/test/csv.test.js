import test from "node:test";
import assert from "node:assert/strict";
import { createConfig } from "../src/config.js";
import { parseCsv, numericColumns, reviewFrame } from "../src/csv.js";
const config = createConfig({ apiKey: "" });
const review = (csv, name = "test.csv") => {
  const frame = parseCsv(csv, config);
  return reviewFrame(
    frame,
    {
      id: "test",
      name,
      filename: name,
      is_demo: false,
      row_count: frame.rows.length,
      column_count: frame.columns.length,
    },
    config,
  );
};

test("quoted commas, multiline fields, escaped quotes and BOM are parsed", () => {
  const frame = parseCsv(
    '\uFEFFName,Value\r\n"A, B",2\r\n"Line\nnext",3\r\n"A ""quote""",4\r\n',
    config,
  );
  assert.deepEqual(frame.columns, ["Name", "Value"]);
  assert.equal(frame.rows.length, 3);
  assert.equal(frame.rows[2].Name, 'A "quote"');
});
for (const [name, csv] of [
  ["empty", ""],
  ["duplicate header", "A,A\n1,2"],
  ["bad quote", 'A,B\n"unfinished,2'],
  ["ragged", "A,B\n1,2,3"],
  ["mid quote", 'A,B\na"b,2'],
  ["after quote", 'A,B\n"A"x,2'],
  ["binary", Buffer.from([0xff, 0, 0])],
]) {
  test("rejects " + name, () =>
    assert.throws(
      () => parseCsv(csv, config),
      (e) => e.status === 422,
    ),
  );
}
test("row and byte limits are enforced", () => {
  assert.throws(
    () => parseCsv("A\n1\n2", { ...config, maxRows: 1 }),
    (e) => e.status === 422,
  );
  assert.throws(
    () => parseCsv("A\n1", { ...config, maxUploadBytes: 2 }),
    (e) => e.status === 413,
  );
});
for (const [unit, value, expected] of [
  ["INR", '"₹ 1,20,000"', 120000],
  ["lakh", "1.25", 125000],
  ["crore", "2.4", 24000000],
]) {
  test(unit + " converts explicitly to INR", () => {
    const f = parseCsv(
      `State,FY,Budget Allocated (${unit})\nOdisha,2024-25,${value}\n`,
      config,
    );
    assert.equal(
      numericColumns(f).values.get(`Budget Allocated (${unit})`)[0],
      expected,
    );
  });
}
test("missing is not zero and utilization uses matched weighted rows", () => {
  const r = review(
    "State,FY,Budget Allocated (INR),Actual Expenditure (INR)\nMaharashtra,2024-25,100,50\nHaryana,2024-25,900,810\nKarnataka,2024-25,200,\nTamil Nadu,2024-25,,40\n",
  );
  assert.equal(r.financial.allocation, 1200);
  assert.equal(r.financial.expenditure, 900);
  assert.equal(r.financial.utilization, 86);
  assert.equal(r.quality.missing_cells, 2);
});
test("all missing numeric values stay null", () => {
  const r = review("State,FY,Actual Expenditure (INR)\nOdisha,2024-25,\n");
  assert.equal(r.financial.expenditure, null);
});
test("exact duplicates are excluded without modifying preview", () => {
  const r = review("Product,Units\nA,10\nA,10\nB,5\n");
  assert.equal(r.quality.duplicate_rows, 1);
  assert.equal(r.preview.length, 3);
  assert.equal(r.columns.find((c) => c.name === "Units").sum, 15);
});
test("generic files and mean percentages work without financial fields", () => {
  const r = review("Product,Units,Coverage (%)\nA,10,20%\nB,20,40%\n");
  assert.equal(r.financial, null);
  assert.equal(r.columns[2].sum, null);
  assert.equal(r.metrics.find((m) => m.name === "Coverage (%)").value, 30);
});
test("unknown units remain unspecified", () => {
  const r = review("Area,Funding\nA,10\nB,20\n");
  assert.equal(r.financial, null);
  assert.equal(r.columns[1].unit, "unspecified");
  assert.ok(r.suggestions.some((s) => s.title === "Specify financial units"));
});
test("cumulative metrics use the latest snapshot", () => {
  const r = review(
    "State,FY,Houses Built\nOdisha,2023-24,100\nHaryana,2023-24,200\nOdisha,2024-25,110\nHaryana,2024-25,210\n",
    "cumulative_houses.csv",
  );
  assert.equal(r.metrics[0].value, 320);
});
test("invalid numbers and mismatched currency markers are excluded", () => {
  const r = review(
    "Area,Expenditure (lakh)\nA,1 crore\nB,-10\nC,Infinity\nD,1e30\n",
  );
  assert.equal(r.columns[1].invalid, 4);
  assert.equal(r.financial.expenditure, null);
});
