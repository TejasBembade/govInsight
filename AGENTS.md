# GovInsight development rules

Read this file and PROGRESS.md before work. Keep them current.

Current product scope (user simplification request, supersedes the original broad interface): four compact tabs only: Overview, Datasets, AI Assistant, Suggestions. CSV is the only user-facing upload format. Keep the three existing synthetic example CSVs one click away for review. The assistant requires explicit dataset selection and answers only from that CSV; privately tracked uploads may be analyzed by their owner without publishing them. Do not expose PDF/Excel upload, map, scheme explorer, source registry, mode switches or administrator workflows in the main interface. Keep existing protected publication APIs/data safe where retained for compatibility. Treat “document” in this request as the uploaded CSV.

- Stack: React/Vite JavaScript, Tailwind, Recharts; Node.js 22.13+, Express, Zod, built-in SQLite. Keep SQLite rather than adding a MongoDB service; the user authorized whichever storage avoids complexity.
- Keep code simple and interview-friendly. No extra infrastructure.
- Public uploads remain unpublished until administrator review and approval. Never expose unpublished row data publicly.
- Preserve missing values; never guess currency units or invent government data. Store money in INR. Keep allocation, sanction, release, and expenditure distinct.
- Store scheme-specific metrics in long format. Analytics use approved active datasets only, scoped separately to demo/official data.
- LLM suggestions are validated, optional, and never executed as code or SQL. Use deterministic calculations and sanitized metadata.
- The Suggestions tab gives up to 10 prioritized CSV-grounded recommendations with evidence and next steps. Low utilization may prompt an outreach investigation but never proves low awareness. Return fewer recommendations when the CSV supports fewer; keep private suggestions token-protected.
- All administrator mutations require authentication. Validate uploads, limits, source URLs, and mappings. Prevent duplicate and overlapping imports.
- Use environment variables for credentials and keys. Do not commit uploads, databases, virtual environments, or secrets.
- Run `npm --prefix backend test` and `npm --prefix frontend run build` after changes. Run the existing Playwright scenarios for API/UI integration changes. Report actual checks and limitations honestly.

The Node runtime serves only the compact workspace API; retired Python publication/admin routes are available in Git history. Preserve existing database tables/files and read-only access to old private upload tokens. Active API contract: SIMPLE_API.md. Do not reintroduce Python, an ORM or another database service for ordinary CSV analysis.
