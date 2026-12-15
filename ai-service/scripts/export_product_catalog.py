"""Export product catalog JSON from a document file (stdout)."""
import asyncio
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.extraction import extract_document
from app.product_context_extract import extract_product_catalog_from_text


async def main() -> None:
    pdf = sys.argv[1]
    os.environ.setdefault("SKIP_CATALOG_LLM_ENRICH", "1")
    ext = extract_document(pdf, "pdf")
    text = "\n\n".join(
        f"[Page {b.page_number}] {b.section_title or ''}\n{b.text}" for b in ext.blocks
    )
    cat = await extract_product_catalog_from_text(
        text=text,
        ollama_base_url=os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434"),
        model=os.getenv("LLM_MODEL", "qwen2.5:7b"),
    )
    cap_count = sum(len(m.get("capabilities") or []) for m in cat.get("modules") or [])
    cat["capability_count"] = cap_count
    sys.stdout.write(json.dumps(cat, ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())