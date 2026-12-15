"""RFP-specific normalization, decomposition metadata, and validation."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional

from .requirement_scope import is_bid_response_requirement

_CHECKLIST_TITLE_RE = re.compile(r"^[A-Z]\d{1,2}\s*\|")


_CATEGORY_HINTS = (
    ("security", "Security"),
    ("encrypt", "Security"),
    ("sso", "Technical"),
    ("integration", "Technical"),
    ("api", "Technical"),
    ("performance", "Technical"),
    ("uptime", "SLA"),
    ("support", "SLA"),
    ("compliance", "Compliance"),
    ("deploy", "Infrastructure"),
    ("cloud", "Infrastructure"),
    ("functional", "Functional"),
)


def _infer_category(text: str, current: str) -> str:
    if current and current != "Other":
        return current
    lower = text.lower()
    for needle, cat in _CATEGORY_HINTS:
        if needle in lower:
            return cat
    return current or "Other"


def _interpret_requirement(title: str, description: str) -> str:
    """Human-readable interpretation without changing contractual meaning."""
    base = (description or title).strip()
    base = re.sub(r"\s+", " ", base)
    if not base:
        return ""
    if base.lower().startswith(("the system shall", "the solution shall", "the platform shall")):
        return base
    return f"The buyer expects: {base.rstrip('.')}"


def _split_compound_requirement(description: str) -> List[str]:
    """Deterministic decomposition for compound 'and' / comma lists."""
    text = re.sub(r"\s+", " ", (description or "").strip())
    if len(text) < 80:
        return [text]
    lower = text.lower()
    if not any(k in lower for k in (" and ", ", ", "; ", " with ")):
        return [text]
    parts = re.split(r",\s+|\s+and\s+|;\s+", text)
    parts = [p.strip(" .") for p in parts if p and len(p.strip()) > 12]
    if len(parts) < 2 or len(parts) > 6:
        return [text]
    return parts


def enrich_requirements(requirements: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Add normalized fields + optional atomic splits while preserving originals."""
    enriched: List[Dict[str, Any]] = []
    for req in requirements:
        if not isinstance(req, dict):
            continue
        title = str(req.get("title") or "").strip()
        description = str(req.get("description") or req.get("original_clause") or "").strip()
        original = str(req.get("original_clause") or description).strip()
        if is_bid_response_requirement(req):
            continue
        if _CHECKLIST_TITLE_RE.match(title):
            item = dict(req)
            item["category"] = _infer_category(f"{title} {description}", str(req.get("category") or "Other"))
            item["normalized_text"] = str(req.get("normalized_text") or description)
            item["interpretation"] = str(req.get("interpretation") or _interpret_requirement(title, description))
            item["extraction_confidence"] = float(req.get("extraction_confidence") or 0.9)
            item["original_clause"] = original
            enriched.append(item)
            continue

        atoms = _split_compound_requirement(description)
        if len(atoms) == 1:
            item = dict(req)
            item["category"] = _infer_category(f"{title} {description}", str(req.get("category") or "Other"))
            item["normalized_text"] = description
            item["interpretation"] = _interpret_requirement(title, description)
            item["extraction_confidence"] = float(req.get("extraction_confidence") or 0.85)
            item["original_clause"] = original
            enriched.append(item)
            continue

        parent_key = title[:40]
        for i, atom in enumerate(atoms, start=1):
            sub_title = f"{title[:100]} ({i}/{len(atoms)})" if len(atoms) > 1 else title
            enriched.append(
                {
                    **req,
                    "title": sub_title[:160],
                    "description": atom if atom.endswith(".") else atom + ".",
                    "original_clause": original,
                    "normalized_text": atom,
                    "interpretation": _interpret_requirement(sub_title, atom),
                    "extraction_confidence": 0.75,
                    "category": _infer_category(atom, str(req.get("category") or "Other")),
                    "parent_clause": parent_key,
                }
            )
    return enriched


def validate_requirements(requirements: List[Dict[str, Any]]) -> Dict[str, Any]:
    issues: List[str] = []
    if not requirements:
        issues.append("No atomic requirements identified")
    keys = set()
    dupes = 0
    for req in requirements:
        key = re.sub(r"\s+", " ", f"{req.get('title','')} {req.get('description','')}".lower())[:160]
        if key in keys:
            dupes += 1
        keys.add(key)
        if len(str(req.get("original_clause") or "")) < 8:
            issues.append("Missing original clause on at least one requirement")
            break
    return {
        "ok": len(issues) == 0 and dupes == 0,
        "duplicate_count": dupes,
        "issues": issues,
        "total": len(requirements),
    }