"""Product capability catalog hygiene.

Product documents mix real features with page headers, status legends, open
questions, roadmap rows and table-of-contents echoes. Those lines must never
become AVAILABLE capabilities: they create false GREEN matches.
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

_JUNK_MODULE_RE = re.compile(
    r"^(page\s+\d+(\s+of\s+\d+)?|green|orange|red|grey|gray|status\b.*|"
    r"the problem it solves|business value|what they do|what makes it different.*|"
    r"table of contents|contents|appendix.*|glossary|revision history|document control)$",
    re.IGNORECASE,
)

_STATUS_LEGEND_RE = re.compile(
    r"^(green|orange|red|grey|gray)\b|fully met by product|partly met|not supported \(a gap\)|"
    r"intended meaning|needs clarification \(",
    re.IGNORECASE,
)

# Planning / governance sentences, not product behaviour.
_ACTION_ITEM_RE = re.compile(
    r"^(approve|confirm|decide|define|determine|clarify|agree|review|sign[- ]off|set the|"
    r"finalise|finalize|choose|select the|validate the|estimate)\b",
    re.IGNORECASE,
)

_OPEN_QUESTION_RE = re.compile(
    r"^[A-Z][\w /&-]{2,40}:\s*(how|which|what|who|when|where|whether|is|are|do|does|can)\b",
    re.IGNORECASE,
)

_ROADMAP_ROW_RE = re.compile(
    r"\((done|in progress|planned|pending)\)|^(foundation|enhancements|release readiness|robustness|"
    r"trust and accuracy|phase \d+|milestone \d+|sprint \d+)\b",
    re.IGNORECASE,
)

_FR_TOC_RE = re.compile(
    r"^(FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—|]?\s*)?to\s+\d{2,4}\b|FR-[A-Z]{2,6}-x{2,4}",
    re.IGNORECASE,
)

_SECTION_HEADING_RE = re.compile(r"^\d{1,2}(\.\d{1,2}){1,3}\s+\S")

# "8.2 Lockdown signals Level | B" bleeding from the next section into a row.
_TRAILING_SECTION_RE = re.compile(r"\s+\d{1,2}\.\d{1,2}(\.\d{1,2})?\s+[A-Z][A-Za-z].*$")

_TBD_RE = re.compile(
    r"\bto be defined\b|\btbd\b|\bnot described\b|\bto be confirmed\b|\bunconfirmed\b|\bnot yet decided\b|"
    r"\bto be finali[sz]ed\b|\bto be verified\b|\bto be decided\b",
    re.IGNORECASE,
)
_PARTIAL_RE = re.compile(
    r"\bdesign[- ]limited\b|\bwhere wired\b|\billustrative\b|\bpartially\b|\bbasic only\b|"
    r"\blimited to\b|\bnot metered\b",
    re.IGNORECASE,
)

_NOTE_RE = re.compile(
    r"^(the )?(key )?(design decision|decision|rationale|assumption|note|principle|definition|"
    r"open question|risk|dependency)s?\b\s*:",
    re.IGNORECASE,
)

# "Module and Capability: a module groups capabilities" — glossary, not behaviour.
_GLOSSARY_RE = re.compile(r"^[A-Z][\w /&-]{2,40}:\s+(a|an|the)\s+\w+", re.IGNORECASE)
_NOT_AVAILABLE_RE = re.compile(
    r"\bnot implemented\b|\bstub(bed)?\b|\bnot supported\b|\bnot available\b|\bmissing\b",
    re.IGNORECASE,
)
_PLANNED_RE = re.compile(r"\bplanned\b|\broadmap\b|\bfuture release\b|\bcoming soon\b", re.IGNORECASE)

_FEATURE_VERB_RE = re.compile(
    r"\b(shall|must|should|can|support|supports|provide|provides|allow|allows|enable|enables|"
    r"show|shows|display|create|manage|configure|export|import|record|detect|send|receive|"
    r"assign|track|rotate|issue|upload|download|view|list|search|filter|sync|integrate|"
    r"cannot|can't|is not available|are not available|sign-in|login|otp|enrol|enroll)\b",
    re.IGNORECASE,
)

_KNOWLEDGE_META_RE = re.compile(
    r"^(sample responses?|response rules?|common questions?|ticket templates?|quick reference|"
    r"glossary|appendix\b.*|about this guide|how to read|what you will find|configuration dependent|"
    r"good practice|not specified|steps|meaning|label|role|trainer|administrator|ticket|learner)$",
    re.IGNORECASE,
)

_FAQ_QUESTION_RE = re.compile(
    r"^(what|how|why|can|could|when|where|who|is|are|do|does|did|will|would|should)\b.+[?？]\s*$",
    re.IGNORECASE,
)

_QUOTED_SAMPLE_RE = re.compile(r'^["“].+["”]\s*$')


def strip_fr_prefix(text: str) -> str:
    return re.sub(r"^FR-[A-Z]{2,6}-\d{2,4}\s*[:\-–—|]?\s*", "", text or "", flags=re.IGNORECASE).strip()


_PAGE_MARKER_RE = re.compile(r"\s*\[Page\s+\d+\].*$", re.IGNORECASE)


def clean_capability_text(text: str) -> str:
    out = re.sub(r"\s+", " ", text or "").strip(" |:-–—")
    if len(out) > 30:
        out = _PAGE_MARKER_RE.sub("", out)
        # Running footer "<Doc title> Page 8 of 23" glued onto a row: drop from the title on.
        footer = re.search(r"\bPage\s+\d+\s+of\s+\d+\b", out, re.IGNORECASE)
        if footer and footer.start() > 20:
            head = out[: footer.start()]
            # Title usually follows the row's last sentence/cell boundary.
            cut = max(head.rfind(". "), head.rfind(") "), head.rfind(" | "))
            out = head[: cut + 1] if cut > 20 else head
        out = _TRAILING_SECTION_RE.sub("", out).strip(" |:-–—")
    return out


def junk_reason(name: str, description: str = "", module: str = "") -> Optional[str]:
    """Return why a capability row is not a product capability, else None."""
    body = strip_fr_prefix(clean_capability_text(name or description))
    desc = clean_capability_text(description)
    has_fr = bool(re.match(r"^FR-[A-Z]{2,6}-\d{2,4}", (name or "").strip(), re.IGNORECASE))

    if not body or len(body) < 6:
        return "empty"
    if _FR_TOC_RE.search(body) or _FR_TOC_RE.search(desc):
        return "toc-range"
    if _STATUS_LEGEND_RE.search(body):
        return "status-legend"
    if has_fr:
        # Explicit FR rows are product inventory; only structural junk above disqualifies them.
        return None
    if module and _JUNK_MODULE_RE.match(module.strip()):
        return "junk-module"
    if _ACTION_ITEM_RE.match(body):
        return "action-item"
    if body.endswith("?") or _OPEN_QUESTION_RE.match(body) or _FAQ_QUESTION_RE.match(body):
        return "open-question"
    if _KNOWLEDGE_META_RE.match(body.strip()) or _KNOWLEDGE_META_RE.match((name or "").strip()):
        return "knowledge-meta"
    if "answer only from supported guidance" in body.lower():
        return "knowledge-meta"
    if body.lower().startswith("good practice:"):
        return "knowledge-meta"
    if _QUOTED_SAMPLE_RE.match(body) or body.startswith('"'):
        return "sample-dialogue"
    if name and desc and name.strip().lower() == desc.strip().lower() and not _FEATURE_VERB_RE.search(body):
        return "section-heading"
    if _ROADMAP_ROW_RE.search(body):
        return "roadmap-row"
    if _NOTE_RE.match(body):
        return "design-note"
    if _GLOSSARY_RE.match(body) and not _FEATURE_VERB_RE.search(body):
        return "glossary"
    if (name or "").strip().startswith("|") or (
        body.count("|") >= 2 and not _FEATURE_VERB_RE.search(body)
    ):
        return "table-row"
    if body[0].islower():
        return "fragment"
    words = re.findall(r"[A-Za-z]{2,}", body)
    if _SECTION_HEADING_RE.match(body) and len(words) <= 6:
        return "section-heading"
    if len(words) < 3:
        return "too-short"
    return None


def infer_status(text: str, current: str = "AVAILABLE") -> Tuple[str, List[str]]:
    """Downgrade AVAILABLE when the row itself says it is TBD / partial / missing."""
    status = (current or "AVAILABLE").upper()
    if status != "AVAILABLE":
        return status, []
    if _TBD_RE.search(text):
        return "NEEDS_CLARIFICATION", ["Documented as to be defined / unconfirmed"]
    if _NOT_AVAILABLE_RE.search(text):
        return "NOT_AVAILABLE", ["Documented as not implemented"]
    if _PLANNED_RE.search(text):
        return "PLANNED", ["Documented as planned / roadmap"]
    if _PARTIAL_RE.search(text):
        return "PARTIALLY_AVAILABLE", ["Documented with limited scope"]
    return status, []


def is_junk_capability(cap: Dict[str, Any]) -> bool:
    return (
        junk_reason(
            str(cap.get("name") or ""),
            str(cap.get("description") or ""),
            str(cap.get("moduleName") or cap.get("module_name") or ""),
        )
        is not None
    )


def finalize_capability_row(cap: Dict[str, Any], module_name: str = "") -> Dict[str, Any]:
    """Ensure description + functional_specs are rich enough for pgvector embeddings."""
    name = clean_capability_text(str(cap.get("name") or ""))
    desc = clean_capability_text(str(cap.get("description") or ""))
    mod = (module_name or str(cap.get("module") or "General")).strip()
    if not name and desc:
        name = desc[:100]
    same = name.lower()[: min(len(name), 48)] == desc.lower()[: min(len(desc), 48)]
    if len(desc) < 140 or same:
        body = desc.rstrip(".") or name
        desc = (
            f"In {mod}, the product documents this capability: {body}. "
            "Scope may depend on course, role, or organisation settings where the source marks behaviour as configuration dependent."
        )
        cap["description"] = desc[:4000]
    fs = str(cap.get("functional_specs") or "").strip()
    if len(fs) < 100:
        cap["functional_specs"] = (
            f"Module: {mod}\nTitle: {name}\n"
            f"Behaviours and rules:\n{cap.get('description') or desc}"
        )[:3000]
    cap["name"] = name[:200]
    return cap


def filter_capabilities(caps: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Defensive filter used at match time; never returns an empty list for a non-empty input."""
    kept = [c for c in caps if not is_junk_capability(c)]
    return kept or caps
