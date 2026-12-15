"""Production-oriented document extraction post-processing and validation."""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from .extraction import ExtractedBlock, ExtractionResult


@dataclass
class ExtractionQuality:
    page_count: int = 0
    block_count: int = 0
    char_count: int = 0
    table_blocks: int = 0
    empty_pages: int = 0
    duplicate_blocks_removed: int = 0
    ocr_pages: int = 0
    warnings: List[str] = field(default_factory=list)
    ok: bool = True

    def to_dict(self) -> Dict[str, object]:
        return {
            "page_count": self.page_count,
            "block_count": self.block_count,
            "char_count": self.char_count,
            "table_blocks": self.table_blocks,
            "empty_pages": self.empty_pages,
            "duplicate_blocks_removed": self.duplicate_blocks_removed,
            "ocr_pages": self.ocr_pages,
            "warnings": self.warnings,
            "ok": self.ok,
        }


def _block_fingerprint(text: str) -> str:
    normalized = re.sub(r"\s+", " ", (text or "").lower()).strip()[:400]
    return hashlib.sha256(normalized.encode("utf-8", errors="ignore")).hexdigest()[:24]


def dedupe_blocks(blocks: List[ExtractedBlock]) -> Tuple[List[ExtractedBlock], int]:
    seen: set[str] = set()
    out: List[ExtractedBlock] = []
    removed = 0
    for block in blocks:
        fp = _block_fingerprint(block.text)
        if not fp or fp in seen:
            removed += 1
            continue
        seen.add(fp)
        out.append(block)
    return out, removed


def _ocr_pdf_page(path: str, page_index: int) -> str:
    """Optional OCR when PyMuPDF text layer is empty (requires pymupdf + tesseract)."""
    try:
        import fitz  # type: ignore

        doc = fitz.open(path)
        try:
            page = doc[page_index]
            pix = page.get_pixmap(matrix=fitz.Matrix(2, 2))
            img_bytes = pix.tobytes("png")
        finally:
            doc.close()
        try:
            import pytesseract  # type: ignore
            from PIL import Image  # type: ignore
            import io

            image = Image.open(io.BytesIO(img_bytes))
            text = pytesseract.image_to_string(image)
            return re.sub(r"\s+", " ", text or "").strip()
        except Exception:
            return ""
    except Exception:
        return ""


def pdf_ocr_backfill(path: str, result: ExtractionResult) -> Tuple[ExtractionResult, int]:
    """Add OCR blocks for pages with no native text."""
    pages_with_text = {b.page_number for b in result.blocks if b.page_number}
    ocr_count = 0
    new_blocks: List[ExtractedBlock] = list(result.blocks)
    for page_num in range(1, result.page_count + 1):
        if page_num in pages_with_text:
            continue
        ocr_text = _ocr_pdf_page(path, page_num - 1)
        if len(ocr_text) < 40:
            continue
        new_blocks.append(
            ExtractedBlock(
                text=ocr_text,
                page_number=page_num,
                section_title="OCR",
                kind="paragraph",
            )
        )
        ocr_count += 1
    if ocr_count:
        new_blocks.sort(key=lambda b: (b.page_number or 0, b.kind != "table"))
    return ExtractionResult(blocks=new_blocks, page_count=result.page_count), ocr_count


def validate_and_enrich_extraction(
    result: ExtractionResult,
    *,
    source_path: Optional[str] = None,
    enable_ocr: bool = True,
) -> Tuple[ExtractionResult, ExtractionQuality]:
    quality = ExtractionQuality(page_count=result.page_count)
    blocks = list(result.blocks)
    if enable_ocr and source_path and result.page_count > 0:
        pages_with_text = {b.page_number for b in blocks if b.text.strip()}
        quality.empty_pages = max(0, result.page_count - len(pages_with_text))
        if quality.empty_pages > 0:
            result, ocr_n = pdf_ocr_backfill(source_path, result)
            blocks = result.blocks
            quality.ocr_pages = ocr_n
            if ocr_n:
                quality.warnings.append(f"OCR applied on {ocr_n} page(s)")

    blocks, removed = dedupe_blocks(blocks)
    quality.duplicate_blocks_removed = removed
    quality.block_count = len(blocks)
    quality.table_blocks = sum(1 for b in blocks if b.kind == "table")
    quality.char_count = sum(len(b.text) for b in blocks)

    if quality.char_count < 80:
        quality.ok = False
        quality.warnings.append("Very little text extracted — file may be empty or unreadable")
    if quality.block_count == 0:
        quality.ok = False
        quality.warnings.append("No content blocks after extraction")

    return ExtractionResult(blocks=blocks, page_count=result.page_count), quality