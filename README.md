# GovInsight

**Understand a CSV, review the main numbers, ask questions, and decide what to investigate next.**

GovInsight is a government budget and scheme analytics project with four compact screens: **Overview, Datasets, AI Assistant, and Suggestions**. Start with one of three built-in examples or upload your own CSV. The app calculates results from the selected file and shows the evidence behind its answers and recommendations. Generic CSVs work too, even when they contain no government or financial fields.

Optionally attach **multiple supporting scheme PDFs** to your uploaded dataset. The assistant retrieves relevant PDF passages and answers with document names and page citations. Numerical analytics, dashboard figures and recommendations continue to use the CSV alone.

The application uses **React + Node.js + Express**, with **SQLite** for storage and **optional Google Gemini assistance**. It uses the React, Express and Node parts of MERN with SQLite replacing MongoDB, so running the project requires no separate database service.

> The three built-in datasets contain invented demonstration values. They are labeled synthetic and must not be presented as official government statistics.

## Contents

- [Getting started](#getting-started)
- [The four screens](#the-four-screens)
- [Built-in and retained datasets](#built-in-and-retained-datasets)
- [Preparing your CSV](#preparing-your-csv)
- [How calculations work](#how-calculations-work)
- [How the AI assistant works](#how-the-ai-assistant-works)
- [Supporting PDFs and RAG](#supporting-pdfs-and-rag)
- [How recommendations work](#how-recommendations-work)
- [Architecture and technology](#architecture-and-technology)
- [Storage and privacy](#storage-and-privacy)
- [Project structure](#project-structure)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Testing and verification](#testing-and-verification)
- [Troubleshooting](#troubleshooting)
- [Scope and limitations](#scope-and-limitations)
- [A short project demonstration](#a-short-project-demonstration)
- [Further reading](#further-reading)

## Getting started

### Requirements

- **Node.js 22.13 or newer**, with npm. The project has been verified on Node 22.16.0.
- Git, if you are cloning the repository.
- A Bash-compatible terminal for the supplied setup/start scripts, such as Terminal on macOS or a Linux shell. On Windows, use WSL or the separate npm commands below; native Windows setup has not been verified.
- Internet access to install dependencies. A Gemini key and provider access are required for PDF embeddings and generated document answers; CSV analytics work without a key.

### Install and run

```sh
git clone https://github.com/TejasBembade/govInsight.git
cd govInsight
./setup.sh
./run-local.sh
```

If you already have the project, run the last two commands from its root directory.

| Service            | Default address                  |
| ------------------ | -------------------------------- |
| React application  | http://localhost:5173            |
| Express API health | http://127.0.0.1:8000/api/health |

`setup.sh` installs backend and frontend dependencies using their lockfiles, creates a private `.env` from `.env.example` only when needed, and initializes SQLite. It preserves an existing `.env`, including your Gemini key. The examples are read directly from the repository; no demo import, account or login is needed.

`run-local.sh` starts both services, checks the ports first, and stops its own services when you press **Ctrl+C**. It reads configuration as data rather than executing `.env` as shell commands.

### Run each service separately during development

In one terminal:

```sh
npm --prefix backend run dev
```

In another:

```sh
npm --prefix frontend run dev
```

The backend restarts when its imported JavaScript files change; Vite refreshes frontend changes. These commands use the default ports unless configured in their environments. Use `./run-local.sh` when you want both ports from the root `.env` passed to the services together.

## The four screens

| Screen           | What you can do                                                                                                                                               | What you learn                                                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| **Overview**     | Select all three examples, a single example, or a private uploaded CSV. Inspect totals, comparisons, trends and indicators.                                   | The major financial patterns or, for generic files, numeric summaries, categories and quality counts. |
| **Datasets**     | Review an example or upload a CSV with optional supporting PDFs. Inspect the CSV review, add further PDFs and retry failed indexing. | What the CSV contains, its quality, and which supporting PDFs are ready for questions. |
| **AI Assistant** | Choose a dataset, ask questions, and open **View calculated evidence** or **View PDF evidence**. | Numerical answers from the selected CSV and scheme explanations with PDF names and page citations. |
| **Suggestions**  | Choose a dataset and read up to 10 prioritized recommendations, each with evidence and a practical next step. Follow the link back to its review.             | Which data-quality, funding, delivery or coverage checks deserve attention.                           |

An uploaded file becomes available for private review immediately. Links from its review open the same file in the overview, assistant or suggestions. Switching the assistant's dataset starts a fresh conversation and cancels the previous pending request.

Generic CSVs do not need allocation or expenditure columns. The app shows the measures actually available rather than adding financial KPIs to unrelated data.

## Built-in and retained datasets

The three one-click examples deliberately use different headings and monetary units to demonstrate normalization.

| Example            | File                                                        | Financial headings use | Output indicator      |
| ------------------ | ----------------------------------------------------------- | ---------------------- | --------------------- |
| MGNREGA            | [synthetic_mgnrega.csv](data/samples/synthetic_mgnrega.csv) | INR                    | Person-days generated |
| PMAY               | [synthetic_pmay.csv](data/samples/synthetic_pmay.csv)       | Lakh INR               | Houses built          |
| Jal Jeevan Mission | [synthetic_jjm.csv](data/samples/synthetic_jjm.csv)         | Crore INR              | Tap connections       |

Each example contains **12 rows**, covering **six states** across **2023–24 and 2024–25**: **36 rows** in the combined example overview. Every numerical value is invented for demonstration. Outputs such as houses and person-days keep their own metric names and units; they are not added into one cross-scheme outcome total.

The repository also retains official source extracts, originals and provenance under `data/samples/official/` and [data/SOURCES.md](data/SOURCES.md). These are separate from the examples and are not automatically included in dashboard totals. Read each source's period, units and limitations before analyzing its upload-ready CSV. Some retained source instructions describe the former administrator workflow; the current interface uses CSV upload for private analysis.

Historical Excel and map assets remain for provenance or earlier development. Excel is not an upload format. PDFs are supported as optional attachments to privately uploaded CSVs, not as numerical datasets. Shared synthetic examples cannot be modified; upload your own CSV copy to associate private scheme documents.

## Preparing your CSV

### File requirements

| Requirement    | Current behavior                                                                               |
| -------------- | ---------------------------------------------------------------------------------------------- |
| Format         | One UTF-8 `.csv` file per upload; a UTF-8 BOM is supported.                                    |
| Headers        | One header row, nonempty unique names, up to 255 characters per heading.                       |
| Shape          | Every row must have the same number of fields as the header.                                   |
| Size           | 10 MB by default. The current upload form also enforces 10 MB.                                 |
| Rows           | Up to 50,000 data rows by default.                                                             |
| Columns        | Up to 150.                                                                                     |
| Quoting        | Quoted commas, escaped quotes and multiline cells are supported.                               |
| Missing values | Blank cells and recognized missing markers such as `NA`, `N/A`, `null` and `-` remain missing. |

If you use Excel or another spreadsheet tool, export the data as **CSV UTF-8** before uploading. Include a unit in financial headings when the source establishes it. Quote numbers that contain commas, for example `"1,20,000"`, so the commas do not create extra fields.

### A generic example

Save this as `example.csv` and upload it:

```csv
Product,Units,Score
A,10,8
B,20,
A,5,6
```

Questions you can try:

| Question                   | Expected calculation                              |
| -------------------------- | ------------------------------------------------- |
| What is the total Units?   | `10 + 20 + 5 = 35`                                |
| What is the average Score? | `(8 + 6) / 2 = 7`; the missing score is excluded. |
| How many rows are there?   | `3` unique rows.                                  |
| Are there missing values?  | One missing cell in `Score`.                      |

The two `A` rows are not duplicates: their other values differ.

### A financial example

The following numbers are also invented for explanation:

```csv
State,FY,Budget Allocated (lakh),Expenditure (lakh),Funds Released (lakh),Houses Built
Odisha,2024-25,100,40,80,20
Kerala,2024-25,50,45,50,30
```

The recognized financial values are converted to INR for calculations. `Houses Built` remains a count. Try asking for total expenditure, utilization, a state comparison or houses built.

### Useful headings

The backend recognizes aliases such as `State`, `State Name` and `Region`; `Financial Year`, `FY` and `Reporting Period`; and financial fields such as `Budget Allocated`, `Funds Allocated`, `Actual Expenditure`, `Utilized Funds` and `Funds Released`. Other columns can still be analyzed by their actual names when their values support numeric analysis.

Identification is conservative. An unrecognized or ambiguous scheme is shown as **Not identified** rather than assigned an invented identity. Known identifier and personal-information headings are excluded from ordinary additive metrics.

## How calculations work

The backend performs calculations in JavaScript. The frontend displays those results, and Gemini can help interpret a question or explain the computed evidence.

### Financial stages stay separate

| Field       | Meaning in this project                                    |
| ----------- | ---------------------------------------------------------- |
| Allocation  | Budget assigned, as reported by the source.                |
| Sanction    | An approved monetary amount, when a matching field exists. |
| Release     | Funds reported as released.                                |
| Expenditure | Spending or utilization reported in the selected CSV.      |

A release total is not substituted for expenditure. A count such as **Houses Sanctioned** is an outcome indicator, not a sanctioned monetary amount. The source's definitions remain authoritative.

### Explicit units determine conversion

| Heading specifies | Factor used to normalize to INR |
| ----------------- | ------------------------------- |
| INR / rupees      | `1`                             |
| Lakh              | `100,000`                       |
| Crore             | `10,000,000`                    |

For example, `40` in `Expenditure (lakh)` becomes **4,000,000 INR**. The original CSV retains its original values. If a financial heading does not establish units, the values retain **unspecified source units** and do not create a guessed INR total or utilization ratio.

The interface may display normalized money in lakh or crore for readability. That display choice does not change the underlying INR calculation.

### Utilization is weighted over matched rows

```text
Utilization (%) = 100 × sum(matched expenditure) / sum(matched allocation)
```

A row participates only when it has known expenditure and a strictly positive, comparable allocation. Using the financial example above:

```text
Odisha: 40 / 100 = 40%
Kerala: 45 / 50 = 90%
Combined: (40 + 45) / (100 + 50) × 100 = 56.67%
```

A simple average of the two percentages would give equal weight to unequal budgets. GovInsight uses the combined matched amounts. If a row has a known allocation but missing expenditure, it can contribute to the allocation total while being excluded from both sides of utilization; the headline totals and the ratio can therefore use different row sets.

### Missing values, duplicates and indicators

- Missing values are not filled with zero or an average. An all-missing numeric total is unavailable (`null`), displayed as a dash where appropriate. A reported zero remains zero.
- Invalid numeric values, including nonfinite amounts and unsupported negative financial values, are excluded with quality notes.
- Exact duplicate rows remain in the original preview but are excluded from calculated totals. Row and quality counts still describe the original file where labeled.
- Percentage indicators use an arithmetic mean unless a supported operation specifies otherwise; population weights are not invented.
- Outcome indicators are returned as named metric entries with a value, unit and aggregation, allowing different schemes to retain different measures.
- Recognized `cumulative`/`snapshot` files use the latest period for outcome indicator summaries and recommendations. Overall assistant aggregation/comparison questions also apply a latest-snapshot filter unless a period is explicitly selected. Trends can show periods separately.

Snapshot recognition relies on filename/metadata and recognized period fields. Financial overview totals still describe the file's financial rows; prepare a consistent reporting scope rather than combining overlapping cumulative financial snapshots. Source definitions determine whether any count or monetary series can safely be added.

## How the AI assistant works

### Example questions

- “Summarize this dataset.”
- “What is the total expenditure?”
- “Which state has the highest expenditure?”
- “Compare expenditure in Maharashtra and Haryana.”
- “Show expenditure by year.”
- “What is the fund utilization percentage?”
- “Are there missing values or duplicates?”
- “What are the columns?”

For an unfamiliar file, use its actual column names, such as “What is the average Score?”. If the selected CSV lacks a requested measure, region or period, the assistant explains the limitation or asks for clarification.

### From question to answer

1. **Select the source.** Each request names exactly one dataset. Private uploads also require the matching tracking token.
2. **Choose an operation.** Familiar phrasing is handled locally. For unfamiliar phrasing, configured Gemini can propose a structured plan from safe column metadata and recent user questions.
3. **Validate the plan.** Zod and explicit checks validate the operation, column names, filters and output bounds.
4. **Calculate locally.** Fixed JavaScript functions filter, group and aggregate the selected CSV. No model-generated code or SQL is evaluated.
5. **Optionally explain the evidence.** Gemini can turn computed facts into a short answer. Added numerical literals must be present in the supplied evidence; unsupported additions trigger the calculated answer. Example/upload source-label checks also guard generated wording.
6. **Show the source and result.** The UI displays the filename and an expandable evidence table where applicable.

A plan is structured data, for example:

```json
{
  "operation": "rank",
  "column": "Actual Expenditure (INR)",
  "group_by": "State",
  "aggregation": "sum",
  "filters": [],
  "ascending": false,
  "limit": 1,
  "clarification": ""
}
```

Supported operations are summary, aggregate, rank, trend, compare, missing, distinct, count, preview, utilization and clarify. Aggregations include sum, mean, median, minimum, maximum and count. Output is bounded to 20 results; original row previews are limited to eight.

This CSV path remains structured analysis with optional language assistance. Supporting PDFs add a separate RAG path with vectors in the same SQLite database. No model training or unrestricted SQL agent is involved. Conversation state is local to the current chat, and switching datasets clears it.

### With and without Gemini

| Capability                          | No Gemini key                           | Configured, available Gemini                 |
| ----------------------------------- | --------------------------------------- | -------------------------------------------- |
| Review, overview and suggestions    | Available locally                       | Available locally                            |
| Familiar numerical/review questions | Local matching and calculations         | Local calculations, with optional AI wording |
| Unfamiliar question interpretation  | May ask for clearer columns or phrasing | Can use a validated model-proposed plan      |
| Supporting PDF upload              | Saves extracted text for later indexing | Generates and persists document embeddings during upload |
| Scheme questions                   | Explains indexing/provider requirements | Retrieves PDF evidence and generates page-cited answers |
| Provider timeout or quota failure   | No provider dependency                  | Falls back to local results or clarification |

The configured key enables provider requests; it does not guarantee that a particular request will succeed or that every generated interpretation is correct. The evidence table remains the place to inspect the calculation.

## Supporting PDFs and RAG

### Using it

1. Set `GEMINI_API_KEY` in the root `.env`, then restart the app. The default text embedding model is `gemini-embedding-001`; generation uses the existing `GEMINI_MODEL`.
2. Open **Datasets**, choose a CSV and optionally select several files in **Supporting PDFs (optional)**. Submit with **Upload CSV**. Existing uploaded datasets also have an **Add supporting PDFs** field in their review.
3. Check the **Supporting PDFs** list. **Ready for questions** means text and embeddings were saved. **Indexing needed** means the PDF text is saved but requires a key, restored provider access, or reindexing after an embedding-model change. Use **Retry indexing** after fixing the configuration. Reattaching the same PDF to the same dataset does not duplicate or recharge its index.
4. Open **Ask about this CSV** and ask a numerical question, a document question, or both. Inspect the source line, calculated table and expandable PDF passages.

| Question | Evidence path |
| --- | --- |
| “What is total expenditure?” | Existing CSV analytics; no PDF retrieval. |
| “Who is eligible for this scheme?” | Supporting PDF retrieval and cited explanation. |
| “What is total expenditure and explain the scheme eligibility criteria?” | Exact CSV calculation plus a separate PDF explanation. |

### Pipeline and storage

```mermaid
flowchart TD
    Upload["Private CSV + optional PDFs"] --> Extract["PDF.js: text by original page"]
    Extract --> Chunks["1200-character chunks, 150-character overlap"]
    Chunks --> Embed["Gemini document embeddings: 768 dimensions"]
    Embed --> Store["Existing SQLite: documents, chunks and vector BLOBs"]
    Question["Selected dataset + question + private token"] --> Route{"Question route"}
    Route -->|"Numerical"| CSV["Existing CSV calculations"]
    Route -->|"Scheme / combined"| Query["Gemini query embedding"]
    Store --> Retrieve["Dataset-filtered cosine search: top 5"]
    Query --> Retrieve
    Retrieve --> Answer["Gemini: cited document answer"]
    CSV --> Display["Answer + CSV table + PDF evidence"]
    Answer --> Display
```

- **Extraction:** PDF.js runs in a bounded worker thread. Chunks stay within one original PDF page, so a citation uses its actual 1-based physical page number, including blank pages. The PDF itself is saved under a generated private filename.
- **Embedding:** the backend sends extracted chunk text to Gemini with `RETRIEVAL_DOCUMENT`, in batches of up to 32. Questions use `RETRIEVAL_QUERY`. The model must support these text retrieval task types. Returned vectors must have 768 finite values and nonzero length; they are normalized before storage.
- **Persistence:** `workspace_documents` stores dataset association, file hash, status and embedding model; `workspace_document_chunks` stores page text and float32 vector BLOBs. Both are additive tables in the existing database. Existing tables and legacy tokens remain intact.
- **Search:** `sqlite-vec` performs exact cosine search through `vec_distance_cosine` over the selected dataset's ready chunks. It uses ordinary indexed SQLite tables, rather than a separate service or approximate vector index. If the optional native extension cannot load or a native search fails, JavaScript computes cosine similarity over the same stored vectors. `RAG_VECTOR_SEARCH=javascript` explicitly exercises this fallback. Both paths select at most **5** passages; matches below cosine similarity **0.25** are excluded. This threshold is a retrieval filter, not a confidence guarantee.
- **Routing:** familiar analytical and scheme phrasing uses small local rules; ambiguous questions with attachments can use a validated Gemini classification. Combined answers preserve the deterministic CSV result and append a separately cited PDF answer. Retrieval results are never summed to calculate dataset totals.
- **Grounding:** Gemini supplies structured statements with passage IDs and exact supporting quotes. The server verifies IDs, quote inclusion and numerical literals, then constructs document names and page references from stored metadata. These checks improve traceability; they do not prove that every paraphrase follows logically from its quote. Review the displayed passages.

Verified locally on **Node 22.16.0**, built-in **SQLite 3.49.1**, **sqlite-vec 0.1.9**, and **PDF.js 6.5.438**. PDF.js supports the project's Node 22.13+ runtime. The extension is optional; no change of database driver or external storage is required. See [sqlite-vec's JavaScript integration](https://alexgarcia.xyz/sqlite-vec/js.html), its [ordinary-table cosine search](https://alexgarcia.xyz/sqlite-vec/features/knn.html), and [Gemini's embeddings API](https://aistudio.google.com/api-reference/embeddings).

### Limits and fallback

- Up to **5 PDFs per privately uploaded dataset**, **10 MB per PDF**, **200 pages**, **240,000 extracted characters** and **240 chunks per PDF**. Text extraction has a 30-second timeout and a 256 MB worker heap bound. The upload UI allows up to five minutes for extraction and synchronous indexing; provider requests time out after 25 seconds each.
- Selectable text is required. Scanned/image-only, unreadable or encrypted PDFs report a clear error; OCR is not included. PDF extraction preserves page references but cannot guarantee reading order for every complex table or multicolumn layout.
- An invalid attachment reports its own error while the valid CSV remains saved with its private token. Embedding failures retain extracted text and allow explicit retry; partial vectors are never marked ready. Successfully indexed PDFs remain available if another attachment fails. Changing the embedding model requires reindexing before vectors are compared.
- Without attached/indexed PDFs, scheme questions explain what is unavailable and combined questions still show CSV calculations. If query embedding fails, the assistant reports that PDF search is unavailable. If generation or citation validation fails after retrieval, it displays original retrieved excerpts with page references. When evidence does not establish an answer, the assistant abstains.
- Every document list, attachment, reindex and question request checks the dataset token first. Retrieval is limited to that dataset; there is no public attachment directory. PDF text is untrusted source material, never executable instructions, SQL or verified government truth.

PDFs provide context and source claims. They do not alter CSV preprocessing, financial units, dashboard analytics or the deterministic Suggestions tab, and cannot establish an unreported cause such as low awareness from low utilization alone.

## How recommendations work

Suggestions are **deterministic rules over the selected CSV**, so they work without Gemini and use no model quota. Each recommendation contains a title, a finding or check, priority, category, evidence and a practical next step. Results are ordered by priority and capped at **10**; a sparse file receives fewer supported recommendations.

| Evidence available                                                    | Possible recommendation                                                                  |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Missing cells, duplicates, invalid numbers or unclear financial units | Correct the source or establish its units before relying on totals.                      |
| Large matched allocation with low utilization                         | Review local approvals, release timing, staffing, procurement or reporting.              |
| Low utilization in a region                                           | Investigate awareness and application barriers alongside other possible delivery causes. |
| Comparable regional differences                                       | Compare delivery practices and verify differences in reporting or scope.                 |
| Release and expenditure fields                                        | Reconcile funding stages using rows where both values are known.                         |
| Comparable reporting periods                                          | Check persistent low utilization or budget growth against spending.                      |
| Spending and delivered-output counts                                  | Inspect spending per output on matched rows, without declaring waste or efficiency.      |
| Outcome counts without targets or coverage measures                   | Collect source-backed targets, eligible population or beneficiary coverage.              |

Low expenditure alone does not prove low public awareness, corruption, poor delivery or policy failure. For example, an outreach recommendation asks for surveys or application-process evidence before choosing a remedy. A release-minus-expenditure difference is not automatically an available cash balance.

Recognized snapshots use the latest reporting period for recommendation calculations, while quality checks still cover the whole file. A private file's suggestions require the same token as its review and assistant.

## Architecture and technology

```mermaid
flowchart TD
    Browser["Browser: React interface"] <--> API["Node.js / Express API"]
    API --> Workspace["Dataset selection and private token checks"]
    Workspace <--> SQLite["SQLite: upload metadata, PDF chunks and vectors"]
    Workspace --> Files["Built-in or private CSV file"]
    Files --> Calculations["JavaScript parsing and calculations"]
    Calculations --> Suggestions["Local recommendation rules"]
    API --> Assistant["Dataset assistant: validated plans"]
    Assistant --> Calculations
    Assistant <-->|"Schema and computed evidence"| Gemini["Optional Gemini REST API"]
    Assistant --> RAG["Dataset-scoped PDF retrieval"]
    RAG <--> SQLite
    RAG <-->|"Extracted PDF text, query embeddings and passages"| Gemini
```

The browser calls relative `/api` URLs. During development, Vite proxies those requests to Express on port 8000. Express resolves the selected file, checks private access, computes results and returns JSON. SQLite stores file metadata; CSV values are read and analyzed locally on the backend.

| Technology                      | Role                                                              |
| ------------------------------- | ----------------------------------------------------------------- |
| React, React Router and Vite    | Components, four-screen navigation and development/build tooling. |
| Tailwind/CSS and Lucide         | Styling, responsive layouts and icons.                            |
| Recharts                        | Financial comparisons, trends and generic charts.                 |
| Axios                           | Requests, timeouts and request cancellation.                      |
| Node.js and Express             | HTTP API, upload handling and application runtime.                |
| Zod                             | Request and analytics-plan validation.                            |
| Built-in `node:sqlite`          | Persistent metadata through prepared SQL statements.              |
| PDF.js (`pdfjs-dist`)           | Page-aware local PDF text extraction. |
| `sqlite-vec` (optional)         | Cosine similarity search over persistent SQLite vector BLOBs; JavaScript fallback. |
| Built-in file/crypto/fetch APIs | CSV storage, random IDs/tokens, SHA-256 and provider requests.    |
| dotenv and CORS                 | Server configuration and allowed browser origins.                 |
| Node test runner and Playwright | Backend regression tests and browser workflows.                   |

SQLite suits this local project because it is a single file with no separate server, credentials or ORM. The backend has five required direct npm dependencies: Express, Zod, dotenv, CORS and PDF.js, plus optional `sqlite-vec`. No external vector database or paid storage service is used. Gemini requests remain subject to the configured account's quota and pricing.

## Storage and privacy

| Location              | What is stored                                                    |
| --------------------- | ----------------------------------------------------------------- |
| `data/samples/`       | Tracked synthetic example CSVs and retained source fixtures.      |
| `data/uploads/`       | Private uploaded CSV files under generated names; ignored by Git. |
| `data/documents/`     | Private supporting PDFs under generated names; ignored by Git. |
| `data/govinsight.db`  | SQLite upload metadata, PDF text/chunks and embedding vectors by default; ignored by Git. |
| Browser local storage | Recent upload IDs, names and private tracking tokens.             |
| Root `.env`           | Server-side settings and Gemini key; ignored by Git.              |

The `workspace_uploads` table stores `id`, `tracking_token`, `filename`, `file_path`, `file_hash`, `metadata_json` and `created_at`. It does not import every CSV record into a SQL table. Explicit monetary values are normalized to INR during calculation, leaving the original file unchanged.

An upload receives a random private tracking token. Later review, overview, assistant, suggestions and document requests require the matching ID/token pair. Token comparison uses constant-time comparison. Clients cannot request arbitrary server file paths, and the catalog lists only the three examples.

Private access is based on possession of the token rather than an account login. The browser retains up to 40 recent upload shortcuts. Clearing storage, changing browsers or losing a token removes that browser's access shortcut; there is no account-based recovery interface. Tokens and local files are not application-encrypted, so filesystem and browser access remain part of the local trust boundary.

Uploading never publishes data or changes previously published financial records. Existing database tables/files are preserved, and a read-only adapter supports private CSV tokens from the earlier Python version. The retired administrator/publication routes are not served by the current runtime.

When Gemini is used, necessary column metadata, the user's question/recent questions and eligible computed evidence may leave the machine. Full CSVs and raw CSV preview rows are not automatically sent. For supporting PDFs, **all extracted text is sent for embedding**, and up to five retrieved passages are sent for answers. PDF text is not automatically anonymized: attach documents suitable for this processing. Original files, extracted text and vectors are stored locally and remain token-protected through the API; sending text to Gemini is external processing, not publication. Personal-column screening in the CSV path is not a complete anonymization system. The Gemini key stays on the backend and is not embedded in the frontend bundle.

For a local backup, stop the app and preserve the SQLite database, `data/uploads/` and `data/documents/`. Keep configuration and token-bearing backups private; a database backup contains PDF text and embeddings but not the original CSV or PDF files.

## Project structure

```text
govInsight/
├── backend/
│   ├── src/
│   │   ├── server.js       # Listen on the API port; handle shutdown
│   │   ├── app.js          # Express app, middleware, health and errors
│   │   ├── routes.js       # Request validation, limits and endpoints
│   │   ├── config.js       # Root .env and runtime settings
│   │   ├── storage.js      # SQLite upload metadata and old-token lookup
│   │   ├── csv.js          # CSV parsing, units, grouping and profiles
│   │   ├── workspace.js    # Examples, private uploads and overview
│   │   ├── suggestions.js  # Prioritized recommendations and actions
│   │   ├── assistant.js    # Question planning and local execution
│   │   ├── rag.js          # Question routing, PDF answers and citation checks
│   │   ├── documents.js    # Private PDF attachments, indexing and retry
│   │   ├── document-store.js # SQLite vectors, native cosine search and fallback
│   │   ├── pdf.js          # Bounded extraction worker and page-aware chunking
│   │   ├── pdf-worker.js   # PDF.js extraction in a worker thread
│   │   ├── provider.js     # Optional Gemini requests and safe failures
│   │   └── run-local.js    # Start/stop both owned development services
│   ├── test/              # Temporary-storage regression tests
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── App.jsx        # Navigation, shared workspace and upload shortcuts
│   │   ├── Overview.jsx   # Main figures and charts
│   │   ├── Datasets.jsx   # CSV upload and review
│   │   ├── Documents.jsx  # Supporting PDF fields, status and indexing retry
│   │   ├── Assistant.jsx  # Selection, conversation and evidence
│   │   ├── Suggestions.jsx
│   │   ├── components.jsx # Reusable controls, cards and tables
│   │   ├── api.js         # Axios and value formatting
│   │   └── useResource.js # Data loading, cancellation and retry
│   ├── tests/             # Playwright browser scenarios
│   └── vite.config.js     # React build and development API proxy
├── data/
│   ├── samples/           # Three examples and retained official sources
│   ├── uploads/           # Private local uploads; untracked
│   ├── documents/         # Private supporting PDFs; untracked
│   └── SOURCES.md         # Provenance and source limitations
├── .env.example           # Safe configuration template
├── setup.sh
├── run-local.sh
├── SIMPLE_API.md          # Active API contract
├── INTERVIEW_GUIDE.md     # Thirty project questions and answers
├── PROGRESS.md            # Recorded implementation and verification
└── AGENTS.md              # Development rules
```

To read the code in a useful order, start with `App.jsx` and the four screens, then follow `routes.js` into `workspace.js`, `csv.js`, `suggestions.js` and `assistant.js`. Read `storage.js` for persistence and `provider.js` for the external AI boundary.

## Configuration

Copying `.env.example` is handled by setup. Edit the root `.env` and restart the backend after changes. Existing configuration takes precedence over the template.

| Variable                       | Default                                       | Purpose                                                   |
| ------------------------------ | --------------------------------------------- | --------------------------------------------------------- |
| `DATABASE_URL`                 | `sqlite:///./data/govinsight.db`              | Local SQLite file location.                               |
| `DATABASE_PATH`                | Unset                                         | Optional direct file-path override for `DATABASE_URL`.    |
| `BACKEND_PORT`                 | `8000`                                        | Express port.                                             |
| `FRONTEND_PORT`                | `5173`                                        | Vite port used by the launcher.                           |
| `CORS_ORIGINS`                 | `http://localhost:5173,http://127.0.0.1:5173` | Allowed browser origins.                                  |
| `GEMINI_API_KEY`               | Empty                                         | Optional server-side provider credential.                 |
| `GEMINI_MODEL`                 | `gemini-3.5-flash-lite`                       | Configured Gemini model name.                             |
| `GEMINI_EMBEDDING_MODEL`       | `gemini-embedding-001` | Text retrieval embedding model; changing it requires PDF reindexing. |
| `RAG_VECTOR_SEARCH`            | `auto` | Prefer sqlite-vec; `javascript` forces the portable cosine fallback. |
| `MAX_PDF_BYTES`                | `10485760` | Backend per-PDF byte limit; the UI caps PDFs at 10 MB. |
| `MAX_UPLOAD_BYTES`             | `10485760`                                    | Backend file-size limit, 10 MB.                           |
| `MAX_ROWS`                     | `50000`                                       | Backend data-row limit.                                   |
| `LOW_UTILIZATION_THRESHOLD`    | `60`                                          | Percentage below which low-utilization rules can apply.   |
| `REGIONAL_DISPARITY_THRESHOLD` | `30`                                          | Utilization gap in percentage points for regional checks. |

Optional Gemini configuration:

```dotenv
GEMINI_API_KEY=your-private-key
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

Use a model your key/account can access. Health's `llm_configured` field and the UI's **AI ready** label mean a key is configured; they do not perform a live quota or model-availability test. A provider request has a 25-second timeout and uses fallback behavior on failure.

Other database engines are not configured. Increasing the backend file-size setting alone does not raise the current frontend form's 10 MB limit. If you change ports, update browser origins as needed and use the launcher to keep the Vite proxy aligned.

## API reference

All responses are JSON except the multipart upload request. Application errors use `{ "detail": "message" }`.

| Method | Endpoint                     | Purpose                                                       |
| ------ | ---------------------------- | ------------------------------------------------------------- |
| GET    | `/api/health`                | Runtime/storage status and whether an AI key is configured.   |
| GET    | `/api/workspace/catalog`     | Three public synthetic example descriptors.                   |
| POST   | `/api/workspace/uploads`     | Upload one CSV in `file`, with optional repeated `documents` PDF fields. |
| POST   | `/api/workspace/documents`   | Add PDFs to an existing private dataset; multipart selection and `documents`. |
| POST   | `/api/workspace/documents/list` | List PDF metadata and indexing state for an authorized dataset. |
| POST   | `/api/workspace/documents/index` | Retry indexing using selection and `document_id`. |
| POST   | `/api/workspace/review`      | Summary, original preview, quality, measures and suggestions. |
| POST   | `/api/workspace/overview`    | Main totals, comparisons, trends and generic summaries.       |
| POST   | `/api/workspace/suggestions` | Up to 10 supported recommendations for the selected file.     |
| POST   | `/api/workspace/assistant`   | Dataset-specific question, answer, source and evidence.       |

Built-in IDs are `sample:mgnrega`, `sample:pmay` and `sample:jjm`. Only overview accepts `all-examples`. Private selections use `submission:<32-hex-character-id>` with their `tracking_token` in the JSON body.

Example review:

```sh
curl -X POST http://127.0.0.1:8000/api/workspace/review \
  -H 'Content-Type: application/json' \
  -d '{"dataset_id":"sample:mgnrega"}'
```

Example question:

```sh
curl -X POST http://127.0.0.1:8000/api/workspace/assistant \
  -H 'Content-Type: application/json' \
  -d '{"dataset_id":"sample:pmay","question":"Which state has the highest expenditure?","history":[]}'
```

Upload the generic file created earlier:

```sh
curl -X POST http://127.0.0.1:8000/api/workspace/uploads \
  -F 'file=@example.csv'
```

The upload returns HTTP 201, its private ID/token and an initial review. Assistant responses contain `answer`, `llm_used`, `notice`, `sources`, an optional `result` table and `followups`.

Validation errors use 422; missing/wrong private access uses 403; invalid references use 404; oversized uploads use 413; request throttling uses 429. Assistant questions are limited to 2–2,000 characters with up to 12 history messages. Current per-IP limits are 30 uploads/hour and 20 assistant requests/minute, tracked in the server process.

See [SIMPLE_API.md](SIMPLE_API.md) for response fields and detailed contracts. The API is documented in Markdown; the retired FastAPI `/docs` page is not part of Express.

## Testing and verification

Run from the project root:

```sh
npm --prefix backend test
npm --prefix frontend run build
```

For the existing browser scenarios, install Google Chrome and start the app, then run:

```sh
npm --prefix frontend run test:e2e
```

For the complete suite, including deterministic PDF RAG browser scenarios, start the isolated test server in one terminal:

```sh
node backend/test/serve-ui.js
```

In another terminal:

```sh
E2E_BASE_URL=http://127.0.0.1:15173 E2E_RAG=1 npm --prefix frontend run test:e2e
```

The isolated server uses a temporary database/upload directory and injected embedding/generation substitutes. PDF extraction, persistence, cosine retrieval, token checks, endpoints and UI are real; no Gemini key or external provider call is used. Ctrl+C stops its services and removes its temporary data. PDF browser scenarios are skipped unless `E2E_RAG=1` is set.

Playwright uses the installed Chrome channel and `http://127.0.0.1:5173` by default; `E2E_BASE_URL` can select a different running instance. Browser tests upload real test CSVs to that instance, so use temporary storage when you need to keep a working database untouched. Screenshots and retained failure traces are written under ignored `frontend/test-results/`.

The PDF RAG verification adds extraction, page-aware chunks, native/fallback search parity and persistence, top-five dataset isolation, routing, citations, indexing retry, model changes and provider failures to the existing CSV regressions. Exact current counts and live checks are recorded in [PROGRESS.md](PROGRESS.md). Browser coverage includes all existing scenarios plus multi-PDF upload, cited/combined answers, persisted attachments, invalid-PDF fallback and mobile evidence.

Separate live Gemini checks are recorded in [PROGRESS.md](PROGRESS.md), including an example financial ranking and a filtered trend from an unfamiliar CSV layout. These targeted checks do not establish universal AI accuracy. Historical Python test counts and `docs/MEASUREMENTS.json` describe the retired backend and should not be used as current Node performance claims.

## Troubleshooting

| Symptom                                         | What to check                                                                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Setup reports an unsupported Node version       | Run `node --version`; this backend requires 22.13+ for built-in SQLite support.                                               |
| SQLite prints an experimental warning           | This can occur on Node 22. Storage and persistence were verified on Node 22.16.0; it is separate from an application error.   |
| Dependencies or `.env` are missing              | Run `./setup.sh` from the project root.                                                                                       |
| A port is occupied                              | Stop the process you own or change the relevant port in `.env`. The launcher does not kill unrelated processes.               |
| UI stays on **Connecting** or API requests fail | Check backend terminal output and `/api/health`; confirm the API port and Vite proxy agree.                                   |
| UI shows **Local mode**                         | The backend has no Gemini key configured. Local analytics and suggestions still work.                                         |
| AI wording is unavailable                       | Check key, model access, network and quota, then restart after configuration changes. The notice explains the local fallback. |
| PDF says **Indexing needed**                    | Configure Gemini or restore quota/access, restart if configuration changed, then use **Retry indexing** in the dataset review. |
| PDF has no extractable text                     | Use a valid unencrypted PDF with selectable text; scanned PDFs need OCR outside this app. |
| Native vector extension is unavailable          | SQLite BLOB storage and JavaScript cosine search work automatically; inspect `rag.vector_engine` in `/api/health`. |
| A monetary total is missing                     | Check that exactly one relevant financial field is recognizable and its heading explicitly specifies INR, lakh or crore.      |
| The private token is missing or invalid         | Use the browser that retained the upload ID/token. There is no login-based recovery screen.                                   |
| Upload is rejected                              | Check extension, UTF-8 encoding, unique headers, row shape, size and limits. Export spreadsheets to CSV UTF-8.                |
| npm cannot reach its registry                   | Restore access, or use `NPM_CONFIG_OFFLINE=true ./setup.sh` only if all locked dependencies are already cached.               |
| Browser tests cannot launch                     | Install Google Chrome; the supplied Playwright config uses channel `chrome`.                                                  |

## Scope and limitations

This version is a local demonstration and analysis tool with a deliberately small workflow. Its implemented scope is CSV review, bounded numerical questions, supporting-PDF RAG, summaries and evidence-backed recommendations.

- Analysis is performed within one Node process and the configured CSV limits. It is not a large-file warehouse or a verified hosted multi-user deployment.
- Questions use one selected dataset: its CSV plus its own optional PDFs. Only overview combines the three built-in examples; there is no arbitrary private-file join or cross-dataset chat.
- PDF attachments provide selectable text for RAG. Excel input, OCR, map interfaces, a source-registry screen and administrator publication workflows are not exposed.
- Suggestions recommend investigations. The app does not measure causal policy effects, predict fraud or establish government scheme success.
- Field aliases, personal-column detection and snapshot recognition are bounded rules. Ambiguous schemas or unfamiliar phrasing can require clarification or better source headings.
- Source definitions still determine comparability. Annual flows, cumulative stocks, opening balances and overlapping totals must be prepared consistently.
- Private access depends on saved tokens and local filesystem/browser protection. Accounts, recovery and a public private-upload directory are not implemented.
- A frontend build produces static assets in `frontend/dist/`; production hosting, HTTPS and a production reverse proxy are not supplied by the development launcher.

Possible extensions include stronger question-evaluation datasets, explicit source/period metadata and optional account-based private upload recovery. They are future work rather than claims about the current implementation.

## A short project demonstration

1. Start the app and show **Overview** with all three examples: explain that the figures are synthetic and use three source unit conventions.
2. Open **Datasets**, review one example and explain its preview, indicators and quality checks.
3. Open **AI Assistant** for that CSV. Ask for total expenditure, the highest-spending state and a year-wise trend. Show the filename and calculated evidence.
4. Switch the dataset to demonstrate that the old conversation is cleared.
5. Open **Suggestions** and explain one recommendation using its evidence and next step. Distinguish a low-utilization observation from an unproven explanation such as low awareness.
6. Upload `example.csv` from this README. Show that generic numeric questions work and the missing score stays missing.
7. Attach a scheme PDF with selectable text to your uploaded CSV, ask an eligibility question and open the page-cited PDF evidence. Ask a combined question and show that CSV calculations remain separate.

A concise project explanation is: **“GovInsight turns a selected CSV into clear summaries, questions and practical checks. React provides four screens, Express performs validated local calculations, SQLite stores private upload metadata, and optional Gemini helps interpret questions and explain the evidence.”**

## Further reading

| Document                                 | Use it for                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| [SIMPLE_API.md](SIMPLE_API.md)           | Active routes, request/response fields and limits.                                       |
| [INTERVIEW_GUIDE.md](INTERVIEW_GUIDE.md) | Thirty questions and answers for project discussion.                                     |
| [PROGRESS.md](PROGRESS.md)               | Actual implementation status, executed checks and recorded live-provider results.        |
| [AGENTS.md](AGENTS.md)                   | Development rules and product scope.                                                     |
| [data/SOURCES.md](data/SOURCES.md)       | Dataset originals, transformations, units, provenance and historical source limitations. |

The earlier Python runtime is available in Git history. The optional `data/samples/official/extract_sources.py` reproduces retained source extracts; it is not needed to run this Node application. Third-party map assets retain their own attribution/license files even though the current interface does not display a map.
