"""Matching calibration / regression harness.

Usage (from ai-service/):
  .venv\\Scripts\\python.exe scripts\\eval_matching.py --caps caps.json --negatives reqs.json

caps.json      : list of Product capabilities (API /product/capabilities shape)
negatives.json : list of requirement dicts that should NOT match (e.g. off-domain RFP)
Positives are the built-in paraphrased proctoring requirements below.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.product_matching import assess_against_product, rank_capabilities_hybrid  # noqa: E402

POSITIVES = [
    ("Remote proctoring with live webcam monitoring of candidates", "The solution must monitor candidates through their webcam during the online exam."),
    ("Browser lockdown during the exam", "Prevent candidates from switching tabs or opening other applications while the exam is running."),
    ("Identity verification before exam start", "Verify the candidate's identity using a selfie compared with a reference photo."),
    ("Recording consent", "Candidates must accept recording consent before any camera or microphone checks begin."),
    ("System readiness check", "Check webcam, microphone, browser compatibility and network quality before the test."),
    ("Proctor chat with candidate", "Proctors must be able to send and receive chat messages with candidates during a session."),
    ("Proctor can pause the exam", "A live proctor must be able to pause and resume an ongoing exam session."),
    ("Violation alerts", "Show the candidate clear alerts when a proctoring violation is detected."),
    ("Tenant branding", "Each client organisation can configure its own logo, colours and welcome message."),
    ("API key rotation", "Administrators can rotate the integration API key, invalidating the previous key."),
    ("Webhook notifications", "The platform must send webhook notifications on exam session lifecycle events."),
    ("Audit trail", "Platform administrators can view audit logs filtered by tenant and action."),
    ("Screen sharing capture", "Candidate screen sharing can be required or optional per exam configuration."),
    ("Signed evidence URLs", "Recordings and snapshots must only be accessible through expiring signed links."),
    ("Proctor allocation", "Assign proctors to candidates either randomly or based on risk."),
    ("Multi-tenant administration", "A super administrator can create and suspend client tenants with quotas."),
    ("Session resume after refresh", "If the browser is reloaded the candidate can resume the in-progress exam session."),
    ("Face presence detection", "Detect when no face or multiple faces are visible on camera during the exam."),
    ("Infrastructure health dashboard", "Show health of API, database, queue and AI services with hardware usage."),
    ("Exam embedding via SDK", "Integrators can embed the exam window in their application using an SDK."),
]

EXTRA_NEGATIVES = [
    ("Payroll processing", "The system must calculate monthly salaries, tax deductions and generate payslips."),
    ("GIS mapping of assets", "Display field assets on an interactive GIS map with geofencing."),
    ("HL7 hospital integration", "Integrate with hospital information systems using HL7 FHIR messages."),
    ("Inventory and warehouse management", "Track stock levels, purchase orders and warehouse bin locations."),
    ("Physical standards for recruitment", "Candidates must meet minimum height of 165 cm and chest of 81 cm."),
    ("Fleet vehicle tracking", "Track police vehicles in real time with GPS and fuel consumption reports."),
    ("Arms and ammunition register", "Maintain a register of weapons issued to personnel with serial numbers."),
    ("Border fencing maintenance", "Schedule maintenance of border fencing and floodlights along the frontier."),
]


def _req(title: str, desc: str) -> dict:
    return {"title": title, "description": desc, "original_clause": desc, "category": ""}


async def _top(req: dict, caps: list, args) -> tuple:
    ranked, provider = await rank_capabilities_hybrid(
        req,
        caps,
        ollama_base_url=args.ollama,
        embedding_model=args.embed_model,
        top_n=3,
        fast_mode=True,
    )
    if not ranked:
        return 0.0, 0.0, 0.0, "", provider
    score, cap, comps = ranked[0]
    return score, comps.get("lexical", 0.0), comps.get("semantic", 0.0), str(cap.get("name"))[:70], provider


async def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--caps", required=True)
    ap.add_argument("--negatives")
    ap.add_argument("--ollama", default="http://127.0.0.1:11434")
    ap.add_argument("--embed-model", default="nomic-embed-text")
    ap.add_argument("--llm-model", default="qwen2.5:7b")
    ap.add_argument("--assess", action="store_true", help="run full assess (status) instead of rank only")
    ap.add_argument("--mode", default="balanced", choices=["fast", "balanced", "expert"])
    ap.add_argument("--verbose", action="store_true")
    args = ap.parse_args()

    caps = json.loads(Path(args.caps).read_text(encoding="utf-8-sig"))
    negatives = [_req(t, d) for t, d in EXTRA_NEGATIVES]
    if args.negatives:
        for r in json.loads(Path(args.negatives).read_text(encoding="utf-8-sig")):
            negatives.append(_req(str(r.get("title") or ""), str(r.get("description") or "")))
    positives = [_req(t, d) for t, d in POSITIVES]

    if args.assess:
        from collections import Counter

        async def status_of(req: dict) -> dict:
            return await assess_against_product(
                requirement=req,
                capabilities=caps,
                ollama_base_url=args.ollama,
                model=args.llm_model,
                embedding_model=args.embed_model,
                fast_mode=args.mode == "fast",
                match_mode=args.mode,
            )

        for label, items in (("POS", positives), ("NEG", negatives)):
            counts: Counter = Counter()
            for req in items:
                res = await status_of(req)
                counts[res["compliance_status"]] += 1
                if args.verbose:
                    print(f"{label} {res['compliance_status']:6} {req['title'][:55]:55} -> {str(res.get('matched_capability_name'))[:55]} [{res.get('matching_method')}]")
            print(label, dict(counts))
        return

    for label, items in (("POS", positives), ("NEG", negatives)):
        lexes, sems = [], []
        for req in items:
            score, lex, sem, name, provider = await _top(req, caps, args)
            lexes.append(lex)
            sems.append(sem)
            if args.verbose:
                print(f"{label} hyb={score:.2f} lex={lex:.2f} sem={sem:.3f} {req['title'][:50]:50} -> {name}")
        print(
            f"{label} n={len(items)} lex med={statistics.median(lexes):.3f} max={max(lexes):.3f} "
            f"| sem min={min(sems):.3f} med={statistics.median(sems):.3f} max={max(sems):.3f} [{provider}]"
        )


if __name__ == "__main__":
    asyncio.run(main())
