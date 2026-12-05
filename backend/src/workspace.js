import fs from "node:fs";
import path from "node:path";
import {
  randomUUID,
  randomBytes,
  createHash,
  timingSafeEqual,
} from "node:crypto";
import { ApiError } from "./errors.js";
import { parseCsv, readCsv, reviewFrame, normalize } from "./csv.js";

const EXAMPLES = {
  "sample:mgnrega": {
    name: "MGNREGA",
    scheme: "MGNREGA",
    filename: "synthetic_mgnrega.csv",
    description:
      "Synthetic employment programme data: funding and person-days generated.",
  },
  "sample:pmay": {
    name: "PMAY",
    scheme: "PMAY",
    filename: "synthetic_pmay.csv",
    description:
      "Synthetic housing programme data: funding and houses constructed.",
  },
  "sample:jjm": {
    name: "Jal Jeevan Mission",
    scheme: "Jal Jeevan Mission",
    filename: "synthetic_jjm.csv",
    description: "Synthetic water programme data: funding and tap connections.",
  },
};
export function identifyScheme(filename, columns) {
  const text = normalize(filename + " " + columns.join(" "));
  const candidates = [
    ["MGNREGA", /\b(mgnrega|nrega|person days|employment days)\b/],
    ["PMAY", /\b(pmay|awas yojana|houses built|houses constructed)\b/],
    ["Jal Jeevan Mission", /\b(jjm|jal jeevan|tap connections)\b/],
    ["Swachh Bharat Mission", /\b(swachh bharat|sbm|toilets constructed)\b/],
    ["PM-KISAN", /\b(pm kisan|farmers benefited)\b/],
  ].filter(([, re]) => re.test(text));
  return candidates.length === 1 ? candidates[0][0] : "Not identified";
}
export function createWorkspace(config, store) {
  function resolve(id, token) {
    if (Object.hasOwn(EXAMPLES, id)) {
      const example = EXAMPLES[id];
      const frame = readCsv(
        path.join(config.root, "data/samples", example.filename),
        config,
      );
      return {
        frame,
        metadata: {
          ...example,
          id,
          is_demo: true,
          row_count: frame.rows.length,
          column_count: frame.columns.length,
        },
      };
    }
    if (!/^submission:[a-f0-9]{32}$/.test(id || ""))
      throw new ApiError(404, "Choose an available dataset.");
    const item = store.get(id.slice("submission:".length));
    const actual = Buffer.from(String(token || "")),
      expected = Buffer.from(item?.tracking_token || "");
    if (
      !item ||
      actual.length !== expected.length ||
      !timingSafeEqual(actual, expected)
    )
      throw new ApiError(
        403,
        "The private access token for this CSV is missing or invalid.",
      );
    const frame = readCsv(item.file_path, config);
    return {
      frame,
      metadata: {
        ...item.metadata,
        id,
        name: item.filename,
        filename: item.filename,
        is_demo: false,
        row_count: frame.rows.length,
        column_count: frame.columns.length,
        description:
          "Your uploaded CSV. Private analysis; not published or independently verified.",
      },
    };
  }
  function review(id, token) {
    const { frame, metadata } = resolve(id, token);
    return reviewFrame(frame, metadata, config);
  }
  function upload(buffer, originalName) {
    const filename = path
      .basename(String(originalName || "").replaceAll("\\", "/"))
      .slice(0, 200);
    if (path.extname(filename).toLowerCase() !== ".csv")
      throw new ApiError(
        422,
        "Upload a CSV file. Excel, PDF and other file types are not supported.",
      );
    const frame = parseCsv(buffer, config);
    const id = randomUUID().replaceAll("-", ""),
      token = randomBytes(32).toString("base64url");
    const target = path.join(config.dataDir, "uploads", id + ".csv");
    const metadata = {
      id: "submission:" + id,
      name: filename,
      filename,
      scheme: identifyScheme(filename, frame.columns),
      is_demo: false,
      row_count: frame.rows.length,
      column_count: frame.columns.length,
      description:
        "Your uploaded CSV. Private analysis; not published or independently verified.",
    };
    const result = reviewFrame(frame, metadata, config),
      created = new Date().toISOString();
    fs.writeFileSync(target, buffer, { flag: "wx", mode: 0o600 });
    try {
      store.save({
        id,
        tracking_token: token,
        filename,
        file_path: target,
        file_hash: createHash("sha256").update(buffer).digest("hex"),
        metadata,
        created_at: created,
      });
    } catch (error) {
      fs.unlinkSync(target);
      throw error;
    }
    return {
      id: metadata.id,
      tracking_token: token,
      name: filename,
      filename,
      is_demo: false,
      row_count: frame.rows.length,
      created_at: created,
      review: result,
    };
  }
  return {
    resolve,
    review,
    upload,
    catalog() {
      return Object.keys(EXAMPLES).map((id) => resolve(id).metadata);
    },
  };
}

export function workspaceOverview(workspace, id, token) {
  const ids = id === "all-examples" ? Object.keys(EXAMPLES) : [id];
  const reviews = ids.map((ref) => workspace.review(ref, token));
  const total = (field) => {
    const values = reviews
      .map((r) => r.financial?.[field])
      .filter((v) => v != null);
    return values.length
      ? Math.round(values.reduce((a, b) => a + b, 0) * 100) / 100
      : null;
  };
  const merge = (key, label) => {
    const groups = new Map();
    for (const r of reviews)
      for (const row of r[key]) {
        if (!groups.has(row[label]))
          groups.set(row[label], {
            [label]: row[label],
            allocation: null,
            sanctioned: null,
            released: null,
            expenditure: null,
            paired_allocation: null,
            paired_expenditure: null,
          });
        const group = groups.get(row[label]);
        for (const field of [
          "allocation",
          "sanctioned",
          "released",
          "expenditure",
          "paired_allocation",
          "paired_expenditure",
        ])
          if (row[field] != null)
            group[field] = (group[field] ?? 0) + row[field];
      }
    return [...groups.values()]
      .sort((a, b) => a[label].localeCompare(b[label]))
      .map((r) => {
        const { paired_allocation, paired_expenditure, ...rest } = r;
        return {
          ...rest,
          utilization: paired_allocation
            ? Math.round((10000 * paired_expenditure) / paired_allocation) / 100
            : null,
        };
      });
  };
  const examples = reviews.every((r) => r.dataset.is_demo),
    allocation = total("paired_allocation"),
    expenditure = total("paired_expenditure");
  return {
    datasets: reviews.length,
    rows: reviews.reduce((s, r) => s + r.dataset.row_count, 0),
    columns: reviews.reduce((s, r) => s + r.dataset.column_count, 0),
    allocation: total("allocation"),
    expenditure: total("expenditure"),
    released: total("released"),
    sanctioned: total("sanctioned"),
    utilization: allocation
      ? Math.round((10000 * expenditure) / allocation) / 100
      : null,
    by_dataset: reviews.map((r) => ({
      name: r.dataset.name,
      rows: r.dataset.row_count,
      ...r.financial,
    })),
    by_state: merge("by_state", "state"),
    trend: merge("trend", "year"),
    metrics: reviews.flatMap((r) =>
      r.metrics.map((m) => ({ ...m, dataset: r.dataset.name })),
    ),
    quality: {
      missing_cells: reviews.reduce((s, r) => s + r.quality.missing_cells, 0),
      duplicate_rows: reviews.reduce((s, r) => s + r.quality.duplicate_rows, 0),
    },
    selected_name:
      id === "all-examples" ? "All three examples" : reviews[0].dataset.name,
    is_demo: examples,
    scope_note: examples
      ? "Synthetic example data. These figures are not official government statistics."
      : "Private analysis of your uploaded CSV. Not published or independently verified.",
    numeric_summary: reviews.length === 1 ? reviews[0].numeric_summary : [],
    categories: reviews.length === 1 ? reviews[0].categories : [],
  };
}
