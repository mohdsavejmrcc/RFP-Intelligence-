import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.extraction import extract_document
from app.product_context_extract import extract_product_catalog_from_text

PDF = r"c:\Users\savej\.cursor\projects\d-9-0-RFP\attachments\2c5281d2-7bae-4d9a-822e-973f91dc607d\SAMPARK_LMS_Detailed_Learner_Guide_1.pdf"


async def main() -> None:
    ext = extract_document(PDF, "pdf")
    text = "\n\n".join(
        f"[Page {b.page_number}] {b.section_title or ''}\n{b.text}" for b in ext.blocks
    )
    cat = await extract_product_catalog_from_text(
        text=text,
        ollama_base_url="http://127.0.0.1:11434",
        model="qwen2.5:7b",
    )
    print("source", cat.get("extraction_source"))
    caps = []
    for m in cat["modules"]:
        for c in m["capabilities"]:
            caps.append((m["name"], c["name"][:80]))
    print("count", len(caps))
    for mod, name in caps[:20]:
        print("-", mod[:36], "|", name)
    bad = [c for _, c in caps if "?" in c or c.startswith("What ")]
    print("bad questions", len(bad))


if __name__ == "__main__":
    asyncio.run(main())