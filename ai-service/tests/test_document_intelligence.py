from app.document_intelligence import dedupe_blocks, validate_and_enrich_extraction
from app.extraction import ExtractedBlock, ExtractionResult
from app.rfp_intelligence import enrich_requirements, validate_requirements


def test_dedupe_blocks_removes_duplicates():
    blocks = [
        ExtractedBlock(text="Same requirement text", page_number=1),
        ExtractedBlock(text="Same requirement text", page_number=2),
        ExtractedBlock(text="Unique block", page_number=3),
    ]
    out, removed = dedupe_blocks(blocks)
    assert removed == 1
    assert len(out) == 2


def test_validate_extraction_flags_empty():
    result = ExtractionResult(blocks=[], page_count=2)
    _, quality = validate_and_enrich_extraction(result, enable_ocr=False)
    assert quality.ok is False


def test_enrich_requirements_splits_compound():
    reqs = [
        {
            "title": "Access control bundle",
            "description": (
                "The proposed system should support role based access control, "
                "centralized user management, SSO integration, audit logging, "
                "and configurable permission management."
            ),
            "original_clause": (
                "The proposed system should support role based access control, "
                "centralized user management, SSO integration, audit logging, "
                "and configurable permission management."
            ),
            "category": "Other",
            "mandatory": True,
        }
    ]
    out = enrich_requirements(reqs)
    assert len(out) >= 2
    validation = validate_requirements(out)
    assert validation["total"] == len(out)