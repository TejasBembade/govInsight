# GovInsight

A compact CSV analytics app. Choose one of three examples or upload a CSV, review its contents, ask questions about that file, and get practical suggestions.

## Start


Requirements: Node.js 20.19+ or 22+, and Python 3.9–3.12 (3.12 recommended). The pinned data packages do not support Python 3.15.

```sh
./setup.sh
./run-local.sh
```

Open **http://localhost:5173**. The three synthetic examples work immediately; no demo import or login is needed. Setup creates the Python virtual environment and `.env`, installs dependencies, and initializes SQLite. Existing configuration is preserved.

## Four tabs

| Tab | What it does |
| --- | --- |
| Overview | Main totals, comparable utilization, trends and indicators. Select all three examples, one example, or your own CSV. Generic files show numerical summaries and category counts. |
| Datasets | One-click review of MGNREGA, PMAY and Jal Jeevan Mission examples. Upload a CSV to see its summary, quality checks, indicators and original preview immediately. |
| AI Assistant | First asks which dataset to use. Answers use only that CSV. Switching datasets starts a new conversation. Calculations and their evidence are inspectable. |
| Suggestions | Short, evidence-backed checks for missing cells, duplicates, invalid numbers, unclear units and financial patterns in the selected file. |

CSV is the only upload format in this interface. There are no PDF/Excel forms, mode switches, map pages or administrator steps in the normal workflow. “Document” means the CSV being reviewed.

## Quick demonstration

1. Open **Datasets** and click **Review CSV** on any of the three examples.
2. View its summary, indicators and preview. The examples are clearly labeled synthetic.
3. Click **Ask about this CSV**, or open **AI Assistant** and choose a dataset.
4. Ask “What is the total expenditure?”, “Which state has the highest expenditure?”, “Compare expenditure in Maharashtra and Haryana”, or “Are there missing values or duplicates?”.
5. Use **Switch dataset** to start with a different file.
6. Upload a different CSV. It is immediately available for private review, overview, questions and suggestions; no publication or administrator login is required.

Generic files also work, for example:

```csv
Product,Units,Score
A,10,8
B,20,
A,5,6
```

Ask “What is the total Units?” or “What is the average Score?”. Numbers come from this CSV, and missing scores remain missing.

## How the assistant works

The server opens exactly the chosen CSV. Known question patterns select a safe operation such as totals, averages, rankings, comparisons, trends or missing-value checks. For unfamiliar phrasing, Gemini can propose a structured plan using column metadata. Pydantic validates the operation, columns, filters and limits before Pandas calculates anything.

The model never executes code or SQL. Grounded wording uses calculated evidence, and unsupported numerical additions are rejected in favor of the deterministic answer. Source filenames and calculation tables remain visible. Missing metrics or unavailable regions/periods produce an explanation or clarification. Exact duplicates are explicitly excluded, and cumulative/snapshot files use the latest period for overall comparisons.

The assistant does not send raw previews, entire datasets or personal row samples to Gemini. Only necessary schema metadata, the user's question and nonpersonal calculated evidence are used. Raw CSV previews stay local to the requesting browser.

## Data correctness and privacy

- Monetary conversion requires INR, lakh or crore explicitly in the heading. Values normalize to INR. Unknown units remain unspecified rather than guessed.
- Allocation, sanction, release and expenditure remain distinct. Utilization uses matched known expenditure and positive allocation, weighted by allocation.
- Missing values are never replaced with zero or averages. Invalid numbers are excluded with a visible quality note. Exact duplicates do not inflate totals.
- The built-ins are synthetic examples, not official government statistics.
- Uploaded CSVs are stored separately as private submissions. A random tracking token permits review and questions from that browser; there is no public list of private uploads. Keep browser storage and tokens private.
- Uploading a file never publishes it or modifies shared published financial records. Older protected publication APIs and previously stored data are retained for compatibility but are absent from the compact interface and public API documentation.

Official source files and provenance remain available in [data/SOURCES.md](data/SOURCES.md). They are not automatically published or presented as example statistics.

## Configuration

Settings are in ignored `.env`. The configured Gemini key is loaded when the backend starts. After changing it, stop and restart `./run-local.sh`.

```dotenv
GEMINI_API_KEY=your-private-key
GEMINI_MODEL=gemini-3.5-flash-lite
```

Never paste or commit your key. Without Gemini, numerical calculations and review/suggestions still work. Gemini supplies semantic interpretation and grounded wording; quota failures use a local fallback.

SQLite is the default; `DATABASE_URL` remains configurable. MySQL requires its driver and has not been integration-tested. `BACKEND_PORT` and `FRONTEND_PORT` default to 8000 and 5173. Startup reports occupied ports without killing unrelated processes. Ctrl+C stops both owned services.

## Verification

```sh
backend/.venv/bin/python -m pytest -q
(cd frontend && npm run build)
# With the app running and Google Chrome installed:
(cd frontend && npm run test:e2e)
```

Backend tests use temporary databases/storage and provider stubs; they do not spend API quota. Browser tests cover all four tabs, example reviews, CSV-only upload, private access, dataset selection and switching; assistant responses are stubbed for repeatability. Browser tests create private files named `csv-only-smoke-*` and never publish records.

See [PROGRESS.md](PROGRESS.md) for actual results, live Gemini checks and limits, [SIMPLE_API.md](SIMPLE_API.md) for the active API, and [INTERVIEW_GUIDE.md](INTERVIEW_GUIDE.md) for 30 project questions with answers.

## Structure and limits

Frontend: React/Vite, JavaScript, Tailwind/CSS, Lucide, Recharts, Axios and React Router. Backend: FastAPI/Pydantic, SQLAlchemy/SQLite, Pandas/NumPy, RapidFuzz and optional Gemini REST.

- `frontend/src/`: four screens and small reusable components.
- `backend/app/services/workspace.py`: safe CSV resolution, profiling, unit-aware summaries and suggestions.
- `backend/app/services/ai/dataset_chat.py`: validated question planning, calculations and grounded answers.
- `backend/app/routes/workspace*.py`: active upload/review/overview/chat APIs.
- `backend/tests/`: calculations, privacy, ingestion compatibility and assistant regression checks.

This is a local demonstration application. CSVs must be UTF-8 with one unique header row, at most 10 MB/50,000 rows/150 columns by default. No OCR, PDF/Excel input, unrestricted SQL, web research or arbitrary multi-dataset chat is offered. Source definitions still determine whether counts or financial periods are comparable. Suggestions identify checks, not proven causes. Private upload access depends on the browser's saved token; clearing browser storage removes that browser's access shortcut.
