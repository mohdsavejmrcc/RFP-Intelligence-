from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import List, Optional


@dataclass
class ExtractedBlock:
    text: str
    page_number: Optional[int] = None
    section_title: Optional[str] = None
    kind: str = "paragraph"


@dataclass
class ExtractionResult:
    blocks: List[ExtractedBlock] = field(default_factory=list)
    page_count: int = 0


HEADING_RE = re.compile(r"^(#{1,6}\s+|[A-Z][A-Z0-9\s\-]{6,}$|\d+(\.\d+)*\s+\S+)")


def _normalize(text: str) -> str:
    text = text.replace("\x00", " ")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_txt(path: Path) -> ExtractionResult:
    raw = path.read_text(encoding="utf-8", errors="ignore")
    blocks: List[ExtractedBlock] = []
    current_section = None
    for paragraph in re.split(r"\n\s*\n", raw):
        paragraph = _normalize(paragraph)
        if not paragraph:
            continue
        if HEADING_RE.match(paragraph.split("\n", 1)[0].strip()):
            current_section = paragraph.split("\n", 1)[0].strip()[:200]
        blocks.append(
            ExtractedBlock(text=paragraph, page_number=1, section_title=current_section)
        )
    return ExtractionResult(blocks=blocks, page_count=1)


def extract_md(path: Path) -> ExtractionResult:
    return extract_txt(path)


def extract_csv(path: Path) -> ExtractionResult:
    rows: List[str] = []
    with path.open("r", encoding="utf-8", errors="ignore", newline="") as fh:
        reader = csv.reader(fh)
        for idx, row in enumerate(reader, start=1):
            line = " | ".join(cell.strip() for cell in row if cell is not None)
            if line:
                rows.append(f"Row {idx}: {line}")
    text = _normalize("\n".join(rows))
    blocks = [ExtractedBlock(text=text, page_number=1, section_title="Table")] if text else []
    return ExtractionResult(blocks=blocks, page_count=1)


def extract_pdf(path: Path) -> ExtractionResult:
    import fitz  # PyMuPDF

    doc = fitz.open(path)
    blocks: List[ExtractedBlock] = []
    current_section = None
    for page_index, page in enumerate(doc, start=1):
        text = _normalize(page.get_text("text"))
        if not text:
            continue
        for paragraph in re.split(r"\n\s*\n", text):
            paragraph = _normalize(paragraph)
            if not paragraph:
                continue
            first = paragraph.split("\n", 1)[0].strip()
            if HEADING_RE.match(first) or (len(first) < 80 and first.isupper()):
                current_section = first[:200]
            blocks.append(
                ExtractedBlock(
                    text=paragraph,
                    page_number=page_index,
                    section_title=current_section,
                )
            )
        # Tables as text blocks when present
        try:
            tables = page.find_tables()
            for table in tables.tables if tables else []:
                table_text = _normalize(
                    "\n".join(
                        " | ".join(str(cell or "").strip() for cell in row)
                        for row in table.extract()
                    )
                )
                if table_text:
                    blocks.append(
                        ExtractedBlock(
                            text=table_text,
                            page_number=page_index,
                            section_title=current_section or "Table",
                            kind="table",
                        )
                    )
        except Exception:
            pass
    page_count = doc.page_count
    doc.close()
    return ExtractionResult(blocks=blocks, page_count=page_count)


def extract_docx(path: Path) -> ExtractionResult:
    from docx import Document

    document = Document(str(path))
    blocks: List[ExtractedBlock] = []
    current_section = None
    page_estimate = 1
    char_count = 0
    for para in document.paragraphs:
        text = _normalize(para.text)
        if not text:
            continue
        style = (para.style.name or "").lower() if para.style else ""
        if "heading" in style:
            current_section = text[:200]
        blocks.append(
            ExtractedBlock(text=text, page_number=page_estimate, section_title=current_section)
        )
        char_count += len(text)
        page_estimate = max(1, char_count // 3000 + 1)

    for table in document.tables:
        rows = []
        for row in table.rows:
            cells = [_normalize(cell.text) for cell in row.cells]
            rows.append(" | ".join(cells))
        table_text = _normalize("\n".join(rows))
        if table_text:
            blocks.append(
                ExtractedBlock(
                    text=table_text,
                    page_number=page_estimate,
                    section_title=current_section or "Table",
                    kind="table",
                )
            )
    return ExtractionResult(blocks=blocks, page_count=page_estimate)


def extract_xlsx(path: Path) -> ExtractionResult:
    from openpyxl import load_workbook

    wb = load_workbook(str(path), data_only=True, read_only=True)
    blocks: List[ExtractedBlock] = []
    page = 0
    for sheet in wb.worksheets:
        page += 1
        rows = []
        for row in sheet.iter_rows(values_only=True):
            values = [str(cell).strip() for cell in row if cell is not None and str(cell).strip()]
            if values:
                rows.append(" | ".join(values))
        text = _normalize("\n".join(rows))
        if text:
            blocks.append(
                ExtractedBlock(
                    text=text,
                    page_number=page,
                    section_title=sheet.title,
                    kind="table",
                )
            )
    wb.close()
    return ExtractionResult(blocks=blocks, page_count=max(page, 1))


def extract_pptx(path: Path) -> ExtractionResult:
    from pptx import Presentation

    prs = Presentation(str(path))
    blocks: List[ExtractedBlock] = []
    for idx, slide in enumerate(prs.slides, start=1):
        texts = []
        title = None
        for shape in slide.shapes:
            if not hasattr(shape, "text"):
                continue
            value = _normalize(shape.text)
            if not value:
                continue
            if title is None:
                title = value[:200]
            texts.append(value)
        if texts:
            blocks.append(
                ExtractedBlock(
                    text="\n".join(texts),
                    page_number=idx,
                    section_title=title or f"Slide {idx}",
                )
            )
    return ExtractionResult(blocks=blocks, page_count=len(prs.slides) or 1)


def extract_document(file_path: str, file_type: str) -> ExtractionResult:
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(f"File not found: {file_path}")

    ft = file_type.lower().lstrip(".")
    try:
        path.read_bytes()[:4]
    except OSError as exc:
        raise ValueError(f"Unreadable file: {exc}") from exc

    if ft in {"txt"}:
        result = extract_txt(path)
    elif ft in {"md", "markdown"}:
        result = extract_md(path)
    elif ft in {"csv"}:
        result = extract_csv(path)
    elif ft in {"pdf"}:
        result = extract_pdf(path)
    elif ft in {"docx"}:
        result = extract_docx(path)
    elif ft in {"xlsx"}:
        result = extract_xlsx(path)
    elif ft in {"pptx"}:
        result = extract_pptx(path)
    elif ft in {"doc", "xls", "ppt"}:
        raise ValueError(
            f"Legacy format .{ft} requires LibreOffice conversion. "
            "Please upload DOCX/XLSX/PPTX instead."
        )
    else:
        raise ValueError(f"Unsupported file type: {ft}")

    from .document_intelligence import validate_and_enrich_extraction

    enriched, quality = validate_and_enrich_extraction(
        result,
        source_path=str(path) if ft == "pdf" else None,
        enable_ocr=ft == "pdf",
    )
    if not quality.ok and not enriched.blocks:
        raise ValueError(
            "No extractable text found. The file may be empty, corrupted, or password-protected."
        )
    return enriched
