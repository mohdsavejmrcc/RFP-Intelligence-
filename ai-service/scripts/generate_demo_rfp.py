"""
Build a demo RFP document aligned to a live Product 9.0 catalog export (~90% compliance).
Usage:
  python scripts/generate_demo_rfp.py <catalog.json> [--md out.md] [--docx out.docx]
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any, Dict, List

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

_DOC_PREFIX_RE = re.compile(
    r"^In [^,]+, the product documents this capability:\s*", re.I
)
_SCOPE_SUFFIX_RE = re.compile(
    r"\s*Scope may depend on course, role, or organisation settings.*$", re.I
)


def _cap_body(cap: Dict[str, Any]) -> str:
    name = (cap.get("name") or "").strip()
    desc = (cap.get("description") or "").strip()
    m = re.match(r"^(FR-[A-Z]{2,6}-\d{2,4})\s*[:\-–—]\s*(.+)$", name, re.I)
    if m:
        return m.group(2).strip()
    if desc:
        desc = _DOC_PREFIX_RE.sub("", desc)
        desc = _SCOPE_SUFFIX_RE.sub("", desc).strip()
        return desc
    return name


def _fr_id(cap: Dict[str, Any]) -> str | None:
    name = cap.get("name") or ""
    m = re.match(r"(FR-[A-Z]{2,6}-\d{2,4})", name, re.I)
    return m.group(1).upper() if m else None


def _shall_line(body: str, fr_id: str | None = None) -> str:
    body = body.rstrip(".")
    if fr_id:
        return f"{fr_id}: The solution shall {body[0].lower() + body[1:] if body else body}."
    verb = body.split(None, 1)[0].lower() if body else ""
    if verb in {"support", "provide", "enable", "allow", "include", "show", "present", "run", "capture", "fetch", "submit", "request", "register", "resume", "bootstrap", "block"}:
        return f"The system shall {body}."
    return f"The solution shall support the following: {body}."


def load_caps(path: Path) -> List[Dict[str, Any]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    out: List[Dict[str, Any]] = []
    for mod in data.get("modules") or []:
        for cap in mod.get("capabilities") or []:
            out.append({**cap, "module": mod.get("name")})
    return out


def pick_fr_greens(caps: List[Dict[str, Any]], n: int = 24) -> List[Dict[str, Any]]:
    fr = [c for c in caps if (c.get("key") or "").startswith("fr-") and c.get("status") == "AVAILABLE"]
    by_area: Dict[str, List[Dict[str, Any]]] = {}
    for c in fr:
        fid = _fr_id(c) or ""
        area = fid.split("-")[1] if fid.startswith("FR-") else "GEN"
        by_area.setdefault(area, []).append(c)

    picked: List[Dict[str, Any]] = []
    areas = sorted(by_area.keys())
    idx = {a: 0 for a in areas}
    while len(picked) < n and areas:
        progressed = False
        for a in areas:
            lst = by_area[a]
            i = idx[a]
            if i < len(lst):
                picked.append(lst[i])
                idx[a] += 1
                progressed = True
                if len(picked) >= n:
                    break
        if not progressed:
            break
    return picked[:n]


def build_sections(caps: List[Dict[str, Any]]) -> Dict[str, List[str]]:
    greens = pick_fr_greens(caps, 26)
    partials = [c for c in caps if c.get("status") == "PARTIALLY_AVAILABLE"][:4]
    not_avail = [c for c in caps if c.get("status") == "NOT_AVAILABLE"][:1]
    clarify = [c for c in caps if c.get("status") == "NEEDS_CLARIFICATION"][:2]

    functional: List[str] = []
    for c in greens:
        body = _cap_body(c)
        fr = _fr_id(c)
        functional.append(_shall_line(body, fr))

    stretch_orange: List[str] = []
    for c in partials:
        body = _cap_body(c)
        fr = _fr_id(c)
        stretch_orange.append(
            _shall_line(
                f"fully and without limitation deliver end-to-end: {body}", fr
            )
        )

    gaps_red: List[str] = []
    for c in not_avail:
        body = _cap_body(c)
        gaps_red.append(
            f"The vendor shall fully implement and include in base licence at no extra cost: {body}."
        )
    if len(gaps_red) < 1:
        gaps_red.append(
            "The platform must integrate natively with SAP SuccessFactors Employee Central "
            "for real-time bidirectional skills ontology synchronisation without middleware."
        )

    grey: List[str] = []
    for c in clarify:
        body = _cap_body(c)
        grey.append(f"The solution should consistently exceed expectations for: {body}")
    grey.append(
        "The user experience shall feel world-class and delightful for every persona without additional customisation."
    )

    commercial: List[str] = [
        "The bidder shall submit pricing in the format specified in Annex A (commercial — not a product function).",
        "The vendor must provide three client references in the public sector within the last five years.",
    ]

    return {
        "title": "Enterprise LMS, Proctoring & Tenant Platform — Alignment RFP (Demo)",
        "intro": [
            "Issuing organisation: Demo Procurement Office",
            "This solicitation requests a multi-tenant learning and proctoring platform aligned to Product 9.0 capabilities.",
            "Mandatory requirements are marked with shall / must. Partial or out-of-scope items are included to test gap analysis.",
        ],
        "functional": functional,
        "partial": stretch_orange,
        "gaps": gaps_red,
        "clarify": grey,
        "commercial": commercial,
        "stats": {
            "target_green": len(functional),
            "target_orange": len(stretch_orange),
            "target_red": len(gaps_red),
            "target_grey": len(grey),
            "expected_compliance_pct": round(
                (len(functional) * 100 + len(stretch_orange) * 50)
                / (len(functional) + len(stretch_orange) + len(gaps_red)),
                1,
            ),
        },
    }


def render_markdown(sections: Dict[str, Any]) -> str:
    lines = [
        f"# {sections['title']}",
        "",
        "## 1. Introduction",
    ]
    lines.extend(sections["intro"])
    lines += ["", "## 2. Functional & technical requirements (product scope)", ""]
    lines.extend(sections["functional"])
    lines += ["", "## 3. Extended coverage (expect partial match)", ""]
    lines.extend(sections["partial"])
    lines += ["", "## 4. Gaps (expect no / weak product match)", ""]
    lines.extend(sections["gaps"])
    lines += ["", "## 5. Clarification (expect human review)", ""]
    lines.extend(sections["clarify"])
    lines += ["", "## 6. Commercial (bid response)", ""]
    lines.extend(sections["commercial"])
    st = sections["stats"]
    lines += [
        "",
        "---",
        f"<!-- Generator stats: ~{st['expected_compliance_pct']}% expected confirmed compliance "
        f"({st['target_green']} GREEN target, {st['target_orange']} ORANGE, {st['target_red']} RED, "
        f"{st['target_grey']} GREY; GREY excluded from % in app) -->",
    ]
    return "\n".join(lines) + "\n"


def write_docx(sections: Dict[str, Any], path: Path) -> None:
    from docx import Document
    from docx.shared import Pt

    doc = Document()
    doc.add_heading(sections["title"], 0)
    doc.add_heading("1. Introduction", level=1)
    for p in sections["intro"]:
        doc.add_paragraph(p)
    doc.add_heading("2. Functional & technical requirements (product scope)", level=1)
    for line in sections["functional"]:
        doc.add_paragraph(line, style="List Bullet")
    doc.add_heading("3. Extended coverage (expect partial match)", level=1)
    for line in sections["partial"]:
        doc.add_paragraph(line, style="List Bullet")
    doc.add_heading("4. Gaps (expect no / weak product match)", level=1)
    for line in sections["gaps"]:
        doc.add_paragraph(line, style="List Bullet")
    doc.add_heading("5. Clarification (expect human review)", level=1)
    for line in sections["clarify"]:
        doc.add_paragraph(line, style="List Bullet")
    doc.add_heading("6. Commercial (bid response)", level=1)
    for line in sections["commercial"]:
        doc.add_paragraph(line, style="List Bullet")
    st = sections["stats"]
    doc.add_paragraph(
        f"Expected confirmed compliance ~{st['expected_compliance_pct']}% "
        f"({st['target_green']} full, {st['target_orange']} partial, {st['target_red']} gap pointers)."
    )
    for p in doc.paragraphs:
        if p.style and p.style.name == "List Bullet":
            for r in p.runs:
                r.font.size = Pt(11)
    doc.save(str(path))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("catalog_json", type=Path)
    ap.add_argument("--md", type=Path, default=None)
    ap.add_argument("--docx", type=Path, default=None)
    args = ap.parse_args()
    caps = load_caps(args.catalog_json)
    sections = build_sections(caps)
    md_path = args.md or args.catalog_json.parent / "demo-rfp-product90.md"
    docx_path = args.docx or args.catalog_json.parent / "demo-rfp-product90.docx"
    md_path.write_text(render_markdown(sections), encoding="utf-8")
    write_docx(sections, docx_path)
    st = sections["stats"]
    print("Wrote", md_path)
    print("Wrote", docx_path)
    print("Expected compliance ~", st["expected_compliance_pct"], "%", st)


if __name__ == "__main__":
    main()