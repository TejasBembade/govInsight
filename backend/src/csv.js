import fs from "node:fs";
import path from "node:path";
import { TextDecoder } from "node:util";
import { ApiError } from "./errors.js";

export const MONEY = ["allocation", "sanctioned", "released", "expenditure"];
export const sensitive =
  /email|phone|mobile|aadhaar|aadhar|account|address|beneficiary.?name|person.?name|password|secret|(?:^|[ _])id$/i;
export const normalize = (value) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
export const missing = (value) =>
  value == null ||
  [
    "",
    "na",
    "n/a",
    "nan",
    "none",
    "null",
    "-",
    "--",
    "..",
    "not available",
    "nd",
    "nr",
  ].includes(String(value).trim().toLowerCase());
export const round = (value) =>
  value == null || !Number.isFinite(value)
    ? null
    : Math.round((value + Number.EPSILON) * 10000) / 10000;
export const sum = (values) => {
  const known = values.filter((v) => v != null);
  return known.length ? round(known.reduce((a, b) => a + b, 0)) : null;
};
export const mean = (values) => {
  const known = values.filter((v) => v != null);
  return known.length
    ? round(known.reduce((a, b) => a + b, 0) / known.length)
    : null;
};
const ALIASES = {
  state: ["state", "state name", "region", "province", "state ut"],
  district: ["district", "district name"],
  year: [
    "year",
    "financial year",
    "fiscal year",
    "reporting period",
    "fy",
    "period",
    "date",
    "calendar year",
  ],
  allocation: [
    "budget allocated",
    "allocation",
    "allocated budget",
    "funds allocated",
    "total budget",
    "budget allocation",
    "budget",
  ],
  sanctioned: ["funds sanctioned", "sanctioned amount", "amount sanctioned"],
  released: ["funds released", "released funds", "amount released", "release"],
  expenditure: [
    "expenditure",
    "actual expenditure",
    "amount spent",
    "utilized funds",
    "funds utilized",
    "total expenditure",
    "expenditure incurred",
  ],
  beneficiaries: [
    "beneficiary count",
    "beneficiaries",
    "total beneficiaries",
    "number of beneficiaries",
  ],
};
const METRICS = {
  "person days generated": [
    "person days",
    "employment days",
    "person days generated",
    "mandays generated",
  ],
  "houses constructed": [
    "houses built",
    "houses constructed",
    "houses completed",
  ],
  "houses sanctioned": ["houses sanctioned"],
  "target houses": ["target houses"],
  "toilets constructed": [
    "toilets constructed",
    "toilets built",
    "ihhl constructed",
  ],
  "farmers benefited": [
    "farmers benefited",
    "farmers covered",
    "farmers beneficiaries",
  ],
  "tap connections": [
    "tap connections",
    "functional household tap connections",
    "fhtc",
  ],
};
export function detectUnit(value) {
  const text = normalize(value);
  if (/\b(crore|crores|cr)\b/.test(text)) return "crore";
  if (/\b(lakh|lakhs|lac|lacs)\b/.test(text)) return "lakh";
  if (/\b(inr|rs|rupee|rupees)\b/.test(text) || String(value).includes("₹"))
    return "INR";
  return null;
}
export function mapping(column) {
  const clean = normalize(column)
    .replace(
      /\b(in|inr|rs|rupees|rupee|lakh|lakhs|lac|crore|crores|cr)\b/g,
      " ",
    )
    .replace(/\s+/g, " ")
    .trim();
  const field = Object.keys(ALIASES).find((f) => ALIASES[f].includes(clean));
  if (field) return { field, metric_name: null };
  const name = Object.keys(METRICS).find((m) => METRICS[m].includes(clean));
  return { field: name ? "metric" : "ignore", metric_name: name || null };
}
// Strict RFC-style CSV state machine. Quoted commas, escaped quotes and multiline cells are supported.
function parseRecords(text, config) {
  const records = [];
  let row = [],
    cell = "",
    state = "start",
    started = false;
  const field = () => {
    if (row.length >= 150) throw new Error("Too many columns");
    row.push(cell);
    cell = "";
    state = "start";
  };
  const record = () => {
    if (started || row.length || cell.length) {
      field();
      records.push(row);
      if (records.length > config.maxRows + 1)
        throw new Error("Row limit exceeded");
    }
    row = [];
    cell = "";
    state = "start";
    started = false;
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === "quoted") {
      if (char === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else state = "closed";
      } else cell += char;
      continue;
    }
    if (char === ",") {
      started = true;
      field();
      continue;
    }
    if (char === "\r" || char === "\n") {
      record();
      if (char === "\r" && text[i + 1] === "\n") i++;
      continue;
    }
    if (state === "closed")
      throw new Error("Unexpected character after a quoted field");
    if (char === '"') {
      if (state !== "start") throw new Error("Unexpected quote");
      state = "quoted";
      started = true;
      continue;
    }
    started = true;
    state = "plain";
    cell += char;
  }
  if (state === "quoted") throw new Error("Unclosed quote");
  record();
  return records;
}
export function parseCsv(input, config) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length > config.maxUploadBytes)
    throw new ApiError(413, "CSV exceeds the upload size limit.");
  if (!buffer.length || buffer.includes(0))
    throw new ApiError(422, "Upload a nonempty UTF-8 CSV file.");
  let records;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    records = parseRecords(text.replace(/^\uFEFF/, ""), config);
  } catch (error) {
    throw new ApiError(
      422,
      `Cannot read CSV: ${/Row limit/.test(error.message) ? `limit is ${config.maxRows} rows` : "use valid UTF-8 CSV with consistent fields and quoting"}.`,
    );
  }
  const columns = (records.shift() || []).map((v) => v.trim());
  if (
    !columns.length ||
    columns.some((c) => !c) ||
    new Set(columns).size !== columns.length
  )
    throw new ApiError(422, "Column headings must be nonempty and unique.");
  if (columns.length > 150 || columns.some((c) => c.length > 255))
    throw new ApiError(
      422,
      "Use at most 150 columns with headings up to 255 characters.",
    );
  if (!records.length) throw new ApiError(422, "CSV has no data rows.");
  if (records.length > config.maxRows)
    throw new ApiError(422, `CSV exceeds the ${config.maxRows}-row limit.`);
  if (records.some((row) => row.length !== columns.length))
    throw new ApiError(
      422,
      "Every CSV row must have the same number of fields as the header.",
    );
  return {
    columns,
    rows: records.map((row) =>
      Object.fromEntries(columns.map((c, i) => [c, row[i]])),
    ),
  };
}
export function readCsv(filename, config) {
  if (path.extname(filename).toLowerCase() !== ".csv")
    throw new ApiError(422, "This workspace accepts CSV files only.");
  try {
    if (fs.statSync(filename).size > config.maxUploadBytes)
      throw new ApiError(413, "CSV exceeds the upload size limit.");
    return parseCsv(fs.readFileSync(filename), config);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      error.code === "ENOENT" ? 404 : 422,
      "The CSV file is unavailable.",
    );
  }
}
export function numericColumns(frame) {
  const values = new Map(),
    info = new Map();
  for (const column of frame.columns) {
    const mapped = mapping(column),
      clean = normalize(column);
    if (
      ["state", "district", "year"].includes(mapped.field) ||
      sensitive.test(column) ||
      /\b(id|code|pin|pincode|serial|sr no)\b/.test(clean)
    )
      continue;
    const financial =
      MONEY.includes(mapped.field) ||
      /\b(amount|cost|salary|payment|revenue|funds|funding)\b/.test(clean);
    const moneyUnit = financial ? detectUnit(column) : null;
    const percent =
      column.includes("%") ||
      /\bpercent(?:age)?\b/.test(clean) ||
      frame.rows
        .slice(0, 100)
        .some((r) => !missing(r[column]) && r[column].includes("%"));
    const unit = moneyUnit
      ? "INR"
      : financial
        ? "unspecified"
        : percent
          ? "percent"
          : ["metric", "beneficiaries"].includes(mapped.field)
            ? "count"
            : null;
    const factor = { INR: 1, lakh: 1e5, crore: 1e7 }[moneyUnit] || 1;
    const series = frame.rows.map((row) => {
      let text = row[column];
      if (missing(text)) return null;
      const embedded = detectUnit(text);
      if (
        financial &&
        unit === "INR" &&
        embedded &&
        factor !== { INR: 1, lakh: 1e5, crore: 1e7 }[embedded]
      )
        return null;
      text = text
        .trim()
        .replace(
          /₹|\bINR\b|\bRs\.?|\brupees?\b|\bcrores?\b|\blakhs?\b|\blacs?\b|%/gi,
          "",
        )
        .trim()
        .replaceAll(",", "");
      if (/^\(.*\)$/.test(text)) text = "-" + text.slice(1, -1);
      if (!text || !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(text))
        return null;
      const value = Number(text) * factor;
      return !Number.isFinite(value) ||
        Math.abs(value) >= 1e22 ||
        (financial && value < 0) ||
        (unit === "percent" && (value < 0 || value > 100))
        ? null
        : value;
    });
    const absent = frame.rows.filter((r) => missing(r[column])).length;
    const valid = series.filter((v) => v != null).length,
      present = frame.rows.length - absent;
    if (
      !financial &&
      !["metric", "beneficiaries"].includes(mapped.field) &&
      !percent &&
      (!valid || valid / Math.max(1, present) < 0.6)
    )
      continue;
    values.set(column, series);
    info.set(column, {
      ...mapped,
      financial,
      unit,
      missing: absent,
      invalid: present - valid,
      aggregation: percent ? "mean" : "sum",
    });
  }
  return { values, info };
}
export function uniqueIndexes(frame) {
  const seen = new Set();
  return frame.rows.flatMap((row, index) => {
    const key = JSON.stringify(frame.columns.map((c) => row[c]));
    if (seen.has(key)) return [];
    seen.add(key);
    return [index];
  });
}
export function normalizedYear(value) {
  const text = String(value ?? "")
    .trim()
    .replace(/^FY\s*/i, "")
    .replace(/[–/]/g, "-");
  const match = /^((?:19|20)\d{2})(?:-(\d{2}|(?:19|20)\d{2}))?$/.exec(text);
  if (!match) return text.toLowerCase();
  return match[2] ? `${match[1]}-${match[2].slice(-2)}` : match[1];
}
export function finance(frame, numeric, indexes) {
  const fields = {};
  for (const field of MONEY) {
    const matches = [...numeric.info].filter(
      ([, v]) => v.field === field && v.unit === "INR",
    );
    if (matches.length === 1) fields[field] = matches[0][0];
  }
  if (!Object.keys(fields).length) return null;
  const total = (column) =>
    column ? sum(indexes.map((i) => numeric.values.get(column)[i])) : null;
  const pairs =
    fields.allocation && fields.expenditure
      ? indexes.filter(
          (i) =>
            numeric.values.get(fields.allocation)[i] > 0 &&
            numeric.values.get(fields.expenditure)[i] != null,
        )
      : [];
  const pairedAllocation = sum(
    pairs.map((i) => numeric.values.get(fields.allocation)[i]),
  );
  const pairedExpenditure = sum(
    pairs.map((i) => numeric.values.get(fields.expenditure)[i]),
  );
  return {
    ...Object.fromEntries(MONEY.map((f) => [f, total(fields[f])])),
    unit: "INR",
    comparable_rows: pairs.length,
    paired_allocation: pairedAllocation,
    paired_expenditure: pairedExpenditure,
    utilization: pairedAllocation
      ? round((100 * pairedExpenditure) / pairedAllocation)
      : null,
  };
}
export function groupedFinances(frame, numeric, indexes, column, label) {
  if (!column) return [];
  const groups = new Map();
  for (const i of indexes) {
    const v = String(frame.rows[i][column]).trim();
    if (!missing(v)) {
      if (!groups.has(v)) groups.set(v, []);
      groups.get(v).push(i);
    }
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, ids]) => ({
      [label]: name,
      ...(finance(frame, numeric, ids) || {}),
    }));
}
export function reviewFrame(frame, metadata, config) {
  const indexes = uniqueIndexes(frame),
    numeric = numericColumns(frame),
    n = frame.rows.length;
  const duplicateRows = n - indexes.length;
  const columns = frame.columns.map((name) => {
    const missingCount = frame.rows.filter((r) => missing(r[name])).length;
    const descriptor = numeric.info.get(name),
      series = descriptor
        ? indexes.map((i) => numeric.values.get(name)[i])
        : [];
    const known = series.filter((v) => v != null);
    return {
      name,
      type: descriptor ? "number" : "text",
      missing: missingCount,
      ...(descriptor
        ? {
            unit: descriptor.unit,
            min: known.length ? round(Math.min(...known)) : null,
            max: known.length ? round(Math.max(...known)) : null,
            mean: mean(series),
            sum: descriptor.unit === "percent" ? null : sum(series),
            count: known.length,
            invalid: descriptor.invalid,
          }
        : {}),
    };
  });
  const missingCells = columns.reduce((s, c) => s + c.missing, 0),
    invalid = [...numeric.info.values()].reduce((s, v) => s + v.invalid, 0);
  const unspecified = [...numeric.info]
    .filter(([, v]) => v.financial && v.unit === "unspecified")
    .map(([c]) => c);
  const issues = [];
  if (missingCells)
    issues.push(
      `${missingCells} missing cells are preserved as missing, not replaced with zeros.`,
    );
  if (duplicateRows)
    issues.push(
      `${duplicateRows} exact duplicate rows are excluded from calculated totals.`,
    );
  if (invalid)
    issues.push(
      `${invalid} invalid numeric values are excluded from calculations.`,
    );
  if (unspecified.length)
    issues.push(
      `Financial units are unspecified for: ${unspecified.join(", ")}. No INR conversion is assumed.`,
    );
  const state = frame.columns.find((c) => mapping(c).field === "state"),
    year = frame.columns.find((c) => mapping(c).field === "year");
  const financial = finance(frame, numeric, indexes);
  const byState = groupedFinances(frame, numeric, indexes, state, "state"),
    trend = groupedFinances(frame, numeric, indexes, year, "year");
  const snapshot = /\b(cumulative|snapshot)\b/.test(
    normalize(metadata.filename + " " + (metadata.description || "")),
  );
  const latest = year
    ? [...new Set(indexes.map((i) => frame.rows[i][year]))].sort().at(-1)
    : null;
  const metrics = [...numeric.info]
    .filter(([, v]) => !v.financial)
    .map(([column, v]) => {
      const selected =
        snapshot && year
          ? indexes.filter((i) => frame.rows[i][year] === latest)
          : indexes;
      const series = selected.map((i) => numeric.values.get(column)[i]);
      return {
        name: v.metric_name || column,
        unit: v.unit || "source units",
        value: v.unit === "percent" ? mean(series) : sum(series),
        aggregation: snapshot && year ? "latest" : v.aggregation,
      };
    });
  const categories = [];
  for (const column of frame.columns.filter(
    (c) => !numeric.info.has(c) && !sensitive.test(c),
  )) {
    const counts = new Map();
    for (const i of indexes) {
      const v = frame.rows[i][column].trim();
      if (!missing(v)) counts.set(v, (counts.get(v) || 0) + 1);
    }
    if (
      counts.size &&
      counts.size <= 40 &&
      [...counts.keys()].every((v) => v.length <= 100)
    )
      categories.push({
        column,
        values: [...counts]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 8)
          .map(([label, count]) => ({ label, count })),
      });
    if (categories.length >= 4) break;
  }
  const suggestions = [];
  const add = (title, detail, evidence, priority = "medium") =>
    suggestions.push({ title, detail, evidence, priority });
  if (missingCells)
    add(
      "Complete missing entries",
      "Check the original source for missing values. Keep unavailable amounts blank instead of inventing replacements.",
      `${missingCells} missing cells: ${columns
        .filter((c) => c.missing)
        .map((c) => c.name)
        .join(", ")}.`,
    );
  if (duplicateRows)
    add(
      "Check repeated records",
      "Confirm whether repeated rows are accidental. Exact duplicates are excluded from totals; the original CSV is unchanged.",
      `${duplicateRows} exact duplicate rows.`,
    );
  if (invalid)
    add(
      "Correct invalid numbers",
      "Review malformed numbers, negative financial values and nonfinite amounts before relying on totals.",
      `${invalid} numeric values are unusable.`,
      "high",
    );
  if (unspecified.length)
    add(
      "Specify financial units",
      "Add INR, lakh or crore to the relevant headings using the source definition, then upload the corrected CSV.",
      unspecified.join(", "),
      "high",
    );
  if (financial?.utilization != null) {
    if (financial.utilization < config.lowUtilization)
      add(
        "Review low fund utilization",
        "Check reporting completeness, release timing and delivery schedules. This ratio alone does not prove poor performance.",
        `${financial.utilization.toFixed(2)}% across ${financial.comparable_rows} comparable rows.`,
      );
    if (financial.utilization > 100)
      add(
        "Reconcile expenditure above allocation",
        "Check prior balances, allocation definitions and reporting cut-offs.",
        `${financial.utilization.toFixed(2)}% utilization.`,
      );
    const rates = byState
      .filter((r) => r.utilization != null)
      .sort((a, b) => a.utilization - b.utilization);
    if (
      rates.length >= 2 &&
      rates.at(-1).utilization - rates[0].utilization >
        config.disparityThreshold
    )
      add(
        "Compare regional utilization",
        "Compare reporting dates and local implementation conditions.",
        `${rates[0].state}: ${rates[0].utilization}%; ${rates.at(-1).state}: ${rates.at(-1).utilization}%.`,
      );
  } else if (financial)
    add(
      "Add comparable allocation and expenditure",
      "Utilization needs positive allocation and known expenditure in the same rows, with explicit matching units.",
      "Comparable pairs: 0.",
    );
  if (!suggestions.length)
    add(
      "Ready for exploration",
      "The basic checks found no missing cells, repeated rows or invalid numbers. Explore totals, trends and comparisons; verify source definitions.",
      `${n} rows and ${frame.columns.length} columns checked.`,
      "low",
    );
  let summary = `${metadata.name} contains ${n} rows and ${frame.columns.length} columns.`;
  if (state)
    summary += ` It covers ${new Set(indexes.map((i) => frame.rows[i][state]).filter((v) => !missing(v))).size} regions.`;
  if (year)
    summary += ` Reporting periods: ${[...new Set(indexes.map((i) => frame.rows[i][year]))].slice(0, 4).join(", ")}.`;
  if (financial?.utilization != null)
    summary += ` Comparable fund utilization is ${financial.utilization.toFixed(2)}%.`;
  if (metadata.is_demo) summary += " All values in this example are synthetic.";
  return {
    dataset: metadata,
    quality: {
      missing_cells: missingCells,
      duplicate_rows: duplicateRows,
      complete_rows: frame.rows.filter((r) =>
        frame.columns.every((c) => !missing(r[c])),
      ).length,
      analyzed_rows: indexes.length,
      invalid_numeric_values: invalid,
      issues,
    },
    columns,
    preview: frame.rows.slice(0, 8),
    summary,
    financial,
    by_state: byState,
    trend,
    metrics,
    suggestions,
    categories,
    numeric_summary: columns
      .filter((c) => c.type === "number")
      .map((c) => ({ column: c.name, sum: c.sum, mean: c.mean, unit: c.unit })),
    calculation_note:
      "Calculations exclude exact duplicates and invalid/missing numeric values. Utilization uses only matched expenditure and positive allocation, in INR.",
  };
}
