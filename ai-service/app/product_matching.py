from __future__ import annotations

import hashlib
import math
import re
from typing import Any, Dict, List, Optional, Tuple

from .catalog_quality import clean_capability_text, filter_capabilities, infer_status
from .embeddings import embed_texts_with_fallback
from .generation import extract_json_object, ollama_chat
from .requirement_scope import is_bid_response_requirement


# Domain synonym expansion — improves lexical recall for FSD/RFP wording drift
_SYNONYMS: Dict[str, List[str]] = {
    "sso": ["single", "sign", "saml", "oidc", "oauth", "identity", "idp"],
    "mfa": ["multi", "factor", "otp", "2fa", "authenticator"],
    "auth": ["authentication", "login", "signin", "identity"],
    "proctor": ["proctoring", "invigilat", "supervision", "integrity", "monitoring"],
    "exam": ["assessment", "test", "session", "candidate"],
    "lockdown": ["browser", "secure", "kiosk", "restrict"],
    "recording": ["record", "video", "audio", "webcam", "camera", "microphone", "media"],
    "ai": ["detection", "ml", "model", "behaviour", "behavior", "anomaly"],
    "websocket": ["realtime", "real-time", "socket", "live"],
    "api": ["integration", "webhook", "sdk", "endpoint"],
    "rbac": ["role", "permission", "access", "tenant", "admin"],
    "report": ["analytics", "dashboard", "export", "csv", "pdf"],
    "compliance": ["audit", "policy", "gdpr", "iso", "soc"],
    "launch": ["token", "entry", "access", "link", "bootstrap"],
    "lms": ["learning", "course", "learner", "training", "enrol", "enroll"],
    "otp": ["one-time", "password", "sms", "verification", "mobile"],
    "certificate": ["certification", "badge", "credential", "completion"],
    "enrol": ["enroll", "enrollment", "enrolment", "register", "assignment"],
    "login": ["signin", "sign-in", "authenticate", "credentials", "session"],
    "offline": ["sync", "synchronise", "synchronize", "reconnect", "connectivity"],
    "mobile": ["android", "ios", "play", "store", "application", "app"],
    "video": ["module", "progress", "completion", "watch", "streaming"],
    "administrator": ["admin", "helpdesk", "help", "desk", "unlock"],
    "mandatory": ["required", "compulsory", "assigned"],
    "attendance": ["classroom", "participation", "confirm"],
    "search": ["filter", "keyword", "catalogue", "catalog", "course"],
}

_CAP_EMBED_CACHE: Dict[str, List[float]] = {}
_IDF_CACHE: Dict[str, Dict[str, float]] = {}
_PREP_CACHE: Dict[str, List[Dict[str, Any]]] = {}


def _catalog_fingerprint(capabilities: List[Dict[str, Any]]) -> str:
    parts = [
        f"{c.get('key') or c.get('id') or ''}|{c.get('name') or ''}|{c.get('status') or ''}"
        for c in capabilities
    ]
    digest = hashlib.sha1("\n".join(parts).encode("utf-8", errors="ignore")).hexdigest()
    return f"{len(capabilities)}:{digest}"


def _tokenize(text: str) -> List[str]:
    return re.findall(r"[a-z0-9]{3,}", (text or "").lower())


def _tokenize_set(text: str) -> set[str]:
    return set(_tokenize(text))


def _expand_tokens(tokens: set[str]) -> set[str]:
    out = set(tokens)
    for tok in list(tokens):
        for syns in _SYNONYMS.get(tok, []):
            out.add(syns)
        for key, syns in _SYNONYMS.items():
            if tok == key or tok in syns:
                out.add(key)
                out.update(syns)
    return out


def _req_str(requirement: Dict[str, Any], *keys: str) -> str:
    for key in keys:
        val = requirement.get(key)
        if val is not None and str(val).strip():
            return str(val).strip()
    return ""


def _strip_checklist_title(title: str) -> str:
    t = str(title or "").strip()
    return re.sub(r"^[A-Z]\d+\s*\|\s*", "", t).strip() or t


def _requirement_text(requirement: Dict[str, Any]) -> str:
    return " ".join(
        p
        for p in [
            _req_str(requirement, "title"),
            _req_str(requirement, "interpretation", "normalized_text", "normalizedText"),
            _req_str(requirement, "description"),
            _req_str(requirement, "original_clause"),
            _req_str(requirement, "category"),
        ]
        if p
    ).strip()


def _requirement_embed_queries(requirement: Dict[str, Any]) -> List[str]:
    """Up to two views for max-pooled semantic similarity (fast batch path)."""
    polish = _req_str(requirement, "interpretation", "normalized_text", "normalizedText")
    desc = _req_str(requirement, "description", "original_clause")
    title = _strip_checklist_title(_req_str(requirement, "title"))
    primary = polish or desc or title
    queries: List[str] = []
    if primary:
        queries.append(primary[:2000])
    secondary_parts = [title] if title else []
    if desc and desc not in primary:
        secondary_parts.append(desc[:800])
    elif polish and title and title.lower() not in polish.lower():
        secondary_parts = [title]
    if secondary_parts:
        secondary = ". ".join(secondary_parts)[:2000]
        if _norm_compare(secondary) != _norm_compare(primary):
            queries.append(secondary)
    return queries[:2] if queries else [" "]


def _token_overlap_ratio(req_text: str, cap_text: str) -> float:
    req_body = re.sub(r"^[a-z]\d+\s*\|\s*", "", req_text.lower())
    req_body = re.sub(r"the system shall\s*", "", req_body)
    req_body = re.sub(r"^fr-[a-z]+-\d+\s*[:\-–—]?\s*", "", req_body)
    req_tokens = _expand_tokens(_tokenize_set(req_body))
    cap_tokens = _expand_tokens(_tokenize_set(cap_text))
    if not req_tokens:
        return 0.0
    return len(req_tokens & cap_tokens) / len(req_tokens)


def _capability_text(cap: Dict[str, Any]) -> str:
    return " ".join(
        [
            str(cap.get("name") or ""),
            str(cap.get("description") or ""),
            str(cap.get("functionalSpecs") or cap.get("functional_specs") or ""),
            str(cap.get("technicalSpecs") or cap.get("technical_specs") or ""),
            " ".join(cap.get("tags") or []),
            str(cap.get("moduleName") or cap.get("module_name") or ""),
            str(cap.get("key") or ""),
            " ".join(str(x) for x in (cap.get("limitations") or [])),
        ]
    ).strip()


_SYSTEM_TAGS = {"heuristic", "from-document", "fr-inventory", "imported", "seed"}


def _capability_embed_text(cap: Dict[str, Any]) -> str:
    """Natural-language view for embeddings: no keys, ids or pipeline tags."""
    name = re.sub(r"^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—]?\s*", "", str(cap.get("name") or ""), flags=re.I)
    desc = str(cap.get("description") or "").strip()
    module = str(cap.get("moduleName") or cap.get("module_name") or "").strip()
    parts = [f"{module}: {name}" if module else name]
    if desc and desc.lower() not in name.lower():
        parts.append(desc)
    for field in ("functionalSpecs", "functional_specs", "technicalSpecs", "technical_specs"):
        val = str(cap.get(field) or "").strip()
        if val and not val.lower().startswith("source requirement"):
            parts.append(val)
    limitations = [str(x) for x in (cap.get("limitations") or []) if str(x).strip()]
    if limitations:
        parts.append("Limitations: " + "; ".join(limitations))
    return ". ".join(p for p in parts if p).strip()


def _cap_cache_key(cap: Dict[str, Any], embedding_model: str) -> str:
    raw = f"v4|{embedding_model}|{_capability_embed_text(cap)}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()


def _cosine(a: List[float], b: List[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    na = 0.0
    nb = 0.0
    for x, y in zip(a, b):
        dot += x * y
        na += x * x
        nb += y * y
    if na <= 0 or nb <= 0:
        return 0.0
    return max(0.0, min(1.0, dot / (math.sqrt(na) * math.sqrt(nb))))


def _status_prior(status: str) -> float:
    s = (status or "AVAILABLE").upper()
    return {
        "AVAILABLE": 0.08,
        "PARTIALLY_AVAILABLE": 0.02,
        "NEEDS_CLARIFICATION": -0.02,
        "PLANNED": -0.04,
        "NOT_AVAILABLE": -0.06,
    }.get(s, 0.0)


def _fr_ids(text: str) -> set[str]:
    return {m.group(1).upper() for m in re.finditer(r"\b(FR-[A-Z]{2,6}-\d{2,4})\b", text or "", re.I)}


def _containment_boost(req_text: str, cap_text: str) -> float:
    """Phrase / near-duplicate boost when same doc feeds both sides."""
    req = re.sub(r"\s+", " ", req_text.lower()).strip()
    cap = re.sub(r"\s+", " ", cap_text.lower()).strip()
    # Exact FR-id alignment beats fuzzy neighbors (FR-CAN-001 vs FR-CAN-002)
    req_ids = _fr_ids(req_text)
    cap_ids = _fr_ids(cap_text)
    if req_ids and cap_ids and (req_ids & cap_ids):
        return 0.7
    if req_ids and cap_ids and not (req_ids & cap_ids):
        # Different FR ids — suppress false-neighbor lexical wins
        return -0.15
    if len(req) < 24 or len(cap) < 24:
        return 0.0
    # Strip FR- id prefix for containment
    req_body = re.sub(r"^fr-[a-z]+-\d+\s*[:\-–—]?\s*", "", req).strip()
    short = req_body[:120]
    if short and short in cap:
        return 0.45
    req_tokens = _tokenize(req_body)
    if len(req_tokens) < 4:
        return 0.0
    cap_tokens = set(_tokenize(cap))
    hit = sum(1 for t in req_tokens if t in cap_tokens)
    coverage = hit / len(req_tokens)
    if coverage >= 0.85:
        return 0.4
    if coverage >= 0.65:
        return 0.25
    if coverage >= 0.45:
        return 0.12
    return 0.0


def _idf_weights(capabilities: List[Dict[str, Any]]) -> Dict[str, float]:
    """Catalog-level IDF so rare technical tokens weigh more than stop-ish words."""
    fp = _catalog_fingerprint(capabilities)
    cached = _IDF_CACHE.get(fp)
    if cached is not None:
        return cached
    df: Dict[str, int] = {}
    n = max(len(capabilities), 1)
    for cap in capabilities:
        for tok in _tokenize_set(_capability_text(cap)):
            df[tok] = df.get(tok, 0) + 1
    weights = {t: math.log(1 + n / (1 + c)) for t, c in df.items()}
    _IDF_CACHE[fp] = weights
    if len(_IDF_CACHE) > 8:
        _IDF_CACHE.pop(next(iter(_IDF_CACHE)))
    return weights


def lexical_score(
    requirement: Dict[str, Any],
    cap: Dict[str, Any],
    idf: Dict[str, float],
) -> float:
    req_text = _requirement_text(requirement)
    cap_text = _capability_text(cap)
    req_ids = _fr_ids(req_text)
    cap_ids = _fr_ids(cap_text) | _fr_ids(str(cap.get("key") or ""))
    # Hard preference: same FR id = near exact; different FR ids = not a match
    if req_ids and cap_ids:
        if req_ids & cap_ids:
            return 1.05
        return 0.02
    req_tokens = _expand_tokens(_tokenize_set(req_text))
    cap_tokens = _tokenize_set(cap_text)
    if not req_tokens or not cap_tokens:
        return 0.0

    # Weighted Jaccard using IDF on intersection
    inter = req_tokens & cap_tokens
    if not inter:
        base = 0.0
    else:
        num = sum(idf.get(t, 1.0) for t in inter)
        den = sum(idf.get(t, 1.0) for t in (req_tokens | cap_tokens)) or 1.0
        base = num / den

    name = str(cap.get("name") or "").lower().strip()
    title = str(requirement.get("title") or "").lower().strip()
    if name and name in req_text.lower():
        base += 0.28
    if title and len(title) > 8 and title in cap_text.lower():
        base += 0.2

    # Whole-word tag hits only; short area codes ("can", "pro", "ten") match everything as substrings.
    req_words = _tokenize_set(req_text)
    tags = [
        str(t).lower()
        for t in (cap.get("tags") or [])
        if len(str(t)) >= 4 and str(t).lower() not in _SYSTEM_TAGS
    ]
    tag_hits = sum(1 for t in tags if t in req_words)
    base += min(0.15, tag_hits * 0.05)

    base += _containment_boost(req_text, cap_text)
    return max(0.0, min(1.2, base))


async def _ensure_cap_embeddings(
    capabilities: List[Dict[str, Any]],
    *,
    ollama_base_url: str,
    embedding_model: str,
) -> str:
    missing_caps: List[Dict[str, Any]] = []
    missing_keys: List[str] = []
    for cap in capabilities:
        key = _cap_cache_key(cap, embedding_model)
        if key not in _CAP_EMBED_CACHE:
            missing_caps.append(cap)
            missing_keys.append(key)
    provider = "cache"
    if missing_caps:
        texts = [_capability_embed_text(c)[:4000] for c in missing_caps]
        vectors, provider = await embed_texts_with_fallback(
            texts,
            ollama_base_url=ollama_base_url,
            embedding_model=embedding_model,
            allow_fallback=True,
            task="document",
        )
        for key, vec in zip(missing_keys, vectors):
            _CAP_EMBED_CACHE[key] = vec
    return provider


def _cap_identity(cap: Dict[str, Any]) -> str:
    return str(cap.get("key") or cap.get("id") or cap.get("name") or id(cap))


def _char_ngram_set(text: str, n: int = 4) -> set[str]:
    s = re.sub(r"\s+", " ", (text or "").lower()).strip()
    if len(s) < n:
        return {s} if s else set()
    return {s[i : i + n] for i in range(len(s) - n + 1)}


def _ngram_jaccard(a: str, b: str, n: int = 4) -> float:
    sa, sb = _char_ngram_set(a, n), _char_ngram_set(b, n)
    if not sa or not sb:
        return 0.0
    inter = len(sa & sb)
    union = len(sa | sb) or 1
    return inter / union


def _rrf_scores(ranked_id_lists: List[List[str]], k: int = 60) -> Dict[str, float]:
    """Reciprocal Rank Fusion across retrieval channels."""
    scores: Dict[str, float] = {}
    for ids in ranked_id_lists:
        for rank, cid in enumerate(ids):
            scores[cid] = scores.get(cid, 0.0) + 1.0 / (k + rank + 1)
    return scores


def _minmax(values: Dict[str, float], *, abs_floor: float = 0.05) -> Dict[str, float]:
    """Min-max normalize for ranking only.

    Absolute compliance decisions must NOT use these values alone: when all
    raw scores are weak, the top item still becomes 1.0 and looks decisive.
    Near-zero / flat maps collapse to 0 so weak catalogs do not inflate hybrid.
    """
    if not values:
        return {}
    lo = min(values.values())
    hi = max(values.values())
    if hi < abs_floor:
        return {k: 0.0 for k in values}
    if hi - lo < 1e-9:
        return {k: 0.0 for k in values}
    return {k: (v - lo) / (hi - lo) for k, v in values.items()}


def _requirement_query_text(requirement: Dict[str, Any], *, single_query: bool = True) -> List[str]:
    if not single_query:
        return _requirement_embed_queries(requirement)
    full = _requirement_text(requirement)[:4000]
    if full:
        return [full]
    title = _req_str(requirement, "title")[:500]
    if title:
        return [title]
    return []


def _semantic_scores_from_vecs(
    capabilities: List[Dict[str, Any]],
    req_vecs: List[List[float]],
    *,
    embedding_model: str,
) -> Dict[str, float]:
    scores: Dict[str, float] = {}
    if not req_vecs:
        return scores
    for cap in capabilities:
        cid = _cap_identity(cap)
        key = _cap_cache_key(cap, embedding_model)
        cap_vec = _CAP_EMBED_CACHE.get(key, [])
        best = 0.0
        for rv in req_vecs:
            best = max(best, _cosine(rv, cap_vec))
        scores[cid] = best
    return scores


async def _multi_query_semantic_scores(
    requirement: Dict[str, Any],
    capabilities: List[Dict[str, Any]],
    *,
    ollama_base_url: str,
    embedding_model: str,
    single_query: bool = False,
    precomputed_query_vecs: Optional[List[List[float]]] = None,
) -> Tuple[Dict[str, float], str]:
    """Embed query views (or reuse precomputed); per-cap score = max cosine across views."""
    if precomputed_query_vecs is not None:
        return (
            _semantic_scores_from_vecs(
                capabilities, precomputed_query_vecs, embedding_model=embedding_model
            ),
            "cache",
        )

    queries = _requirement_query_text(requirement, single_query=single_query)
    if not queries:
        return {}, "none"

    req_vecs, provider = await embed_texts_with_fallback(
        queries,
        ollama_base_url=ollama_base_url,
        embedding_model=embedding_model,
        allow_fallback=True,
        task="query",
    )
    return (
        _semantic_scores_from_vecs(capabilities, req_vecs, embedding_model=embedding_model),
        provider,
    )


async def _llm_rerank(
    requirement: Dict[str, Any],
    ranked: List[Tuple[float, Dict[str, Any], Dict[str, float]]],
    *,
    ollama_base_url: str,
    model: str,
    top_n: int = 8,
) -> Dict[str, float]:
    """Ask the LLM to score top candidates 0-1 for coverage relevance."""
    slice_ = ranked[:top_n]
    if len(slice_) < 2:
        return {}
    lines = []
    for i, (score, cap, comps) in enumerate(slice_, start=1):
        lines.append(
            f"{i}. key={cap.get('key')} | name={cap.get('name')} | "
            f"status={cap.get('status')} | hybrid={score:.3f} "
            f"lex={comps.get('lexical')} sem={comps.get('semantic')}\n"
            f"   desc={(str(cap.get('description') or '')[:280])}"
        )
    prompt = (
        "Score how well each Product 9.0 capability covers the RFP requirement.\n"
        'Return JSON only: {"scores":[{"key":"...","score":0.0-1.0}]}\n'
        "Rules: exact feature/protocol match → 0.85-1.0; partial → 0.4-0.7; "
        "related but not covering → 0.15-0.35; irrelevant → 0-0.1.\n"
        f"Requirement: {requirement.get('title')}\n"
        f"Details: {requirement.get('description') or requirement.get('original_clause')}\n\n"
        "Candidates:\n" + "\n".join(lines)
    )
    try:
        raw = await ollama_chat(
            ollama_base_url=ollama_base_url,
            model=model,
            messages=[
                {
                    "role": "system",
                    "content": "You are a precise product-capability matcher. JSON only.",
                },
                {"role": "user", "content": prompt},
            ],
            temperature=0.0,
            max_tokens=800,
        )
        parsed = extract_json_object(raw)
        out: Dict[str, float] = {}
        for item in parsed.get("scores") or []:
            if not isinstance(item, dict):
                continue
            key = str(item.get("key") or "").strip()
            try:
                sc = float(item.get("score"))
            except (TypeError, ValueError):
                continue
            if key:
                out[key] = max(0.0, min(1.0, sc))
        return out
    except Exception:
        return {}


async def rank_capabilities_hybrid(
    requirement: Dict[str, Any],
    capabilities: List[Dict[str, Any]],
    *,
    ollama_base_url: str,
    embedding_model: str,
    top_n: int = 8,
    llm_model: str | None = None,
    enable_llm_rerank: bool = True,
    fast_mode: bool = False,
    precomputed_query_vecs: Optional[List[List[float]]] = None,
    skip_cap_embed: bool = False,
) -> Tuple[List[Tuple[float, Dict[str, Any], Dict[str, float]]], str]:
    """
    Best-of hybrid retrieve + fuse:
      1) FR-id exact channel
      2) IDF lexical + synonym expansion + containment
      3) Multi-query semantic embeddings (max-pool) — single query in fast_mode
      4) Char n-gram soft match
      5) Reciprocal Rank Fusion across channels
      6) Optional LLM rerank on top candidates (disabled in fast_mode)
    """
    if not capabilities:
        return [], "none"

    idf = _idf_weights(capabilities)
    if skip_cap_embed:
        provider = "cache"
    else:
        provider = await _ensure_cap_embeddings(
            capabilities,
            ollama_base_url=ollama_base_url,
            embedding_model=embedding_model,
        )

    req_text = _requirement_text(requirement)
    req_ids = _fr_ids(req_text)

    lex_raw: Dict[str, float] = {}
    ngram_raw: Dict[str, float] = {}
    fr_hits: List[str] = []
    by_id: Dict[str, Dict[str, Any]] = {}

    for cap in capabilities:
        cid = _cap_identity(cap)
        by_id[cid] = cap
        lex = lexical_score(requirement, cap, idf)
        lex_raw[cid] = lex
        # n-gram is relatively expensive — skip in fast mode
        ngram_raw[cid] = (
            0.0 if fast_mode else _ngram_jaccard(req_text, _capability_text(cap), n=4)
        )
        cap_ids = _fr_ids(_capability_text(cap)) | _fr_ids(str(cap.get("key") or ""))
        if req_ids and (req_ids & cap_ids):
            fr_hits.append(cid)

    sem_raw, sem_provider = await _multi_query_semantic_scores(
        requirement,
        capabilities,
        ollama_base_url=ollama_base_url,
        embedding_model=embedding_model,
        single_query=fast_mode,
        precomputed_query_vecs=precomputed_query_vecs,
    )
    if sem_provider == "hash_fallback":
        provider = "best-hash"
    elif provider == "cache":
        provider = f"best-{sem_provider}"
    else:
        provider = f"best-{provider}"

    def _sorted_ids(score_map: Dict[str, float]) -> List[str]:
        return [
            cid
            for cid, _ in sorted(score_map.items(), key=lambda x: x[1], reverse=True)
        ]

    rrf_lists = [
        _sorted_ids(lex_raw),
        _sorted_ids(sem_raw) if sem_raw else [],
    ]
    if not fast_mode and any(v > 0 for v in ngram_raw.values()):
        rrf_lists.append(_sorted_ids(ngram_raw))
    if fr_hits:
        rrf_lists.append(fr_hits + [c for c in _sorted_ids(lex_raw) if c not in fr_hits])

    rrf = _rrf_scores([lst for lst in rrf_lists if lst], k=60)
    lex_n = _minmax(lex_raw)
    sem_n = _minmax(sem_raw) if sem_raw else {cid: 0.0 for cid in by_id}
    ngram_n = _minmax(ngram_raw) if not fast_mode else {cid: 0.0 for cid in by_id}
    rrf_n = _minmax(rrf)

    if fast_mode:
        # Prioritize semantic + lexical for speed path
        if sem_provider == "hash_fallback":
            w_lex, w_sem, w_ng, w_rrf = 0.55, 0.15, 0.0, 0.30
        else:
            w_lex, w_sem, w_ng, w_rrf = 0.28, 0.52, 0.0, 0.20
    elif sem_provider == "hash_fallback":
        w_lex, w_sem, w_ng, w_rrf = 0.38, 0.12, 0.15, 0.35
    else:
        w_lex, w_sem, w_ng, w_rrf = 0.22, 0.48, 0.08, 0.22

    scored: List[Tuple[float, Dict[str, Any], Dict[str, float]]] = []
    for cid, cap in by_id.items():
        prior = _status_prior(str(cap.get("status") or ""))
        lex = lex_raw.get(cid, 0.0)
        sem = sem_raw.get(cid, 0.0)
        hybrid = (
            w_lex * lex_n.get(cid, 0.0)
            + w_sem * sem_n.get(cid, 0.0)
            + w_ng * ngram_n.get(cid, 0.0)
            + w_rrf * rrf_n.get(cid, 0.0)
            + prior
        )
        if lex >= 0.35 and sem >= 0.55:
            hybrid += 0.06
        if lex >= 0.55 and sem >= 0.65:
            hybrid += 0.08
        if cid in fr_hits:
            hybrid = max(hybrid, 0.95)
        elif lex >= 0.75:
            hybrid = max(hybrid, 0.84)
        elif lex >= 0.55 and sem >= 0.5:
            hybrid = max(hybrid, 0.70)
        hybrid = max(0.0, min(1.3, hybrid))
        scored.append(
            (
                hybrid,
                cap,
                {
                    "lexical": round(lex, 4),
                    "semantic": round(sem, 4),
                    "ngram": round(ngram_raw.get(cid, 0.0), 4),
                    "rrf": round(rrf.get(cid, 0.0), 5),
                    "status_prior": prior,
                    "fr_exact": 1.0 if cid in fr_hits else 0.0,
                    "embed_provider": sem_provider,
                },
            )
        )

    scored.sort(key=lambda x: x[0], reverse=True)

    top = scored[0] if scored else None
    top_comps = top[2] if top else {}
    should_rerank = (
        enable_llm_rerank
        and bool(llm_model)
        and len(scored) >= 2
        and float(top_comps.get("fr_exact") or 0) < 1.0
        and float(top_comps.get("lexical") or 0) < 0.75
    )
    if should_rerank:
        llm_scores = await _llm_rerank(
            requirement,
            scored,
            ollama_base_url=ollama_base_url,
            model=llm_model or "",
            top_n=min(10, max(top_n, 8)),
        )
        if llm_scores:
            blended: List[Tuple[float, Dict[str, Any], Dict[str, float]]] = []
            for score, cap, comps in scored:
                key = str(cap.get("key") or "")
                if key in llm_scores:
                    llm_s = llm_scores[key]
                    new_score = max(0.0, min(1.3, 0.60 * score + 0.40 * llm_s + 0.05))
                    comps = {**comps, "llm_rerank": round(llm_s, 4)}
                    blended.append((new_score, cap, comps))
                else:
                    blended.append((score, cap, comps))
            blended.sort(key=lambda x: x[0], reverse=True)
            scored = blended
            provider = f"{provider}+llm-rerank"

    return scored[:top_n], provider



def rank_capabilities(
    requirement: Dict[str, Any], capabilities: List[Dict[str, Any]], top_n: int = 8
) -> List[Tuple[float, Dict[str, Any]]]:
    """Sync lexical-only rank (fallback / tests)."""
    idf = _idf_weights(capabilities)
    scored = [
        (lexical_score(requirement, cap, idf), cap) for cap in capabilities
    ]
    scored.sort(key=lambda x: x[0], reverse=True)
    return scored[:top_n]


# ---------------------------------------------------------------------------
# Evidence bands — calibrated on raw nomic-embed-text cosine (with task prefixes)
# and raw lexical scores, NOT on min-max normalised hybrid (which always makes
# the best-of-bad candidate look like 1.0).
#
# Calibration (scripts/eval_matching.py, clean ProctorShield catalog):
#   paraphrased in-domain requirements : sem min 0.675, median 0.81
#   off-domain (CAPF / payroll / GIS)   : sem max 0.677, median 0.60, lex max 0.25
# The 0.64–0.72 band overlaps, so it is never auto-GREEN: it goes to the judge
# (balanced / expert) or to human review (fast).
# ---------------------------------------------------------------------------
SEM_STRONG = 0.80
SEM_LIKELY = 0.72
SEM_WEAK = 0.64
LEX_STRONG = 0.55
LEX_LIKELY = 0.40
LEX_WEAK = 0.30

MATCH_MODES = ("fast", "balanced", "expert")

# Kept for backwards compatibility with older imports.
_ABS_LEX_MATCH = LEX_WEAK
_ABS_SEM_MATCH = SEM_WEAK
_ABS_LEX_GREEN = LEX_LIKELY
_ABS_SEM_GREEN = SEM_STRONG


def evidence_band(components: Dict[str, Any]) -> str:
    """exact | strong | likely | weak | none from raw retrieval components."""
    lex = float(components.get("lexical") or 0)
    sem = float(components.get("semantic") or 0)
    if float(components.get("fr_exact") or 0) >= 1.0:
        return "exact"
    if lex >= LEX_STRONG or sem >= SEM_STRONG or (sem >= SEM_LIKELY and lex >= LEX_LIKELY):
        return "strong"
    if sem >= SEM_LIKELY or (sem >= SEM_WEAK and lex >= LEX_WEAK) or lex >= LEX_LIKELY:
        return "likely"
    if sem >= SEM_WEAK or lex >= LEX_WEAK:
        return "weak"
    return "none"


def _effective_evidence_band(
    band: str,
    requirement: Dict[str, Any],
    ranked: List[Tuple[float, Dict[str, Any], Dict[str, float]]],
) -> str:
    """Upgrade weak/likely bands using margin + token overlap — still no LLM (fast path)."""
    if not ranked or band in ("exact", "none"):
        return band
    if band == "strong":
        return band

    _, top_cap, comps = ranked[0]
    lex = float(comps.get("lexical") or 0)
    sem = float(comps.get("semantic") or 0)
    sem2 = float(ranked[1][2].get("semantic") or 0) if len(ranked) > 1 else 0.0
    margin = sem - sem2
    req_t = _requirement_text(requirement)
    cap_t = _capability_text(top_cap)
    contain = _containment_boost(req_t, cap_t)
    overlap = _token_overlap_ratio(req_t, cap_t)

    if band == "weak":
        if sem >= SEM_STRONG or (sem >= SEM_LIKELY and margin >= 0.025):
            return "strong"
        if contain >= 0.38 and sem >= 0.58:
            return "strong"
        if sem >= SEM_LIKELY and (margin >= 0.02 or overlap >= 0.32):
            return "likely"
        if sem >= SEM_WEAK and margin >= 0.04 and (lex >= LEX_WEAK or overlap >= 0.28):
            return "likely"
        if overlap >= 0.4 and sem >= 0.55:
            return "likely"
        if lex >= LEX_STRONG and sem >= 0.54:
            return "likely"
        if contain >= 0.22 and sem >= 0.57 and margin >= 0.02:
            return "likely"
        if sem < 0.50 and lex < 0.16 and margin < 0.015:
            return "none"
    elif band == "likely":
        if sem >= SEM_STRONG or (sem >= 0.76 and margin >= 0.03):
            return "strong"
        if contain >= 0.35 and sem >= 0.62:
            return "strong"
    return band


def prepare_capabilities(capabilities: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Drop junk rows, strip bleed-over text and correct status from the row's own wording."""
    fp = _catalog_fingerprint(capabilities)
    cached = _PREP_CACHE.get(fp)
    if cached is not None:
        return cached
    out: List[Dict[str, Any]] = []
    for cap in filter_capabilities(capabilities):
        name = clean_capability_text(str(cap.get("name") or ""))
        desc = clean_capability_text(str(cap.get("description") or "")) or name
        status, extra_limits = infer_status(f"{name} {desc}", str(cap.get("status") or "AVAILABLE"))
        limitations = list(cap.get("limitations") or [])
        for lim in extra_limits:
            if lim not in limitations:
                limitations.append(lim)
        out.append({**cap, "name": name, "description": desc, "status": status, "limitations": limitations})
    _PREP_CACHE[fp] = out
    if len(_PREP_CACHE) > 8:
        _PREP_CACHE.pop(next(iter(_PREP_CACHE)))
    return out


def _cap_fields(cap: Dict[str, Any]) -> Tuple[str, Any, Any, Any, List[str]]:
    return (
        str(cap.get("status") or "AVAILABLE").upper(),
        cap.get("name"),
        cap.get("key"),
        cap.get("moduleName") or cap.get("module_name"),
        [str(x) for x in (cap.get("limitations") or []) if str(x).strip()],
    )


def _human_label(text: Any, max_len: int = 110) -> str:
    """Short client-facing label — strip FR-IDs and noisy prefixes."""
    raw = re.sub(r"\s+", " ", str(text or "")).strip(" |:-–—")
    if not raw:
        return ""
    cleaned = re.sub(r"^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—]?\s*", "", raw, flags=re.IGNORECASE).strip()
    cleaned = cleaned or raw
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 1].rstrip(" ,;:-") + "…"
    return cleaned


def _norm_compare(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(text or "").lower()).strip()


def _req_label(requirement: Dict[str, Any]) -> str:
    title = _human_label(requirement.get("title") or "")
    if title:
        return title
    desc = _human_label(requirement.get("description") or "", max_len=120)
    return desc or "This requirement"


def _cap_display_name(cap: Optional[Dict[str, Any]]) -> str:
    if not cap:
        return ""
    return _human_label(cap.get("name") or "")


def _cap_summary(cap: Optional[Dict[str, Any]]) -> str:
    if not cap:
        return ""
    name = _cap_display_name(cap)
    desc = str(cap.get("description") or "").strip()
    specs = str(cap.get("functionalSpecs") or cap.get("functional_specs") or "").strip()
    blurb = desc or specs
    if not blurb:
        return ""
    blurb = re.sub(r"\s+", " ", blurb)
    # Skip when description is basically the same as the name (stops FR title spam).
    if name and _norm_compare(blurb) in {_norm_compare(name), _norm_compare(str(cap.get("name") or ""))}:
        return ""
    if name and _norm_compare(blurb).startswith(_norm_compare(name)) and len(blurb) < len(name) + 24:
        return ""
    human = _human_label(blurb, max_len=180)
    if name and _norm_compare(human) == _norm_compare(name):
        return ""
    return human


def _format_sections(
    *,
    verdict: str,
    match: str = "",
    why: str = "",
    gap: str = "",
    next_step: str = "",
) -> str:
    lines: List[str] = [f"Verdict: {verdict}"]
    if match:
        lines.append(f"Match: {match}")
    if why:
        lines.append(f"Why: {why}")
    if gap:
        lines.append(f"Gap: {gap}")
    if next_step:
        lines.append(f"Next step: {next_step}")
    return "\n".join(lines)


def _client_analysis(
    *,
    verdict: str,
    requirement: Dict[str, Any],
    cap: Optional[Dict[str, Any]] = None,
    gap: str = "",
    extra_reason: str = "",
) -> str:
    """Short labeled copy a client can scan in seconds."""
    _ = _req_label(requirement)  # keep helper used / ready for future ask snippets
    status_raw, _raw_name, _key, module, limitations = (
        _cap_fields(cap) if cap else ("", None, None, None, [])
    )
    match_name = _cap_display_name(cap)
    if match_name and module:
        match_line = f"{match_name} ({module})"
    else:
        match_line = match_name
    what_it_does = _cap_summary(cap)
    why = (extra_reason or "").strip()
    lim = "; ".join(_human_label(x, max_len=120) for x in limitations if str(x).strip())
    gap_text = _human_label(gap or lim or "", max_len=180)

    if verdict == "FULL":
        return _format_sections(
            verdict="Fully covered",
            match=match_line,
            why=why or what_it_does or "Product 9.0 already supports this.",
            next_step="Include as supported in the response",
        )

    if verdict == "PARTIAL":
        return _format_sections(
            verdict="Partially covered",
            match=match_line,
            why=why or what_it_does or "Only part of this need is available today.",
            gap=gap_text or "Confirm the remaining details before committing.",
            next_step="Show what is ready, and call out the remaining gap",
        )

    if verdict == "UNCLEAR_DOC":
        return _format_sections(
            verdict="Needs clarification",
            match=match_line,
            why=why or what_it_does or "Related capability exists, but detail is not clear enough.",
            gap="Do not promise full support until product confirms exact behaviour.",
            next_step="Ask the product team to confirm, then update the answer",
        )

    if verdict == "PLANNED":
        return _format_sections(
            verdict="Not available today",
            match=match_line,
            why=why or what_it_does or "This capability is planned, not shipped yet.",
            gap=gap_text or "Not in the current release.",
            next_step="Offer a phased plan, wait for delivery, or propose an alternative",
        )

    if verdict == "NOT_AVAILABLE":
        return _format_sections(
            verdict="Not available",
            match=match_line,
            why="Related capability is marked as not available in Product 9.0.",
            gap=gap_text or "Cannot commit to this requirement today.",
            next_step="Build it, partner for it, or negotiate it out of scope",
        )

    if verdict == "WEAK":
        return _format_sections(
            verdict="Needs human review",
            match=match_line,
            why=why or what_it_does or "Possible overlap is too weak to confirm.",
            gap="Do not treat this as covered without expert review.",
            next_step="Have a solution expert verify before the bid response",
        )

    if verdict == "NOT_A_REQUIREMENT":
        return _format_sections(
            verdict="Not a product requirement",
            why=why or "This reads like background text, not a software feature to deliver.",
            next_step="Confirm with the buyer; exclude from scoring if not needed",
        )

    # NONE / no match
    return _format_sections(
        verdict="Not covered",
        why=why or "No clear Product 9.0 capability matches this need.",
        gap=gap_text or "This is a gap in the current product.",
        next_step="Build it, find an equivalent, or discuss scope with the buyer",
    )


def _result(
    *,
    status: str,
    analysis: str,
    cap: Optional[Dict[str, Any]],
    score: float,
    components: Optional[Dict[str, Any]],
    strength: str,
    confidence: float,
    missing: Optional[List[str]] = None,
    actions: Optional[List[str]] = None,
    rec_type: Optional[str] = None,
    gap: Optional[str] = None,
    method: str = "hybrid-heuristic",
) -> Dict[str, Any]:
    pct = {"GREEN": 100, "ORANGE": 50}.get(status, 0)
    _, name, key, module, _ = _cap_fields(cap) if cap else ("", None, None, None, [])
    return {
        "compliance_status": status,
        "compliance_percentage": pct,
        "ai_analysis": analysis,
        "missing_elements": missing or [],
        "recommended_actions": actions or [],
        "confidence_score": round(confidence, 3),
        "match_strength": strength,
        "matched_capability_key": key,
        "matched_capability_name": name,
        "related_module": module,
        "recommendation_type": rec_type,
        "identified_gap": gap,
        "evidence_checklist": [],
        "matching_method": method,
        "retrieval_score": round(score, 4),
        "retrieval_components": components,
    }


def _bid_response_result(requirement: Dict[str, Any], method: str = "scope-filter") -> Dict[str, Any]:
    return _result(
        status="GREY",
        analysis=_client_analysis(
            verdict="NOT_A_REQUIREMENT",
            requirement=requirement,
            extra_reason="This is a bid, commercial, or submission instruction — not a product feature to score.",
        ),
        cap=None,
        score=0.0,
        components=None,
        strength="none",
        confidence=0.92,
        actions=["Answer in the proposal or commercial section, not against Product 9.0 capabilities"],
        rec_type="Bid Response",
        gap="Out of product scope",
        method=method,
    )


_PROHIBITION_RE = re.compile(
    r"\b(no |not allow|shall not |must not |without |prohibit|forbidden|disallow|cannot |can't |do not allow)\b",
    re.I,
)


def _requirement_is_prohibition(requirement: Dict[str, Any]) -> bool:
    return bool(_PROHIBITION_RE.search(_requirement_text(requirement)))


def _cap_affirms_prohibition(cap: Dict[str, Any], requirement: Dict[str, Any]) -> bool:
    """Requirement forbids a feature; capability documents that restriction."""
    req_tokens = _expand_tokens(_tokenize_set(_requirement_text(requirement)))
    noise = {
        "system",
        "shall",
        "the",
        "not",
        "must",
        "allow",
        "allowed",
        "feature",
        "user",
        "users",
    }
    req_focus = {t for t in req_tokens if t not in noise and len(t) > 2}
    if not req_focus:
        return False
    cap_text = _capability_text(cap).lower()
    affirm = (
        "not available",
        "cannot ",
        "can't ",
        "not allowed",
        "no self",
        "self-registration",
        "self registration",
        "is not ",
        "are not ",
        "does not ",
        "do not ",
    )
    if not any(p in cap_text for p in affirm):
        return False
    cap_tokens = _expand_tokens(_tokenize_set(cap_text))
    return len(req_focus & cap_tokens) >= 1


def _no_match_result(requirement: Dict[str, Any], score: float = 0.0, components=None, method="hybrid-heuristic", reason: str | None = None):
    title = str(requirement.get("title") or "Requested capability")
    return _result(
        status="RED",
        analysis=_client_analysis(
            verdict="NONE",
            requirement=requirement,
            extra_reason=reason or "",
        ),
        cap=None,
        score=score,
        components=components,
        strength="none",
        confidence=0.7,
        missing=[title],
        actions=[
            "Add this capability to Product 9.0, or confirm an equivalent already exists",
            "If bidding anyway, document this as a gap and propose a delivery plan",
        ],
        rec_type="New Feature Development",
        gap=title,
        method=method,
    )


def _status_from_coverage(
    coverage: str,
    cap: Dict[str, Any],
    *,
    score: float,
    components: Dict[str, Any],
    strength: str,
    confidence: float,
    method: str,
    missing_note: str = "",
    reason: str = "",
    requirement: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Combine 'how well the capability covers the ask' with the capability's product status."""
    status_raw, name, _, module, limitations = _cap_fields(cap)
    req = requirement or {"title": name or "This requirement"}

    if status_raw == "NEEDS_CLARIFICATION":
        return _result(
            status="GREY",
            analysis=_client_analysis(
                verdict="UNCLEAR_DOC", requirement=req, cap=cap, extra_reason=reason
            ),
            cap=cap, score=score, components=components, strength=strength, confidence=min(confidence, 0.55),
            missing=limitations or ["Insufficient product specification detail"],
            actions=[
                "Clarify Product 9.0 documentation for this area",
                "Re-assess after the product team confirms exact behaviour",
            ],
            rec_type="Product Clarification", gap="Insufficient documentation to confirm support", method=method,
        )
    if status_raw in ("NOT_AVAILABLE", "PLANNED"):
        if _requirement_is_prohibition(req) and _cap_affirms_prohibition(cap, req):
            return _result(
                status="GREEN",
                analysis=_client_analysis(
                    verdict="FULL",
                    requirement=req,
                    cap=cap,
                    extra_reason=reason or "Product documentation states this restriction.",
                ),
                cap=cap,
                score=score,
                components=components,
                strength=strength,
                confidence=max(confidence, 0.82),
                actions=["Include as supported in the response"],
                method=method,
            )
        planned = status_raw == "PLANNED"
        return _result(
            status="RED",
            analysis=_client_analysis(
                verdict="PLANNED" if planned else "NOT_AVAILABLE",
                requirement=req,
                cap=cap,
                extra_reason=reason,
            ),
            cap=cap, score=score, components=components, strength=strength, confidence=confidence,
            missing=[str(name)],
            actions=[
                f"Deliver “{name}” before committing to this RFP"
                if planned
                else f"Build “{name}” or propose an alternative"
            ],
            rec_type="Existing Feature Enhancement" if planned else "New Feature Development",
            gap=f"{name} is {status_raw.lower().replace('_', ' ')}", method=method,
        )
    if coverage == "FULL" and status_raw == "AVAILABLE" and not limitations:
        return _result(
            status="GREEN",
            analysis=_client_analysis(
                verdict="FULL", requirement=req, cap=cap, extra_reason=reason
            ),
            cap=cap, score=score, components=components, strength=strength, confidence=confidence,
            actions=["Include as supported in the response"],
            method=method,
        )
    gap = missing_note or ("; ".join(limitations) if limitations else "Full coverage not confirmed")
    return _result(
        status="ORANGE",
        analysis=_client_analysis(
            verdict="PARTIAL", requirement=req, cap=cap, gap=gap, extra_reason=reason
        ),
        cap=cap, score=score, components=components, strength=strength if strength != "exact" else "strong",
        confidence=confidence,
        missing=[gap],
        actions=[
            f"Close the remaining gap in “{name}” or confirm coverage with the product team",
            "In the client response, separate what is covered today from what is still pending",
        ],
        rec_type="Existing Feature Enhancement", gap=gap, method=method,
    )


def heuristic_product_assess(
    requirement: Dict[str, Any],
    capabilities: List[Dict[str, Any]],
    ranked: Optional[List[Tuple[float, Dict[str, Any], Dict[str, float]]]] = None,
) -> Dict[str, Any]:
    """No-LLM decision from evidence bands (used by fast mode and as judge fallback)."""
    if ranked is None:
        simple = rank_capabilities(requirement, capabilities, top_n=5)
        ranked = [(s, c, {"lexical": s, "semantic": 0.0, "status_prior": 0.0}) for s, c in simple]
    if not ranked:
        return _no_match_result(requirement)

    score, cap, comps = ranked[0]
    band = _effective_evidence_band(evidence_band(comps), requirement, ranked)
    if band == "none":
        return _no_match_result(requirement, score, comps)
    if band in ("exact", "strong"):
        return _status_from_coverage(
            "FULL", cap, score=score, components=comps,
            strength="exact" if band == "exact" else "strong",
            confidence=0.92 if band == "exact" else 0.82, method="hybrid-heuristic",
            requirement=requirement,
        )
    if band == "likely":
        return _status_from_coverage(
            "PARTIAL", cap, score=score, components=comps, strength="partial",
            confidence=0.6, method="hybrid-heuristic",
            missing_note="Likely related capability — full coverage not verified",
            requirement=requirement,
        )
    # weak: related wording only — never counted as compliant without review
    return _result(
        status="GREY",
        analysis=_client_analysis(verdict="WEAK", requirement=requirement, cap=cap),
        cap=cap, score=score, components=comps, strength="weak", confidence=0.4,
        missing=["Coverage not verified"],
        actions=[
            "Have a solution expert verify this against Product 9.0",
            "Re-run in balanced/expert mode if you need a stricter second pass",
        ],
        rec_type="Human Review", gap="Weak match — needs review", method="hybrid-heuristic",
    )


# Static system prompt (rules + examples) so Ollama can reuse the cached prefix per call.
JUDGE_SYSTEM = """You are a strict pre-sales solution architect for a software product.
Decide whether candidate product capabilities deliver what an RFP requirement asks for.
Shared words or a similar topic are NOT coverage. The capability must actually perform the requested function.

Verdicts:
FULL = one candidate clearly performs the requested function.
PARTIAL = one candidate performs a real part of it; say what is missing.
NONE = no candidate performs it.
NOT_A_REQUIREMENT = background, narrative, a heading, or a physical/organisational matter that no software product could satisfy.

Example 1
Requirement: Users can reset a forgotten password themselves.
A) Login audit history per user
B) Self-service password reset through an emailed one-time link
{"verdict":"FULL","pick":"B","missing":"","reason":"Self-service reset via email link is provided."}

Example 2
Requirement: Reports must be exportable to PDF, Excel and Power BI.
A) Export reports as PDF and CSV
{"verdict":"PARTIAL","pick":"A","missing":"Excel and Power BI export","reason":"PDF export exists; Excel and Power BI are not listed."}

Example 3
Requirement: The regiment was raised in 1965 to guard the western frontier.
A) Session access control with expiring tokens
{"verdict":"NOT_A_REQUIREMENT","pick":null,"missing":"","reason":"Historical narrative, not a software function."}

Example 4
Requirement: The system must generate monthly payslips with tax deductions.
A) Per-tenant analytics and quota meters
{"verdict":"NONE","pick":null,"missing":"Payroll and payslip generation","reason":"No payroll capability exists; analytics is unrelated."}

Reply with one JSON object only: {"verdict":..., "pick":..., "missing":..., "reason":...}. Keep reason under 20 words."""

JUDGE_TEMPLATE = """Requirement: {req}
{cands}"""


async def _llm_judge(
    requirement: Dict[str, Any],
    ranked: List[Tuple[float, Dict[str, Any], Dict[str, float]]],
    *,
    ollama_base_url: str,
    model: str,
    max_candidates: int = 4,
) -> Optional[Dict[str, Any]]:
    cands = ranked[:max_candidates]
    if not cands:
        return None
    letters = "ABCDEFGH"
    lines = []
    for i, (_, cap, _) in enumerate(cands):
        name = re.sub(r"^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—]?\s*", "", str(cap.get("name") or ""), flags=re.I)
        desc = str(cap.get("description") or "")
        detail = desc if desc and desc.lower() not in name.lower() else ""
        lines.append(f"{letters[i]}) {name}{(' — ' + detail[:200]) if detail else ''}")
    req_text = str(requirement.get("title") or "").strip()
    body = str(requirement.get("description") or requirement.get("original_clause") or "").strip()
    if body and body.lower() not in req_text.lower():
        req_text = f"{req_text}\n{body[:600]}"
    try:
        raw = await ollama_chat(
            ollama_base_url=ollama_base_url,
            model=model,
            messages=[
                {"role": "system", "content": JUDGE_SYSTEM},
                {"role": "user", "content": JUDGE_TEMPLATE.format(req=req_text, cands="\n".join(lines))},
            ],
            temperature=0.0,
            max_tokens=120,
        )
        parsed = extract_json_object(raw)
    except Exception:
        return None
    verdict = str(parsed.get("verdict") or "").strip().upper().replace(" ", "_")
    if verdict not in ("FULL", "PARTIAL", "NONE", "NOT_A_REQUIREMENT"):
        return None
    pick = str(parsed.get("pick") or "").strip().upper()[:1]
    idx = letters.find(pick) if pick else -1
    if verdict in ("FULL", "PARTIAL") and not (0 <= idx < len(cands)):
        idx = 0
    return {
        "verdict": verdict,
        "index": idx,
        "missing": str(parsed.get("missing") or "").strip()[:200],
        "reason": str(parsed.get("reason") or "").strip()[:240],
    }


def normalize_product_assessment(
    parsed: Dict[str, Any],
    *,
    ranked: Optional[List[Tuple[float, Dict[str, Any], Dict[str, float]]]] = None,
    method: str = "hybrid-llm",
) -> Dict[str, Any]:
    """Validate an LLM-produced assessment against retrieval evidence."""
    status = str(parsed.get("compliance_status") or "RED").upper()
    if status not in ("GREEN", "ORANGE", "RED", "GREY"):
        status = "RED"
    top = ranked[0] if ranked else None
    band = evidence_band(top[2]) if top else "none"

    if status in ("GREEN", "ORANGE") and top and band == "none":
        status = "RED"
        parsed["match_strength"] = "none"
        parsed["recommendation_type"] = "New Feature Development"
        parsed["ai_analysis"] = "No matching Product 9.0 capability found for this requirement."
    elif status == "GREEN" and top and band == "weak":
        status = "ORANGE"
        parsed["match_strength"] = "partial"
        parsed["recommendation_type"] = parsed.get("recommendation_type") or "Existing Feature Enhancement"

    pct = {"GREEN": 100, "ORANGE": 50}.get(status, 0)
    return {
        "compliance_status": status,
        "compliance_percentage": pct,
        "ai_analysis": parsed.get("ai_analysis") or "Assessment generated from Product 9.0 context.",
        "missing_elements": parsed.get("missing_elements") or [],
        "recommended_actions": parsed.get("recommended_actions") or [],
        "confidence_score": float(parsed.get("confidence_score") or 0.5),
        "match_strength": parsed.get("match_strength") or "partial",
        "matched_capability_key": parsed.get("matched_capability_key"),
        "matched_capability_name": parsed.get("matched_capability_name"),
        "related_module": parsed.get("related_module"),
        "recommendation_type": parsed.get("recommendation_type"),
        "identified_gap": parsed.get("identified_gap"),
        "evidence_checklist": [],
        "matching_method": method,
        "retrieval_score": round(top[0], 4) if top else None,
        "retrieval_components": top[2] if top else None,
    }


def _apply_judgement(
    requirement: Dict[str, Any],
    ranked: List[Tuple[float, Dict[str, Any], Dict[str, float]]],
    band: str,
    judged: Dict[str, Any],
    *,
    method: str,
) -> Dict[str, Any]:
    """Asymmetric trust: the judge may always reject, but may only approve as far as
    retrieval evidence allows. Small local models over-approve topic look-alikes."""
    score, _, comps = ranked[0]
    verdict = judged["verdict"]
    reason = judged["reason"]

    if verdict == "NOT_A_REQUIREMENT":
        if band == "strong":
            # Strong evidence vs. "not a requirement" — conflict, let a human decide.
            heur = heuristic_product_assess(requirement, [], ranked=ranked)
            heur.update(
                compliance_status="GREY",
                compliance_percentage=0,
                match_strength="weak",
                recommendation_type="Human Review",
                ai_analysis=_client_analysis(
                    verdict="WEAK",
                    requirement=requirement,
                    cap=ranked[0][1],
                    extra_reason="Catalog overlap is strong, but this may not be a real buyer requirement.",
                ),
                matching_method=method,
            )
            return heur
        return _result(
            status="GREY",
            analysis=_client_analysis(
                verdict="NOT_A_REQUIREMENT",
                requirement=requirement,
                extra_reason=reason,
            ),
            cap=None, score=score, components=comps, strength="none", confidence=0.75,
            actions=["Confirm with the buyer whether this line needs a product answer"],
            rec_type="Human Review", gap="Not a product requirement", method=method,
        )

    if verdict == "NONE":
        if band == "strong":
            heur = heuristic_product_assess(requirement, [], ranked=ranked)
            if heur["compliance_status"] == "GREEN":
                top_cap = ranked[0][1]
                heur.update(
                    compliance_status="ORANGE",
                    compliance_percentage=50,
                    match_strength="partial",
                    ai_analysis=_client_analysis(
                        verdict="PARTIAL",
                        requirement=requirement,
                        cap=top_cap,
                        gap="Coverage was disputed on review — confirm with the product team",
                        extra_reason=reason,
                    ),
                    recommendation_type="Human Review",
                    identified_gap="Coverage disputed — confirm with product team",
                )
            heur["matching_method"] = method
            return heur
        if band == "likely":
            # Off-domain text does not reach this band in calibration; a rejection here is
            # more often a judge miss than a true gap.
            _, top_cap, _ = ranked[0]
            return _result(
                status="GREY",
                analysis=_client_analysis(
                    verdict="WEAK",
                    requirement=requirement,
                    cap=top_cap,
                    extra_reason=reason or "Automated review could not confirm coverage.",
                ),
                cap=top_cap, score=score, components=comps, strength="weak", confidence=0.45,
                missing=[judged["missing"] or "Coverage not verified"],
                actions=["Confirm coverage with the product team before answering the client"],
                rec_type="Human Review", gap="Coverage disputed — needs review", method=method,
            )
        return _no_match_result(requirement, score, comps, method=method, reason=reason or None)

    j_score, j_cap, j_comps = ranked[judged["index"]]
    j_band = evidence_band(j_comps)
    if j_band in ("weak", "none"):
        # Approval without retrieval support is not trusted.
        return _result(
            status="GREY",
            analysis=_client_analysis(
                verdict="WEAK",
                requirement=requirement,
                cap=j_cap,
                extra_reason=reason or "Catalog evidence is too weak to trust an automatic yes.",
            ),
            cap=j_cap, score=j_score, components=j_comps, strength="weak", confidence=0.45,
            missing=[judged["missing"] or "Coverage not verified"],
            actions=["Confirm coverage with the product team before answering the client"],
            rec_type="Human Review", gap="Weak match — needs review", method=method,
        )
    return _status_from_coverage(
        verdict, j_cap, score=j_score, components=j_comps,
        strength="strong" if verdict == "FULL" else "partial",
        confidence=0.85 if verdict == "FULL" else 0.7,
        method=method, missing_note=judged["missing"], reason=reason,
        requirement=requirement,
    )


def _needs_judge(band: str, mode: str) -> bool:
    if mode == "fast" or band in ("exact", "none"):
        return False
    if mode == "expert":
        return True
    return band in ("likely", "weak")


async def _decide_from_ranked(
    *,
    requirement: Dict[str, Any],
    caps: List[Dict[str, Any]],
    ranked: List[Tuple[float, Dict[str, Any], Dict[str, float]]],
    provider: str,
    mode: str,
    ollama_base_url: str,
    model: str,
) -> Dict[str, Any]:
    if not ranked:
        return _no_match_result(requirement, method=f"{provider}+{mode}")

    _score, _top_cap, comps = ranked[0]
    band = evidence_band(comps)

    if _needs_judge(band, mode):
        judged = await _llm_judge(
            requirement, ranked, ollama_base_url=ollama_base_url, model=model
        )
        if judged:
            return _apply_judgement(
                requirement, ranked, band, judged, method=f"{provider}+judge"
            )

    result = heuristic_product_assess(requirement, caps, ranked=ranked)
    result["matching_method"] = f"{provider}+{mode}"
    return result


async def assess_against_product(
    *,
    requirement: Dict[str, Any],
    capabilities: List[Dict[str, Any]],
    ollama_base_url: str,
    model: str,
    temperature: float = 0.0,
    embedding_model: str = "nomic-embed-text",
    top_k: int = 8,
    fast_mode: bool = True,
    match_mode: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Expert matching:
      1. Clean catalog (junk rows out, status from row wording)
      2. Hybrid retrieval (FR-id, IDF lexical, nomic semantic, RRF)
      3. Evidence band from raw scores
      4. fast     → band decides (no LLM)
         balanced → exact/strong decided by evidence; likely/weak verified by LLM judge
         expert   → every plausible match verified by LLM judge
    """
    mode = (match_mode or ("fast" if fast_mode else "balanced")).lower()
    if mode not in MATCH_MODES:
        mode = "fast"

    if is_bid_response_requirement(requirement):
        return _bid_response_result(requirement)

    caps = prepare_capabilities(capabilities)
    ranked, provider = await rank_capabilities_hybrid(
        requirement,
        caps,
        ollama_base_url=ollama_base_url,
        embedding_model=embedding_model,
        top_n=max(top_k, 8),
        llm_model=None,
        enable_llm_rerank=False,
        fast_mode=False,
    )
    return await _decide_from_ranked(
        requirement=requirement,
        caps=caps,
        ranked=ranked,
        provider=provider,
        mode=mode,
        ollama_base_url=ollama_base_url,
        model=model,
    )


def _hybrid_rank_from_semantic_topk(
    requirement: Dict[str, Any],
    caps: List[Dict[str, Any]],
    *,
    sem_row: List[float],
    top_indices: List[int],
    idf: Dict[str, float],
) -> List[Tuple[float, Dict[str, Any], Dict[str, float]]]:
    """Lexical + rules on top semantic candidates only (full cross already done)."""
    scored: List[Tuple[float, Dict[str, Any], Dict[str, float]]] = []
    for j in top_indices:
        if j < 0 or j >= len(caps):
            continue
        cap = caps[j]
        sem = float(sem_row[j])
        lex = lexical_score(requirement, cap, idf)
        cid = _cap_identity(cap)
        prior = _status_prior(str(cap.get("status") or ""))
        hybrid = 0.50 * sem + 0.30 * min(lex, 1.0) + prior
        if lex >= 0.35 and sem >= 0.55:
            hybrid += 0.05
        if lex >= 0.55 and sem >= 0.65:
            hybrid += 0.06
        cap_ids = _fr_ids(_capability_text(cap)) | _fr_ids(str(cap.get("key") or ""))
        req_ids = _fr_ids(_requirement_text(requirement))
        fr_exact = 1.0 if req_ids and cap_ids and (req_ids & cap_ids) else 0.0
        if fr_exact >= 1.0:
            hybrid = max(hybrid, 0.95)
        elif lex >= 0.75:
            hybrid = max(hybrid, 0.84)
        scored.append(
            (
                max(0.0, min(1.3, hybrid)),
                cap,
                {
                    "lexical": round(lex, 4),
                    "semantic": round(sem, 4),
                    "ngram": 0.0,
                    "fr_exact": fr_exact,
                    "cross_match": 1.0,
                },
            )
        )
    scored.sort(key=lambda x: x[0], reverse=True)
    return scored


def _normalize_vec(vec: List[float]) -> List[float]:
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


def _semantic_matrix(
    req_vecs: List[List[float]], cap_vecs: List[List[float]]
) -> List[List[float]]:
    rvs = [_normalize_vec(v) for v in req_vecs if v]
    cvs = [_normalize_vec(v) for v in cap_vecs if v]
    rows: List[List[float]] = []
    for rv in rvs:
        rows.append([_cosine(rv, cv) for cv in cvs])
    return rows


async def assess_batch_cross(
    *,
    requirements: List[Dict[str, Any]],
    capabilities: List[Dict[str, Any]],
    requirement_embeddings: List[List[float]],
    capability_embeddings: Dict[str, List[float]],
    ollama_base_url: str,
    model: str,
    embedding_model: str = "nomic-embed-text",
    top_k: int = 8,
    match_mode: Optional[str] = None,
    lexical_top_k: int = 10,
) -> List[Dict[str, Any]]:
    """Full N×M semantic cross via precomputed vectors; hybrid on top-K per row."""
    mode = (match_mode or "fast").lower()
    if mode not in MATCH_MODES:
        mode = "fast"
    if not requirements:
        return []

    caps = prepare_capabilities(capabilities)
    cap_vecs_ordered: List[List[float]] = []
    caps_with_vec: List[Dict[str, Any]] = []
    for cap in caps:
        key = str(cap.get("key") or "").strip()
        vec = capability_embeddings.get(key)
        if not vec and key:
            for alt_key, alt_vec in capability_embeddings.items():
                if alt_key.lower() == key.lower():
                    vec = alt_vec
                    break
        if not vec:
            continue
        cap_vecs_ordered.append(vec)
        caps_with_vec.append(cap)

    if not caps_with_vec or len(requirement_embeddings) != len(requirements):
        return await assess_batch_against_product(
            requirements=requirements,
            capabilities=capabilities,
            ollama_base_url=ollama_base_url,
            model=model,
            embedding_model=embedding_model,
            top_k=top_k,
            match_mode=match_mode,
        )

    sem_matrix = _semantic_matrix(requirement_embeddings, cap_vecs_ordered)
    idf = _idf_weights(caps_with_vec)
    k_lex = max(3, min(lexical_top_k, len(caps_with_vec)))

    async def _cross_row(req: Dict[str, Any], sem_row: List[float]) -> Dict[str, Any]:
        if is_bid_response_requirement(req):
            return _bid_response_result(req, method="cross-matrix+scope")
        indexed = list(enumerate(sem_row))
        indexed.sort(key=lambda x: x[1], reverse=True)
        top_indices = [i for i, _ in indexed[:k_lex]]
        ranked = _hybrid_rank_from_semantic_topk(
            req, caps_with_vec, sem_row=sem_row, top_indices=top_indices, idf=idf
        )
        if not ranked:
            return _no_match_result(req, method="cross-matrix")
        out = await _decide_from_ranked(
            requirement=req,
            caps=caps_with_vec,
            ranked=ranked,
            provider="cross-matrix",
            mode=mode,
            ollama_base_url=ollama_base_url,
            model=model,
        )
        out["matching_method"] = f"cross-matrix+{mode}"
        return out

    if mode == "fast":
        import asyncio

        results = await asyncio.gather(
            *[_cross_row(req, sem_row) for req, sem_row in zip(requirements, sem_matrix)]
        )
        return list(results)

    results: List[Dict[str, Any]] = []
    for req, sem_row in zip(requirements, sem_matrix):
        results.append(await _cross_row(req, sem_row))
    return results


async def assess_batch_against_product(
    *,
    requirements: List[Dict[str, Any]],
    capabilities: List[Dict[str, Any]],
    ollama_base_url: str,
    model: str,
    embedding_model: str = "nomic-embed-text",
    top_k: int = 8,
    match_mode: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Same quality as single assess, but warm catalog once and batch query embeds."""
    mode = (match_mode or "fast").lower()
    if mode not in MATCH_MODES:
        mode = "fast"

    if not requirements:
        return []

    caps = prepare_capabilities(capabilities)
    await _ensure_cap_embeddings(
        caps,
        ollama_base_url=ollama_base_url,
        embedding_model=embedding_model,
    )

    flat_queries: List[str] = []
    query_slices: List[Tuple[int, int]] = []
    for req in requirements:
        qs = _requirement_embed_queries(req)
        start = len(flat_queries)
        flat_queries.extend(qs)
        query_slices.append((start, len(flat_queries)))

    all_vecs, _sem_provider = await embed_texts_with_fallback(
        flat_queries,
        ollama_base_url=ollama_base_url,
        embedding_model=embedding_model,
        allow_fallback=True,
        task="query",
    )

    results: List[Dict[str, Any]] = []
    for req, (start, end) in zip(requirements, query_slices):
        qvecs = all_vecs[start:end]
        ranked, provider = await rank_capabilities_hybrid(
            req,
            caps,
            ollama_base_url=ollama_base_url,
            embedding_model=embedding_model,
            top_n=max(top_k, 8),
            llm_model=None,
            enable_llm_rerank=False,
            fast_mode=False,
            precomputed_query_vecs=qvecs,
            skip_cap_embed=True,
        )
        results.append(
            await _decide_from_ranked(
                requirement=req,
                caps=caps,
                ranked=ranked,
                provider=provider,
                mode=mode,
                ollama_base_url=ollama_base_url,
                model=model,
            )
        )
    return results


def build_executive_summary(
    *,
    title: str,
    total: int,
    green: int,
    orange: int,
    red: int,
    grey: int,
    compliance_pct: Optional[float],
) -> str:
    pct = f"{compliance_pct:.1f}%" if compliance_pct is not None else "not yet scored"
    lines = [
        f"We compared “{title}” with the live Product 9.0 capability catalog.",
        (
            f"Confirmed compliance is {pct} across {total} requirements: "
            f"{green} fully covered, {orange} partly covered, {red} not covered, "
            f"and {grey} needing clarification."
        ),
    ]
    if green >= max(1, total // 3):
        lines.append(
            "Good news: a solid share of the buyer’s asks already maps to available product capabilities."
        )
    if orange:
        lines.append(
            f"{orange} requirement(s) are only partly covered — useful for a bid narrative, but call out the remaining gaps."
        )
    if red:
        lines.append(
            f"{red} requirement(s) look like clear gaps today and need a build, partner, or scope discussion."
        )
    if grey:
        lines.append(
            f"{grey} item(s) need product clarification before you can answer the client confidently."
        )
    if not red and not grey:
        lines.append("No major confirmed gaps stood out in this pass.")
    return "\n\n".join(lines)


def build_final_assessment(
    *,
    compliance_pct: Optional[float],
    red: int,
    grey: int,
    mandatory_failures: int,
) -> str:
    if compliance_pct is None:
        readiness = "not yet clear"
    elif compliance_pct < 50:
        readiness = "limited"
    elif compliance_pct < 75:
        readiness = "moderate"
    else:
        readiness = "strong"

    lines = [
        f"Overall readiness of Product 9.0 for this RFP looks {readiness}.",
    ]
    if mandatory_failures:
        lines.append(
            f"{mandatory_failures} mandatory requirement(s) are not fully met — treat these as priority before pursuit."
        )
    if red:
        lines.append(
            "Close confirmed capability gaps (or negotiate them) before you commit commercially."
        )
    if grey:
        lines.append(
            "Clarify incomplete product documentation so the remaining grey items can be answered cleanly."
        )
    if not red and not grey and (compliance_pct or 0) >= 85:
        lines.append(
            "Recommended next step: move ahead with the commercial response and double-check any configuration-only items."
        )
    else:
        lines.append(
            "Recommended next step: review the action plan with product and engineering owners, then update the client-facing answers."
        )
    return "\n\n".join(lines)
