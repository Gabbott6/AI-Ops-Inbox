from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

try:
    from fastapi.testclient import TestClient

    from backend.ai import classify_message
    from backend.main import create_app
    from backend.repository import InboxRepository

    IMPORT_ERROR: Exception | None = None
except Exception as error:  # pragma: no cover - depends on local environment
    TestClient = None
    classify_message = None
    create_app = None
    InboxRepository = None
    IMPORT_ERROR = error


@unittest.skipIf(IMPORT_ERROR is not None, f"Backend dependencies unavailable: {IMPORT_ERROR}")
class InboxWorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "ai_ops_inbox.sqlite3"
        self.repository = InboxRepository(self.db_path)
        self.repository.initialize()
        self.client = TestClient(create_app(self.db_path))

    def tearDown(self) -> None:
        self.temp_dir.cleanup()

    def test_seed_data_covers_review_queue_and_completed_work(self) -> None:
        items = self.repository.list_items()
        self.assertEqual(len(items), 8)
        metrics = self.repository.metrics()
        self.assertEqual(metrics["status_counts"]["awaiting_review"], 4)
        self.assertEqual(metrics["status_counts"]["approved"], 3)
        self.assertEqual(metrics["status_counts"]["rejected"], 1)

    def test_create_endpoint_runs_ai_classification_with_confidence(self) -> None:
        response = self.client.post(
            "/api/inbox",
            json={
                "sender_name": "Morgan Lee",
                "sender_email": "morgan@example.com",
                "company": "ExampleCo",
                "source": "email",
                "subject": "Customer outage after production deploy",
                "body": "Support is blocked because the dashboard is returning 500 errors after the deployment.",
            },
        )
        self.assertEqual(response.status_code, 201)
        item = response.json()["item"]
        self.assertEqual(item["status"], "awaiting_review")
        self.assertEqual(item["category"], "incident")
        self.assertGreaterEqual(item["confidence"], 0.8)
        self.assertEqual(len(item["audit_trail"]), 3)

    def test_approve_review_executes_integration_stub_and_audit(self) -> None:
        created = self.client.post(
            "/api/inbox",
            json={
                "sender_name": "Jordan Reed",
                "sender_email": "jordan@glacierpartners.io",
                "company": "Glacier Partners",
                "source": "email",
                "subject": "Prospect asking for pricing recap and next steps",
                "body": "Please send enterprise pricing, confirm the owner, and continue the evaluation next week.",
            },
        ).json()["item"]

        reviewed = self.client.post(
            f"/api/inbox/{created['id']}/review",
            json={
                "decision": "approve",
                "reviewer_name": "Casey Rivera",
                "review_notes": "Approved for revenue ops follow-up.",
            },
        ).json()["item"]

        self.assertEqual(reviewed["status"], "approved")
        self.assertEqual(reviewed["selected_integration"], "hubspot")
        self.assertEqual(reviewed["integration_status"], "completed")
        self.assertTrue(reviewed["integration_reference"].startswith("HS-"))
        self.assertEqual(len(reviewed["integration_runs"]), 1)
        self.assertTrue(any(event["event_type"] == "integration_dispatched" for event in reviewed["audit_trail"]))

    def test_reject_review_records_human_decision_without_stub(self) -> None:
        created = self.client.post(
            "/api/inbox",
            json={
                "sender_name": "Devon Ward",
                "sender_email": "devon.ward@company.internal",
                "company": "OpenClaw",
                "source": "email",
                "subject": "Payroll correction needed after bank change",
                "body": "My direct deposit did not land after a Workday update and I need a manual check.",
            },
        ).json()["item"]

        reviewed = self.client.post(
            f"/api/inbox/{created['id']}/review",
            json={
                "decision": "reject",
                "reviewer_name": "Alex Morgan",
                "review_notes": "Handled in a separate payroll queue.",
            },
        ).json()["item"]

        self.assertEqual(reviewed["status"], "rejected")
        self.assertEqual(reviewed["integration_runs"], [])
        self.assertTrue(any(event["event_type"] == "review_completed" for event in reviewed["audit_trail"]))

    def test_dashboard_endpoint_returns_metrics_and_integration_catalog(self) -> None:
        payload = self.client.get("/api/dashboard").json()
        self.assertIn("items", payload)
        self.assertIn("metrics", payload)
        self.assertIn("integrations", payload)
        self.assertIn("review_queue", payload)
        self.assertIn("workflow_story", payload)
        system_labels = {system["label"] for system in payload["integrations"]["systems"]}
        self.assertEqual(system_labels, {"Jira", "HubSpot", "Google Calendar"})

    def test_review_queue_endpoint_returns_sla_risk_summary(self) -> None:
        payload = self.client.get("/api/review-queue").json()
        self.assertEqual(payload["pending_count"], 4)
        self.assertGreaterEqual(payload["average_confidence_percent"], 0)
        self.assertIsInstance(payload["next_items"], list)

    def test_audit_and_integration_routes_expose_related_history(self) -> None:
        approved = next(item for item in self.repository.list_items() if item["status"] == "approved")

        audit = self.client.get(f"/api/inbox/{approved['id']}/audit").json()
        integrations = self.client.get(f"/api/inbox/{approved['id']}/integrations").json()

        self.assertTrue(any(event["event_type"] == "review_completed" for event in audit["events"]))
        self.assertEqual(len(integrations["runs"]), 1)
        self.assertEqual(integrations["runs"][0]["system"], approved["selected_integration"])

    def test_classifier_prioritizes_incident_signals_with_word_boundaries(self) -> None:
        classification = classify_message(
            "SEV1 dashboard outage after deploy",
            "Customers are seeing 500 errors and support is blocked.",
            "morgan@example.com",
            "ExampleCo",
        )
        self.assertEqual(classification["category"], "incident")
        self.assertEqual(classification["priority"], "critical")
        self.assertNotIn("board", classification["ai_rationale"])


if __name__ == "__main__":
    unittest.main()
