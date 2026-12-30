"""Programmatic end-to-end verification of Phase 5B isolated FastAPI + SQLite analytics stack."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi.testclient import TestClient

TESTING_DIR = Path(__file__).resolve().parent
if str(TESTING_DIR) not in sys.path:
    sys.path.insert(0, str(TESTING_DIR))

from run_phase5b_server import app  # noqa: E402

EXPORT_DIR = TESTING_DIR / "sample_exports"
EXPORT_DIR.mkdir(parents=True, exist_ok=True)

client = TestClient(app)

PII_SENTINELS = [
    "SYNTHETIC_TEST_PII_SENTINEL",
    "SYNTHETIC_TEST_NORMALIZED",
    "SYNTHETIC_TEST_SUMMARY",
    "P5B-TEST-",
    "test-sess-",
    "Secret Lane A",
    "Private Colony B",
    "Confidential St C",
    "Protected Rd D",
    "Hidden Area E",
]


def assert_no_pii(payload_text: str, context: str) -> None:
    for s in PII_SENTINELS:
        assert s not in payload_text, f"PII leak detected ({s}) in {context}"


def main() -> None:
    # 1. Info
    info = client.get("/phase5b/info")
    assert info.status_code == 200, info.text
    info_json = info.json()
    assert info_json["supabase_connected"] is False
    assert info_json["counts"] == {
        "departments": 20,
        "categories": 30,
        "historical_grievances": 800,
        "operational_grievances": 30,
    }

    # 2. Live summary verification
    live_resp = client.get("/api/analytics/summary?dataset=live", headers={"X-Phase5B-Test-Actor": "district_admin"})
    assert live_resp.status_code == 200, live_resp.text
    assert_no_pii(live_resp.text, "live summary")
    live = live_resp.json()
    assert live["data_source"] == "LIVE"
    assert live["is_synthetic_data"] is False
    ss = live["status_summary"]
    assert (ss["total_count"], ss["pending_count"], ss["resolved_count"], ss["other_count"]) == (30, 18, 11, 1)

    depts = {d["department_id"]: d for d in live["department_stats"]}
    assert depts["D001"]["total_count"] == 9
    assert depts["D002"]["total_count"] == 8
    assert depts["D003"]["total_count"] == 6
    assert depts["D017"]["total_count"] == 5
    assert depts["UNASSIGNED"]["total_count"] == 2
    assert sum(1 for d in live["department_stats"] if d["total_count"] == 0) == 16

    sla = live["sla_performance"]
    assert sla["confirmed_overdue_open_count"] == 4
    assert sla["open_within_deadline_count"] == 11
    assert sla["open_missing_due_at_count"] == 4
    assert sla["predicted_at_risk_open_non_overdue_count"] == 5
    assert sla["open_without_prediction_count"] == 6
    assert sla["confirmed_overdue_resolved_count"] == 4
    assert sla["resolved_within_sla_count"] == 6
    assert sla["resolved_missing_sla_baseline_count"] == 1
    assert sla["has_fallback_predictions"] is True
    # op-02 newer CRITICAL overrides older LOW: CRITICAL=2 (op-02, op-24), HIGH=3 (op-03, op-11, op-20)
    assert sla["risk_band_counts_open_non_overdue"]["CRITICAL"] == 2
    assert sla["risk_band_counts_open_non_overdue"]["HIGH"] == 3

    # Geography suppression
    talukas = {t["taluka"]: t for t in live["taluka_distribution"]}
    assert talukas["Kinwat"]["suppressed"] is True
    assert talukas["Kinwat"]["count"] is None
    assert talukas["Kinwat"]["display_count"] == "<5"
    assert talukas["Protected (Identity Masked)"]["count"] == 5
    assert any(t["is_complementary_suppression"] for t in live["taluka_distribution"])

    # IST month boundary + cross-month resolution
    win_resp = client.get(
        "/api/analytics/summary?dataset=live&date_from=2026-11-01&date_to=2026-12-31",
        headers={"X-Phase5B-Test-Actor": "district_admin"},
    )
    assert win_resp.status_code == 200, win_resp.text
    win_months = {m["month"]: m for m in win_resp.json()["monthly_trends"]}
    # op-11 (2026-11-30T19:30Z = 2026-12-01T01:00+05:30) MUST land in 2026-12
    assert win_months["2026-12"]["submissions"] == 18
    assert win_months["2026-11"]["submissions"] == 4
    # Cross-month resolutions: op-05 & op-14 submitted Sep, resolved Nov + op-07, op-16, op-17, op-23 = 6!
    assert win_months["2026-11"]["resolutions"] == 6

    # 3. Historical dataset verification (800 official mock rows)
    hist_resp = client.get(
        "/api/analytics/summary?dataset=synthetic_history",
        headers={"X-Phase5B-Test-Actor": "district_admin"},
    )
    assert hist_resp.status_code == 200, hist_resp.text
    hist = hist_resp.json()
    assert hist["data_source"] == "SYNTHETIC_DEMO"
    assert hist["is_synthetic_data"] is True
    hss = hist["status_summary"]
    assert (hss["total_count"], hss["pending_count"], hss["resolved_count"], hss["other_count"]) == (800, 304, 496, 0)
    hsla = hist["sla_performance"]
    assert hsla["confirmed_overdue_open_count"] is None
    assert hsla["predicted_at_risk_available"] is False
    assert hsla["predicted_at_risk_open_non_overdue_count"] is None
    # Verify Vazirabad (4 -> suppressed) vs Wazirabad (9 -> visible) kept separate
    hlocs = {f"{l['taluka']}|{l['locality']}": l for l in hist["locality_distribution"]}
    assert hlocs["Nanded|Vazirabad"]["suppressed"] is True
    assert hlocs["Nanded|Wazirabad"]["count"] == 8

    # 4. Filters & empty result
    d1 = client.get(
        "/api/analytics/summary?dataset=live&department_id=D001",
        headers={"X-Phase5B-Test-Actor": "district_admin"},
    ).json()
    assert d1["status_summary"]["total_count"] == 9

    empty = client.get(
        "/api/analytics/summary?dataset=live&department_id=D009",
        headers={"X-Phase5B-Test-Actor": "district_admin"},
    ).json()
    assert empty["status_summary"]["total_count"] == 0

    # 5. Invalid filters & privacy bypass attempt
    assert client.get("/api/analytics/summary?dataset=live&date_from=2026-12-31&date_to=2026-12-01", headers={"X-Phase5B-Test-Actor": "district_admin"}).status_code == 422
    assert client.get("/api/analytics/summary?dataset=live&min_group_size=1", headers={"X-Phase5B-Test-Actor": "district_admin"}).status_code == 422

    # 6. Authorization matrix
    assert client.get("/api/analytics/summary?dataset=live").status_code == 401
    assert client.get("/api/analytics/summary?dataset=live", headers={"X-Phase5B-Test-Actor": "citizen"}).status_code == 403
    assert client.get("/api/analytics/summary?dataset=live", headers={"X-Phase5B-Test-Actor": "human_reviewer"}).status_code == 403
    assert client.get("/api/analytics/summary?dataset=live", headers={"X-Phase5B-Test-Actor": "supervisor"}).status_code == 403
    assert client.get("/api/analytics/summary?dataset=live", headers={"X-Phase5B-Test-Actor": "officer_unassigned"}).status_code == 403
    assert client.get("/api/analytics/summary?dataset=live&department_id=D002", headers={"X-Phase5B-Test-Actor": "officer_d001"}).status_code == 403
    off_d1 = client.get("/api/analytics/summary?dataset=live", headers={"X-Phase5B-Test-Actor": "officer_d001"})
    assert off_d1.status_code == 200
    assert off_d1.json()["status_summary"]["total_count"] == 9
    assert off_d1.json()["applied_filters"]["enforced_department_id"] == "D001"

    # 7. Export bundle checks + PII audit
    exp_live = client.get("/api/analytics/export-bundle?dataset=live", headers={"X-Phase5B-Test-Actor": "district_admin"})
    assert exp_live.status_code == 200, exp_live.text
    assert_no_pii(exp_live.text, "live export bundle")
    exp_hist = client.get("/api/analytics/export-bundle?dataset=synthetic_history", headers={"X-Phase5B-Test-Actor": "district_admin"})
    assert exp_hist.status_code == 200, exp_hist.text

    (EXPORT_DIR / "live_export_bundle.json").write_text(exp_live.text, encoding="utf-8")
    (EXPORT_DIR / "hist_export_bundle.json").write_text(exp_hist.text, encoding="utf-8")

    # Summary print
    out = {
        "live_summary": {
            "total": ss["total_count"],
            "pending": ss["pending_count"],
            "resolved": ss["resolved_count"],
            "other": ss["other_count"],
            "overdue_open": sla["confirmed_overdue_open_count"],
            "predicted_at_risk": sla["predicted_at_risk_open_non_overdue_count"],
            "overdue_resolved": sla["confirmed_overdue_resolved_count"],
            "within_sla_resolved": sla["resolved_within_sla_count"],
            "missing_due_open": sla["open_missing_due_at_count"],
            "missing_baseline_resolved": sla["resolved_missing_sla_baseline_count"],
            "open_without_pred": sla["open_without_prediction_count"],
            "risk_bands_non_overdue": sla["risk_band_counts_open_non_overdue"],
            "zero_case_departments": 16,
            "nov_resolutions_cross_month": win_months["2026-11"]["resolutions"],
            "dec_submissions_ist_boundary": win_months["2026-12"]["submissions"],
        },
        "historical_summary": {
            "total": hss["total_count"],
            "pending": hss["pending_count"],
            "resolved": hss["resolved_count"],
            "other": hss["other_count"],
            "resolved_past_sla": hsla["confirmed_overdue_resolved_count"],
            "resolved_within_sla": hsla["resolved_within_sla_count"],
            "missing_sla_baseline": hsla["resolved_missing_sla_baseline_count"],
            "vazirabad_suppressed": hlocs["Nanded|Vazirabad"]["suppressed"],
            "wazirabad_count": hlocs["Nanded|Wazirabad"]["count"],
        },
        "auth_matrix": "ALL PASS (401 missing, 403 citizen/reviewer/supervisor/unassigned/cross-dept, 200 scoped/admin)",
        "pii_audit": "PASS (0 sentinel leaks in summary or export bundle)",
    }
    print(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
