# GovInsight development rules

Read this file and PROGRESS.md before work. Keep them current.

Current product scope: four compact tabs only: Overview, Datasets, AI Assistant, Suggestions. CSV remains the dataset format. The user's PDF RAG request supersedes the earlier CSV-only upload restriction: allow optional supporting PDFs, including multiple PDFs per privately uploaded dataset. Keep the three existing synthetic example CSVs one click away for review. The assistant requires explicit dataset selection; numerical answers use that CSV, scheme questions use only its attached PDFs, and combined answers keep these sources distinct. Privately tracked uploads and PDF evidence require the owner's token. Do not expose Excel upload, map, scheme explorer, source registry, mode switches or administrator workflows in the main interface. Keep existing protected publication APIs/data safe where retained for compatibility.

- Stack: React/Vite JavaScript, Tailwind, Recharts; Node.js 22.13+, Express, Zod, built-in SQLite. Keep SQLite rather than adding a MongoDB service; the user authorized whichever storage avoids complexity.
- Keep code simple and interview-friendly. No extra infrastructure.
- PDF RAG uses local page-aware extraction, Gemini embeddings and the existing SQLite database. Prefer sqlite-vec cosine search when compatible; retain JavaScript cosine fallback over the same persisted vectors. Never mix datasets or use PDF claims to replace calculated CSV figures. Cite document names and original page numbers. PDF failures must not break CSV analytics.
- Public uploads remain unpublished until administrator review and approval. Never expose unpublished row data publicly.
- Preserve missing values; never guess currency units or invent government data. Store money in INR. Keep allocation, sanction, release, and expenditure distinct.
- Store scheme-specific metrics in long format. Analytics use approved active datasets only, scoped separately to demo/official data.
- LLM suggestions are validated, optional, and never executed as code or SQL. Use deterministic calculations and sanitized metadata.
- The Suggestions tab gives up to 10 prioritized CSV-grounded recommendations with evidence and next steps. Low utilization may prompt an outreach investigation but never proves low awareness. Return fewer recommendations when the CSV supports fewer; keep private suggestions token-protected.
- All administrator mutations require authentication. Validate uploads, limits, source URLs, and mappings. Prevent duplicate and overlapping imports.
- Use environment variables for credentials and keys. Do not commit uploads, databases, virtual environments, or secrets.
- Run `npm --prefix backend test` and `npm --prefix frontend run build` after changes. Run the existing Playwright scenarios for API/UI integration changes. Report actual checks and limitations honestly.

The Node runtime serves only the compact workspace API; retired Python publication/admin routes are available in Git history. Preserve existing database tables/files and read-only access to old private upload tokens. Active API contract: SIMPLE_API.md. Do not reintroduce Python, an ORM or another database service for ordinary CSV analysis.
