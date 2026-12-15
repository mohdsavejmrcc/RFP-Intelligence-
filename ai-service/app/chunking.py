from __future__ import annotations

import re
import uuid
from dataclasses import dataclass
from typing import List, Optional

from .extraction import ExtractedBlock


@dataclass
class Chunk:
    chunk_id: str
    text: str
    page_number: Optional[int]
    section_title: Optional[str]
    token_estimate: int


def estimate_tokens(text: str) -> int:
    # Approx 4 chars per token for English-ish content
    return max(1, len(text) // 4)


def _split_preserving_structure(text: str, max_tokens: int) -> List[str]:
    if estimate_tokens(text) <= max_tokens:
        return [text]

    # Prefer splitting on blank lines, then sentences, then hard cut
    parts = re.split(r"\n\s*\n", text)
    if len(parts) == 1:
        parts = re.split(r"(?<=[.!?])\s+", text)

    chunks: List[str] = []
    current = ""
    for part in parts:
        part = part.strip()
        if not part:
            continue
        candidate = f"{current}\n\n{part}".strip() if current else part
        if estimate_tokens(candidate) <= max_tokens:
            current = candidate
        else:
            if current:
                chunks.append(current)
            if estimate_tokens(part) > max_tokens:
                # hard wrap long part
                words = part.split()
                buf: List[str] = []
                for word in words:
                    trial = " ".join(buf + [word])
                    if estimate_tokens(trial) > max_tokens and buf:
                        chunks.append(" ".join(buf))
                        buf = [word]
                    else:
                        buf.append(word)
                if buf:
                    current = " ".join(buf)
                else:
                    current = ""
            else:
                current = part
    if current:
        chunks.append(current)
    return chunks


def chunk_blocks(
    blocks: List[ExtractedBlock],
    chunk_size: int = 800,
    chunk_overlap: int = 120,
) -> List[Chunk]:
    chunk_size = max(200, chunk_size)
    chunk_overlap = max(0, min(chunk_overlap, chunk_size // 2))

    prepared: List[Chunk] = []
    buffer_text = ""
    buffer_page: Optional[int] = None
    buffer_section: Optional[str] = None

    def flush(force: bool = False) -> None:
        nonlocal buffer_text, buffer_page, buffer_section
        if not buffer_text.strip():
            return
        if not force and estimate_tokens(buffer_text) < chunk_size:
            return

        pieces = _split_preserving_structure(buffer_text, chunk_size)
        for idx, piece in enumerate(pieces):
            prepared.append(
                Chunk(
                    chunk_id=str(uuid.uuid4()),
                    text=piece.strip(),
                    page_number=buffer_page,
                    section_title=buffer_section,
                    token_estimate=estimate_tokens(piece),
                )
            )
            if idx < len(pieces) - 1 and chunk_overlap > 0:
                # seed overlap into next assembly handled below via last piece
                pass

        if chunk_overlap > 0 and prepared:
            # Keep overlap tail for continuity across block boundaries
            overlap_chars = chunk_overlap * 4
            buffer_text = prepared[-1].text[-overlap_chars:]
        else:
            buffer_text = ""

    for block in blocks:
        text = block.text.strip()
        if not text:
            continue

        # Keep tables as atomic as possible
        if block.kind == "table" and estimate_tokens(text) <= chunk_size * 1.5:
            flush(force=True)
            prepared.append(
                Chunk(
                    chunk_id=str(uuid.uuid4()),
                    text=text,
                    page_number=block.page_number,
                    section_title=block.section_title,
                    token_estimate=estimate_tokens(text),
                )
            )
            buffer_text = ""
            continue

        if not buffer_text:
            buffer_page = block.page_number
            buffer_section = block.section_title

        candidate = f"{buffer_text}\n\n{text}".strip() if buffer_text else text
        if estimate_tokens(candidate) > chunk_size and buffer_text:
            flush(force=True)
            buffer_text = text
            buffer_page = block.page_number
            buffer_section = block.section_title
        else:
            buffer_text = candidate
            if block.section_title:
                buffer_section = block.section_title
            if buffer_page is None:
                buffer_page = block.page_number

        if estimate_tokens(buffer_text) >= chunk_size:
            flush(force=True)

    flush(force=True)
    return [c for c in prepared if c.text.strip()]
