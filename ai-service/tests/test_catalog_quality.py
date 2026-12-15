from app.catalog_quality import clean_capability_text, filter_capabilities, infer_status, junk_reason
from app.evaluation import extract_fr_requirements
from app.product_context_extract import catalog_from_fr_inventory
from app.product_matching import evidence_band, heuristic_product_assess


def test_page_header_module_rows_are_junk():
    assert junk_reason("Approve the security and RBAC requirements for release.", "", "Page 11 of 12")
    assert junk_reason("Confirm the deployment target and hardware for the AI service.", "", "")


def test_status_legend_rows_are_junk():
    assert junk_reason("RED Not supported (a gap)", "", "Status Intended meaning") == "status-legend"
    assert junk_reason("Not supported (a gap)", "", "ORANGE") == "status-legend"


def test_toc_range_row_is_junk_even_with_fr_id():
    assert junk_reason("FR-SA-001: to 059 | tenants, sessions, analytics, audit", "") == "toc-range"


def test_open_question_and_roadmap_rows_are_junk():
    assert junk_reason("Data retention: how long are uploaded RFPs stored, and who can delete them?", "", "")
    assert junk_reason("Foundation (done) | Stack, auth, data model, seed data", "", "")


def test_real_capabilities_are_kept():
    assert junk_reason("FR-CAN-006: Present recording consent before any device checks", "") is None
    assert junk_reason("Self-service password reset through an emailed one-time link", "", "Identity") is None


def test_learner_guide_faq_and_meta_are_junk():
    assert junk_reason("What percentage of the video must I watch?", "") == "open-question"
    assert junk_reason("Sample responses", "", "") == "knowledge-meta"
    assert junk_reason("Response rules", "", "") == "knowledge-meta"
    assert (
        junk_reason(
            "Answer only from supported guidance, and state when a setting is configuration dependent.",
            "",
            "Response rules",
        )
        == "knowledge-meta"
    )
    assert junk_reason("Assessments and Quizzes", "Assessments and Quizzes", "") == "section-heading"


def test_filter_never_empties_catalog():
    caps = [{"name": "GREEN Fully met by Product 9.0 capability", "description": "", "moduleName": "GREEN"}]
    assert filter_capabilities(caps) == caps


def test_trailing_section_bleed_is_removed():
    text = "Deletion and consent-withdrawal handling (to be defined). 8.2 Lockdown signals Level | Behaviour"
    assert clean_capability_text(text) == "Deletion and consent-withdrawal handling (to be defined)."


def test_status_inferred_from_row_wording():
    assert infer_status("Retention period per tenant (to be defined)", "AVAILABLE")[0] == "NEEDS_CLARIFICATION"
    assert infer_status("Post-exam stitching is design-limited", "AVAILABLE")[0] == "PARTIALLY_AVAILABLE"
    assert infer_status("Org users table (read-only)", "AVAILABLE")[0] == "AVAILABLE"
    assert infer_status("Anything", "NOT_AVAILABLE")[0] == "NOT_AVAILABLE"


FSD_TEXT = """[Page 8] 4.1 Auth
FR-TEN-001
Organisation login with slug + email + password
Implemented
FR-TEN-002
Forgot / reset password flow
Implemented
FR-TEN-003
Invite acceptance and password set
Implemented
FR-TEN-004
Tenant overview dashboard with live sessions
Partial
FR-TEN-005
Auth guard with JWT expiry and forced sign-out
Implemented
FR-TEN-006
Exam templates list
Implemented
FR-TEN-007
Exam schedule calendar
Implemented
FR-TEN-008
Candidate import from CSV
Implemented

[Page 20] 12 Inventory
FR-TEN-001 to 074, FR-PRO- 001 to 013 | auth, overview, exams, sessions
G-01 | No super-admin MFA | Gap
"""


def test_fr_toc_rows_do_not_override_real_rows():
    reqs = extract_fr_requirements(FSD_TEXT)
    ten1 = [r for r in reqs if r["title"].startswith("FR-TEN-001")]
    assert len(ten1) == 1
    assert "Organisation login" in ten1[0]["description"]


def test_fr_status_is_read_from_its_own_row():
    catalog = catalog_from_fr_inventory(FSD_TEXT)
    caps = {c["key"]: c for m in catalog["modules"] for c in m["capabilities"]}
    assert caps["fr-ten-001"]["status"] == "AVAILABLE"
    assert caps["fr-ten-004"]["status"] == "PARTIALLY_AVAILABLE"


def test_evidence_bands():
    assert evidence_band({"fr_exact": 1.0}) == "exact"
    assert evidence_band({"lexical": 0.05, "semantic": 0.84}) == "strong"
    assert evidence_band({"lexical": 0.1, "semantic": 0.74}) == "likely"
    assert evidence_band({"lexical": 0.05, "semantic": 0.66}) == "weak"
    assert evidence_band({"lexical": 0.05, "semantic": 0.6}) == "none"


def test_weak_band_never_counts_as_compliant():
    cap = {"key": "x", "name": "Auth guard with JWT expiry", "description": "", "status": "AVAILABLE"}
    ranked = [(0.9, cap, {"lexical": 0.05, "semantic": 0.66, "fr_exact": 0.0})]
    result = heuristic_product_assess({"title": "Border guarding and security"}, [cap], ranked=ranked)
    assert result["compliance_status"] == "GREY"
    assert result["compliance_percentage"] == 0
