# GovInsight — current status

Updated 5 December 2026. The application has been simplified around the user's latest request. The active interface has **four compact tabs** and accepts **CSV only**.

## Completed

- **Overview:** major financial totals, weighted utilization, state/dataset comparison, trends and available indicators. Generic CSVs show numeric summaries and category counts instead of invented financial KPIs.
- **Datasets:** the three existing synthetic examples (MGNREGA, PMAY, Jal Jeevan Mission) have one-click review. A single CSV upload form immediately opens private review, original preview and quality checks. No source URL, description, login or approval step is needed for personal analysis.
- **AI Assistant:** explicitly asks which dataset to use. Questions use only that CSV; uploaded files require their private tracking token. Dataset switching cancels pending requests and clears the conversation. Calculated evidence and source filenames are shown.
- **Suggestions:** concise evidence-backed checks for the selected file, including missing entries, duplicates, invalid numbers, unknown units and financial patterns.
- Removed the old map, scheme explorer, source registry, mode selector, administrator workspace and PDF/Excel input from the main interface. Removed unused frontend map dependencies and retired the previous browser scenarios.
- Existing source files, official provenance and published database records are preserved. Older protected APIs remain hidden from public API documentation for compatibility; private workspace uploads never publish records.
- README, API guide and the 30-question interview guide now describe the compact interface.

## Verification

- **94 backend tests pass** (7.57 s in the final run). This includes 35 new workspace/selected-dataset tests plus 59 compatibility/security/calculation checks. Tests use temporary SQLite/storage and stub or disable the external provider.
- **3 Chrome browser scenarios pass** (3.8 s in the final run): all four tabs, all three example reviews, overview dataset filtering, suggestions, mobile navigation/no horizontal overflow, real CSV upload/private review, required assistant selection, source-scoped chat UI, switching/reset, and PDF/Excel rejection. Assistant responses are stubbed in browser tests to avoid provider variability; numerical execution is tested separately on the backend.
- **Frontend production build passed**, 2,073 modules; the map bundle is gone. Final recorded build: 2.09 s.
- **Live Gemini financial answer passed:** selected PMAY example only; HTTP 200, `llm_used=true`, highest-state expenditure matched locally calculated evidence, correct filename citation; 3.14 s for that request.
- **Live unfamiliar-schema planning passed:** a private synthetic CSV with Period/Area/Funding was interpreted into a validated trend of Funding by Period, filtered to Orchard. Local results were 10 in 2023 and 25 in 2024; an unrelated value of 999 was excluded. Units stayed unspecified rather than guessed. The final end-to-end workspace API request returned HTTP 200 and `llm_used=true` with those exact filtered values.
- The unfamiliar-schema check caught model responses omitting required planning fields or exceeding the output limit. The schema/prompt now requires a complete plan, clamps presentation limits to 20, and still rejects unsupported operations/unknown columns. Regression coverage includes this limit handling.
- Desktop/mobile screenshots were visually checked under ignored `frontend/test-results/`. Temporary browser/live-test uploads were then removed; existing published records and user files were preserved.
- Startup and `.env` preserve the configured Gemini key. The key is not printed, exposed by the frontend or committed.

These are executed feature/integration checks, not a claim of universal language-model accuracy. The final running server is left on http://localhost:5173 with API on http://127.0.0.1:8000.

## Important behavior

- Examples are explicitly synthetic and remain available without loading demo data or modifying SQL records.
- Uploaded CSVs remain private submissions. The browser stores the ID/token shortcut; there is no public private-file list. File paths cannot be supplied by clients.
- Monetary conversion requires explicit INR/lakh/crore headings. Allocation, sanction, release and expenditure are distinct. Unknown units are disclosed, not guessed.
- Missing values stay missing; all-missing totals are unavailable. Exact duplicates are explicitly excluded from calculations without rewriting original files.
- Utilization uses matched known expenditure and strictly positive allocation. Percentage indicators use means. Overall cumulative/snapshot questions use the latest period.
- Common questions use local matching; unfamiliar phrasing can use Gemini's structured planning. Pydantic validates fixed Pandas operations, column names, filters and bounds. Generated code/SQL is never executed.
- Grounded wording receives calculated evidence, not raw CSV previews/personal row samples. Unsupported numerical additions fall back to the calculated answer. Raw preview output remains local to the authorized requester.
- Unavailable regions, reporting periods or metrics produce an explanation/clarification instead of substituting overall or unrelated figures.

## Run and check

```sh
./setup.sh
./run-local.sh
```

Open http://localhost:5173. The three examples are ready immediately. No login is required in the compact interface. Keep `.env` private and restart after key/configuration changes.

```sh
backend/.venv/bin/python -m pytest -q
(cd frontend && npm run build)
# App running; installed Google Chrome required:
(cd frontend && npm run test:e2e)
```

Active API: SIMPLE_API.md. Backend analysis: `services/workspace.py`; dataset chat: `services/ai/dataset_chat.py`. The older `backend/demo.py` / `backend/measure.py` and `docs/MEASUREMENTS.json` describe the retained initial publication demonstration; they are not required for the current workspace.

## Limits

- Local single-worker application; default CSV limits: UTF-8, one unique header row, 10 MB, 50,000 rows and 150 columns. No PDF/Excel input or OCR in the interface.
- The assistant offers bounded analytics rather than unrestricted SQL or arbitrary external knowledge. Ambiguous requests may need a column/period clarification. General language-model accuracy and future quotas are not guaranteed.
- Source definitions still determine whether flows, stocks, regions and reporting periods are comparable. Suggestions recommend investigation, not causal conclusions.
- Browser storage holds upload access shortcuts; clearing it removes those shortcuts. There is no account-based private-file recovery UI.
- SQLite is verified; MySQL remains configurable but untested. Existing official datasets/provenance are retained separately and are not silently loaded as examples.

No known blocking defect remains in the verified four-tab workflow. Future work should preserve this scope and simplicity.
