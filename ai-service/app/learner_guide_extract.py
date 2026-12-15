"""Extract Product 9.0 capabilities from SAMPARK-style learner knowledge guides (not FAQ junk)."""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

from .catalog_quality import clean_capability_text, junk_reason


def slugify(value: str) -> str:
    text = re.sub(r"[^a-zA-Z0-9]+", "-", (value or "").strip().lower())
    return text.strip("-")[:80] or "item"

_CHAPTER_RE = re.compile(r"^(\d{1,2})\.\s+(.{4,80})$")
_PAGE_NOISE_RE = re.compile(
    r"^(\[?page\s+\d+(\s+of\s+\d+)?\]?|sampark lms.*learner knowledge guide)$",
    re.I,
)
_QUESTION_LINE_RE = re.compile(
    r"^(can|could|why|what|how|when|where|who|is|are|do|does|did|will|would|should|may|might)\b.+[?？]\s*$",
    re.I,
)

_SKIP_CHAPTER_NUMS = {1, 15, 16, 17, 18, 19}
_META_SECTION_MARKERS = (
    "sample responses",
    "response rules",
    "ticket templates",
    "checklists and ticket",
    "ai assistant reference",
    "points to validate before",
    "glossary",
    "quick reference",
    "about this guide",
    "how to read the guide",
    "what you will find",
)

_BEHAVIOR_HINTS = re.compile(
    r"\b(not available|is not|are not|cannot|can't|must|shall|allows|allow|supports|support|"
    r"enables|enable|provides|provide|includes|include|configured|configuration|"
    r"sign-in|login|otp|password|certificate|badge|points|video|course|assessment|"
    r"quiz|enrol|enroll|attendance|notification|help desk|mobile app|offline|sync)\b",
    re.I,
)


def is_learner_knowledge_guide(text: str) -> bool:
    lower = (text or "").lower()
    return ("learner knowledge" in lower or "learner-support" in lower) and (
        "sampark" in lower or "lms" in lower
    )


def _in_meta_section(chapter: str, buffer: str) -> bool:
    blob = f"{chapter}\n{buffer}".lower()
    return any(m in blob for m in _META_SECTION_MARKERS)


def _is_real_chapter(num: int, title: str) -> bool:
    if num < 1 or num > 19:
        return False
    t = title.strip()
    words = t.split()
    if len(words) > 10 or len(t) > 72:
        return False
    if re.search(
        r"\b(you|your|if |when |then |check |enter |ask |confirm |request |use |open |close |select |share |install |tap |click)\b",
        t,
        re.I,
    ):
        return False
    if t.endswith(".") and len(words) > 4:
        return False
    return True


def _cap_from_sentence(sentence: str, module: str, tags: List[str]) -> Optional[Dict[str, Any]]:
    sentence = clean_capability_text(sentence)
    if len(sentence) < 28 or len(sentence) > 520:
        return None
    if sentence.lower().startswith(("good practice:", "not specified:", "configuration dependent:")):
        return None
    if "answer only from supported guidance" in sentence.lower():
        return None
    if sentence.endswith("?"):
        return None
    if not _BEHAVIOR_HINTS.search(sentence):
        return None
    name = sentence[:120]
    if len(name) > 80:
        name = sentence[:80].rsplit(" ", 1)[0] + "…"
    row = {
        "key": slugify(name)[:60],
        "name": name,
        "description": sentence[:2000],
        "functional_specs": None,
        "technical_specs": None,
        "status": "AVAILABLE",
        "limitations": [],
        "tags": tags,
    }
    if junk_reason(row["name"], row["description"], module):
        return None
    return row


def _sentences_from_paragraph(para: str) -> List[str]:
    para = re.sub(r"\s+", " ", para).strip()
    if not para:
        return []
    parts = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9\"])", para)
    return [p.strip() for p in parts if len(p.strip()) > 20]


def extract_learner_guide_catalog(text: str) -> Dict[str, Any] | None:
    lines = [ln.strip() for ln in text.splitlines()]
    modules: Dict[str, Dict[str, Any]] = {}
    current_chapter = "Platform capabilities"
    current_num = 0
    skip_section = False
    para_buf: List[str] = []

    def flush_paragraph() -> None:
        nonlocal para_buf
        if skip_section or _in_meta_section(current_chapter, "\n".join(para_buf)):
            para_buf = []
            return
        para = " ".join(para_buf).strip()
        para_buf = []
        if len(para) < 24:
            return
        mod = modules.setdefault(
            slugify(current_chapter),
            {
                "key": slugify(current_chapter),
                "name": current_chapter[:160],
                "description": f"Capabilities documented under {current_chapter}",
                "capabilities": [],
            },
        )
        for sent in _sentences_from_paragraph(para):
            cap = _cap_from_sentence(sent, current_chapter, ["learner-guide", "from-document"])
            if cap:
                mod["capabilities"].append(cap)

    i = 0
    while i < len(lines):
        line = lines[i]
        if _PAGE_NOISE_RE.match(line):
            i += 1
            continue

        chap = _CHAPTER_RE.match(line)
        if chap:
            num = int(chap.group(1))
            title = chap.group(2).strip()
            if _is_real_chapter(num, title):
                flush_paragraph()
                current_num = num
                current_chapter = title
                skip_section = num in _SKIP_CHAPTER_NUMS
                i += 1
                continue
            line = title
            # fall through — numbered procedure step (not a chapter heading)

        if skip_section:
            i += 1
            continue

        lower = line.lower()
        if any(m in lower for m in _META_SECTION_MARKERS):
            flush_paragraph()
            skip_section = True
            i += 1
            continue

        # FAQ: question line → answer paragraphs → capability from answer (not the question)
        if _QUESTION_LINE_RE.match(line) or (
            line.endswith("?") and len(line) < 220 and "http" not in lower
        ):
            flush_paragraph()
            i += 1
            answers: List[str] = []
            while i < len(lines):
                nxt = lines[i].strip()
                if not nxt:
                    if answers:
                        break
                    i += 1
                    continue
                if _CHAPTER_RE.match(nxt) or _PAGE_NOISE_RE.match(nxt):
                    break
                if _QUESTION_LINE_RE.match(nxt) or (nxt.endswith("?") and len(nxt) < 220):
                    break
                if nxt.startswith('"') and answers:
                    break
                answers.append(nxt)
                i += 1
            answer = clean_capability_text(" ".join(answers))
            if len(answer) > 24 and _BEHAVIOR_HINTS.search(answer):
                cap = _cap_from_sentence(answer, current_chapter, ["learner-guide", "faq-answer"])
                if cap:
                    mod = modules.setdefault(
                        slugify(current_chapter),
                        {
                            "key": slugify(current_chapter),
                            "name": current_chapter[:160],
                            "description": f"Capabilities documented under {current_chapter}",
                            "capabilities": [],
                        },
                    )
                    mod["capabilities"].append(cap)
            continue

        # Quoted sample responses (AI training) — skip
        if line.startswith('"') or line.startswith("'"):
            i += 1
            continue

        # Numbered procedure steps
        step = re.match(r"^(\d+)[.)]\s+(.+)$", line)
        if step and len(step.group(2)) > 16:
            flush_paragraph()
            body = clean_capability_text(step.group(2))
            cap = _cap_from_sentence(body, current_chapter, ["learner-guide", "procedure"])
            if cap:
                mod = modules.setdefault(
                    slugify(current_chapter),
                    {
                        "key": slugify(current_chapter),
                        "name": current_chapter[:160],
                        "description": f"Capabilities documented under {current_chapter}",
                        "capabilities": [],
                    },
                )
                mod["capabilities"].append(cap)
            i += 1
            continue

        if line.startswith(("•", "-", "*")):
            flush_paragraph()
            body = clean_capability_text(re.sub(r"^[-*•]\s*", "", line))
            cap = _cap_from_sentence(body, current_chapter, ["learner-guide", "bullet"])
            if cap:
                mod = modules.setdefault(
                    slugify(current_chapter),
                    {
                        "key": slugify(current_chapter),
                        "name": current_chapter[:160],
                        "description": f"Capabilities documented under {current_chapter}",
                        "capabilities": [],
                    },
                )
                mod["capabilities"].append(cap)
            i += 1
            continue

        # Accumulate narrative paragraph
        if len(line) > 12 and not re.match(r"^\d+$", line):
            para_buf.append(line)
        elif para_buf:
            flush_paragraph()
        i += 1

    flush_paragraph()

    from .product_context_extract import normalize_catalog

    catalog = normalize_catalog(
        {
            "product_name": "SAMPARK LMS",
            "modules": list(modules.values()),
        }
    )
    cap_count = sum(len(m.get("capabilities") or []) for m in catalog.get("modules") or [])
    return catalog if cap_count >= 12 else None