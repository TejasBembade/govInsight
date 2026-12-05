# GovInsight — current status

Updated 5 December 2026. The application now uses **React/Vite + Node.js/Express + SQLite**. The user requested a MERN-style conversion while allowing whichever storage avoids complexity; SQLite replaces MongoDB so there is no extra database service. Python is no longer required to run the app.

## PDF RAG — 5 December 2026

- Implemented the user's optional PDF request, superseding the previous CSV-only attachment restriction. The four tabs, three one-click examples, CSV preprocessing, financial analytics, dashboard and deterministic recommendations remain. Private uploaded datasets can have multiple supporting PDFs at creation or later from their review. Shared examples cannot be mutated.
- Added PDF.js 6.5.438 for real selectable-text extraction in a bounded worker. Chunks preserve original physical page numbers, use 1,200 characters with 150-character overlap, and never cross pages. Per-dataset/file, size, page, extracted-text and chunk limits protect the local process; scans/invalid/encrypted PDFs report useful errors without discarding the CSV.
- Added Gemini `RETRIEVAL_DOCUMENT` embeddings at upload, `RETRIEVAL_QUERY` embeddings at question time, normalized 768-dimensional float32 vectors and top-five cosine retrieval filtered to the authorized dataset/model. New document/chunk tables are additive in the existing SQLite database; old tables, private tokens and files are preserved. Duplicate PDF content is idempotent per dataset.
- **Native compatibility verified:** Node **22.16.0**, built-in SQLite **3.49.1**, sqlite-vec **0.1.9** on macOS arm64. Native cosine search works through the current `node:sqlite` driver. The optional extension uses ordinary persisted BLOB columns; JavaScript cosine search reads exactly the same vectors if native loading/search fails or `RAG_VECTOR_SEARCH=javascript` is selected. Extension loading is disabled after initialization.
- Added bounded CSV/document/combined question routing. Pure numerical questions retain the original assistant path. Combined answers keep the calculated CSV result and append separately cited PDF explanations. Document statements require retrieved passage IDs and exact supporting quotes; server-side checks verify citations/numerical literals and construct filenames/page references. These checks do not establish universal answer truth or entailment.
- PDF text persists if Gemini is missing or indexing fails, with explicit retry and model-change reindex support. Query-embedding outages preserve combined CSV answers. Generation/citation failures show actual retrieved excerpts; missing/irrelevant evidence produces an availability or unsupported-answer message. All document endpoints and retrieval require the dataset's existing private token; no public PDF listing/download endpoint was added.
- Updated the existing upload/review/chat design with optional multiple-PDF fields, ready/retry states, document/page source lines and expandable PDF evidence. Added external-processing disclosure: extracted PDF text goes to Gemini for embeddings, and retrieved passages go for generation; original files and vectors stay local. Updated README, SIMPLE_API, AGENTS and safe environment examples.
- **Final verification:** **91 backend tests passed** (65 existing plus 26 PDF/vector/RAG regressions); **6 Chrome scenarios passed** against the final backend (all 4 existing plus 2 PDF workflows); **frontend production build passed** (2,074 modules, 2.17 seconds). A clean locked backend install passed in temporary storage using the npm cache (74 packages); all 30 README local links/heading anchors, new-module formatting and Git whitespace checks passed. Native and JavaScript searches return matching top-five rankings after restart; blocked native loading also falls back successfully. Tests cover actual extraction, blank-page citations, isolation, auth, routing, retries, model changes, bad citations/numbers, limits and provider failures. Browser tests use injected Gemini substitutes with real extraction/storage/retrieval; desktop/mobile screenshots were inspected.
- **Live Gemini verification passed:** a temporary synthetic CSV/PDF indexed successfully through Gemini. A scheme question returned a supported answer citing the original PDF page; a combined question retained the exact **650 INR** CSV expenditure and appended page-cited scheme evidence, with `llm_used=true`. All synthetic checks used temporary storage, which was removed; existing user uploads/databases were not used as test fixtures. The live check is targeted evidence, not a universal accuracy claim.

Run the full deterministic browser suite without touching the working database: `node backend/test/serve-ui.js`, then in a second terminal `E2E_BASE_URL=http://127.0.0.1:15173 E2E_RAG=1 npm --prefix frontend run test:e2e`. Ctrl+C cleans up the temporary services/data. Restart the normal backend to activate the new endpoints and additive SQLite tables; no manual migration or new service is required. PDFs need selectable text; OCR is outside this implementation.

The entries below record earlier milestones and verification counts.

## README project guide — 5 December 2026

- Rebuilt README as a complete, navigable explanation of the current project: setup, four screens, built-in datasets, CSV preparation, worked calculations, assistant planning/fallback, prioritized recommendations, architecture, storage/privacy, code structure, configuration, API, verification, troubleshooting and a presentation walkthrough.
- Checked descriptions against the current implementation, including the newer Suggestions feature. Documented the difference between calculated evidence and model wording, explicit unit conversion, matched-row utilization, private token access and snapshot/reporting-scope limitations.
- Validated all **28 local file links/heading anchors**, both embedded CSV examples and the JSON assistant plan. The financial example produces 15,000,000 INR allocation, 8,500,000 INR expenditure and 56.67% utilization; the generic example produces 35 Units and mean Score 7 with one missing value.
- Re-ran the required checks: **65 backend tests passed** and **frontend production build passed** (2,073 modules; 1.95 seconds). Git whitespace checks passed. Browser scenarios and live provider calls were not rerun for this documentation-only task; their earlier results remain recorded below.

## Suggestions improvement — 5 December 2026

- Replaced the single generic regional-comparison card with up to **10 prioritized, deterministic recommendations**. All three synthetic examples now have 10 distinct recommendations; sparse CSVs produce fewer supported checks.
- Added state-specific large-budget/low-utilization findings, outreach and application-barrier investigation, delivery milestones, regional practice comparisons, release reconciliation, budget-growth checks, persistent underutilization, spending per delivered output, target reporting and beneficiary coverage where the file supports them. Existing missing-value, duplicate, invalid-number and unit checks remain.
- Every recommendation includes its finding, CSV evidence, category, priority and concrete next step. Monetary evidence displays INR lakh/crore for readability. Awareness is a hypothesis to investigate, never inferred as a proven cause from low utilization.
- Matched rows drive monetary-stage and output comparisons. Known zero releases remain known; duplicates do not inflate findings. Snapshot recommendations use the latest normalized reporting period, excluding missing-period rows. Persistent-low evidence uses the same periods as its check.
- Updated the Suggestions tab with numbered cards, source filename, a link to the CSV review and mobile layout improvements. Dataset selection lives in the URL, so deep links and browser navigation retain the selected file. Private upload analysis still requires its token; suggestions need no Gemini key.
- **Verified: 65 backend tests passed** (46 existing plus 19 recommendation regressions), **4 Chrome scenarios passed** against a temporary database/upload directory, and **frontend production build passed** (2,073 modules; 2.03 seconds). Tests cover all three example recommendation lists, actual private generic/financial uploads, token denial, source isolation, selection, links, mobile overflow and existing assistant/file-format flows. Assistant provider responses remain stubbed in browser tests; this change makes no external model calls. Desktop/mobile screenshots were inspected and Git whitespace checks passed.

The migration verification recorded below is historical; the counts above describe this update. Existing databases and private CSV files were not used for test uploads.

## Completed

- Preserved the four compact tabs: Overview, Datasets, AI Assistant and Suggestions.
- CSV remains the numerical dataset input and the three one-click synthetic examples remain unchanged. Optional supporting PDFs are implemented above.
- Replaced FastAPI/Pandas/SQLAlchemy runtime with Express, ordinary JavaScript calculations, Zod validation and Node's built-in SQLite API.
- Ported strict CSV parsing, monetary normalization, missing/duplicate checks, weighted utilization, trends, generic summaries and deterministic suggestions.
- Ported dataset-scoped questions, bounded Gemini planning, locally calculated evidence, numerical wording checks and provider-error fallback. Added an explicit guard against confusing synthetic examples with uploaded files after catching that mistake in a live response.
- Kept private uploads token-protected and unpublished. New metadata uses `workspace_uploads`; existing `dataset_submissions` tokens resolve through a read-only compatibility adapter.
- Preserved all existing database tables, published financial/metric records, official provenance and original CSV files. Retired Python publication/admin APIs are no longer served by the compact Node application; their source remains in Git history.
- Replaced setup/start scripts with Node-only startup. Existing `.env` and Gemini key are preserved. Startup checks occupied ports and Ctrl+C stops only the owned services.
- Updated README, active API contract, development rules and the 30-question interview guide.

## Executed verification for this Node version

- **46 Node backend tests passed.** Coverage includes parsing/limits, explicit INR/lakh/crore conversion, unavailable totals, duplicate exclusion, weighted utilization, percentage means, cumulative snapshots, generic files, selected-file isolation, private tokens, filters/follow-ups, generated plan bounds, personal-data exclusion, fabricated-number fallback, source-label safeguards, persistence and legacy metadata lookup. Tests use temporary storage and provider stubs or disable Gemini.
- **3 Chrome browser scenarios passed** against Express: four tabs, three example reviews, overview/suggestion selection, mobile navigation/no horizontal overflow, actual upload/private review, required chat selection, source display, dataset switching and PDF/Excel rejection. Browser assistant responses are stubbed; backend execution and real provider calls are checked separately.
- **Frontend production build passed:** 2,073 modules, 2.05 seconds in the recorded run.
- **Node-only setup passed** using cached locked npm dependencies (`NPM_CONFIG_OFFLINE=true ./setup.sh`). Both backend and frontend were reinstalled successfully; the existing configuration was retained.
- **Real Gemini financial question passed:** PMAY highest-expenditure state was Haryana with calculated evidence of 5,443,200,000 INR, correct CSV source, `llm_used=true` and correct example labeling after the fix.
- **Real Gemini unfamiliar-schema planning passed:** a temporary private Period/Area/Funding CSV produced the Orchard trend 10 in 2023 and 25 in 2024. An unrelated 999 value was excluded, units remained unspecified, and `llm_used=true`.
- **Preservation audit passed:** all records across 11 SQLite tables matched the saved baseline after cleanup, including 36 published financial records and 36 scheme metric records. All four existing private CSVs were reviewed successfully through Express with their original tokens. Only test-owned browser/live uploads were removed.
- Checked shell syntax, Git whitespace, startup/shutdown and occupied-port reporting. The final app is running at http://localhost:5173 with health at http://127.0.0.1:8000/api/health.

These checks verify the exercised workflows; they do not establish universal language-model answer accuracy. Earlier Python test counts and `docs/MEASUREMENTS.json` describe the retired runtime, not this version.

## Run and check

Requirements: Node.js 22.13+ and npm. Verified on Node 22.16.0. Node 22 may display an experimental warning for its built-in SQLite API.

```sh
./setup.sh
./run-local.sh

npm --prefix backend test
npm --prefix frontend run build
# App running; installed Google Chrome required:
npm --prefix frontend run test:e2e
```

The application requires no Python, MongoDB service, login or demo import. The optional historical official-source extraction script is separate from startup. Install requires registry access or a complete npm cache. Configuration is in ignored `.env`; restart after changing it.

## Important behavior and limits

- Numerical datasets use UTF-8 CSV: one unique header row, up to 10 MB, 50,000 rows and 150 columns by default. Each private dataset may also have up to five supporting PDFs.
- Built-in examples are synthetic. Retained official data is not silently included in example analytics.
- Uploads remain private. A matching token is required for review, overview, suggestions and questions. No public upload list or client-supplied filesystem paths exist.
- Money converts only with explicit INR/lakh/crore headings. Allocation, sanction, release and expenditure remain distinct. Unknown units are disclosed. All-missing totals remain unavailable.
- Exact duplicate rows stay in the original file but are excluded from calculations. Utilization uses matched known expenditure and positive allocation. Percentage indicators use means; recognized cumulative/snapshot totals use the latest period.
- Gemini plans select fixed operations, never generated code/SQL. Raw CSV previews and personal row samples are not sent externally. Unsupported numerical wording falls back to local results; ambiguous questions may need clarification.
- Local single-process application, not a large-file warehouse or hosted multi-user service. SQLite is the only configured database engine. Browser storage holds private upload access shortcuts; clearing it removes those shortcuts.
- Suggestions identify checks, not causal conclusions. Source definitions determine whether periods, flows and stock measurements are comparable.

## Feature-by-feature Git history

The migration was developed on `feat/node-express-backend` and fast-forwarded into `main` at the user's request, preserving the existing history and each focused commit:

1. `6f3795a` — Express/SQLite foundation.
2. `77b4565` — private CSV upload and unit-aware review.
3. `fb90cd9` — overview analytics and evidence-backed suggestions.
4. `0fc43a3` — dataset-scoped Gemini planning and answers.
5. `4d81faa` — Node-only startup and retirement of the Python runtime.
6. `11277ea` — generated-answer dataset origin safeguard.

Documentation followed in `a74fc63`, with formatting cleanup in `e7cd3fa`. No original commit dates or published history have been rewritten. Later working-tree improvements and the README guide are recorded separately above.
