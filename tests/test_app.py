from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from backend.ai import classify_message
from backend.main import create_app
from backend.repository import InboxRepository


class InboxWorkflowTest(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp_dir.name) / "ai_ops_inbox.sqlite3"
        self.repository = InboxRepository(self.db_path)
        self.repository.initialize()
        self.app = create_app(self.db_path)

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
        response = self.dispatch(
            "POST",
            "/api/inbox",
            {
                "sender_name": "Morgan Lee",
                "sender_email": "morgan@example.com",
                "company": "ExampleCo",
                "source": "email",
                "subject": "Customer outage after production deploy",
                "body": "Support is blocked because the dashboard is returning 500 errors after the deployment.",
            },
        )
        self.assertEqual(response["status_code"], 201)
        item = response["body"]["item"]
        self.assertEqual(item["status"], "awaiting_review")
        self.assertEqual(item["category"], "incident")
        self.assertGreaterEqual(item["confidence"], 0.8)
        self.assertEqual(len(item["audit_trail"]), 3)

    def test_approve_review_executes_integration_stub_and_audit(self) -> None:
        created = self.dispatch(
            "POST",
            "/api/inbox",
            {
                "sender_name": "Jordan Reed",
                "sender_email": "jordan@glacierpartners.io",
                "company": "Glacier Partners",
                "source": "email",
                "subject": "Prospect asking for pricing recap and next steps",
                "body": "Please send enterprise pricing, confirm the owner, and continue the evaluation next week.",
            },
        )["body"]["item"]

        reviewed = self.dispatch(
            "POST",
            f"/api/inbox/{created['id']}/review",
            {
                "decision": "approve",
                "reviewer_name": "Casey Rivera",
                "review_notes": "Approved for revenue ops follow-up.",
            },
        )["body"]["item"]

        self.assertEqual(reviewed["status"], "approved")
        self.assertEqual(reviewed["selected_integration"], "hubspot")
        self.assertEqual(reviewed["integration_status"], "completed")
        self.assertTrue(reviewed["integration_reference"].startswith("HS-"))
        self.assertEqual(len(reviewed["integration_runs"]), 1)
        self.assertTrue(any(event["event_type"] == "integration_dispatched" for event in reviewed["audit_trail"]))

    def test_reject_review_records_human_decision_without_stub(self) -> None:
        created = self.dispatch(
            "POST",
            "/api/inbox",
            {
                "sender_name": "Devon Ward",
                "sender_email": "devon.ward@company.internal",
                "company": "OpenClaw",
                "source": "email",
                "subject": "Payroll correction needed after bank change",
                "body": "My direct deposit did not land after a Workday update and I need a manual check.",
            },
        )["body"]["item"]

        reviewed = self.dispatch(
            "POST",
            f"/api/inbox/{created['id']}/review",
            {
                "decision": "reject",
                "reviewer_name": "Alex Morgan",
                "review_notes": "Handled in a separate payroll queue.",
            },
        )["body"]["item"]

        self.assertEqual(reviewed["status"], "rejected")
        self.assertEqual(reviewed["integration_runs"], [])
        self.assertTrue(any(event["event_type"] == "review_completed" for event in reviewed["audit_trail"]))

    def test_dashboard_endpoint_returns_metrics_and_integration_catalog(self) -> None:
        payload = self.dispatch("GET", "/api/dashboard")["body"]
        self.assertIn("items", payload)
        self.assertIn("metrics", payload)
        self.assertIn("integrations", payload)
        self.assertIn("review_queue", payload)
        self.assertIn("workflow_story", payload)
        system_labels = {system["label"] for system in payload["integrations"]["systems"]}
        self.assertEqual(system_labels, {"Jira", "HubSpot", "Google Calendar"})

    def test_review_queue_endpoint_returns_sla_risk_summary(self) -> None:
        payload = self.dispatch("GET", "/api/review-queue")["body"]
        self.assertEqual(payload["pending_count"], 4)
        self.assertGreaterEqual(payload["average_confidence_percent"], 0)
        self.assertIsInstance(payload["next_items"], list)

    def test_audit_and_integration_routes_expose_related_history(self) -> None:
        approved = next(item for item in self.repository.list_items() if item["status"] == "approved")

        audit = self.dispatch("GET", f"/api/inbox/{approved['id']}/audit")["body"]
        integrations = self.dispatch("GET", f"/api/inbox/{approved['id']}/integrations")["body"]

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

    def dispatch(self, method: str, path: str, payload: dict[str, object] | None = None) -> dict[str, object]:
        body = json.dumps(payload).encode("utf-8") if payload is not None else b""
        response = self.app.dispatch(method, path, {"Content-Type": "application/json"}, body)
        text = response.body.decode("utf-8")
        parsed = json.loads(text) if text else None
        return {"status_code": response.status_code, "body": parsed}


if __name__ == "__main__":
    unittest.main()
