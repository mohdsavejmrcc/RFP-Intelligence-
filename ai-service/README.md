# AI Processing Service

Python FastAPI service for document extraction, chunking, embeddings, retrieval, and RFP evaluation.

**Status:** Phase 2 online — ingestion pipeline implemented.

## Run

```powershell
.\run.ps1
# or
npm run start
```

Service listens on `http://127.0.0.1:8001`.

## Endpoints

- `GET /health`
- `POST /v1/process` — extract → chunk → embed → upsert Postgres pgvector
- `POST /v1/vectors/delete`
- `POST /v1/vectors/stats`
- `POST /v1/search`

## Notes

- Prefer `127.0.0.1` over `localhost` on Windows.
- If Ollama embedding model is missing, a deterministic hash embedding fallback is used.
- Recommended: `ollama pull nomic-embed-text`
