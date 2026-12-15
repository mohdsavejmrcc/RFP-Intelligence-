import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.extraction import extract_document
from app.product_context_extract import extract_product_catalog_from_text


async def main() -> None:
    pdf = sys.argv[1]
    ext = extract_document(pdf, "pdf")
    text = "\n\n".join(
        f"[Page {b.page_number}] {b.section_title or ''}\n{b.text}" for b in ext.blocks
    )
    cat = await extract_product_catalog_from_text(
        text=text,
        ollama_base_url="http://127.0.0.1:11434",
        model="qwen2.5:7b",
    )
    print("source", cat.get("extraction_source"), "enriched", cat.get("enriched"), "caps", cat.get("capability_count"))
    cap = cat["modules"][0]["capabilities"][0]
    print("sample name:", cap["name"][:100])
    print("sample desc:", cap["description"][:300])


if __name__ == "__main__":
    asyncio.run(main())