# Product 9.0 RFP Intelligence Platform

## Architecture audit (Phase 1)

Existing stack retained:

- **React / Vite / Tailwind** — user workspace + admin console
- **Node / Express / MongoDB / JWT / Socket.IO** — auth, RFP metadata, reports, product context
- **FastAPI + Ollama (+ Qdrant optional)** — extraction, requirement decomposition, Product 9.0 matching

Pivot from chat/document-RAG assessments to **automated RFP → Product 9.0 capability matching**.

## Product 9.0 context

Versioned models:

- `ProductContextVersion` — draft / published / archived
- `ProductModule` — hierarchical modules
- `ProductCapability` — specs, status, limitations, tags

Statuses: `AVAILABLE`, `PARTIALLY_AVAILABLE`, `NOT_AVAILABLE`, `PLANNED`, `NEEDS_CLARIFICATION`.

Each RFP assessment stores `productContextVersionId` so later catalog edits do not rewrite history.

Seed via `npm run seed` or `POST /api/v1/product/seed` (admin).

## Assessment pipeline

1. Upload RFP  
2. Extract + decompose atomic requirements  
3. Load published Product 9.0 snapshot  
4. Match each requirement (heuristic + local LLM)  
5. Score: GREEN 100 / ORANGE 50 / RED 0 / GREY excluded  
6. Generate recommendations + executive / final summary  
7. Persist intelligence report  

User-facing reports **do not** show citations, evidence chunks, or vector scores.

## User experience

`LOGIN → /app dashboard → Upload RFP → progress → Intelligence report`

No end-user chat interface.

## Admin

- Product 9.0 Context builder (`/admin/product-context`)
  - **Catalog** — browse published/draft capabilities
  - **Manual build** — add modules & capabilities on a draft
  - **From documents** — upload product docs → AI/heuristic extract → draft
  - **Import** — JSON plug/paste into draft
  - **Versions** — clone draft from published, publish (archives previous published)
- RFP management, compliance, gap analysis, users, AI settings

## Scoring

Confirmed compliance = mean of assessed (non-GREY) scores.  
Assessment coverage = assessed ÷ total requirements.

## Remaining limitations

- Legacy `.doc` / `.xls` / `.ppt` binary formats may need conversion; DOCX/XLSX/PPTX/PDF/TXT preferred.
- LLM quality depends on local Ollama model availability; heuristics always run as fallback.
- Admin product context UI supports seed + browse; full hierarchical CRUD forms can be extended further.
- Cross-encoder reranking / BM25 hybrid retrieval can be layered onto the catalog matcher later.
- Dedicated multi-tenant estimation model for effort/cost is intentionally not invented.
