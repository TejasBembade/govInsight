# GovInsight — current status

Updated 5 December 2026. The application now uses **React/Vite + Node.js/Express + SQLite**. The user requested a MERN-style conversion while allowing whichever storage avoids complexity; SQLite replaces MongoDB so there is no extra database service. Python is no longer required to run the app.

## Completed

- Preserved the four compact tabs: Overview, Datasets, AI Assistant and Suggestions.
- CSV-only input and the three one-click synthetic examples remain unchanged.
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

- UTF-8 CSV only: one unique header row, up to 10 MB, 50,000 rows and 150 columns by default.
- Built-in examples are synthetic. Retained official data is not silently included in example analytics.
- Uploads remain private. A matching token is required for review, overview, suggestions and questions. No public upload list or client-supplied filesystem paths exist.
- Money converts only with explicit INR/lakh/crore headings. Allocation, sanction, release and expenditure remain distinct. Unknown units are disclosed. All-missing totals remain unavailable.
- Exact duplicate rows stay in the original file but are excluded from calculations. Utilization uses matched known expenditure and positive allocation. Percentage indicators use means; recognized cumulative/snapshot totals use the latest period.
- Gemini plans select fixed operations, never generated code/SQL. Raw CSV previews and personal row samples are not sent externally. Unsupported numerical wording falls back to local results; ambiguous questions may need clarification.
- Local single-process application, not a large-file warehouse or hosted multi-user service. SQLite is the only configured database engine. Browser storage holds private upload access shortcuts; clearing it removes those shortcuts.
- Suggestions identify checks, not causal conclusions. Source definitions determine whether periods, flows and stock measurements are comparable.

## Feature-by-feature Git history

The existing `main` history is preserved. The migration is developed on `feat/node-express-backend`, with actual focused commits:

1. `6f3795a` — Express/SQLite foundation.
2. `77b4565` — private CSV upload and unit-aware review.
3. `fb90cd9` — overview analytics and evidence-backed suggestions.
4. `0fc43a3` — dataset-scoped Gemini planning and answers.
5. `4d81faa` — Node-only startup and retirement of the Python runtime.
6. `11277ea` — generated-answer dataset origin safeguard.

Documentation follows in its own commit. No original commit dates or published history have been rewritten.
