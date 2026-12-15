"""Structured product knowledge enrichment from extracted document blocks."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from .generation import extract_json_object, ollama_chat


ENRICH_SYSTEM = """You enrich product documentation into structured capability records.
Rules:
- Use ONLY information present in the source text.
- Do NOT invent features, limits, or integrations.
- Mark missing fields as "not documented".
- Distinguish documented facts vs normalized wording.
Return JSON only: {"capabilities":[{"name":str,"module":str,"description":str,"business_purpose":str,
"functional_requirements":str,"technical_details":str,"workflows":str,"integrations":str,
"security":str,"limitations":str,"related":str,"confidence":number,"evidence_excerpt":str}]}
Keep each capability atomic. Max 12 capabilities per batch."""


async def enrich_capabilities_from_text(
    *,
    text: str,
    ollama_base_url: str,
    model: str,
    max_capabilities: int = 24,
) -> List[Dict[str, Any]]:
    """LLM-assisted structured enrichment; skips empty input."""
    snippet = text.strip()[:12000]
    if len(snippet) < 120:
        return []

    raw = await ollama_chat(
        ollama_base_url=ollama_base_url,
        model=model,
        messages=[
            {"role": "system", "content": ENRICH_SYSTEM},
            {
                "role": "user",
                "content": f"Source document excerpt:\n\n{snippet}\n\nExtract capabilities.",
            },
        ],
        temperature=0.0,
        max_tokens=2000,
    )
    parsed = extract_json_object(raw) or {}
    items = parsed.get("capabilities") or []
    out: List[Dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        name = re.sub(r"\s+", " ", str(item.get("name") or "")).strip()
        if len(name) < 4:
            continue
        out.append(
            {
                "name": name[:200],
                "module": str(item.get("module") or "General")[:120],
                "description": str(item.get("description") or "")[:4000],
                "business_purpose": str(item.get("business_purpose") or "not documented")[:2000],
                "functional_requirements": str(item.get("functional_requirements") or "not documented")[:2000],
                "technical_details": str(item.get("technical_details") or "not documented")[:2000],
                "workflows": str(item.get("workflows") or "not documented")[:1500],
                "integrations": str(item.get("integrations") or "not documented")[:1500],
                "security": str(item.get("security") or "not documented")[:1500],
                "limitations": str(item.get("limitations") or "not documented")[:1500],
                "related": str(item.get("related") or "")[:800],
                "confidence": float(item.get("confidence") or 0.6),
                "evidence_excerpt": str(item.get("evidence_excerpt") or "")[:600],
                "enrichment_source": "ai-normalized",
            }
        )
        if len(out) >= max_capabilities:
            break
    return out