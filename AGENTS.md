# GovInsight development rules

Read this file and PROGRESS.md before work. Keep them current.

Current product scope (user simplification request, supersedes the original broad interface): four compact tabs only: Overview, Datasets, AI Assistant, Suggestions. CSV is the only user-facing upload format. Keep the three existing synthetic example CSVs one click away for review. The assistant requires explicit dataset selection and answers only from that CSV; privately tracked uploads may be analyzed by their owner without publishing them. Do not expose PDF/Excel upload, map, scheme explorer, source registry, mode switches or administrator workflows in the main interface. Keep existing protected publication APIs/data safe where retained for compatibility. Treat “document” in this request as the uploaded CSV.

- Stack: React/Vite JavaScript, Tailwind, Recharts; FastAPI, SQLAlchemy, Pandas, SQLite by default.
- Keep code simple and interview-friendly. No extra infrastructure.
- Public uploads remain unpublished until administrator review and approval. Never expose unpublished row data publicly.
- Preserve missing values; never guess currency units or invent government data. Store money in INR. Keep allocation, sanction, release, and expenditure distinct.
- Store scheme-specific metrics in long format. Analytics use approved active datasets only, scoped separately to demo/official data.
- LLM suggestions are validated, optional, and never executed as code or SQL. Use deterministic calculations and sanitized metadata.
- All administrator mutations require authentication. Validate uploads, limits, source URLs, and mappings. Prevent duplicate and overlapping imports.
- Use environment variables for credentials and keys. Do not commit uploads, databases, virtual environments, or secrets.
- Run backend tests and frontend build after changes. Report actual checks and limitations honestly.

Current parallel ownership: root owns dataset-scoped assistant, integration and docs; workspace agent owns new CSV workspace analysis/API; frontend agent owns simplified frontend; tests agent owns new workspace/assistant tests and browser scenarios. Coordinate shared API changes through SIMPLE_API.md.
