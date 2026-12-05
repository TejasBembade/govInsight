# CSV workspace API

Express serves `/api/workspace` and `GET /api/health`. Responses are JSON; failures use `{detail: string}`. The frontend contract is unchanged by the Node migration.

Three built-in synthetic IDs: `sample:mgnrega`, `sample:pmay`, `sample:jjm`. Private IDs are `submission:<32 hexadecimal characters>` and require `tracking_token` in the request body. No endpoint lists private uploads, accepts arbitrary file paths or publishes data.

| Method / path | Input | Result |
| --- | --- | --- |
| GET `/catalog` | None | Array of `{id,name,scheme,description,is_demo,row_count,column_count,filename}` for the three examples |
| POST `/uploads` | Multipart field `file`, CSV only | HTTP 201: `{id,tracking_token,name,filename,is_demo:false,row_count,created_at,review}` |
| POST `/review` | `{dataset_id,tracking_token?}` | Dataset review described below |
| POST `/overview` | Same selection; `all-examples` also allowed here | Main totals, comparisons, trends and indicators |
| POST `/suggestions` | Same selection | `{dataset,suggestions}` with up to 10 prioritized, locally calculated recommendations |
| POST `/assistant` | Selection plus `{question,history?:[{role,content}]}` | Answer, source and deterministic calculation table |

Examples are explicitly synthetic. Uploads stay private and are not independently verified. File/row limits apply before saving: UTF-8 CSV, 10 MB, 50,000 rows, 150 unique columns by default. One multipart file is accepted. Missing selection returns 422; missing/wrong private token returns 403; invalid reference returns 404; rate/size limits return 429/413.

## Review

```js
{
  dataset: {id,name,filename,scheme,is_demo,row_count,column_count,description},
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

Returns `{answer,kind:'dataset',llm_used,notice,sources:[{name,dataset_id}],result,followups}`. `result` can be null or `{columns,rows,calculation,unit?,metric?}`. Selection is required for every request. Questions are bounded to 2–2,000 characters; history to 12 messages. Uploads are limited to 30/hour and assistant requests to 20/minute per local request IP.

`assistant.js` selects a fixed local operation, or validates a Gemini proposal with Zod. Supported operations: summary, aggregate, rank, trend, compare, missing, distinct, count, preview, utilization and clarify. Column names, filters, aggregation and output bounds are checked; no generated code or SQL is executed. Calculations use only the selected CSV. Gemini receives necessary schema metadata and nonpersonal calculated evidence; raw previews remain local. Provider errors fall back to local calculations or clarification.

## Storage and implementation

- `src/routes.js`: request validation, upload/rate limits and API handlers.
- `src/csv.js`: strict parsing, null-preserving numeric conversion, grouping and profiling.
- `src/suggestions.js`: bounded, deterministic recommendations using matched evidence and practical actions.
- `src/workspace.js`: fixed examples and token-protected uploaded CSV resolution.
- `src/storage.js`: SQLite `workspace_uploads` table and read-only legacy `dataset_submissions` lookup.
- `src/assistant.js` / `src/provider.js`: bounded plans, deterministic execution and optional Gemini REST calls.

Paths above are relative to `backend/`. Existing SQLite records/files are preserved. Retired Python publication/admin endpoints are no longer part of the running API.
