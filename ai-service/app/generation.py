from __future__ import annotations

import hashlib
import json
import re
from typing import Any, AsyncIterator, Dict, List, Optional

import httpx


async def stream_ollama_chat(
    *,
    ollama_base_url: str,
    model: str,
    messages: List[Dict[str, str]],
    temperature: float = 0.1,
    max_tokens: int = 2048,
) -> AsyncIterator[str]:
    model = await resolve_chat_model(ollama_base_url, model)
    payload = {
        "model": model,
        "messages": messages,
        "stream": True,
        "options": {
            "temperature": temperature,
            "num_predict": max_tokens,
        },
    }
    async with httpx.AsyncClient(timeout=None) as client:
        async with client.stream(
            "POST",
            f"{ollama_base_url.rstrip('/')}/api/chat",
            json=payload,
        ) as response:
            response.raise_for_status()
            async for line in response.aiter_lines():
                if not line:
                    continue
                data = json.loads(line)
                content = (data.get("message") or {}).get("content") or ""
                if content:
                    yield content
                if data.get("done"):
                    break


_MODEL_RESOLVE_CACHE: Dict[str, str] = {}
_EMBED_ONLY_HINTS = ("embed", "bge", "minilm", "e5-")


def _model_size_rank(name: str) -> float:
    m = re.search(r"(\d+(?:\.\d+)?)b\b", name.lower())
    return float(m.group(1)) if m else 0.0


async def resolve_chat_model(ollama_base_url: str, model: str) -> str:
    """Use the configured model if installed, else the largest installed chat model.

    A configured-but-missing model makes every LLM step 404 and silently fall back
    to heuristics, so prefer a working local model over failing.
    """
    cache_key = f"{ollama_base_url}|{model}"
    if cache_key in _MODEL_RESOLVE_CACHE:
        return _MODEL_RESOLVE_CACHE[cache_key]
    resolved = model
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            res = await client.get(f"{ollama_base_url.rstrip('/')}/api/tags")
            res.raise_for_status()
            names = [str(m.get("name") or "") for m in res.json().get("models") or []]
        installed = set(names) | {n.split(":")[0] for n in names if n.endswith(":latest")}
        if model not in installed:
            chat_models = [
                n for n in names if n and not any(h in n.lower() for h in _EMBED_ONLY_HINTS)
            ]
            family = model.split(":")[0]
            same_family = [n for n in chat_models if n.split(":")[0] == family]
            pool = same_family or chat_models
            if pool:
                resolved = max(pool, key=_model_size_rank)
    except Exception:
        return model
    _MODEL_RESOLVE_CACHE[cache_key] = resolved
    return resolved


async def ollama_chat(
    *,
    ollama_base_url: str,
    model: str,
    messages: List[Dict[str, str]],
    temperature: float = 0.1,
    max_tokens: int = 2048,
    timeout_s: float = 120.0,
) -> str:
    model = await resolve_chat_model(ollama_base_url, model)
    payload = {
        "model": model,
        "messages": messages,
        "stream": False,
        "options": {
            "temperature": temperature,
            "num_predict": max_tokens,
        },
        "format": "json",
    }
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        res = await client.post(
            f"{ollama_base_url.rstrip('/')}/api/chat",
            json=payload,
        )
        if res.status_code >= 400:
            payload.pop("format", None)
            res = await client.post(
                f"{ollama_base_url.rstrip('/')}/api/chat",
                json=payload,
            )
        res.raise_for_status()
        data = res.json()
        return ((data.get("message") or {}).get("content") or "").strip()


def extract_json_object(text: str) -> Dict[str, Any]:
    text = text.strip()
    try:
        return json.loads(text)
    except Exception:
        pass
    match = re.search(r"\{[\s\S]*\}", text)
    if match:
        try:
            return json.loads(match.group(0))
        except Exception:
            pass
    match_arr = re.search(r"\[[\s\S]*\]", text)
    if match_arr:
        try:
            parsed = json.loads(match_arr.group(0))
            if isinstance(parsed, list):
                return {"items": parsed}
        except Exception:
            pass
    return {}


def _normalize_text(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip().lower())


def content_hash(text: str) -> str:
    return hashlib.sha1(_normalize_text(text).encode("utf-8")).hexdigest()[:16]


def dedupe_contexts(contexts: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Keep unique chunks by chunk_id / document+page+hash. Prefer higher score."""
    best: Dict[str, Dict[str, Any]] = {}
    order: List[str] = []

    for ctx in contexts:
        text = str(ctx.get("text") or "")
        if not text.strip():
            continue
        key = (
            str(ctx.get("chunk_id") or "")
            or f"{ctx.get('document_id')}|{ctx.get('page_number')}|{content_hash(text)}"
        )
        existing = best.get(key)
        score = float(ctx.get("score") or 0)
        if existing is None:
            best[key] = ctx
            order.append(key)
            continue
        if score > float(existing.get("score") or 0):
            best[key] = ctx

    # Drop near-duplicate excerpts from the same document
    unique: List[Dict[str, Any]] = []
    seen_soft: set = set()
    for key in order:
        ctx = best[key]
        text = str(ctx.get("text") or "")
        doc = str(ctx.get("document_id") or ctx.get("document_name") or "")
        soft = f"{doc}|{_normalize_text(text)[:140]}"
        if soft in seen_soft:
            continue
        seen_soft.add(soft)
        unique.append(ctx)
    return unique


_STOPWORDS = {
    "a",
    "an",
    "the",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "to",
    "of",
    "in",
    "on",
    "for",
    "and",
    "or",
    "with",
    "about",
    "tell",
    "me",
    "what",
    "which",
    "how",
    "do",
    "does",
    "did",
    "we",
    "our",
    "you",
    "your",
    "have",
    "has",
    "had",
    "any",
    "from",
    "that",
    "this",
    "these",
    "those",
    "please",
    "can",
    "could",
    "would",
    "should",
    "i",
}


# Expand query terms so RFP/compliance questions still match capability docs
_TERM_SYNONYMS: Dict[str, List[str]] = {
    "compliance": [
        "compliant",
        "certification",
        "certificate",
        "iso",
        "soc",
        "security",
        "policy",
        "evidence",
        "requirement",
        "audit",
    ],
    "rfp": [
        "requirement",
        "proposal",
        "tender",
        "capability",
        "compliance",
        "evidence",
    ],
    "analyse": ["analyze", "analysis", "assessment", "evaluate", "review", "status"],
    "analyze": ["analyse", "analysis", "assessment", "evaluate", "review", "status"],
    "status": ["compliance", "assessment", "score", "progress"],
    "security": ["iso", "soc", "encryption", "certification", "policy"],
    "certification": ["iso", "soc", "certificate", "compliance", "security"],
    "capability": ["capabilities", "experience", "cloud", "infrastructure", "support"],
    "capabilities": ["capability", "experience", "cloud", "infrastructure"],
    "cloud": ["aws", "azure", "migration", "infrastructure"],
    "evidence": ["document", "policy", "certification", "excerpt"],
    "requirement": ["requirements", "compliance", "mandatory", "clause"],
    "requirements": ["requirement", "compliance", "mandatory", "clause"],
    "missing": ["gap", "absent", "not found", "insufficient"],
    "gap": ["missing", "gaps", "insufficient"],
}


def question_terms(question: str) -> List[str]:
    tokens = re.findall(r"[a-z0-9]{3,}", (question or "").lower())
    base = [t for t in tokens if t not in _STOPWORDS]
    expanded: List[str] = []
    seen = set()
    for term in base:
        if term not in seen:
            expanded.append(term)
            seen.add(term)
        for syn in _TERM_SYNONYMS.get(term, []):
            if syn not in seen:
                expanded.append(syn)
                seen.add(syn)
    return expanded


def _is_org_knowledge_question(question: str) -> bool:
    q = (question or "").lower()
    markers = [
        "rfp",
        "compliance",
        "certif",
        "secur",
        "cloud",
        "capability",
        "capabilities",
        "disaster",
        "recovery",
        "policy",
        "evidence",
        "requirement",
        "document",
        "organis",
        "organiz",
        "company",
        "infrastructure",
        "encryption",
        "support",
        "gap",
        "missing",
        "assessment",
        "analyse",
        "analyze",
    ]
    return any(m in q for m in markers)


def contexts_relevant_to_question(
    question: str,
    contexts: List[Dict[str, Any]],
    *,
    min_score: float = 0.28,
) -> List[Dict[str, Any]]:
    """Drop clearly off-topic chunks; keep org/RFP retrieval soft.

    Hash-embedding fallback often returns low absolute scores. Prefer keyword /
    synonym overlap. For organizational questions, keep top contexts even when
    overlap is weak so compliance/capability queries are not emptied.
    """
    if not contexts:
        return []

    terms = question_terms(question)
    if not terms:
        return contexts

    scored: List[tuple] = []
    for ctx in contexts:
        text = _normalize_text(str(ctx.get("text") or ""))
        name = _normalize_text(str(ctx.get("document_name") or ""))
        section = _normalize_text(str(ctx.get("section_title") or ""))
        blob = f"{text} {name} {section}"
        score = float(ctx.get("score") or 0)
        overlap = sum(1 for t in terms if t in blob)
        scored.append((overlap, score, ctx))

    kept = [
        ctx
        for overlap, score, ctx in scored
        if score >= min_score or overlap > 0
    ]
    if kept:
        return kept

    # Soft fallback for org/RFP questions — never invent, but don't blank retrieval
    if _is_org_knowledge_question(question):
        ranked = sorted(scored, key=lambda row: (row[0], row[1]), reverse=True)
        return [ctx for _, __, ctx in ranked[:3]]

    return []


def build_rag_messages(
    question: str,
    contexts: List[Dict[str, Any]],
) -> List[Dict[str, str]]:
    context_blocks = []
    for idx, ctx in enumerate(contexts, start=1):
        context_blocks.append(
            f"[{idx}] Document: {ctx.get('document_name')}\n"
            f"Page: {ctx.get('page_number')}\n"
            f"Section: {ctx.get('section_title')}\n"
            f"Excerpt: {ctx.get('text')}"
        )
    context_text = "\n\n".join(context_blocks) if context_blocks else "NO EVIDENCE FOUND"

    system = (
        "You are an enterprise RFP knowledge assistant. "
        "Answer ONLY using the provided evidence excerpts. "
        "Never invent documents, page numbers, certifications, or capabilities. "
        "CRITICAL: If the excerpts do NOT directly answer the user's question topic, "
        "you MUST set evidence_found=false, sections=[], supporting_points=[], "
        "and summarize that no relevant evidence was found. "
        "Do NOT answer with unrelated company facts (e.g. certifications) when the "
        "user asked about a different topic (e.g. machine learning). "
        "Write a concise summary paragraph first. "
        "Then list distinct findings as separate sections — do not paste full excerpts into the summary. "
        "Do not repeat the same claim in multiple sections. "
        "Return JSON with keys:\n"
        "summary (string, direct answer paragraph),\n"
        "sections (array of {heading, content, type} where type is finding|gap|note),\n"
        "supporting_points (array of {claim, supported, source_index, evidence}),\n"
        "gaps (array of strings for unverified items),\n"
        "follow_up_questions (array of strings),\n"
        "confidence (high|medium|low|none),\n"
        "evidence_found (boolean).\n"
        "source_index is 1-based index into the evidence excerpts."
    )
    user = (
        f"Question: {question}\n\n"
        f"Evidence excerpts:\n{context_text}\n\n"
        "Respond with JSON only. Keep summary under 80 words. "
        "Each section content under 60 words. Do not duplicate text across fields. "
        "If excerpts are off-topic for the question, return evidence_found=false."
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": user},
    ]


def _topic_heading(text: str, fallback: str) -> str:
    section = ""
    # Prefer first markdown-ish heading inside excerpt
    for line in (text or "").splitlines():
        stripped = line.strip()
        if stripped.startswith("#"):
            section = re.sub(r"^#+\s*", "", stripped).strip()
            break
    if section:
        return section[:80]
    return fallback


def fallback_rag_answer(question: str, contexts: List[Dict[str, Any]]) -> Dict[str, Any]:
    if not contexts:
        return {
            "summary": (
                "No documentary evidence relevant to this question was found in the "
                "indexed organizational repository."
            ),
            "answer": (
                "No documentary evidence relevant to this question was found in the "
                "indexed organizational repository. Upload or index supporting documents and try again."
            ),
            "sections": [],
            "supporting_points": [],
            "gaps": [
                "No indexed documents matched this query.",
                "Upload or re-index supporting documents and try again.",
            ],
            "follow_up_questions": [
                "Would you like help identifying which documents to upload?",
            ],
            "confidence": "none",
            "evidence_found": False,
        }

    sections = []
    points = []

    # Prefer splitting the top document into ## sections for readable findings
    terms = question_terms(question)
    top_text = str(contexts[0].get("text") or "")
    md_parts = re.split(r"\n(?=##\s)", top_text)
    if len(md_parts) > 1:
        candidates = []
        for part in md_parts:
            lines = [ln for ln in part.strip().splitlines() if ln.strip()]
            if not lines:
                continue
            heading = re.sub(r"^#+\s*", "", lines[0]).strip() or "Finding"
            body = "\n".join(lines[1:]).strip()
            body = re.sub(r"^#+\s*.*$", "", body, flags=re.M).strip()
            if not body:
                continue
            blob = _normalize_text(f"{heading} {body}")
            overlap = sum(1 for t in terms if t in blob) if terms else 1
            sentences = re.split(r"(?<=[.!?])\s+", body)
            claim = " ".join(sentences[:2]).strip()
            if len(claim) > 320:
                claim = claim[:317].rstrip() + "..."
            candidates.append(
                {
                    "heading": heading,
                    "content": claim,
                    "type": "finding",
                    "overlap": overlap,
                    "evidence": body[:400],
                }
            )
        matched = [c for c in candidates if c["overlap"] > 0]
        chosen = matched if matched else candidates[:3]
        for item in chosen:
            sections.append(
                {
                    "heading": item["heading"],
                    "content": item["content"],
                    "type": "finding",
                }
            )
            points.append(
                {
                    "claim": item["content"],
                    "supported": True,
                    "source_index": 1,
                    "evidence": item["evidence"],
                }
            )

    if not sections:
        for idx, ctx in enumerate(contexts[:5], start=1):
            text = str(ctx.get("text") or "").strip()
            text = re.sub(r"^#+\s*.*$", "", text, flags=re.M).strip()
            heading = _topic_heading(
                str(ctx.get("text") or ""),
                str(ctx.get("section_title") or f"Finding {idx}"),
            )
            heading = re.sub(r"^#+\s*", "", heading).strip()
            sentences = re.split(r"(?<=[.!?])\s+", text)
            claim = " ".join(sentences[:2]).strip() if sentences else text[:280]
            if len(claim) > 320:
                claim = claim[:317].rstrip() + "..."
            sections.append({"heading": heading, "content": claim, "type": "finding"})
            points.append(
                {
                    "claim": claim,
                    "supported": True,
                    "source_index": idx,
                    "evidence": text[:400],
                }
            )

    summary = (
        "Based on the indexed organizational documents, the following capabilities "
        "and evidence were identified."
    )
    if len(sections) == 1:
        summary = (
            f"Based on the indexed organizational documents, relevant evidence was "
            f"found in `{contexts[0].get('document_name')}`."
        )

    return {
        "summary": summary,
        "answer": summary,
        "sections": sections,
        "supporting_points": points,
        "gaps": [],
        "follow_up_questions": [
            "Would you like to review the supporting source excerpts?",
            "Should I compare this against a specific RFP requirement?",
        ],
        "confidence": "medium" if len(contexts) > 1 else "low",
        "evidence_found": True,
    }


def normalize_structured_answer(
    parsed: Dict[str, Any],
    fallback: Dict[str, Any],
    contexts: List[Dict[str, Any]],
) -> Dict[str, Any]:
    summary = (
        str(parsed.get("summary") or parsed.get("answer") or fallback.get("summary") or "")
        .strip()
    )
    if not summary:
        summary = str(fallback.get("summary") or "")

    sections_raw = parsed.get("sections")
    sections: List[Dict[str, Any]] = []
    if isinstance(sections_raw, list) and sections_raw:
        for item in sections_raw:
            if not isinstance(item, dict):
                continue
            heading = str(item.get("heading") or "").strip()
            content = str(item.get("content") or "").strip()
            if not content:
                continue
            sections.append(
                {
                    "heading": heading or "Finding",
                    "content": content,
                    "type": str(item.get("type") or "finding"),
                }
            )
    else:
        # Derive sections from supporting points when model omitted sections
        points = parsed.get("supporting_points") or fallback.get("supporting_points") or []
        for idx, point in enumerate(points[:6], start=1):
            if not isinstance(point, dict):
                continue
            claim = str(point.get("claim") or "").strip()
            if not claim:
                continue
            sections.append(
                {
                    "heading": f"Finding {idx}",
                    "content": claim,
                    "type": "finding" if point.get("supported", True) else "gap",
                }
            )

    # Deduplicate nearly identical section contents
    deduped_sections: List[Dict[str, Any]] = []
    seen = set()
    for section in sections:
        key = content_hash(section["content"])
        if key in seen:
            continue
        seen.add(key)
        # Skip sections that just repeat the summary
        if content_hash(section["content"]) == content_hash(summary):
            continue
        deduped_sections.append(section)

    points = parsed.get("supporting_points")
    if not isinstance(points, list) or not points:
        points = fallback.get("supporting_points") or []

    gaps = parsed.get("gaps")
    if not isinstance(gaps, list):
        gaps = fallback.get("gaps") or []
    gaps = [str(g).strip() for g in gaps if str(g).strip()]

    follow = parsed.get("follow_up_questions")
    if not isinstance(follow, list):
        follow = fallback.get("follow_up_questions") or []
    follow = [str(q).strip() for q in follow if str(q).strip()][:4]

    evidence_found = bool(
        parsed.get(
            "evidence_found",
            fallback.get("evidence_found", bool(contexts)),
        )
    )
    confidence = str(
        parsed.get("confidence") or fallback.get("confidence") or "low"
    ).lower()
    if confidence not in {"high", "medium", "low", "none"}:
        confidence = "low"

    return {
        "summary": summary,
        "answer": summary,  # backward compatible
        "sections": deduped_sections,
        "supporting_points": points,
        "gaps": gaps,
        "follow_up_questions": follow,
        "confidence": confidence,
        "evidence_found": evidence_found and bool(contexts),
    }


def build_markdown_answer(structured: Dict[str, Any]) -> str:
    """Human-readable markdown for persistence / export — no duplicated evidence dump."""
    parts: List[str] = []
    summary = str(structured.get("summary") or structured.get("answer") or "").strip()
    if summary:
        parts.append(summary)

    sections = structured.get("sections") or []
    if sections:
        parts.append("## Key Findings")
        for idx, section in enumerate(sections, start=1):
            heading = str(section.get("heading") or f"Finding {idx}").strip()
            content = str(section.get("content") or "").strip()
            parts.append(f"### {idx}. {heading}\n\n{content}")

    gaps = structured.get("gaps") or []
    if gaps:
        parts.append("## Information Requiring Verification")
        for gap in gaps:
            parts.append(f"- {gap}")

    return "\n\n".join(parts).strip()
