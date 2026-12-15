from __future__ import annotations

import os
import uuid
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

# Load repo .env so DATABASE_URL is available for pgvector
try:
    from dotenv import load_dotenv

    root = Path(__file__).resolve().parents[2]
    load_dotenv(root / ".env")
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
except Exception:
    pass

from .chunking import chunk_blocks
from .embeddings import embed_texts_with_fallback
from .extraction import extract_document
from .vectorstore import (
    collection_stats,
    delete_by_document,
    get_client,
    ping as pgvector_ping,
    upsert_chunks,
)

app = FastAPI(title="RFP AI Processing Service", version="0.2.0")


class ProcessRequest(BaseModel):
    document_id: str
    document_name: str
    document_version: int
    workspace_id: str
    category: str
    uploaded_by: str
    file_path: str
    file_type: str
    chunk_size: int = 800
    chunk_overlap: int = 120
    ollama_base_url: str = "http://127.0.0.1:11434"
    embedding_model: str = "nomic-embed-text"
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_collection: str = "document_chunks"
    allow_hash_fallback: bool = True


class DeleteVectorsRequest(BaseModel):
    document_id: str
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_collection: str = "document_chunks"


class StatsRequest(BaseModel):
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_collection: str = "document_chunks"


@app.get("/health")
async def health() -> Dict[str, Any]:
    ollama = "unavailable"
    pgvector = "unavailable"
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            res = await client.get("http://127.0.0.1:11434/api/tags")
            ollama = "ok" if res.status_code == 200 else "degraded"
    except Exception:
        ollama = "unavailable"
    try:
        pgvector = "ok" if pgvector_ping(os.getenv("DATABASE_URL", "")) else "unavailable"
    except Exception:
        pgvector = "unavailable"
    return {
        "status": "ok",
        "ollama": ollama,
        "pgvector": pgvector,
        # legacy key kept so old dashboards don't break
        "qdrant": "replaced-by-pgvector",
        "embedding_model": os.getenv("EMBEDDING_MODEL", "nomic-embed-text"),
    }


@app.post("/v1/process")
async def process_document(payload: ProcessRequest) -> Dict[str, Any]:
    try:
        extraction = extract_document(payload.file_path, payload.file_type)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Extraction failed: {exc}") from exc

    if not extraction.blocks:
        raise HTTPException(status_code=422, detail="No extractable text found in document")

    chunks = chunk_blocks(
        extraction.blocks,
        chunk_size=payload.chunk_size,
        chunk_overlap=payload.chunk_overlap,
    )
    if not chunks:
        raise HTTPException(status_code=422, detail="Chunking produced no content")

    texts = [c.text for c in chunks]
    try:
        vectors, provider = await embed_texts_with_fallback(
            texts,
            payload.ollama_base_url,
            payload.embedding_model,
            allow_fallback=payload.allow_hash_fallback,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    client = get_client(os.getenv("DATABASE_URL") or payload.qdrant_url)
    # Always remove stale vectors for this document before insert
    delete_by_document(
        client, payload.qdrant_collection or "document_chunks", payload.document_id
    )

    point_ids: List[str] = []
    payloads: List[Dict[str, Any]] = []
    response_chunks: List[Dict[str, Any]] = []

    for chunk in chunks:
        point_id = str(uuid.uuid4())
        point_ids.append(point_id)
        payloads.append(
            {
                "document_id": payload.document_id,
                "document_name": payload.document_name,
                "document_version": payload.document_version,
                "chunk_id": chunk.chunk_id,
                "page_number": chunk.page_number,
                "section_title": chunk.section_title,
                "category": payload.category,
                "workspace_id": payload.workspace_id,
                "text": chunk.text,
                "uploaded_by": payload.uploaded_by,
                "embedding_provider": provider,
            }
        )
        response_chunks.append(
            {
                "chunk_id": chunk.chunk_id,
                "page_number": chunk.page_number,
                "section_title": chunk.section_title,
                "text": chunk.text,
                "token_estimate": chunk.token_estimate,
                "vector_point_id": point_id,
            }
        )

    vector_count = upsert_chunks(
        client,
        payload.qdrant_collection or "document_chunks",
        vectors,
        payloads,
        point_ids,
    )

    return {
        "page_count": extraction.page_count,
        "chunk_count": len(chunks),
        "vector_count": vector_count,
        "embedding_provider": provider,
        "vector_backend": "pgvector",
        "chunks": response_chunks,
    }


@app.post("/v1/vectors/delete")
async def delete_vectors(payload: DeleteVectorsRequest) -> Dict[str, Any]:
    client = get_client(os.getenv("DATABASE_URL") or payload.qdrant_url)
    deleted = delete_by_document(
        client, payload.qdrant_collection or "document_chunks", payload.document_id
    )
    return {"deleted": deleted, "backend": "pgvector"}


@app.post("/v1/vectors/stats")
async def vector_stats(payload: StatsRequest) -> Dict[str, Any]:
    client = get_client(os.getenv("DATABASE_URL") or payload.qdrant_url)
    return collection_stats(client, payload.qdrant_collection or "document_chunks")


class SearchRequest(BaseModel):
    query: str
    workspace_id: Optional[str] = None
    top_k: int = Field(default=8, ge=1, le=50)
    similarity_threshold: Optional[float] = None
    ollama_base_url: str = "http://127.0.0.1:11434"
    embedding_model: str = "nomic-embed-text"
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_collection: str = "document_chunks"


@app.post("/v1/search")
async def semantic_search(payload: SearchRequest) -> Dict[str, Any]:
    from .vectorstore import search as pg_search

    vectors, provider = await embed_texts_with_fallback(
        [payload.query],
        payload.ollama_base_url,
        payload.embedding_model,
        allow_fallback=True,
    )
    client = get_client(os.getenv("DATABASE_URL") or payload.qdrant_url)
    hits = pg_search(
        client,
        payload.qdrant_collection or "document_chunks",
        vectors[0],
        workspace_id=payload.workspace_id,
        top_k=payload.top_k,
        score_threshold=payload.similarity_threshold,
    )
    return {"provider": provider, "backend": "pgvector", "results": hits}


class RagAnswerRequest(BaseModel):
    question: str
    workspace_id: Optional[str] = None
    top_k: int = 8
    similarity_threshold: Optional[float] = None
    document_ids: Optional[List[str]] = None
    ollama_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:3b"
    embedding_model: str = "nomic-embed-text"
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_collection: str = "document_chunks"
    temperature: float = 0.1
    max_tokens: int = 2048


class ExtractRfpRequest(BaseModel):
    file_path: str
    file_type: str
    ollama_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:3b"
    temperature: float = 0.1
    # quality = full coverage + polish (default) | balanced | fast
    extract_mode: Optional[str] = None


class ExtractProductContextRequest(BaseModel):
    file_path: str
    file_type: str
    ollama_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:3b"
    temperature: float = 0.1


class AssessRequirementRequest(BaseModel):
    requirement: Dict[str, Any]
    workspace_id: str
    product_capabilities: List[Dict[str, Any]] = Field(default_factory=list)
    product_context_version: Optional[str] = None
    top_k: int = 6
    similarity_threshold: Optional[float] = None
    ollama_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:3b"
    embedding_model: str = "nomic-embed-text"
    qdrant_url: str = "http://127.0.0.1:6333"
    qdrant_collection: str = "document_chunks"
    temperature: float = 0.0
    # Legacy flag; match_mode wins when provided.
    fast_mode: bool = True
    # fast (no LLM) | balanced (LLM judge for ambiguous matches) | expert (judge every plausible match)
    match_mode: Optional[str] = None


class AssessBatchRequest(BaseModel):
    requirements: List[Dict[str, Any]] = Field(default_factory=list)
    workspace_id: str
    product_capabilities: List[Dict[str, Any]] = Field(default_factory=list)
    product_context_version: Optional[str] = None
    top_k: int = 6
    ollama_base_url: str = "http://127.0.0.1:11434"
    llm_model: str = "qwen2.5:3b"
    embedding_model: str = "nomic-embed-text"
    match_mode: Optional[str] = "fast"
    cross_match: Optional[bool] = False
    requirement_embeddings: Optional[List[List[float]]] = None
    capability_embeddings: Optional[Dict[str, List[float]]] = None
    lexical_top_k: Optional[int] = 10


class SummarizeAssessmentRequest(BaseModel):
    title: str
    total: int
    green: int
    orange: int
    red: int
    grey: int
    compliance_pct: Optional[float] = None
    mandatory_failures: int = 0


@app.post("/v1/rag/answer")
async def rag_answer(payload: RagAnswerRequest) -> Dict[str, Any]:
    from .generation import (
        build_markdown_answer,
        build_rag_messages,
        contexts_relevant_to_question,
        dedupe_contexts,
        extract_json_object,
        fallback_rag_answer,
        normalize_structured_answer,
        ollama_chat,
    )
    from .vectorstore import search as pg_search

    vectors, provider = await embed_texts_with_fallback(
        [payload.question],
        payload.ollama_base_url,
        payload.embedding_model,
        allow_fallback=True,
    )
    client = get_client(os.getenv("DATABASE_URL") or payload.qdrant_url)
    hits = pg_search(
        client,
        payload.qdrant_collection or "document_chunks",
        vectors[0],
        workspace_id=payload.workspace_id,
        top_k=max(payload.top_k, 8),
        score_threshold=payload.similarity_threshold,
        document_ids=payload.document_ids,
    )
    raw_contexts = []
    for hit in hits:
        p = hit.get("payload") or {}
        raw_contexts.append(
            {
                "document_id": p.get("document_id"),
                "document_name": p.get("document_name"),
                "page_number": p.get("page_number"),
                "section_title": p.get("section_title"),
                "chunk_id": p.get("chunk_id"),
                "text": p.get("text"),
                "score": hit.get("score"),
            }
        )

    contexts = contexts_relevant_to_question(
        payload.question,
        dedupe_contexts(raw_contexts),
    )[: payload.top_k]

    fallback = fallback_rag_answer(payload.question, contexts)
    structured = fallback
    try:
        raw = await ollama_chat(
            ollama_base_url=payload.ollama_base_url,
            model=payload.llm_model,
            messages=build_rag_messages(payload.question, contexts),
            temperature=payload.temperature,
            max_tokens=payload.max_tokens,
        )
        parsed = extract_json_object(raw)
        if parsed.get("summary") or parsed.get("answer") or parsed.get("sections"):
            structured = normalize_structured_answer(parsed, fallback, contexts)
    except Exception:
        structured = fallback

    # If model/fallback says no evidence, do not attach unrelated citations
    if not structured.get("evidence_found"):
        contexts = []
        structured["sections"] = []
        structured["supporting_points"] = []
        structured["confidence"] = "none"

    evidence = []
    for idx, ctx in enumerate(contexts, start=1):
        evidence.append(
            {
                "id": f"evidence-{idx}",
                "document_id": ctx.get("document_id"),
                "document_name": ctx.get("document_name") or "Unknown",
                "page_number": ctx.get("page_number"),
                "section": ctx.get("section_title"),
                "excerpt": str(ctx.get("text") or "")[:500],
                "chunk_id": ctx.get("chunk_id"),
                "score": ctx.get("score"),
            }
        )

    sources_map: Dict[str, Dict[str, Any]] = {}
    for item in evidence:
        key = str(item.get("document_id") or item.get("document_name"))
        if key not in sources_map:
            sources_map[key] = {
                "document_id": item.get("document_id"),
                "document_name": item.get("document_name"),
                "page_number": item.get("page_number"),
                "section": item.get("section"),
            }

    markdown = build_markdown_answer(structured)

    return {
        "embedding_provider": provider,
        "contexts": contexts,
        "evidence": evidence,
        "sources": list(sources_map.values()),
        "markdown": markdown,
        **structured,
    }


@app.post("/v1/rfp/extract")
async def extract_rfp(payload: ExtractRfpRequest) -> Dict[str, Any]:
    from .document_intelligence import validate_and_enrich_extraction
    from .evaluation import extract_requirements_from_text
    from .extraction import extract_document
    from .rfp_intelligence import enrich_requirements, validate_requirements

    try:
        extraction = extract_document(payload.file_path, payload.file_type)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    _, quality = validate_and_enrich_extraction(
        extraction,
        source_path=payload.file_path if payload.file_type.lower() == "pdf" else None,
        enable_ocr=False,
    )

    # Internal traceability only — not shown in user UI
    text = "\n\n".join(
        f"[Page {b.page_number}] {b.section_title or ''}\n{b.text}"
        for b in extraction.blocks
    )
    result = await extract_requirements_from_text(
        text=text,
        ollama_base_url=payload.ollama_base_url,
        model=payload.llm_model,
        temperature=payload.temperature,
        extract_mode=payload.extract_mode,
    )
    raw_reqs = result.get("requirements") or []
    enriched = enrich_requirements(raw_reqs)
    validation = validate_requirements(enriched)
    result["requirements"] = enriched
    result["page_count"] = extraction.page_count
    result["extracted_chars"] = len(text)
    result["extraction_quality"] = quality.to_dict()
    result["requirement_validation"] = validation
    return result


@app.post("/v1/rfp/assess")
async def assess_rfp_requirement(payload: AssessRequirementRequest) -> Dict[str, Any]:
    """Assess an RFP requirement against Product 9.0 capability catalog."""
    from .product_matching import assess_against_product

    if not payload.product_capabilities:
        assessment = {
            "compliance_status": "GREY",
            "compliance_percentage": 0,
            "ai_analysis": (
                "No Product 9.0 capability catalog was provided for this assessment. "
                "Publish a product context version and retry."
            ),
            "missing_elements": ["Product context unavailable"],
            "recommended_actions": [
                "Publish Product 9.0 context from Admin → Product Context",
            ],
            "confidence_score": 0.2,
            "match_strength": "none",
            "matched_capability_key": None,
            "matched_capability_name": None,
            "related_module": None,
            "recommendation_type": "Product Clarification",
            "identified_gap": "Missing product context snapshot",
            "evidence_checklist": [],
        }
        return {
            "embedding_provider": "none",
            "evidence": [],
            "assessment": assessment,
            "product_context_version": payload.product_context_version,
        }

    assessment = await assess_against_product(
        requirement=payload.requirement,
        capabilities=payload.product_capabilities,
        ollama_base_url=payload.ollama_base_url,
        model=payload.llm_model,
        temperature=payload.temperature,
        embedding_model=payload.embedding_model,
        top_k=payload.top_k or 8,
        fast_mode=payload.fast_mode,
        match_mode=payload.match_mode,
    )
    return {
        "embedding_provider": assessment.get("matching_method")
        or "hybrid-product-catalog",
        "evidence": [],
        "assessment": assessment,
        "product_context_version": payload.product_context_version,
    }


@app.post("/v1/rfp/assess-batch")
async def assess_rfp_requirements_batch(payload: AssessBatchRequest) -> Dict[str, Any]:
    """Assess many requirements with one catalog warm + batched query embeds."""
    from .product_matching import assess_batch_against_product, assess_batch_cross

    if not payload.requirements:
        return {
            "assessments": [],
            "product_context_version": payload.product_context_version,
            "count": 0,
        }

    if not payload.product_capabilities:
        empty = {
            "compliance_status": "GREY",
            "compliance_percentage": 0,
            "ai_analysis": (
                "No Product 9.0 capability catalog was provided for this assessment. "
                "Publish a product context version and retry."
            ),
            "missing_elements": ["Product context unavailable"],
            "recommended_actions": [
                "Publish Product 9.0 context from Admin → Product Context",
            ],
            "confidence_score": 0.2,
            "match_strength": "none",
            "matched_capability_key": None,
            "matched_capability_name": None,
            "related_module": None,
            "recommendation_type": "Product Clarification",
            "identified_gap": "Missing product context snapshot",
            "evidence_checklist": [],
        }
        return {
            "assessments": [empty for _ in payload.requirements],
            "product_context_version": payload.product_context_version,
            "count": len(payload.requirements),
        }

    if (
        payload.cross_match
        and payload.requirement_embeddings
        and payload.capability_embeddings
    ):
        assessments = await assess_batch_cross(
            requirements=payload.requirements,
            capabilities=payload.product_capabilities,
            requirement_embeddings=payload.requirement_embeddings,
            capability_embeddings=payload.capability_embeddings,
            ollama_base_url=payload.ollama_base_url,
            model=payload.llm_model,
            embedding_model=payload.embedding_model,
            top_k=payload.top_k or 8,
            match_mode=payload.match_mode,
            lexical_top_k=payload.lexical_top_k or 10,
        )
    else:
        assessments = await assess_batch_against_product(
            requirements=payload.requirements,
            capabilities=payload.product_capabilities,
            ollama_base_url=payload.ollama_base_url,
            model=payload.llm_model,
            embedding_model=payload.embedding_model,
            top_k=payload.top_k or 8,
            match_mode=payload.match_mode,
        )
    return {
        "assessments": assessments,
        "product_context_version": payload.product_context_version,
        "count": len(assessments),
    }


@app.post("/v1/rfp/summarize")
async def summarize_assessment(payload: SummarizeAssessmentRequest) -> Dict[str, Any]:
    from .product_matching import build_executive_summary, build_final_assessment

    return {
        "executive_summary": build_executive_summary(
            title=payload.title,
            total=payload.total,
            green=payload.green,
            orange=payload.orange,
            red=payload.red,
            grey=payload.grey,
            compliance_pct=payload.compliance_pct,
        ),
        "final_assessment": build_final_assessment(
            compliance_pct=payload.compliance_pct,
            red=payload.red,
            grey=payload.grey,
            mandatory_failures=payload.mandatory_failures,
        ),
    }


class CatalogAuditRequest(BaseModel):
    capabilities: List[Dict[str, Any]] = Field(default_factory=list)


@app.post("/v1/product/catalog-audit")
async def audit_product_catalog(payload: CatalogAuditRequest) -> Dict[str, Any]:
    """Flag junk rows and status/text corrections using the same rules as matching."""
    from .catalog_quality import clean_capability_text, infer_status, junk_reason

    items: List[Dict[str, Any]] = []
    for cap in payload.capabilities:
        name = str(cap.get("name") or "")
        desc = str(cap.get("description") or "")
        module = str(cap.get("moduleName") or cap.get("module_name") or "")
        reason = junk_reason(name, desc, module)
        clean_name = clean_capability_text(name)
        clean_desc = clean_capability_text(desc) or clean_name
        status, limits = infer_status(f"{clean_name} {clean_desc}", str(cap.get("status") or "AVAILABLE"))
        items.append(
            {
                "id": cap.get("id"),
                "key": cap.get("key"),
                "junk_reason": reason,
                "name": clean_name,
                "description": clean_desc,
                "status": status,
                "added_limitations": limits,
            }
        )
    return {"items": items, "junk": sum(1 for i in items if i["junk_reason"])}


@app.post("/v1/product/extract-capabilities")
async def extract_product_capabilities(
    payload: ExtractProductContextRequest,
) -> Dict[str, Any]:
    from .product_context_extract import extract_product_catalog_from_text

    try:
        extraction = extract_document(payload.file_path, payload.file_type)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    text = "\n\n".join(
        f"[Page {b.page_number}] {b.section_title or ''}\n{b.text}".strip()
        for b in extraction.blocks
    )
    catalog = await extract_product_catalog_from_text(
        text=text,
        ollama_base_url=payload.ollama_base_url,
        model=payload.llm_model,
        temperature=payload.temperature,
    )
    capability_count = sum(len(m.get("capabilities") or []) for m in catalog["modules"])
    return {
        **catalog,
        "page_count": extraction.page_count,
        "extracted_chars": len(text),
        "module_count": len(catalog["modules"]),
        "capability_count": capability_count,
        "extraction_source": catalog.get("extraction_source"),
        "enriched": catalog.get("enriched", False),
    }
