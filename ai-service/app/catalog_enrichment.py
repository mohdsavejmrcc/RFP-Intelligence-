"""Expand extracted catalog rows into detailed, embedding-ready product knowledge."""
from __future__ import annotations

import re
from typing import Any, Dict, List

from .catalog_quality import junk_reason
from .generation import extract_json_object, ollama_chat

BATCH_DETAIL_SYSTEM = """You expand draft product capabilities into detailed records for RFP semantic matching.
Rules:
- Use ONLY facts from SOURCE DOCUMENT excerpts and each DRAFT row.
- Skip FAQ questions, section titles, chatbot rules, sample dialogue — set "skip": true for those rows.
- description: 2–4 sentences on product behaviour (learner, admin, configuration).
- functional_specs: bullet-style behaviours the product must support.
- Do not invent integrations or limits not in the source.
Return JSON only: {"items":[{"draft_index":number,"skip":boolean,"name":str,"description":str,
"functional_specs":str,"technical_specs":str,"limitations":str}]}"""


DETAIL_SYSTEM = BATCH_DETAIL_SYSTEM


def _draft_embed_text(cap: Dict[str, Any], module_name: str) -> str:
    return "\n".join(
        [
            f"Module: {module_name}",
            f"Name: {cap.get('name') or ''}",
            f"Draft: {cap.get('description') or ''}",
            f"Tags: {', '.join(cap.get('tags') or [])}",
        ]
    ).strip()


def _source_excerpt(source_text: str, cap: Dict[str, Any], window: int = 2500) -> str:
    """Pull a relevant slice of source text around capability keywords."""
    needle = str(cap.get("name") or cap.get("description") or "")[:60].lower()
    tokens = [t for t in re.findall(r"[a-z]{4,}", needle) if t not in {"that", "with", "from", "your"}]
    if not tokens:
        return source_text[:window]
    lower = source_text.lower()
    best = 0
    best_score = 0
    step = 400
    for start in range(0, max(1, len(source_text) - window), step):
        chunk = lower[start : start + window]
        score = sum(1 for t in tokens if t in chunk)
        if score > best_score:
            best_score = score
            best = start
    return source_text[best : best + window]


async def _enrich_one(
    *,
    cap: Dict[str, Any],
    module_name: str,
    source_text: str,
    ollama_base_url: str,
    model: str,
) -> Dict[str, Any] | None:
    name = str(cap.get("name") or "").strip()
    desc = str(cap.get("description") or "").strip()
    if junk_reason(name, desc, module_name):
        return None
    if (
        len(desc) >= 220
        and name.lower() != desc.lower()
        and re.search(r"\b(administrator|learner|course|system|configured)\b", desc, re.I)
    ):
        out = dict(cap)
        out["functional_specs"] = str(cap.get("functional_specs") or desc)[:3000]
        return out

    excerpt = _source_excerpt(source_text, cap)
    raw = await ollama_chat(
        ollama_base_url=ollama_base_url,
        model=model,
        messages=[
            {"role": "system", "content": DETAIL_SYSTEM},
            {
                "role": "user",
                "content": (
                    f"SOURCE DOCUMENT (excerpt):\n{excerpt[:6000]}\n\n"
                    f"DRAFT CAPABILITY:\n{_draft_embed_text(cap, module_name)}"
                ),
            },
        ],
        temperature=0.0,
        max_tokens=700,
    )
    parsed = extract_json_object(raw) or {}
    if parsed.get("skip"):
        return None
    new_name = re.sub(r"\s+", " ", str(parsed.get("name") or name)).strip()[:200]
    new_desc = re.sub(r"\s+", " ", str(parsed.get("description") or "")).strip()
    if len(new_desc) < 80:
        new_desc = desc if len(desc) > len(new_name) else new_name
    functional = str(parsed.get("functional_specs") or "").strip()[:3000]
    technical = str(parsed.get("technical_specs") or "").strip()[:2000]
    if not functional or functional.lower() == "not documented":
        functional = new_desc[:2000]
    limitations_raw = parsed.get("limitations")
    limitations: List[str] = list(cap.get("limitations") or [])
    if isinstance(limitations_raw, str) and limitations_raw.lower() not in {"", "not documented"}:
        limitations.append(limitations_raw[:500])
    tags = [str(t).strip() for t in (parsed.get("tags") or cap.get("tags") or []) if str(t).strip()][:16]
    if junk_reason(new_name, new_desc, module_name):
        return None
    out = dict(cap)
    out["name"] = new_name
    out["description"] = new_desc[:4000]
    out["functional_specs"] = functional
    out["technical_specs"] = technical or cap.get("technical_specs")
    out["limitations"] = limitations[:12]
    out["tags"] = tags
    return out


async def _enrich_batch_llm(
    *,
    drafts: List[Dict[str, Any]],
    module_name: str,
    source_text: str,
    ollama_base_url: str,
    model: str,
) -> List[Dict[str, Any] | None]:
    lines = []
    for i, cap in enumerate(drafts):
        lines.append(f"{i}. {cap.get('name') or ''} | {cap.get('description') or ''}")
    excerpt = _source_excerpt(source_text, drafts[0] if drafts else {}, window=5000)
    raw = await ollama_chat(
        ollama_base_url=ollama_base_url,
        model=model,
        messages=[
            {"role": "system", "content": BATCH_DETAIL_SYSTEM},
            {
                "role": "user",
                "content": (
                    f"MODULE: {module_name}\n\nSOURCE:\n{excerpt[:7000]}\n\nDRAFTS:\n"
                    + "\n".join(lines)
                ),
            },
        ],
        temperature=0.0,
        max_tokens=2200,
    )
    parsed = extract_json_object(raw) or {}
    items = parsed.get("items") or parsed.get("capabilities") or []
    out: List[Dict[str, Any] | None] = [None] * len(drafts)
    for item in items:
        if not isinstance(item, dict):
            continue
        idx = int(item.get("draft_index") if item.get("draft_index") is not None else -1)
        if idx < 0 or idx >= len(drafts):
            continue
        if item.get("skip"):
            continue
        draft = drafts[idx]
        name = re.sub(r"\s+", " ", str(item.get("name") or draft.get("name") or "")).strip()[:200]
        desc = re.sub(r"\s+", " ", str(item.get("description") or "")).strip()[:4000]
        if len(desc) < 60 or junk_reason(name, desc, module_name):
            quick = await _enrich_one(
                cap=draft,
                module_name=module_name,
                source_text=source_text,
                ollama_base_url=ollama_base_url,
                model=model,
            )
            out[idx] = quick
            continue
        row = dict(draft)
        row["name"] = name
        row["description"] = desc
        row["functional_specs"] = str(item.get("functional_specs") or desc)[:3000]
        row["technical_specs"] = str(item.get("technical_specs") or "")[:2000] or None
        lim = item.get("limitations")
        if isinstance(lim, str) and lim and lim.lower() != "not documented":
            row["limitations"] = [*list(draft.get("limitations") or []), lim[:500]][:12]
        out[idx] = row
    for i, draft in enumerate(drafts):
        if out[i] is not None:
            continue
        out[i] = await _enrich_one(
            cap=draft,
            module_name=module_name,
            source_text=source_text,
            ollama_base_url=ollama_base_url,
            model=model,
        )
    return out


async def enrich_catalog_capabilities(
    catalog: Dict[str, Any],
    *,
    source_text: str,
    ollama_base_url: str,
    model: str,
    max_caps: int = 120,
    llm_batch_size: int = 6,
) -> Dict[str, Any]:
    """Detail capabilities for pgvector embeddings; drop junk rows."""
    modules_out: List[Dict[str, Any]] = []
    total = 0
    for mod in catalog.get("modules") or []:
        if not isinstance(mod, dict):
            continue
        module_name = str(mod.get("name") or "General")
        drafts = [c for c in (mod.get("capabilities") or []) if isinstance(c, dict)]
        enriched: List[Dict[str, Any]] = []

        for i in range(0, len(drafts), llm_batch_size):
            if total >= max_caps:
                break
            batch = drafts[i : i + llm_batch_size]
            results = await _enrich_batch_llm(
                drafts=batch,
                module_name=module_name,
                source_text=source_text,
                ollama_base_url=ollama_base_url,
                model=model,
            )
            for row in results:
                if row:
                    enriched.append(row)
                    total += 1
                    if total >= max_caps:
                        break

        if enriched:
            modules_out.append({**mod, "capabilities": enriched})

    catalog["modules"] = modules_out
    catalog["enriched"] = True
    catalog["capability_count"] = sum(len(m.get("capabilities") or []) for m in modules_out)
    return catalog