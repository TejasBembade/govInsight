# Simplified CSV workspace API

All endpoints `/api/workspace`. Four tabs: Overview, Datasets, AI Assistant, Suggestions. Only CSV upload. Three built-in synthetic examples remain identifiable as examples: `sample:mgnrega`, `sample:pmay`, `sample:jjm`. Personal uploads use `submission:<uuid>` plus private tracking token; they never change published analytics.

GET `/catalog` -> array `{id,name,scheme,description,is_demo:true,row_count,filename}`. Names MGNREGA / PMAY / Jal Jeevan Mission; explicit synthetic label. No private upload listing.

POST `/uploads` multipart `file` only -> `{id:'submission:<uuid>',tracking_token,name,filename,is_demo:false,row_count,created_at,review}`. Reject non-CSV, size/row limits and malformed CSV. Reuse existing Submission storage and profile; source URL not required since personal analysis remains private. Metadata persisted locally by frontend for private uploaded-file selector. Name original CSV filename. Preserve numbers/nulls and don't publish/import.

POST `/review` JSON `{dataset_id,tracking_token?}` -> review object:
`{dataset:{id,name,filename,scheme,is_demo,row_count,column_count,description},quality:{missing_cells,duplicate_rows,complete_rows,issues:[string]},columns:[{name,type:'number'|'text',missing,unit?,min?,max?,mean?,sum?,count?}],preview:[original-row-object] (first8),summary:string,financial:{allocation,expenditure,released,utilization,unit:'INR',comparable_rows} | null,by_state:[{state,allocation,expenditure,utilization}],trend:[{year,allocation,expenditure}],metrics:[{name,value,unit,aggregation}],suggestions:[{title,detail,priority:'low'|'medium'|'high',evidence:string}],categories:[{column,values:[{label,count}]}]}`.

POST `/overview` same selection JSON. `dataset_id:'all-examples'` allowed here only. Returns `{datasets:3,rows:36,columns:number,allocation,expenditure,released,utilization,by_dataset:[{name,rows,allocation,expenditure,utilization}],by_state:[],trend:[],metrics:[],quality:{missing_cells,duplicate_rows},selected_name,is_demo,scope_note}`. Single dataset computes from review, arbitrary CSV still shows rows/columns/quality and categorical/numerical summaries when no finance. May add `numeric_summary:[{column,sum,mean,unit}]` and `categories` for generic CSV chart.

POST `/suggestions` same selection -> `{dataset:{...},suggestions:[...]}`; frontend can simply use review.suggestions to save calls.

POST `/assistant` JSON `{dataset_id,tracking_token?,question,history:[{role:'user'|'assistant',content}]}` -> `{answer,kind:'dataset',llm_used,notice?,sources:[{name,dataset_id}],result?:{columns:[string],rows:[object],calculation?:string,unit?:string},followups:[string]}`. Dataset selection required (422 when missing). Never use another dataset for evidence. No arbitrary generated SQL/code. All stats computed deterministically on selected CSV. Unknown questions return clarification or evidence-unavailable. Existing Gemini key is configured; never log it or send raw CSV rows to provider.

Backend shared service file `app/services/workspace.py` exports:
- `resolve_dataset(db, dataset_id, tracking_token=None) -> (pandas.DataFrame of original strings, metadata dict matching review.dataset)`; constant built-in samples; private token checked with hmac; statuses need not be published for owner-only analysis. No arbitrary file paths accepted.
- `review_dataset(db,dataset_id,tracking_token=None) -> review dict above`
- `numeric_columns(frame) -> (numeric pandas.DataFrame indexed same as frame, info dict keyed original column, each {'unit':str|null,'financial':bool,'missing':int})`. Parses currency/commas consistently, converts money ONLY when header explicitly says INR/lakh/crore; those converted series units are INR. Unknown money units remain source values with `unit:'unspecified'`. Preserve nulls; only treat column numeric when actual numeric evidence, no fabricated/imputed values. Reject nonfinite/extreme values. Percent in percentage points.

Workspace agent owns `backend/app/services/workspace.py`, `backend/app/routes/workspace.py`; root owns `backend/app/services/ai/dataset_chat.py` and `backend/app/routes/workspace_chat.py` and main router registration. Frontend builds from this contract, removes old pages/imports/dependencies. Tests agent owns `backend/tests/test_workspace.py`, `backend/tests/test_dataset_chat.py`, `frontend/tests/simple.spec.js`; do not edit smoke.spec.js initially (root retires old scenarios).
