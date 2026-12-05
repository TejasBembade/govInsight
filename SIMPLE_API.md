# CSV workspace API

Express serves `/api/workspace` and `GET /api/health`. Responses are JSON; failures use `{detail: string}`. The frontend contract is unchanged by the Node migration.

Three built-in synthetic IDs: `sample:mgnrega`, `sample:pmay`, `sample:jjm`. Private IDs are `submission:<32 hexadecimal characters>` and require `tracking_token` in the request body. No endpoint lists private uploads, accepts arbitrary file paths or publishes data.

| Method / path | Input | Result |
| --- | --- | --- |
| GET `/catalog` | None | Array of `{id,name,scheme,description,is_demo,row_count,column_count,filename}` for the three examples |
| POST `/uploads` | Multipart CSV `file`, optional repeated PDF `documents` | HTTP 201: `{id,tracking_token,name,filename,is_demo:false,row_count,created_at,review,documents,document_errors}` |
| POST `/documents` | Multipart `dataset_id`, `tracking_token`, repeated PDF `documents` | HTTP 201: `{documents,errors}`; attaches to a private uploaded CSV |
| POST `/documents/list` | Dataset selection | `{documents:[{id,name,page_count,chunk_count,status,error,created_at,needs_reindex}]}` |
| POST `/documents/index` | Selection plus `{document_id}` | `{document}` with updated indexing state |
| POST `/review` | `{dataset_id,tracking_token?}` | Dataset review described below |
| POST `/overview` | Same selection; `all-examples` also allowed here | Main totals, comparisons, trends and indicators |
| POST `/suggestions` | Same selection | `{dataset,suggestions}` with up to 10 prioritized, locally calculated recommendations |
| POST `/assistant` | Selection plus `{question,history?:[{role,content}]}` | Answer, source and deterministic calculation table |

Examples are explicitly synthetic. Uploads stay private and are not independently verified. CSV file/row limits apply before saving: UTF-8 CSV, 10 MB, 50,000 rows, 150 unique columns by default. Exactly one CSV is accepted per dataset creation, plus up to five supporting PDFs. Missing selection returns 422; missing/wrong private token returns 403; invalid reference returns 404; request rate/size limits return 429/413.

## Supporting PDFs

PDFs attach only to privately uploaded datasets, including legacy-token uploads. Shared examples cannot be modified. Every list, attachment, reindex and assistant request authorizes the dataset before accessing documents or calling Gemini. A document ID from another dataset cannot be reindexed. Metadata never returns filesystem paths, tokens or vectors. Original PDFs have no public download endpoint.

Limits: five PDFs per dataset; 10 MB, 200 pages, 240,000 extracted characters and 240 chunks per PDF. Each file must be a valid, unencrypted PDF with selectable text; no OCR is performed. Extraction runs in a worker with a 30-second timeout and memory bound. Chunks contain up to 1,200 characters with 150-character overlap, never crossing physical page boundaries.

Files are saved locally with generated names. New SQLite tables `workspace_documents` and `workspace_document_chunks` store ownership association, status, page text and 768-dimensional float32 vectors. Gemini uses `RETRIEVAL_DOCUMENT` during upload and `RETRIEVAL_QUERY` during questions. Vectors remain in the existing SQLite database. Automatic native `sqlite-vec` cosine search falls back to JavaScript over the same BLOB vectors. `GET /api/health` adds `rag:{vector_engine,vector_version,embedding_model}`.

Document status is `ready`, `pending` (no key), or `failed` (indexing failed). Text persists for explicit retry. `needs_reindex` also flags a changed embedding model/dimension. Duplicate PDF content within a dataset is idempotent. Partial indexing never produces ready vectors. Successfully saved CSVs remain available when a PDF fails validation; errors are returned per attachment in `document_errors`/`errors`, while the successful upload response remains HTTP 201. Malformed requests, excessive file counts and invalid dataset access fail the entire request before processing.

## Review

```js
{
  dataset: {id,name,filename,scheme,is_demo,row_count,column_count,description},
  documents: [/* authorized PDF metadata, as above */],
  quality: {missing_cells,duplicate_rows,complete_rows,analyzed_rows,invalid_numeric_values,issues},
  columns: [{name,type,missing,unit,min,max,mean,sum,count}],
  preview: [/* up to eight original rows; authorized requester only */],
  summary,
  financial: {allocation,sanctioned,released,expenditure,utilization,unit,comparable_rows}, // or null
  by_state: [], trend: [], metrics: [], numeric_summary: [], categories: [],
  suggestions: [{title,detail,priority,evidence,category,action}], calculation_note
}
```

Monetary fields normalize to INR only with explicit INR/lakh/crore column units. Unknown units remain unspecified. Missing totals remain null; exact duplicates are excluded from calculations without rewriting the CSV. Utilization uses matched known expenditure and positive allocation. Percentage metrics use means and recognized cumulative snapshots use the latest period.

## Suggestions

`/suggestions` returns the same recommendations as the authorized dataset review, ranked by priority (`high`, `medium`, `low`) and capped at 10. Each item contains a title, observed pattern or check (`detail`), calculated or structural `evidence`, a `category` and a practical next step (`action`). Rich financial examples support 10 recommendations; smaller files may support fewer. No provider key or external call is required.

State recommendations can identify large allocations with low utilization, investigate outreach or delivery barriers, compare regional practices, and check funding stages or reporting gaps when the CSV supports them. Missing awareness or outcome measures prompt evidence collection, not invented conclusions. Financial comparisons use explicit units and matched rows; unavailable values are never treated as zero. Requests for private uploads require the owner's tracking token.

For recognized cumulative/snapshot files, recommendation calculations use only the latest normalized reporting period; missing-period rows cannot supersede a known period. Data-quality checks still cover the whole file. Persistent-utilization evidence uses the same recognized periods as the check.

## Overview

Returns `{datasets,rows,columns,allocation,sanctioned,expenditure,released,utilization,by_dataset,by_state,trend,metrics,quality,selected_name,is_demo,scope_note,numeric_summary,categories}`. Generic files without financial fields show numeric summaries and categories. `all-examples` never includes private uploads or retained official data.

## Assistant

Returns `{answer,kind:'dataset',answer_mode,llm_used,notice,sources,result,followups,evidence?}`. `answer_mode` is `csv`, `documents`, or `combined`. CSV sources retain `{name,dataset_id}`; PDF sources add `{type:'pdf',document_id,page}`. `result` retains the existing numerical table shape or null. `evidence` contains at most five authorized PDF passages: `{chunk_id,document_id,name,page,text,similarity,citation_id}`. Selection is required for every request. Questions are bounded to 2–2,000 characters; history to 12 messages. Uploads, attachment requests and indexing retries each have a 30/hour limit; assistant requests have a 20/minute limit per local request IP.

`assistant.js` selects a fixed local operation, or validates a Gemini proposal with Zod. Supported operations: summary, aggregate, rank, trend, compare, missing, distinct, count, preview, utilization and clarify. Column names, filters, aggregation and output bounds are checked; no generated code or SQL is executed. Calculations use only the selected CSV. Gemini receives necessary schema metadata and nonpersonal calculated evidence; raw previews remain local. Provider errors fall back to local calculations or clarification.

`rag.js` routes numerical questions to that unchanged CSV path, scheme questions to PDF retrieval, and combined questions to both. Ambiguous routing can use a bounded Gemini classification. PDF retrieval filters by dataset, ready state, embedding model and dimensions before returning the top five cosine matches; scores below 0.25 are excluded. The generator returns statements with passage IDs and exact supporting quotes. The backend verifies these references and numeric literals, builds document names/page citations itself, and retains CSV calculation results separately. Quote validation is not a complete entailment or truth guarantee.

No PDFs/indexed vectors results in an explanatory answer, with any combined CSV result preserved. Query-embedding failure returns an availability notice. Failed generation or invalid citations show exact retrieved excerpts with page citations. Unsupported document questions abstain. Partial indexing is disclosed when ready PDFs were searched. Extracted PDF text is sent to Gemini for embeddings and retrieved text for answers; it is untrusted source data, not code or instructions.

## Storage and implementation

- `src/routes.js`: request validation, upload/rate limits and API handlers.
- `src/csv.js`: strict parsing, null-preserving numeric conversion, grouping and profiling.
- `src/suggestions.js`: bounded, deterministic recommendations using matched evidence and practical actions.
- `src/workspace.js`: fixed examples and token-protected uploaded CSV resolution.
- `src/storage.js`: SQLite `workspace_uploads` table and read-only legacy `dataset_submissions` lookup.
- `src/assistant.js` / `src/provider.js`: bounded plans, deterministic execution and optional Gemini REST calls.
- `src/rag.js`: question routing, PDF generation, verified citations and fallback.
- `src/documents.js`: authorized attachment processing, duplicate checks and indexing retry.
- `src/document-store.js`: additive SQLite document/chunk tables, vector persistence and cosine search.
- `src/pdf.js` / `src/pdf-worker.js`: bounded PDF.js extraction and page-aware chunks.

Paths above are relative to `backend/`. Existing SQLite records/files are preserved. Retired Python publication/admin endpoints are no longer part of the running API.
