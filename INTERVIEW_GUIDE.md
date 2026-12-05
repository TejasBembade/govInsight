# GovInsight interview guide

## What to demonstrate

GovInsight makes heterogeneous CSV datasets easier to understand through four screens: Overview, Datasets, AI Assistant and Suggestions. It keeps input and navigation simple while preserving correct calculations and private upload access.

Start with `./run-local.sh`. Review MGNREGA, PMAY or Jal Jeevan Mission in one click. These three built-in CSVs contain synthetic numbers and are labeled accordingly. Open the assistant, select a dataset, ask a numerical or review question and show the source/calculation. Switch datasets to demonstrate context isolation. Upload a generic CSV with missing values and show its review, questions and suggestions without writing scheme-specific code.

## Implementation

React/Vite and React Router provide four compact pages. Recharts plots backend results; Lucide supplies icons; Axios calls Express. `csv.js` parses CSV, checks shape/limits, identifies numeric columns, preserves missing values, detects duplicates and computes review/suggestions. `workspace.js` manages private uploads and overview. `assistant.js` turns questions into validated JavaScript operations, computes results, and optionally asks Gemini to explain the evidence. It does not execute generated code or SQL.

Node's built-in SQLite API persists private upload records: filename, storage path, SHA-256, tracking token and metadata. Existing scheme/publication tables remain untouched, and old private CSV tokens still work through a read-only adapter. The compact API does not publish uploads or expose the retired Python administrator/publication routes. Private analyses require the random per-upload capability token. The browser saves those access shortcuts locally.

Money normalizes only when column headings explicitly specify INR/lakh/crore. Different financial stages are separate. Utilization uses the same rows for numerator and denominator, with known expenditure and positive allocation. Unknown units remain unspecified. Missing values stay null. Exact duplicates are excluded transparently. Percentage indicators use means rather than meaningless sums; cumulative/snapshot overall queries use the latest period.

For familiar questions the assistant uses deterministic matching. For unfamiliar phrasing Gemini receives column metadata and proposes a structured plan. Zod validates fixed operations, existing columns, bounded filters and output limits. JavaScript performs the calculations locally. A second optional model step produces concise wording from calculated evidence; unsupported numerical additions trigger the local answer. The UI always shows the selected source and can display calculation tables. Dataset changes cancel pending requests and discard the previous conversation.

## Thirty questions and answers

1. **What problem does this project solve?** It lets users review, compare and ask questions about different CSV schemas without manually writing an analysis script for each file.

2. **Why only four tabs?** The current scope prioritizes a short demonstration: see major numbers, review a file, ask about it and inspect suggestions.

3. **What inputs are supported?** UTF-8 CSV with a single unique header row. The active upload API rejects Excel, PDF and other formats.

4. **Are the example statistics official?** No. The three built-in examples are explicitly synthetic. Retained official source files have separate provenance and are not automatically published.

5. **Is this MERN?** It uses React, Express and Node with SQLite replacing MongoDB. This keeps one application language while avoiding a separate database server for a small local project.

6. **What is SQL used for now?** SQLite stores upload metadata and private access tokens using prepared statements. CSV values are calculated locally in JavaScript. Existing publication tables are preserved without changing their totals.

7. **Does uploading require login?** No. An upload gets a random tracking token, and that token authorizes access to its private analysis.

8. **Can another user guess an upload ID?** An ID alone is insufficient. The server requires the matching private token and uses constant-time token comparison.

9. **Can a request select an arbitrary server file?** No. Dataset references resolve only a fixed example ID or a validated submission ID with its token; file paths are not accepted from requests.

10. **What if browser storage is cleared?** The CSV remains on the server, but the browser loses its saved ID/token shortcut. The current UI has no account-based recovery system.

11. **How are different headings understood?** Normalized aliases identify known financial/dimension fields. Other numeric columns are inferred from their actual parseable values, allowing generic CSV analysis without a new schema for every file.

12. **How are monetary units handled?** Explicit INR/lakh/crore headings determine conversion factors of 1, 100,000 and 10,000,000. Unknown units remain source values with an unspecified-unit warning.

13. **Why not infer every amount as rupees?** That can introduce errors of many orders of magnitude. The source must establish the unit.

14. **What happens to missing values?** Missing cells are counted and retained. Statistics use reported numeric values; all-missing sums remain unavailable instead of zero.

15. **How are invalid numbers handled?** Nonfinite, extreme, malformed and unsupported negative financial values are excluded from numeric evidence and reported as quality issues.

16. **What happens to duplicates?** Exact repeated rows remain in the original preview but are explicitly excluded from calculated totals. No original file is rewritten.

17. **How is utilization calculated?** One hundred times matched expenditure divided by matched positive allocation. It is a weighted aggregate over comparable rows, not the average of state percentages.

18. **Why keep allocated and released funds separate?** They represent different stages. The assistant selects the requested field and does not substitute expenditure when a release value is missing.

19. **How are percentage indicators aggregated?** As means, with the averaging interpretation made explicit; source weights are not invented. They are not summed as if they were counts.

20. **How are cumulative snapshots handled?** Recognized cumulative/snapshot files use the latest reporting period for overall counts/comparisons, avoiding addition of successive stock measurements. Trends can show periods separately.

21. **Why ask the user to select a dataset first?** It establishes an explicit source boundary and prevents a question about one file from being answered with another file's values.

22. **What happens when the dataset changes during a request?** The frontend aborts the old request and remounts chat state for the new dataset, preventing an old response from appearing under the new source.

23. **What questions work locally?** Summaries, column lists, row counts, totals, averages, rankings, region comparisons, period trends, utilization and missing/duplicate checks.

24. **What does Gemini do?** It can interpret unfamiliar question phrasing into structured operations and write a concise explanation from calculated evidence.

25. **Can Gemini execute arbitrary code or SQL?** No. Plans select from fixed operations and aggregations with validated columns, filters and limits. Ordinary JavaScript functions perform the calculation; model output is never evaluated.

26. **What is sent to the external model?** Necessary schema metadata, the user's question and nonpersonal calculated evidence. Raw previews, full datasets and personal row samples are not sent for planning/wording.

27. **How are generated numerical claims checked?** Numerical literals in generated wording must appear in the provided calculated evidence. Otherwise the system uses the deterministic answer, while the calculation table remains inspectable. This is a guard, not proof of universal language-model correctness.

28. **What works if the API key or quota is unavailable?** Review, overview, suggestions and familiar numerical questions still work locally. Ambiguous questions may need a clearer column/operation until the provider is available.

29. **What do suggestions mean?** A local evidence rule found a missing value, duplicate, unclear unit or financial pattern. Suggested checks are not proof of policy failure or wrongdoing.

30. **What are the main limitations and future improvements?** The app is a local single-worker CSV tool with bounded files and a limited query plan. Future work could add stronger semantic evaluation, optional private account recovery and richer source/period definitions while keeping the visible workflow compact.

## Validation

Read PROGRESS.md for current executed checks. Backend tests use temporary databases and provider stubs. Browser checks cover the four-tab flow and dataset switching; separate small live calls verify the configured Gemini integration. No broad answer-accuracy claim follows from a few smoke questions.
