from app.product_matching import (
    assess_batch_cross,
    heuristic_product_assess,
    normalize_product_assessment,
    prepare_capabilities,
)


CAPS = [
    {
        "key": "rbac",
        "name": "Role-Based Access Control",
        "description": "Administrators can define roles and assign granular permissions.",
        "status": "AVAILABLE",
        "moduleName": "Identity & Access Management",
        "tags": ["rbac", "permissions", "security"],
        "limitations": [],
    },
    {
        "key": "mfa-otp",
        "name": "Multi-Factor Authentication (OTP)",
        "description": "Supports OTP-based multi-factor authentication.",
        "status": "PARTIALLY_AVAILABLE",
        "moduleName": "Identity & Access Management",
        "tags": ["mfa", "otp"],
        "limitations": ["Authenticator apps not established"],
    },
    {
        "key": "ldap-sync",
        "name": "LDAP / Directory Sync",
        "description": "Directory synchronization.",
        "status": "NOT_AVAILABLE",
        "moduleName": "Integrations",
        "tags": ["ldap"],
        "limitations": [],
    },
    {
        "key": "ha-sla",
        "name": "High Availability SLA",
        "description": "Environment-specific availability.",
        "status": "NEEDS_CLARIFICATION",
        "moduleName": "Infrastructure",
        "tags": ["sla"],
        "limitations": [],
    },
]


def test_fully_compliant_rbac():
    result = heuristic_product_assess(
        {
            "title": "Role-Based Access Control",
            "description": "Platform must support role based access control and permissions",
        },
        CAPS,
    )
    assert result["compliance_status"] == "GREEN"
    assert result["compliance_percentage"] == 100


def test_partial_mfa():
    result = heuristic_product_assess(
        {
            "title": "Multi-Factor Authentication",
            "description": "Must support multi-factor authentication including OTP",
        },
        CAPS,
    )
    assert result["compliance_status"] == "ORANGE"
    assert result["compliance_percentage"] == 50


def test_not_available_ldap():
    result = heuristic_product_assess(
        {
            "title": "LDAP directory synchronization",
            "description": "Must sync users from LDAP directory",
        },
        CAPS,
    )
    assert result["compliance_status"] == "RED"
    assert result["compliance_percentage"] == 0


def test_needs_clarification_sla():
    result = heuristic_product_assess(
        {
            "title": "High Availability SLA commitment",
            "description": "Provide high availability SLA for uptime",
        },
        CAPS,
    )
    assert result["compliance_status"] == "GREY"


def test_normalize_planned_not_green():
    parsed = normalize_product_assessment(
        {
            "compliance_status": "GREEN",
            "compliance_percentage": 100,
            "ai_analysis": "ok",
        }
    )
    assert parsed["compliance_percentage"] == 100
    grey = normalize_product_assessment({"compliance_status": "GREY"})
    assert grey["compliance_percentage"] == 0
    assert grey["compliance_status"] == "GREY"


def test_unrelated_requirement_not_false_green():
    """Minmax hybrid can look strong for the best-of-bad; absolute floors must block GREEN."""
    ranked = [
        (
            0.95,  # inflated hybrid
            CAPS[0],  # AVAILABLE RBAC
            {"lexical": 0.05, "semantic": 0.48, "fr_exact": 0.0},
        )
    ]
    result = heuristic_product_assess(
        {
            "title": "BSF (Border Security Force)",
            "description": "Central Armed Police Forces border sanctity duties",
        },
        CAPS,
        ranked=ranked,
    )
    assert result["compliance_status"] == "RED"
    assert result["compliance_percentage"] == 0
    assert result["match_strength"] == "none"


def test_normalize_blocks_green_without_absolute_evidence():
    ranked = [
        (
            0.9,
            CAPS[0],
            {"lexical": 0.1, "semantic": 0.4, "fr_exact": 0.0},
        )
    ]
    parsed = normalize_product_assessment(
        {
            "compliance_status": "GREEN",
            "compliance_percentage": 100,
            "ai_analysis": "Fully covered",
        },
        ranked=ranked,
    )
    assert parsed["compliance_status"] == "RED"
    assert parsed["compliance_percentage"] == 0


def test_weak_band_upgrades_to_partial_when_margin_and_overlap():
    """Learner-guide style caps: related text, sub-threshold sem, clear top-1 margin."""
    caps = prepare_capabilities(
        [
            {
                "key": "mobile-sync",
                "name": "Using the app while offline",
                "description": (
                    "Learning progress is expected to synchronise when the device "
                    "reconnects to the internet."
                ),
                "status": "AVAILABLE",
                "moduleName": "Mobile Application",
                "tags": ["mobile", "offline"],
                "limitations": [],
            },
            {
                "key": "other",
                "name": "Unrelated reporting export",
                "description": "Export analytics to CSV for compliance audits.",
                "status": "AVAILABLE",
                "moduleName": "Reporting",
                "tags": ["report"],
                "limitations": [],
            },
        ]
    )
    ranked = [
        (
            0.72,
            caps[0],
            {"lexical": 0.28, "semantic": 0.66, "fr_exact": 0.0},
        ),
        (
            0.41,
            caps[1],
            {"lexical": 0.08, "semantic": 0.58, "fr_exact": 0.0},
        ),
    ]
    result = heuristic_product_assess(
        {
            "title": "M5 | Progress syncs after reconnecting",
            "description": "The system shall sync learning progress after the device reconnects.",
            "interpretation": "When connectivity returns, pending mobile learning progress syncs to the server.",
        },
        caps,
        ranked=ranked,
    )
    assert result["compliance_status"] in ("GREEN", "ORANGE")
    assert result["compliance_percentage"] >= 50
    assert result["match_strength"] != "weak"


def test_cross_matrix_batch_returns_assessments():
    import asyncio

    caps = prepare_capabilities(
      [
          {
              "key": "rbac",
              "name": "Role-Based Access Control",
              "description": "Administrators can define roles and assign permissions.",
              "status": "AVAILABLE",
              "moduleName": "Identity",
              "limitations": [],
          },
          {
              "key": "noise",
              "name": "Unrelated payroll export",
              "description": "Export payroll to CSV.",
              "status": "AVAILABLE",
              "moduleName": "Payroll",
              "limitations": [],
          },
        ]
    )

    def fake_vec(text: str):
        h = abs(hash(text)) % 10000
        return [((h + i) % 997) / 997.0 for i in range(64)]

    cap_embs = {c["key"]: fake_vec(c["name"]) for c in caps}
    reqs = [
        {
            "title": "Role-Based Access Control",
            "description": "Must support role based access control and permissions",
        }
    ]
    req_embs = [fake_vec("role access")]

    async def run():
        return await assess_batch_cross(
            requirements=reqs,
            capabilities=caps,
            requirement_embeddings=req_embs,
            capability_embeddings=cap_embs,
            ollama_base_url="http://127.0.0.1:11434",
            model="test",
            lexical_top_k=2,
        )

    results = asyncio.run(run())
    assert len(results) == 1
    assert results[0]["compliance_status"] in ("GREEN", "ORANGE", "GREY", "RED")
    assert "cross-matrix" in (results[0].get("matching_method") or "")
