from __future__ import annotations

import re
from typing import Any, Dict, List

from .catalog_quality import clean_capability_text, finalize_capability_row, infer_status, junk_reason
from .evaluation import extract_fr_requirements
from .generation import extract_json_object, ollama_chat
from .learner_guide_extract import extract_learner_guide_catalog, is_learner_knowledge_guide


EXTRACT_PROMPT = """You extract a Product capability catalog from product documentation.
Return JSON only:
{
  "product_name": string,
  "modules": [
    {
      "key": string (kebab-case),
      "name": string,
      "description": string,
      "capabilities": [
        {
          "key": string (kebab-case),
          "name": string,
          "description": string,
          "functional_specs": string|null,
          "technical_specs": string|null,
          "status": one of AVAILABLE|PARTIALLY_AVAILABLE|NOT_AVAILABLE|PLANNED|NEEDS_CLARIFICATION,
          "limitations": string[],
          "tags": string[]
        }
      ]
    }
  ]
}
Rules:
- Prefer concrete product capabilities a buyer would assess in an RFP.
- Extract EVERY atomic feature / FR / shall-statement — do not summarize into a few themes.
- NEVER use FAQ questions, sample chatbot replies, section titles, table labels, or AI response rules as capabilities.
- For learner guides: extract platform behaviours and administrator-configured rules from answers and procedures, not the question text.
- Do not invent certifications or vendors not present in the text.
- Keep keys stable kebab-case ASCII.
- If status is unclear, use NEEDS_CLARIFICATION or AVAILABLE based on wording.
"""

STATUS_SET = {
    "AVAILABLE",
    "PARTIALLY_AVAILABLE",
    "NOT_AVAILABLE",
    "PLANNED",
    "NEEDS_CLARIFICATION",
}

_AREA_MODULE = {
    "CAN": ("candidate", "Candidate Journey"),
    "TEN": ("tenant-admin", "Tenant Admin"),
    "PRO": ("proctor", "Proctoring"),
    "SA": ("super-admin", "Super Admin"),
    "PLT": ("platform", "Platform"),
    "INT": ("integrations", "Integrations"),
    "NFR": ("nfr", "Non-Functional Requirements"),
    "SEC": ("security", "Security"),
}

# Status must sit in the same row: before the next FR id, and not on a TOC range row.
_FR_STATUS_RE = re.compile(
    r"\b(FR-[A-Z]{2,6}-\d{2,4})\b(?!\s+to\s+\d)"
    r"((?:(?!\bFR-[A-Z]{2,6}-\d{2,4}\b).){0,400}?)"
    r"\b(Implemented|Partial|Stub|Unconfirmed|Not implemented|Gap)\b",
    re.IGNORECASE | re.DOTALL,
)


def slugify(value: str) -> str:
    text = re.sub(r"[^a-zA-Z0-9]+", "-", (value or "").strip().lower())
    return text.strip("-")[:80] or "item"


def _map_inventory_status(raw: str | None) -> str:
    value = (raw or "").strip().lower()
    if value in {"implemented", "complete", "done", "available"}:
        return "AVAILABLE"
    if value in {"partial", "partially", "basic", "wired"}:
        return "PARTIALLY_AVAILABLE"
    if value in {"stub", "gap", "not implemented", "missing"}:
        return "NOT_AVAILABLE"
    if value in {"planned", "roadmap"}:
        return "PLANNED"
    if value in {"unconfirmed"}:
        return "NEEDS_CLARIFICATION"
    return "AVAILABLE"


def normalize_catalog(raw: Dict[str, Any]) -> Dict[str, Any]:
    modules_in = raw.get("modules") or []
    modules: List[Dict[str, Any]] = []
    for mod in modules_in:
        if not isinstance(mod, dict):
            continue
        name = str(mod.get("name") or "").strip()
        if not name:
            continue
        module_key = slugify(str(mod.get("key") or name))
        caps: List[Dict[str, Any]] = []
        for cap in mod.get("capabilities") or []:
            if not isinstance(cap, dict):
                continue
            cap_name = clean_capability_text(str(cap.get("name") or ""))
            desc = clean_capability_text(str(cap.get("description") or ""))
            if not cap_name or not desc:
                continue
            if cap_name.lower().strip() == desc.lower().strip() and len(desc) < 96:
                if junk_reason(cap_name, desc, name) or not re.search(
                    r"\b(shall|must|support|enable|allow|cannot|not available|provides|configured)\b",
                    desc,
                    re.I,
                ):
                    continue
            if junk_reason(cap_name, desc, name):
                continue
            status = str(cap.get("status") or "AVAILABLE").upper()
            if status not in STATUS_SET:
                status = "AVAILABLE"
            status, inferred_limits = infer_status(f"{cap_name} {desc}", status)
            limitations = [
                str(x).strip() for x in (cap.get("limitations") or []) if str(x).strip()
            ]
            limitations += [x for x in inferred_limits if x not in limitations]
            row = finalize_capability_row(
                {
                    "key": slugify(str(cap.get("key") or cap_name)),
                    "name": cap_name[:160],
                    "description": desc[:2000],
                    "functional_specs": (cap.get("functional_specs") or None),
                    "technical_specs": (cap.get("technical_specs") or None),
                    "status": status,
                    "limitations": limitations[:12],
                    "tags": [
                        str(x).strip()
                        for x in (cap.get("tags") or [])
                        if str(x).strip()
                    ][:16],
                },
                name,
            )
            caps.append(row)
        if not caps:
            continue
        modules.append(
            {
                "key": module_key,
                "name": name[:160],
                "description": str(mod.get("description") or "")[:1000],
                "capabilities": caps,
            }
        )
    return {
        "product_name": str(raw.get("product_name") or "Product 9.0")[:120],
        "modules": modules,
    }


def _fr_status_map(text: str) -> Dict[str, str]:
    out: Dict[str, str] = {}
    for match in _FR_STATUS_RE.finditer(text):
        fr_id = match.group(1).upper()
        out.setdefault(fr_id, _map_inventory_status(match.group(3)))
    return out


def catalog_from_fr_inventory(text: str) -> Dict[str, Any] | None:
    """Build a dense Product catalog from FSD-style FR-<AREA>-<nnn> rows."""
    fr_reqs = extract_fr_requirements(text)
    if len(fr_reqs) < 8:
        return None

    status_by_id = _fr_status_map(text)
    modules: Dict[str, Dict[str, Any]] = {}

    for req in fr_reqs:
        title = str(req.get("title") or "")
        fr_match = re.match(r"(FR-[A-Z]{2,6}-\d{2,4})", title, flags=re.IGNORECASE)
        fr_id = fr_match.group(1).upper() if fr_match else slugify(title)[:40].upper()
        area = fr_id.split("-")[1] if fr_id.startswith("FR-") else "GEN"
        module_key, module_name = _AREA_MODULE.get(
            area, (slugify(area), area.title() if area != "GEN" else "General")
        )
        if module_key not in modules:
            modules[module_key] = {
                "key": module_key,
                "name": module_name,
                "description": f"Capabilities from {module_name} inventory",
                "capabilities": [],
            }

        body = str(req.get("description") or title)
        # Prefer clean body without repeated FR prefix
        body = re.sub(r"^FR-[A-Z]+-\d+\s*[:\-–—]?\s*", "", body, flags=re.IGNORECASE).strip()
        status = status_by_id.get(fr_id, "AVAILABLE")
        limitations: List[str] = []
        if status == "PARTIALLY_AVAILABLE":
            limitations.append("Marked Partial in product inventory")
        if status == "NOT_AVAILABLE":
            limitations.append("Marked Stub/Gap in product inventory")
        if status == "NEEDS_CLARIFICATION":
            limitations.append("Marked Unconfirmed in product inventory")

        modules[module_key]["capabilities"].append(
            {
                "key": slugify(fr_id),
                "name": f"{fr_id}: {body[:120]}",
                "description": body[:2000] or title[:2000],
                "functional_specs": f"Source requirement {fr_id}",
                "technical_specs": None,
                "status": status,
                "limitations": limitations,
                "tags": ["fr-inventory", fr_id.lower(), area.lower(), "from-document"],
            }
        )

    catalog = normalize_catalog(
        {
            "product_name": "Product 9.0",
            "modules": list(modules.values()),
        }
    )
    return catalog if catalog["modules"] else None


def heuristic_extract_catalog(text: str) -> Dict[str, Any]:
    fr_catalog = catalog_from_fr_inventory(text)
    if fr_catalog:
        return fr_catalog

    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    modules: Dict[str, Dict[str, Any]] = {}
    current_module = "General"
    modules[current_module] = {
        "key": "general",
        "name": "General",
        "description": "Capabilities inferred from product documentation",
        "capabilities": [],
    }

    heading_re = re.compile(r"^(?:#{1,3}\s+|[A-Z][A-Za-z0-9 &/\-]{3,60}$)")
    bullet_re = re.compile(r"^[-*•]\s+|^\d+[.)]\s+")
    keywords = (
        "must",
        "shall",
        "support",
        "provide",
        "enable",
        "include",
        "allow",
        "capability",
        "feature",
    )

    for line in lines[:2500]:
        # Running page headers/footers ("Page 11 of 12") are not section boundaries.
        if re.match(r"^(\[?page\s+\d+(\s+of\s+\d+)?\]?)$", line, flags=re.IGNORECASE):
            continue
        # Only numbered chapters become modules — bare headings are not product capabilities.
        chap = re.match(r"^(\d{1,2})\.\s+(.+)$", line)
        if chap:
            current_module = chap.group(2).strip()[:80]
            if current_module not in modules:
                modules[current_module] = {
                    "key": slugify(current_module),
                    "name": current_module,
                    "description": "",
                    "capabilities": [],
                }
            continue
        if heading_re.match(line) and len(line) < 80 and not bullet_re.match(line):
            continue
        is_bullet = bool(bullet_re.match(line))
        lower = line.lower()
        if not is_bullet and not any(k in lower for k in keywords):
            continue
        clause = bullet_re.sub("", line).strip()
        clause = re.sub(r"\s+", " ", clause)
        if len(clause) < 20 or len(clause) > 320:
            continue
        if any(
            k in lower
            for k in ["page of", "table of contents", "companion document", "version 1.0"]
        ):
            continue
        name = clause[:100]
        modules[current_module]["capabilities"].append(
            {
                "key": slugify(name)[:60],
                "name": name,
                "description": clause[:800],
                "functional_specs": None,
                "technical_specs": None,
                "status": "AVAILABLE",
                "limitations": [],
                "tags": ["heuristic", "from-document"],
            }
        )

    # An empty result is deliberate: a raw-text "capability" would pollute matching,
    # and the backend rejects documents that yield nothing usable.
    return normalize_catalog(
        {
            "product_name": "Product 9.0",
            "modules": list(modules.values()),
        }
    )


async def _maybe_enrich(
    catalog: Dict[str, Any],
    source_text: str,
    ollama_base_url: str,
    model: str,
) -> Dict[str, Any]:
    import os

    from .catalog_enrichment import enrich_catalog_capabilities

    if os.getenv("SKIP_CATALOG_LLM_ENRICH", "").lower() in {"1", "true", "yes"}:
        catalog["enriched"] = False
        return catalog
    try:
        out = await enrich_catalog_capabilities(
            catalog,
            source_text=source_text,
            ollama_base_url=ollama_base_url,
            model=model,
            max_caps=int(os.getenv("CATALOG_ENRICH_MAX_CAPS", "80")),
        )
        return out
    except Exception as exc:
        catalog["enrich_error"] = str(exc)[:200]
        catalog["enriched"] = False
        return catalog


async def extract_product_catalog_from_text(
    *,
    text: str,
    ollama_base_url: str,
    model: str,
    temperature: float = 0.1,
) -> Dict[str, Any]:
    # Prefer structured FR inventory — same grain as RFP extraction (fixes thin context)
    fr_catalog = catalog_from_fr_inventory(text)
    if fr_catalog:
        cap_count = sum(len(m.get("capabilities") or []) for m in fr_catalog["modules"])
        if cap_count >= 8:
            fr_catalog["extraction_source"] = "fr-inventory"
            fr_catalog = await _maybe_enrich(fr_catalog, text, ollama_base_url, model)
            return fr_catalog

    guide_mode = is_learner_knowledge_guide(text)
    if guide_mode:
        guide_catalog = extract_learner_guide_catalog(text)
        if guide_catalog:
            cap_count = sum(len(m.get("capabilities") or []) for m in guide_catalog["modules"])
            if cap_count >= 8:
                guide_catalog["extraction_source"] = "learner-guide"
                guide_catalog = await _maybe_enrich(guide_catalog, text, ollama_base_url, model)
                return guide_catalog

    # Heuristic-first: skip slow LLM when the document already yields a usable catalog
    heuristic = heuristic_extract_catalog(text)
    heur_caps = sum(len(m.get("capabilities") or []) for m in heuristic["modules"])
    if heur_caps >= 6 and not guide_mode:
        heuristic["extraction_source"] = "heuristic"
        heuristic = await _maybe_enrich(heuristic, text, ollama_base_url, model)
        return heuristic

    clipped = text[:12000]
    messages = [
        {"role": "system", "content": EXTRACT_PROMPT},
        {"role": "user", "content": f"Product documentation:\n{clipped}"},
    ]
    try:
        raw = await ollama_chat(
            ollama_base_url=ollama_base_url,
            model=model,
            messages=messages,
            temperature=temperature,
            max_tokens=2048,
        )
        parsed = extract_json_object(raw)
        catalog = normalize_catalog(parsed if isinstance(parsed, dict) else {})
        llm_caps = sum(len(m.get("capabilities") or []) for m in catalog["modules"])
        if catalog["modules"] and llm_caps >= max(4, int(heur_caps * 0.5)):
            catalog["extraction_source"] = "llm"
            catalog = await _maybe_enrich(catalog, text, ollama_base_url, model)
            return catalog
        if heur_caps > llm_caps and not guide_mode:
            heuristic["extraction_source"] = "heuristic"
            return await _maybe_enrich(heuristic, text, ollama_base_url, model)
        if catalog["modules"]:
            catalog["extraction_source"] = "llm"
            catalog = await _maybe_enrich(catalog, text, ollama_base_url, model)
            return catalog
    except Exception:
        pass

    heuristic["extraction_source"] = heuristic.get("extraction_source") or "heuristic"
    if guide_mode:
        raise ValueError(
            "Learner knowledge guide could not be converted into product capabilities. "
            "Check the document or AI service."
        )
    return await _maybe_enrich(heuristic, text, ollama_base_url, model)
