"""Classify RFP lines as product vs bid / commercial / procedural."""
from __future__ import annotations

import re
from typing import Any, Dict

# Evaluation rubric rows (e.g. "Functional fit | 35%")
_SCORING_WEIGHT = re.compile(r"\|\s*\d{1,3}\s*%|^\s*\d{1,3}\s*%\s*$", re.I)

_BID_PHRASES = (
    "send proposals",
    "proposals due",
    "proposals should remain valid",
    "vendor questions due",
    "vendor selection",
    "shortlisted vendors",
    "live demonstration",
    "company profile",
    "client references",
    "comparable client",
    "point-by-point response to sections",
    "implementation plan, timeline and team",
    "implementation and support |",
    "experience and references |",
    "commercial proposal",
    "itemised commercial quote",
    "itemized commercial quote",
    "three-year total",
    "annual support and taxes",
    "demonstration access",
    "sample environment",
    "evaluation criteria",
    "criterion",
    "weight",
    "milestone",
    "rfp issued",
    "target go-live",
    "may accept or reject any proposal",
    "not bound to award",
    "[name, designation, email]",
    "designation, email",
)

# Product capabilities can satisfy these; vendor services cannot be "matched" in catalog.
_SERVICE_ONLY = (
    "training and support plan with service levels",
    "implementation and support |",
)

_TEST_INSTRUCTION_STARTS = (
    "look for",
    "log in",
    "try ",
    "search ",
    "install ",
    "use ",
    "assign ",
    "check ",
    "toggle ",
    "complete ",
    "publish ",
    "open ",
    "download ",
    "raise ",
    "upload ",
    "trigger ",
    "disconnect ",
    "force-close",
    "share ",
    "go offline",
    "switch ",
    "create ",
    "add ",
    "leave ",
    "expire ",
    "attempt ",
    "set and",
    "mark ",
    "move ",
    "finish ",
    "apply ",
    "drag ",
    "pause,",
    "compare ",
    "ask ",
    "request ",
    "unlock ",
    "post under",
    "post ",
    "use the",
    "use a",
    "use up",
    "change ",
    "leave midway",
    "skip one",
    "search a",
    "apply each",
    "download each",
    "resolve the",
    "write ",
    "install on",
)


def combined_requirement_text(req: Dict[str, Any]) -> str:
    parts = [
        str(req.get("title") or ""),
        str(req.get("description") or ""),
        str(req.get("original_clause") or ""),
    ]
    return re.sub(r"\s+", " ", " ".join(parts)).strip()


def is_bid_response_text(text: str) -> bool:
    if not text or len(text.strip()) < 8:
        return False
    lower = text.lower().strip()
    if _SCORING_WEIGHT.search(text):
        return True
    if lower in {"criterion", "weight", "milestone", "date", "yes", "partial", "no", "count", "result"}:
        return True
    if re.match(r"^(functional fit|technical and security|implementation and support|experience and references|commercial proposal)\b", lower):
        return True
    if any(p in lower for p in _BID_PHRASES):
        return True
    # Numbered proposal contents (section 5)
    if re.match(
        r"^[1-6]\.\s+(company profile|point-by-point|implementation plan|training and support|itemis|demonstration)",
        lower,
    ):
        return True
    return False


def is_bid_response_requirement(req: Dict[str, Any]) -> bool:
    text = combined_requirement_text(req)
    if is_bid_response_text(text):
        return True
    cat = str(req.get("category") or "").lower()
    if cat == "financial" and any(
        k in text.lower() for k in ("quote", "licence", "license", "charge", "tax", "commercial", "price")
    ):
        return True
    if cat == "experience" and any(
        k in text.lower()
        for k in ("references", "company profile", "implementation plan", "timeline and team", "| 15%", "| 10%")
    ):
        return True
    return False


def is_checklist_test_line(line: str) -> bool:
    lower = line.lower().strip()
    return any(lower.startswith(p) for p in _TEST_INSTRUCTION_STARTS)

CHECKLIST_ID_RE = re.compile(r"^[A-Z]\d{1,2}$")