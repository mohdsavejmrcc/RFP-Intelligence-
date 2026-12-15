from __future__ import annotations

import asyncio
import os
import re
from typing import Any, Dict, List

from .catalog_quality import clean_capability_text, junk_reason
from .generation import extract_json_object, ollama_chat
from .requirement_scope import (
    CHECKLIST_ID_RE,
    is_bid_response_requirement,
    is_bid_response_text,
    is_checklist_test_line,
)


REQUIREMENT_PROMPT = """You are an expert RFP analyst. Extract EVERY concrete requirement from this document section.

Return JSON only:
{"requirements":[{"title":string,"description":string,"original_clause":string,"page_number":number|null,
"category":"Technical"|"Functional"|"Infrastructure"|"Security"|"Compliance"|"Certification"|"Experience"|"Resource Requirements"|"SLA"|"Financial"|"Legal"|"Operational"|"Other",
"mandatory":boolean,"importance":"critical"|"high"|"medium"|"low"}]}

Writing rules (client-ready pointers):
- title: short headline (4–12 words). Never paste the whole sentence into the title.
- description: ONE clear obligation in plain English, preferably "The system shall …" / "The solution must …".
  Be specific and complete. Do not leave vague fragments.
- original_clause: keep the source wording/snippet from the document (with FR-ID if present).
- Prefer many atomic requirements over broad summaries. One bullet / shall-statement = one requirement.
- Include functional, technical, security, compliance, SLA, integration, reporting, and operational items.
- Skip TOC rows, page headers/footers, revision history, pure marketing fluff, and copyright boilerplate.
"""

POLISH_PROMPT = """You rewrite RFP requirement pointers into a clean client-ready form.
Return JSON only: {"requirements":[{"title":string,"description":string,"original_clause":string,"category":string,"mandatory":boolean,"importance":string,"page_number":number|null}]}

Rules:
- Keep the SAME meaning and coverage. Do not invent new requirements.
- title: crisp capability / obligation name (4–12 words).
- description: one polished sentence in plain English starting with "The system shall" or "The solution must" when appropriate.
- Preserve original_clause exactly when provided.
- Keep category/importance/mandatory/page_number unless clearly wrong.
- Drop empty or duplicate junk items.
"""

CHUNK_SIZE = 12000
CHUNK_OVERLAP = 900
MAX_REQUIREMENTS = 400
# fast = heuristic-first; quality = full-document LLM + polish (default)
EXTRACT_MODE = (os.getenv("EXTRACT_MODE") or "quality").strip().lower()
MAX_LLM_WINDOWS_FAST = 1
MAX_LLM_WINDOWS_QUALITY = int(os.getenv("EXTRACT_MAX_WINDOWS") or "8")
MIN_ACCEPT_LLM = 8
MIN_ACCEPT_HEURISTIC = 6
LLM_EXTRACT_TIMEOUT_S = float(os.getenv("EXTRACT_WINDOW_TIMEOUT_S") or "90")
LLM_EXTRACT_MAX_TOKENS = int(os.getenv("EXTRACT_MAX_TOKENS") or "2200")
LLM_POLISH_BATCH = 12
LLM_POLISH_MAX_BATCHES = int(os.getenv("EXTRACT_POLISH_BATCHES") or "3")
LLM_WINDOW_CONCURRENCY = int(os.getenv("EXTRACT_WINDOW_CONCURRENCY") or "1")
# If heuristic already covers well, skip slow LLM polish on narrative docs.
HEURISTIC_SKIP_POLISH = int(os.getenv("EXTRACT_HEURISTIC_SKIP_POLISH") or "12")
_FR_ID_RE = re.compile(
    r"\b(FR-[A-Z]{2,6}-\d{2,4})\b\s*[|:\-–—]?\s*(.+?)(?=(?:\bFR-[A-Z]{2,6}-\d{2,4}\b)|$)",
    re.IGNORECASE | re.DOTALL,
)
_AREA_CATEGORY = {
    "CAN": "Functional",
    "TEN": "Functional",
    "PRO": "Operational",
    "SA": "Operational",
    "PLT": "Technical",
    "INT": "Technical",
    "NFR": "Infrastructure",
    "SEC": "Security",
}


ASSESSMENT_PROMPT = """You assess whether documentary evidence satisfies an RFP requirement.
CRITICAL RULES:
- Absence of evidence means undocumented, NOT that the organization lacks the capability.
- compliance_percentage must reflect how completely the documented evidence covers the requirement (0-100).
- Use GREEN only for 100, ORANGE for 1-99, RED for 0.
- Never invent citations, documents, or page numbers. Use only provided evidence.
Return JSON with keys:
compliance_status (GREEN|ORANGE|RED),
compliance_percentage (0-100),
ai_analysis (paragraph),
missing_elements (string[]),
recommended_actions (string[]),
confidence_score (0-1),
evidence_checklist (array of {document_name, page_number, excerpt, checklist_status, note}).
"""


_PAGE_MARKER_RE = re.compile(r"^\[?\s*Page\s+\d+\s*\]?\s*[-–—:#]*\s*", re.IGNORECASE)
_MARKDOWN_HEADING_RE = re.compile(r"^#{1,6}\s+")


def clean_rfp_title(raw: str | None, fallback: str = "Uploaded RFP") -> str:
    """Strip extraction artifacts like `[Page 1]` / markdown headings from titles."""
    title = re.sub(r"\s+", " ", str(raw or "")).strip()
    if not title:
        return fallback
    # Drop leading page markers repeatedly (e.g. "[Page 1] # Heading")
    for _ in range(3):
        cleaned = _PAGE_MARKER_RE.sub("", title).strip()
        cleaned = _MARKDOWN_HEADING_RE.sub("", cleaned).strip(" -–—:#[]")
        if cleaned == title:
            break
        title = cleaned
    # If still empty / still a bare page label, fall back
    if not title or re.fullmatch(r"Page\s+\d+", title, flags=re.IGNORECASE):
        return fallback
    return title[:160]


def _pick_title_from_lines(lines: List[str]) -> str:
    for line in lines[:12]:
        candidate = clean_rfp_title(line, fallback="")
        if len(candidate) >= 4 and not re.fullmatch(r"Page\s+\d+", candidate, flags=re.IGNORECASE):
            return candidate
    return "Uploaded RFP"


def _text_windows(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> List[str]:
    clean = text.strip()
    if not clean:
        return []
    if len(clean) <= size:
        return [clean]
    windows: List[str] = []
    start = 0
    while start < len(clean):
        end = min(len(clean), start + size)
        windows.append(clean[start:end])
        if end >= len(clean):
            break
        start = max(end - overlap, start + 1)
    return windows


def _page_aware_windows(text: str, size: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> List[str]:
    """Prefer page-bounded chunks so page numbers and section context stay intact."""
    clean = text.strip()
    if not clean:
        return []
    pages = re.split(r"(?=\[Page\s+\d+\])", clean)
    pages = [p.strip() for p in pages if p and p.strip()]
    if len(pages) <= 1:
        return _text_windows(clean, size=size, overlap=overlap)

    windows: List[str] = []
    buf = ""
    for page in pages:
        if not buf:
            buf = page
            continue
        if len(buf) + 2 + len(page) <= size:
            buf = f"{buf}\n\n{page}"
        else:
            windows.append(buf)
            # overlap with tail of previous window for continuity
            tail = buf[-overlap:] if overlap and len(buf) > overlap else buf
            buf = f"{tail}\n\n{page}" if len(tail) + 2 + len(page) <= size * 1.2 else page
    if buf:
        windows.append(buf)
    return windows or _text_windows(clean, size=size, overlap=overlap)


def _page_hint(fragment: str) -> int | None:
    matches = re.findall(r"\[Page\s+(\d+)\]", fragment, flags=re.IGNORECASE)
    if not matches:
        return None
    try:
        return int(matches[-1])
    except ValueError:
        return None


def _short_title(text: str, max_len: int = 90) -> str:
    """Make a short headline distinct from the full description body."""
    cleaned = re.sub(r"\s+", " ", str(text or "")).strip()
    if not cleaned:
        return "Requirement"
    for sep in (". ", "; ", " — ", " – ", " - "):
        idx = cleaned.find(sep)
        if idx >= 16:
            cleaned = cleaned[:idx].strip()
            break
    words = cleaned.split()
    if len(words) > 14:
        cleaned = " ".join(words[:14])
    if len(cleaned) > max_len:
        cleaned = cleaned[: max_len - 1].rstrip(" ,;:-") + "…"
    return cleaned or "Requirement"


def _titles_redundant(title: str, description: str) -> bool:
    t = re.sub(r"\s+", " ", title).strip().lower().rstrip("….")
    d = re.sub(r"\s+", " ", description).strip().lower()
    if not t or not d:
        return True
    if t == d:
        return True
    if d.startswith(t) and len(t) >= 24:
        return True
    if t == d[: len(t)].rstrip(" ,;:-"):
        return True
    return False


def _normalize_requirement(item: Dict[str, Any], fallback_page: int | None = None) -> Dict[str, Any] | None:
    if not isinstance(item, dict):
        return None
    title = re.sub(r"\s+", " ", str(item.get("title") or "")).strip()
    description = re.sub(r"\s+", " ", str(item.get("description") or item.get("original_clause") or "")).strip()
    original = re.sub(r"\s+", " ", str(item.get("original_clause") or description)).strip()
    if not description and title:
        description = title
    if not title and description:
        title = _short_title(description)
    elif title and description and _titles_redundant(title, description):
        title = _short_title(description)
    if not title or len(description) < 12:
        return None
    if is_bid_response_text(f"{title} {description}"):
        return None
    category = str(item.get("category") or "Other").strip() or "Other"
    importance = str(item.get("importance") or "medium").lower()
    if importance not in {"critical", "high", "medium", "low"}:
        importance = "medium"
    page = item.get("page_number")
    try:
        page_number = int(page) if page is not None else fallback_page
    except (TypeError, ValueError):
        page_number = fallback_page
    mandatory = item.get("mandatory")
    if mandatory is None:
        mandatory = "should" not in description.lower()
    return {
        "title": title[:160],
        "description": description[:2000],
        "original_clause": original[:2000],
        "page_number": page_number,
        "category": category[:64],
        "mandatory": bool(mandatory),
        "importance": importance,
    }


def _dedupe_requirements(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen: set[str] = set()
    unique: List[Dict[str, Any]] = []
    for req in items:
        key = re.sub(r"[^a-z0-9]+", " ", f"{req.get('title','')} {req.get('description','')}".lower())
        key = re.sub(r"\s+", " ", key).strip()[:180]
        if not key or key in seen:
            continue
        seen.add(key)
        unique.append(req)
        if len(unique) >= MAX_REQUIREMENTS:
            break
    return unique


def _guess_category(text: str) -> str:
    lower = text.lower()
    if any(k in lower for k in ["iso", "certif", "soc 2", "compliance", "gdpr", "hipaa"]):
        return "Certification" if "certif" in lower or "iso" in lower else "Compliance"
    if any(k in lower for k in ["security", "encrypt", "auth", "firewall", "mfa", "sso"]):
        return "Security"
    if any(k in lower for k in ["cloud", "infrastruct", "server", "network", "deploy"]):
        return "Infrastructure"
    if any(k in lower for k in ["experience", "project", "delivered", "team"]):
        return "Experience"
    if any(k in lower for k in ["sla", "24/7", "uptime", "support window"]):
        return "SLA"
    if any(k in lower for k in ["financial", "price", "cost", "budget", "commercial"]):
        return "Financial"
    if any(k in lower for k in ["legal", "liability", "indemn", "governing law"]):
        return "Legal"
    if any(k in lower for k in ["report", "dashboard", "workflow", "feature", "module", "user", "proctor", "exam"]):
        return "Functional"
    return "Other"


def _feature_keywords() -> List[str]:
    return [
        "must",
        "shall",
        "required",
        "should",
        "provide",
        "support",
        "enable",
        "include",
        "allow",
        "ensure",
        "capable",
        "capability",
        "feature",
        "function",
        "module",
        "workflow",
        "dashboard",
        "report",
        "security",
        "compliance",
        "integrat",
        "api",
        "sso",
        "mfa",
        "audit",
        "proctor",
        "exam",
        "candidate",
        "browser",
        "record",
        "monitor",
        "alert",
        "certif",
        "experience",
        "iso",
    ]


def _looks_like_obligation(text: str) -> bool:
    lower = text.lower().strip()
    # Prefer leading obligation verbs / modal language — mid-sentence "support"
    # in knowledge guides should NOT force a shall rewrite.
    if re.match(
        r"^(the\s+)?(system|solution|platform|vendor|bidder|supplier)?\s*"
        r"(shall|must|should|will|needs?\s+to|is\s+required\s+to)\b",
        lower,
    ):
        return True
    if re.match(
        r"^(provide|support|enable|allow|include|ensure|implement|deliver|maintain)\b",
        lower,
    ):
        return True
    if re.search(r"\b(shall|must)\b", lower) and not lower.startswith(
        ("this ", "the guide", "rather", "instead", "note ", "for example")
    ):
        return True
    return False


_CHECKLIST_TITLE_RE = re.compile(r"^[A-Z]\d{1,2}\s*\|")


def _normalize_checklist_source(text: str) -> str:
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    s = re.sub(r"\s*-\s+", "-", s)
    s = re.sub(r"\s+([,.;:])", r"\1", s)
    return s.strip()


def _fix_acronyms(text: str) -> str:
    return (
        text.replace("oTP", "OTP")
        .replace("Otp", "OTP")
        .replace("otp", "OTP")
        .replace("iOS", "iOS")
    )


def _polish_checklist_behaviour(raw: str) -> str:
    """Turn LMS matrix 'What should happen' lines into clear shall-statements."""
    b = _normalize_checklist_source(raw)
    if not b:
        return ""
    lower = b.lower()

    if lower.startswith("no "):
        rest = b[3:].strip()
        return _fix_acronyms(f"The system shall not allow {rest[0].lower()}{rest[1:] if len(rest) > 1 else ''}.")
    if lower.startswith("only "):
        rest = b[5:].strip()
        return _fix_acronyms(f"The system shall ensure that {rest[0].lower()}{rest[1:] if len(rest) > 1 else ''}.")
    if lower.startswith("not "):
        return _fix_acronyms(f"The system shall not {b[4:].strip()}.")
    if lower.startswith("sign-in") or lower.startswith("sign in"):
        detail = re.sub(r"^sign-?in\s*", "", b, flags=re.I).strip()
        return _fix_acronyms(f"The system shall support sign-in with {detail.lower()}.")
    if lower.startswith("administrator can "):
        rest = b[len("Administrator can ") :].strip()
        return _fix_acronyms(f"The system shall allow administrators to {rest.lower()}.")
    if lower.startswith("administrator "):
        rest = b[len("Administrator ") :].strip()
        rest = re.sub(r"^can\s+", "", rest, flags=re.I)
        return _fix_acronyms(f"The system shall allow administrators to {rest.lower()}.")
    if lower.startswith("app "):
        rest = b[4:].strip()
        return _fix_acronyms(f"The mobile application shall {rest[0].lower()}{rest[1:] if len(rest) > 1 else ''}.")
    if re.match(r"^a(n)?\s+", lower) and " can " in lower:
        # "A new OTP can be requested"
        core = re.sub(r"\s+can be requested\.?$", "", b, flags=re.I).strip()
        core = re.sub(r"^(A|An)\s+", "", core, flags=re.I)
        return _fix_acronyms(f"The system shall allow users to request a new {core.lower()}.")
    if lower.startswith("otp ") or "otp reaches" in lower:
        return "The system shall deliver OTP to the user's registered mobile number or email address when authentication requires it."
    if " shows a clear error" in lower and "locked" in lower:
        return "The system shall display a clear error when a user account is locked or inactive."
    if " reaches " in lower:
        return _fix_acronyms(f"The system shall ensure that {b[0].lower()}{b[1:]}.")
    if " shows " in lower:
        return _fix_acronyms(f"The system shall ensure that {b[0].lower()}{b[1:]}.")
    if " ends " in lower or " works" in lower:
        return f"The system shall ensure that {b[0].lower()}{b[1:]}."
    if " available " in lower or lower.endswith(" available") or " on play store" in lower:
        return f"The system shall ensure the {b[0].lower()}{b[1:]}."
    if lower.startswith(("assigned ", "mandatory ", "expired ", "resume ", "completion ", "video ")):
        return f"The system shall ensure that {b[0].lower()}{b[1:]}."
    if any(lower.startswith(v) for v in ("search ", "filter ", "filter", "encrypt ", "commit ", "state ", "describe ", "comply ", "confirm ")):
        return f"The system shall {b[0].lower()}{b[1:]}."
    # Default: capability statement
    return _fix_acronyms(f"The system shall support: {b[0].lower()}{b[1:]}.")


def _is_checklist_pointer(req: Dict[str, Any]) -> bool:
    title = str(req.get("title") or "")
    original = str(req.get("original_clause") or req.get("description") or "")
    if _CHECKLIST_TITLE_RE.match(title.strip()):
        return True
    return bool(re.match(r"^[A-Z]\d{1,2}\b", original.strip()))


def _to_shall_sentence(text: str) -> str:
    """Rewrite a clause into a clear client-facing sentence.

    True obligations become 'The system shall…'. Narrative / FAQ style text
    (knowledge guides) is cleaned but not force-prefixed.
    """
    body = re.sub(r"\s+", " ", str(text or "")).strip(" |:-–—")
    body = re.sub(r"^(FR-[A-Z0-9\-]+)\s*[|:–—-]\s*", "", body, flags=re.IGNORECASE).strip()
    if not body:
        return ""
    lower = body[:1].lower() + body[1:] if body else body
    starters = (
        "the system shall ",
        "the solution shall ",
        "the platform shall ",
        "the system must ",
        "the solution must ",
        "the vendor shall ",
        "the bidder shall ",
    )
    if any(body.lower().startswith(s) for s in starters):
        sentence = body[0].upper() + body[1:]
    elif body.lower().startswith(("shall ", "must ", "should ", "provide ", "support ", "enable ", "allow ", "include ", "ensure ")):
        sentence = "The system shall " + lower
    elif _looks_like_obligation(body):
        sentence = "The system shall " + lower
    else:
        # Knowledge-guide / descriptive prose — keep readable, don't fake a shall.
        sentence = body[0].upper() + body[1:]
    sentence = re.sub(r"\s+", " ", sentence).strip()
    if sentence and sentence[-1] not in ".!?":
        sentence += "."
    return sentence[:2000]


def _headline_from_clause(text: str, max_len: int = 72) -> str:
    """Build a noun-phrase style title from a requirement clause."""
    body = re.sub(r"\s+", " ", str(text or "")).strip(" |:-–—")
    body = re.sub(r"^(FR-[A-Z0-9\-]+)\s*[|:–—-]?\s*", "", body, flags=re.IGNORECASE)
    body = re.sub(
        r"^(the system shall|the solution shall|the platform shall|the system must|"
        r"the solution must|the vendor shall|the bidder shall|shall|must|should)\s+",
        "",
        body,
        flags=re.IGNORECASE,
    )
    body = re.sub(
        r"^(provide|support|enable|allow|include|ensure|implement|offer|deliver|maintain)\s+",
        "",
        body,
        flags=re.IGNORECASE,
    ).strip(" .")
    if body:
        body = body[0].upper() + body[1:]
    return _short_title(body or text, max_len=max_len)


def _client_form_requirement(req: Dict[str, Any]) -> Dict[str, Any]:
    """Deterministic polish so every pointer looks client-ready even without LLM."""
    original = _normalize_checklist_source(
        str(req.get("original_clause") or req.get("description") or "")
    )
    if _is_checklist_pointer(req):
        description = _polish_checklist_behaviour(original)
    else:
        description = _to_shall_sentence(str(req.get("description") or original))
    title_raw = str(req.get("title") or "").strip()
    fr_match = re.match(r"^(FR-[A-Z]{2,6}-\d{2,4})\b", title_raw or original, flags=re.IGNORECASE)
    short = _headline_from_clause(title_raw or original or description, max_len=72)
    if fr_match:
        title = f"{fr_match.group(1).upper()}: {short}"
    else:
        title = short
    if title and description and _titles_redundant(re.sub(r"^FR-[A-Z0-9\-]+\s*:\s*", "", title, flags=re.I), description):
        title = (
            f"{fr_match.group(1).upper()}: {_headline_from_clause(description, max_len=72)}"
            if fr_match
            else _headline_from_clause(description, max_len=72)
        )
    interpretation = str(req.get("interpretation") or "").strip()
    if not interpretation and description:
        interpretation = (
            description
            if description.lower().startswith(("the system shall", "the solution shall"))
            else f"The buyer expects: {original.rstrip('.')}."
        )
    polished = {
        **req,
        "title": title[:160],
        "description": description[:2000] if description else str(req.get("description") or "")[:2000],
        "original_clause": (original or description)[:2000],
        "normalized_text": description[:2000],
        "interpretation": interpretation[:2000],
    }
    return polished


def _finalize_client_form(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for item in items:
        polished = _client_form_requirement(item)
        if not polished.get("description") or len(str(polished["description"])) < 12:
            continue
        out.append(polished)
    return _dedupe_requirements(out)


async def _extract_window(
    *,
    window: str,
    ollama_base_url: str,
    model: str,
    temperature: float,
    part: int,
    total: int,
) -> List[Dict[str, Any]]:
    messages = [
        {"role": "system", "content": REQUIREMENT_PROMPT},
        {
            "role": "user",
            "content": (
                f"Document part {part}/{total}. Extract ALL atomic requirements from this part.\n"
                f"Write each pointer in client-ready form. Do not summarize away details.\n"
                f"Return JSON only.\n\nCONTENT:\n{window}"
            ),
        },
    ]
    raw = await ollama_chat(
        ollama_base_url=ollama_base_url,
        model=model,
        messages=messages,
        temperature=temperature,
        max_tokens=LLM_EXTRACT_MAX_TOKENS,
        timeout_s=max(60.0, LLM_EXTRACT_TIMEOUT_S),
    )
    parsed = extract_json_object(raw)
    page = _page_hint(window)
    items = parsed.get("requirements") or parsed.get("items") or []
    out: List[Dict[str, Any]] = []
    if isinstance(items, list):
        for item in items:
            normalized = _normalize_requirement(item if isinstance(item, dict) else {}, page)
            if normalized:
                out.append(normalized)
    return out


async def _llm_polish_batch(
    *,
    batch: List[Dict[str, Any]],
    ollama_base_url: str,
    model: str,
    temperature: float,
) -> List[Dict[str, Any]]:
    if not batch:
        return []
    compact = [
        {
            "title": r.get("title"),
            "description": r.get("description"),
            "original_clause": r.get("original_clause"),
            "category": r.get("category"),
            "mandatory": r.get("mandatory"),
            "importance": r.get("importance"),
            "page_number": r.get("page_number"),
        }
        for r in batch
    ]
    messages = [
        {"role": "system", "content": POLISH_PROMPT},
        {
            "role": "user",
            "content": (
                "Rewrite these requirement pointers into the best client-ready form.\n"
                f"Keep count close to {len(compact)}. Return JSON only.\n\n"
                f"INPUT:\n{compact}"
            ),
        },
    ]
    try:
        raw = await ollama_chat(
            ollama_base_url=ollama_base_url,
            model=model,
            messages=messages,
            temperature=min(0.2, max(0.05, temperature)),
            max_tokens=LLM_EXTRACT_MAX_TOKENS,
            timeout_s=max(60.0, LLM_EXTRACT_TIMEOUT_S),
        )
        parsed = extract_json_object(raw)
        items = parsed.get("requirements") or parsed.get("items") or []
        out: List[Dict[str, Any]] = []
        if isinstance(items, list):
            for item in items:
                normalized = _normalize_requirement(item if isinstance(item, dict) else {}, None)
                if normalized:
                    out.append(normalized)
        return out or batch
    except Exception:
        return batch


async def _run_llm_windows(
    *,
    text: str,
    ollama_base_url: str,
    model: str,
    temperature: float,
    max_windows: int,
) -> tuple[List[Dict[str, Any]], int]:
    windows = _page_aware_windows(text)[: max(1, max_windows)]
    if not windows:
        return [], 0

    sem = asyncio.Semaphore(max(1, LLM_WINDOW_CONCURRENCY))
    collected: List[Dict[str, Any]] = []

    async def _one(idx: int, window: str) -> List[Dict[str, Any]]:
        async with sem:
            try:
                return await asyncio.wait_for(
                    _extract_window(
                        window=window,
                        ollama_base_url=ollama_base_url,
                        model=model,
                        temperature=temperature,
                        part=idx,
                        total=len(windows),
                    ),
                    timeout=LLM_EXTRACT_TIMEOUT_S + 15.0,
                )
            except Exception:
                return []

    results = await asyncio.gather(*[_one(i, w) for i, w in enumerate(windows, start=1)])
    for part in results:
        collected.extend(part)
    return collected, len(windows)


def extract_checklist_requirements(text: str) -> List[Dict[str, Any]]:
    """LMS / compliance-matrix style: ID row + 'What should happen' (e.g. A1, M3, R8)."""
    lines = [ln.rstrip() for ln in text.splitlines()]
    skip_exact = {
        "id",
        "what should happen",
        "how to test",
        "status",
        "remarks",
        "result",
        "count",
        "yes",
        "partial",
        "no",
        "criterion",
        "weight",
        "milestone",
        "date",
    }
    current_section = ""
    requirements: List[Dict[str, Any]] = []
    i = 0
    while i < len(lines):
        raw = lines[i].strip()
        if re.match(r"^3\.\d+\s+", raw):
            current_section = raw
        elif re.match(r"^4\.\s*Technical", raw, flags=re.I):
            current_section = raw
        if not CHECKLIST_ID_RE.match(raw):
            i += 1
            continue
        req_id = raw
        i += 1
        parts: List[str] = []
        while i < len(lines):
            ln = lines[i].strip()
            if not ln:
                i += 1
                continue
            if ln.lower() in skip_exact or CHECKLIST_ID_RE.match(ln):
                break
            if re.match(r"^3\.\d+\s+", ln) or re.match(r"^4\.\s+", ln) or re.match(r"^5\.\s+", ln):
                break
            if re.match(r"^\d+\s*/\s*\d+$", ln):
                break
            if is_checklist_test_line(ln):
                break
            parts.append(ln)
            i += 1
        desc = _normalize_checklist_source(" ".join(parts))
        if len(desc) < 8 or is_bid_response_text(desc):
            continue
        title = f"{req_id} | {_short_title(desc)}"
        category = _guess_category(desc)
        if current_section and "security" in current_section.lower():
            category = "Security" if category == "Other" else category
        requirements.append(
            {
                "title": title[:160],
                "description": desc[:2000],
                "original_clause": desc[:2000],
                "page_number": None,
                "category": category,
                "mandatory": True,
                "importance": "critical" if req_id[0] in {"A", "V", "Q"} else "high",
            }
        )
    return requirements


def extract_section4_narrative_requirements(text: str) -> List[Dict[str, Any]]:
    """Section 4 prose bullets (hosting, encryption, SLA) before checklist D2+."""
    requirements: List[Dict[str, Any]] = []
    m = re.search(
        r"4\.\s*Technical, security and support requirements\s*\n(.*?)(?=\nID\s*\nWhat should happen)",
        text,
        flags=re.S | re.I,
    )
    block = m.group(1) if m else ""
    for ln in block.splitlines():
        sent = re.sub(r"\s+", " ", ln).strip()
        if len(sent) < 28:
            continue
        if sent.lower() in {"id"} or is_bid_response_text(sent):
            continue
        if CHECKLIST_ID_RE.match(sent):
            continue
        title = _short_title(sent)
        requirements.append(
            {
                "title": title[:160],
                "description": sent if sent.endswith(".") else sent + ".",
                "original_clause": sent,
                "page_number": None,
                "category": _guess_category(sent),
                "mandatory": True,
                "importance": "high",
            }
        )
    for sent in re.findall(r"Confirm that .+?contract ends\.", text, flags=re.I | re.S):
        s = re.sub(r"\s+", " ", sent).strip()
        if is_bid_response_text(s):
            continue
        requirements.append(
            {
                "title": _short_title(s)[:160],
                "description": s,
                "original_clause": s,
                "page_number": None,
                "category": "Compliance",
                "mandatory": True,
                "importance": "high",
            }
        )
    return requirements


def extract_fr_requirements(text: str) -> List[Dict[str, Any]]:
    """Parse FSD-style FR-<AREA>-<nnn> requirement inventories."""
    requirements: List[Dict[str, Any]] = []
    seen_ids: set[str] = set()
    # Work page-by-page so page numbers stay accurate
    pages = re.split(r"(?=\[Page\s+\d+\])", text)
    for page_block in pages:
        page_number = _page_hint(page_block) or 1
        compact = re.sub(r"[ \t]+", " ", page_block)
        compact = re.sub(r"\n+", "\n", compact)
        for match in _FR_ID_RE.finditer(compact):
            fr_id = match.group(1).upper()
            body = re.sub(r"\s+", " ", match.group(2)).strip(" |:-–—")
            # Drop trailing status tokens common in this FSD
            body = re.sub(
                r"\b(Implemented|Partial|Stub|Unconfirmed|Not implemented|Gap)\b.*$",
                "",
                body,
                flags=re.IGNORECASE,
            ).strip(" |:-–—")
            body = clean_capability_text(body)
            if len(body) < 12:
                continue
            # Skip TOC-only echoes that are just the ID repeated nearby
            if body.upper().startswith("FR-"):
                continue
            # "FR-TEN-001: to 074 | auth, overview, …" is a range/index row, not a requirement
            if junk_reason(f"{fr_id}: {body}", body) == "toc-range":
                continue
            # The same row often appears twice (text + table layout); keep the cleanest copy.
            if fr_id in seen_ids:
                prev = next(r for r in requirements if r["_fr_id"] == fr_id)
                if not _better_fr_body(body, prev["description"]):
                    continue
                requirements.remove(prev)
            seen_ids.add(fr_id)
            area = fr_id.split("-")[1] if "-" in fr_id else "OTH"
            category = _AREA_CATEGORY.get(area, _guess_category(body))
            lower = body.lower()
            requirements.append(
                {
                    "_fr_id": fr_id,
                    "title": f"{fr_id}: {_short_title(body, max_len=70)}",
                    "description": body[:2000],
                    "original_clause": f"{fr_id} — {body}"[:2000],
                    "page_number": page_number,
                    "category": category,
                    "mandatory": not any(k in lower for k in [" should ", " optional ", " nice to "]),
                    "importance": "high"
                    if area in {"CAN", "SEC", "NFR", "PLT"} or "must" in lower
                    else "medium",
                }
            )
    for req in requirements:
        req.pop("_fr_id", None)
    return _dedupe_requirements(requirements)


def _better_fr_body(candidate: str, current: str) -> bool:
    """Prefer a copy that ends like a finished sentence; otherwise the longer one."""
    def finished(s: str) -> bool:
        return s.rstrip().endswith((".", ")", "]"))

    if finished(candidate) != finished(current):
        return finished(candidate)
    if finished(candidate):
        return len(candidate) < len(current)
    return len(candidate) > len(current)


async def extract_requirements_from_text(
    *,
    text: str,
    ollama_base_url: str,
    model: str,
    temperature: float = 0.1,
    extract_mode: str | None = None,
) -> Dict[str, Any]:
    mode = (extract_mode or EXTRACT_MODE or "quality").strip().lower()
    if mode not in {"quality", "fast", "balanced"}:
        mode = "quality"

    heuristic = heuristic_extract_requirements(text)
    heuristic_reqs = list(heuristic.get("requirements") or [])
    fr_reqs = extract_fr_requirements(text)
    checklist_reqs = extract_checklist_requirements(text)
    section4_reqs = extract_section4_narrative_requirements(text)
    structured_reqs = _dedupe_requirements([*checklist_reqs, *section4_reqs, *fr_reqs])
    MIN_ACCEPT_CHECKLIST = 12

    def _base(reqs: List[Dict[str, Any]], source: str, windows: int = 0) -> Dict[str, Any]:
        finalized = _finalize_client_form(reqs)
        return {
            "title": clean_rfp_title(str(heuristic.get("title") or "Uploaded RFP")),
            "issuing_organization": heuristic.get("issuing_organization"),
            "submission_deadline": heuristic.get("submission_deadline"),
            "scope_summary": heuristic.get("scope_summary"),
            "requirements": finalized[:MAX_REQUIREMENTS],
            "extraction_windows": windows,
            "extraction_source": source,
            "extract_mode": mode,
        }

    # Fast: previous speed-first behavior
    if mode == "fast":
        if len(structured_reqs) >= MIN_ACCEPT_CHECKLIST:
            return _base(structured_reqs, "checklist+section4")
        if len(fr_reqs) >= MIN_ACCEPT_LLM:
            return _base(fr_reqs, "fr-inventory")
        if len(heuristic_reqs) >= MIN_ACCEPT_HEURISTIC:
            return _base(heuristic_reqs, "heuristic")
        collected, n_windows = await _run_llm_windows(
            text=text,
            ollama_base_url=ollama_base_url,
            model=model,
            temperature=temperature,
            max_windows=MAX_LLM_WINDOWS_FAST,
        )
        merged = _dedupe_requirements([*structured_reqs, *collected, *heuristic_reqs]) or heuristic_reqs
        return _base(merged, "llm+heuristic" if collected else "heuristic", n_windows)

    # Quality / balanced: maximize coverage, then write pointers in client-ready form
    collected: List[Dict[str, Any]] = []
    n_windows = 0
    # Structured FR / checklist inventories already enumerate the RFP — skip multi-window LLM
    # (slow/fragile on CPU). Strong heuristic coverage also skips LLM; we still
    # rewrite every pointer into client-ready form via _finalize_client_form.
    run_llm = (
        len(structured_reqs) < MIN_ACCEPT_CHECKLIST
        and len(fr_reqs) < MIN_ACCEPT_LLM
        and len(heuristic_reqs) < HEURISTIC_SKIP_POLISH
    )
    if mode == "balanced" and (len(fr_reqs) >= MIN_ACCEPT_LLM or len(structured_reqs) >= MIN_ACCEPT_CHECKLIST):
        run_llm = False
    # When LLM is needed, never fail the whole extract if windows time out.
    if run_llm:
        try:
            collected, n_windows = await _run_llm_windows(
                text=text,
                ollama_base_url=ollama_base_url,
                model=model,
                temperature=temperature,
                max_windows=MAX_LLM_WINDOWS_QUALITY,
            )
        except Exception:
            collected, n_windows = [], 0

    merged = _dedupe_requirements([*structured_reqs, *collected, *heuristic_reqs])
    if not merged:
        merged = heuristic_reqs or collected or structured_reqs or fr_reqs

    polished: List[Dict[str, Any]] = []
    polish_batches = 0
    # FR-dense / well-covered heuristic docs: deterministic client-form is enough.
    # LLM polish only when narrative extract still looks thin.
    do_llm_polish = (
        mode == "quality"
        and bool(merged)
        and len(fr_reqs) < MIN_ACCEPT_LLM
        and len(heuristic_reqs) < HEURISTIC_SKIP_POLISH
    )
    if do_llm_polish:
        for i in range(0, len(merged), LLM_POLISH_BATCH):
            if polish_batches >= LLM_POLISH_MAX_BATCHES:
                polished.extend(merged[i:])
                break
            batch = merged[i : i + LLM_POLISH_BATCH]
            polished_batch = await _llm_polish_batch(
                batch=batch,
                ollama_base_url=ollama_base_url,
                model=model,
                temperature=temperature,
            )
            if len(polished_batch) < max(1, len(batch) // 2):
                polished.extend(batch)
            else:
                polished.extend(polished_batch)
            polish_batches += 1
    else:
        polished = merged

    if structured_reqs and len(checklist_reqs) >= MIN_ACCEPT_CHECKLIST and not collected:
        source = "checklist+polish" if polish_batches else "checklist+section4"
    elif fr_reqs and collected:
        source = "fr+llm+polish" if polish_batches else "fr+llm"
    elif fr_reqs:
        source = "fr+polish" if polish_batches else "fr-inventory"
    elif collected:
        source = "llm+polish" if polish_batches else "llm+heuristic"
    else:
        source = "heuristic"

    return _base(polished, source, n_windows)


def heuristic_extract_requirements(text: str) -> Dict[str, Any]:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    title = _pick_title_from_lines(lines)
    requirements: List[Dict[str, Any]] = []

    # Prefer structured FR inventory when present
    fr_reqs = extract_fr_requirements(text)
    if fr_reqs:
        requirements.extend(fr_reqs)

    keywords = _feature_keywords()
    bullet_re = re.compile(r"^[-*•]\s+|^\d+[.)]\s+")
    heading_re = re.compile(r"^(?:#{1,3}\s+|[A-Z][A-Za-z0-9 &/\-]{3,80}$)")
    current_page = 1

    # Line/bullet oriented extraction (FSD / SOW friendly)
    for line in lines[:2500]:
        page_match = re.search(r"\[Page\s+(\d+)\]", line, flags=re.IGNORECASE)
        if page_match:
            try:
                current_page = int(page_match.group(1))
            except ValueError:
                pass
            continue
        if re.search(r"\bFR-[A-Z]{2,6}-\d{2,4}\b", line, flags=re.IGNORECASE):
            continue  # already captured by FR parser
        if heading_re.match(line) and len(line) < 90 and not bullet_re.match(line):
            continue
        is_bullet = bool(bullet_re.match(line))
        clause = bullet_re.sub("", line).strip(" -\t")
        clause = re.sub(r"\s+", " ", clause)
        if len(clause) < 24 or len(clause) > 320:
            continue
        lower = clause.lower()
        if not is_bullet and not any(k in lower for k in keywords):
            continue
        # Skip obvious boilerplate
        if is_bid_response_text(clause):
            continue
        if any(
            k in lower
            for k in [
                "page of",
                "table of contents",
                "companion document",
                "version 1.0",
                "draft for review",
            ]
        ):
            continue
        requirements.append(
            {
                "title": _short_title(clause),
                "description": clause,
                "original_clause": clause,
                "page_number": current_page,
                "category": _guess_category(clause),
                "mandatory": "should" not in lower,
                "importance": "high"
                if any(k in lower for k in ["must", "shall", "required", "critical"])
                else "medium",
            }
        )

    unique = _dedupe_requirements(requirements)

    if not unique:
        unique = [
            {
                "title": "General document scope",
                "description": text[:800],
                "original_clause": text[:800],
                "page_number": 1,
                "category": "Other",
                "mandatory": True,
                "importance": "medium",
            }
        ]

    summary_lines = [
        clean_rfp_title(ln, fallback="")
        for ln in lines[1:6]
        if clean_rfp_title(ln, fallback="") and clean_rfp_title(ln, fallback="") != title
    ]
    return {
        "title": title,
        "issuing_organization": None,
        "submission_deadline": None,
        "scope_summary": " ".join(summary_lines[:3])[:500] if summary_lines else title,
        "requirements": unique[:MAX_REQUIREMENTS],
    }


async def assess_requirement(
    *,
    requirement: Dict[str, Any],
    evidence: List[Dict[str, Any]],
    ollama_base_url: str,
    model: str,
    temperature: float = 0.0,
) -> Dict[str, Any]:
    evidence_text = "\n\n".join(
        [
            f"Document: {e.get('document_name')}\nPage: {e.get('page_number')}\n"
            f"Section: {e.get('section_title')}\nExcerpt: {e.get('text')}\nScore: {e.get('score')}"
            for e in evidence
        ]
    ) or "NO EVIDENCE RETRIEVED"

    messages = [
        {"role": "system", "content": ASSESSMENT_PROMPT},
        {
            "role": "user",
            "content": (
                f"Requirement title: {requirement.get('title')}\n"
                f"Description: {requirement.get('description')}\n"
                f"Original clause: {requirement.get('original_clause')}\n"
                f"Category: {requirement.get('category')}\n\n"
                f"Retrieved evidence:\n{evidence_text}\n\n"
                "Return JSON only."
            ),
        },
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
        if parsed.get("compliance_status") and "compliance_percentage" in parsed:
            return normalize_assessment(parsed, evidence)
    except Exception:
        pass

    return heuristic_assess(requirement, evidence)


def normalize_assessment(
    parsed: Dict[str, Any], evidence: List[Dict[str, Any]]
) -> Dict[str, Any]:
    pct = int(max(0, min(100, float(parsed.get("compliance_percentage", 0)))))
    status = str(parsed.get("compliance_status", "RED")).upper()
    if pct == 0:
        status = "RED"
    elif pct == 100:
        status = "GREEN"
    else:
        status = "ORANGE"

    checklist = parsed.get("evidence_checklist") or []
    if not checklist and evidence:
        checklist = [
            {
                "document_name": e.get("document_name"),
                "page_number": e.get("page_number"),
                "excerpt": str(e.get("text") or "")[:400],
                "checklist_status": "ORANGE" if pct < 100 else "GREEN",
                "note": "Retrieved evidence",
            }
            for e in evidence[:5]
        ]
    if not evidence:
        checklist = [
            {
                "document_name": None,
                "page_number": None,
                "excerpt": "No supporting evidence found in the indexed repository.",
                "checklist_status": "RED",
                "note": "No documentary evidence found",
            }
        ]

    return {
        "compliance_status": status,
        "compliance_percentage": pct,
        "ai_analysis": parsed.get("ai_analysis")
        or "Assessment generated from retrieved evidence.",
        "missing_elements": parsed.get("missing_elements") or [],
        "recommended_actions": parsed.get("recommended_actions") or [],
        "confidence_score": float(parsed.get("confidence_score") or 0.5),
        "evidence_checklist": checklist,
    }


def heuristic_assess(
    requirement: Dict[str, Any], evidence: List[Dict[str, Any]]
) -> Dict[str, Any]:
    if not evidence:
        return {
            "compliance_status": "RED",
            "compliance_percentage": 0,
            "ai_analysis": (
                f"No documentary evidence of “{requirement.get('title')}” was found "
                "in the indexed organizational repository. This does not prove the "
                "organization lacks the capability — only that supporting documents "
                "were not located."
            ),
            "missing_elements": [
                "Supporting documentation not found in knowledge base",
            ],
            "recommended_actions": [
                "Locate or create supporting evidence documents",
                "Upload evidence and reassess this requirement",
            ],
            "confidence_score": 0.4,
            "evidence_checklist": [
                {
                    "document_name": None,
                    "page_number": None,
                    "excerpt": "No supporting evidence found in the indexed repository.",
                    "checklist_status": "RED",
                    "note": "No documentary evidence found",
                }
            ],
        }

    req_terms = set(
        re.findall(
            r"[a-z0-9]{4,}",
            f"{requirement.get('title','')} {requirement.get('description','')}".lower(),
        )
    )
    best = 0
    checklist = []
    for e in evidence[:5]:
        text = str(e.get("text") or "").lower()
        hits = sum(1 for t in req_terms if t in text)
        coverage = hits / max(len(req_terms), 1)
        best = max(best, coverage)
        status = "GREEN" if coverage >= 0.55 else "ORANGE" if coverage >= 0.2 else "RED"
        checklist.append(
            {
                "document_name": e.get("document_name"),
                "page_number": e.get("page_number"),
                "excerpt": str(e.get("text") or "")[:400],
                "checklist_status": status,
                "note": f"Term overlap {coverage:.0%}",
            }
        )

    pct = int(round(min(1.0, best / 0.55) * 100)) if best > 0 else 20
    pct = max(1, min(99, pct)) if best > 0 else 0
    if best >= 0.55 and all(c["checklist_status"] == "GREEN" for c in checklist[:2]):
        pct = 100
    status = "GREEN" if pct == 100 else "ORANGE" if pct > 0 else "RED"

    return {
        "compliance_status": status,
        "compliance_percentage": pct,
        "ai_analysis": (
            f"Retrieved organizational documents contain partial or related evidence for "
            f"“{requirement.get('title')}”. Evidence coverage is estimated at {pct}% based on "
            "overlap with the requirement language. Review the cited excerpts for validation."
        ),
        "missing_elements": []
        if pct == 100
        else ["Some requirement aspects are not explicitly documented"],
        "recommended_actions": []
        if pct == 100
        else [
            "Confirm missing details in source systems",
            "Upload stronger evidence and reassess",
        ],
        "confidence_score": 0.55,
        "evidence_checklist": checklist,
    }
