# Document Intelligence & Semantic Matching Architecture

## Existing system (assessment)

The platform already implements a **Product 9.0 RFP intelligence** loop:

- **Frontend**: workspace upload → pointer review → intelligence report (`UploadRfpPage`, `IntelligenceReportPage`).
- **Backend**: Express + Mongo (`Rfp`, `RfpRequirement`), Postgres pgvector (`product_capability_embeddings`), Socket.IO progress.
- **AI service**: FastAPI — `extraction.py`, `evaluation.py` (requirement extraction), `product_matching.py` (hybrid lexical + embedding + optional LLM judge).

**Reliability gaps addressed in this iteration**

| Gap | Mitigation |
|-----|------------|
| LMS-style checklist RFPs under-extracted | `extract_checklist_requirements` + bid/commercial filters (`requirement_scope.py`) |
| Commercial lines scored as product gaps | Bid Response classification + excluded from KPIs |
| Full catalog sent to matcher every batch | pgvector shortlist via `searchSimilarCapabilities` |
| RFP work not durable | `ProcessingJob` types `rfp_extract` / `rfp_match` + `rfpQueue` |
| Raw PDF → embed only | `document_intelligence.py` dedupe, OCR backfill, validation |
| Thin requirement metadata | `rfp_intelligence.py` normalization + `intelligence` subdocument on requirements |
| Client RFP vectors mixed with product | `rfp_requirement_embeddings` table + TTL purge |

Legacy **knowledge base** ingest (`/v1/process`, `document_chunks`) and **chat RAG** remain for optional use; the primary product path is Product 9.0 catalog + RFP matching.

## Updated pipeline

### A. Product knowledge

1. Admin uploads PDF/DOCX/XLSX/PPTX/TXT → storage.
2. `extract_document` → `document_intelligence.validate_and_enrich_extraction`.
3. `product_context_extract` + optional `knowledge_enrichment.enrich_capabilities_from_text`.
4. Capabilities stored in Mongo; **publish** triggers `syncVersionEmbeddings` → `product_capability_embeddings`.

### B. Client RFP

1. Upload → `enqueueRfpJob(rfp_extract)`.
2. AI `/v1/rfp/extract`: extract → evaluate → **enrich_requirements** → persist pointers.
3. Review → **confirm-match**: temp requirement embeddings → pgvector shortlist → `/v1/rfp/assess-batch` → summarize.
4. Report UI shows **clean labels** only (Fully Matched, etc.); traceability stays in Mongo `evidence` (not exposed in public API).

## Data separation

| Layer | Stores |
|-------|--------|
| Product (permanent) | `ProductCapability`, `product_capability_embeddings` |
| RFP (tenant) | `Rfp`, `RfpRequirement`, `rfp_requirement_embeddings` (expires) |
| Jobs | `ProcessingJob` (`rfp_extract`, `rfp_match`, `document_*`) |

## Configuration

- `EXTRACT_MODE=quality|balanced|fast`
- `MATCH_MODE=fast|balanced|expert`
- `RFP_PROCESSING_CONCURRENCY` (default 1)
- `DATABASE_URL` for pgvector

## APIs (AI service)

| Endpoint | Purpose |
|----------|---------|
| `POST /v1/rfp/extract` | Document extract + requirement intelligence |
| `POST /v1/rfp/assess-batch` | Hybrid match against capability catalog |
| `POST /v1/product/extract-capabilities` | Product doc → catalog + `enriched_capabilities` |
| `POST /v1/process` | Legacy KB chunk embed |

## Remaining limitations

- Cross-encoder reranking not shipped (hybrid + optional LLM judge only).
- OCR requires optional `pytesseract` + Tesseract installed.
- `.doc`/`.xls`/`.ppt` legacy formats still require conversion to Office Open XML.
- Product document ingest via admin is still largely synchronous on publish; KB queue can be extended similarly.

## Testing

```bash
cd ai-service && .venv/Scripts/python -m pytest tests/test_document_intelligence.py -q
```