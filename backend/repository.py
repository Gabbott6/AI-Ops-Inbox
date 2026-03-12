from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .ai import classify_message
from .integrations import available_integrations, dispatch_integration


ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DB_PATH = DATA_DIR / "ai_ops_inbox.sqlite3"
STATUS_ORDER = {"awaiting_review": 0, "approved": 1, "rejected": 2}
PRIORITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}
REVIEW_SLA_HOURS = {"critical": 1.0, "high": 4.0, "medium": 12.0, "low": 24.0}


@dataclass(frozen=True)
class ReviewDecision:
    decision: str
    reviewer_name: str
    review_notes: str
    integration_target: str


SEED_REQUESTS: tuple[dict[str, Any], ...] = (
    {
        "sender_name": "Maya Thompson",
        "sender_email": "maya.thompson@northstar.example",
        "company": "Northstar Analytics",
        "source": "email",
        "subject": "SEV2 billing export failing after overnight deploy",
        "body": "Customer success cannot download billing exports for EMEA accounts after last night's deployment. Finance is blocked from sending invoices today.",
        "hours_ago": 1,
        "decision": None,
    },
    {
        "sender_name": "Jordan Reed",
        "sender_email": "jordan@glacierpartners.io",
        "company": "Glacier Partners",
        "source": "web_form",
        "subject": "Prospect requesting pricing and security review follow-up",
        "body": "We need enterprise pricing, an updated security packet, and the next steps for a pilot before our renewal committee meets next week.",
        "hours_ago": 3,
        "decision": None,
    },
    {
        "sender_name": "Priya Shah",
        "sender_email": "priya.shah@company.internal",
        "company": "OpenClaw",
        "source": "email",
        "subject": "Reschedule QBR briefing and send fresh invite to exec staff",
        "body": "The executive team moved the QBR to Friday afternoon. Please cancel the current invite and issue a new Google Calendar hold with the updated agenda.",
        "hours_ago": 6,
        "decision": None,
    },
    {
        "sender_name": "Devon Ward",
        "sender_email": "devon.ward@company.internal",
        "company": "OpenClaw",
        "source": "email",
        "subject": "Payroll correction needed after direct deposit change",
        "body": "My direct deposit update shows as completed in Workday, but this morning's payroll did not land. Please confirm whether a manual reissue is required.",
        "hours_ago": 10,
        "decision": None,
    },
    {
        "sender_name": "Rachel Lewis",
        "sender_email": "rachel.lewis@company.internal",
        "company": "OpenClaw",
        "source": "email",
        "subject": "Zoom room device offline before customer board prep",
        "body": "The Denver board room Zoom bar is stuck offline and cannot join meetings. IT needs a ticket before the customer board packet review this afternoon.",
        "hours_ago": 24,
        "decision": {
            "decision": "approve",
            "reviewer_name": "Alex Morgan",
            "review_notes": "High-confidence IT ops issue. Route directly to Jira.",
            "review_after_minutes": 18,
        },
    },
    {
        "sender_name": "Claire Jennings",
        "sender_email": "claire@ridgeviewbio.com",
        "company": "Ridgeview Bio",
        "source": "web_form",
        "subject": "New inbound lead asking for demo recap and pricing",
        "body": "Thanks for the product demo. Please send pricing, pilot milestones, and the name of the account owner we should work with next.",
        "hours_ago": 30,
        "decision": {
            "decision": "approve",
            "reviewer_name": "Casey Rivera",
            "review_notes": "Approved for revenue ops follow-up through HubSpot.",
            "review_after_minutes": 42,
        },
    },
    {
        "sender_name": "Adrian Cole",
        "sender_email": "adrian.cole@company.internal",
        "company": "OpenClaw",
        "source": "email",
        "subject": "Move customer kickoff by one hour and reissue invite",
        "body": "Customer kickoff needs to move from 10am to 11am Mountain tomorrow. Please update the invite and keep the same attendee list.",
        "hours_ago": 36,
        "decision": {
            "decision": "approve",
            "reviewer_name": "Casey Rivera",
            "review_notes": "Scheduling request is clear and can go straight to the calendar stub.",
            "review_after_minutes": 25,
        },
    },
    {
        "sender_name": "Mina Patel",
        "sender_email": "mina.patel@company.internal",
        "company": "OpenClaw",
        "source": "email",
        "subject": "Duplicate phishing forward already tracked in security queue",
        "body": "Forwarding the suspicious message from finance in case it was missed, but I think another analyst already opened the incident.",
        "hours_ago": 42,
        "decision": {
            "decision": "reject",
            "reviewer_name": "Alex Morgan",
            "review_notes": "Rejected as duplicate of the existing security investigation.",
            "review_after_minutes": 12,
        },
    },
)


class InboxRepository:
    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = Path(db_path)

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.db_path)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return connection

    def initialize(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS inbox_items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    external_id TEXT NOT NULL UNIQUE,
                    source TEXT NOT NULL,
                    sender_name TEXT NOT NULL,
                    sender_email TEXT NOT NULL,
                    company TEXT NOT NULL,
                    subject TEXT NOT NULL,
                    body TEXT NOT NULL,
                    status TEXT NOT NULL,
                    priority TEXT NOT NULL,
                    category TEXT NOT NULL,
                    category_label TEXT NOT NULL,
                    ai_summary TEXT NOT NULL,
                    ai_rationale TEXT NOT NULL,
                    ai_recommended_action TEXT NOT NULL,
                    confidence REAL NOT NULL,
                    confidence_label TEXT NOT NULL,
                    suggested_integration TEXT NOT NULL,
                    selected_integration TEXT NOT NULL,
                    integration_status TEXT NOT NULL,
                    integration_reference TEXT,
                    reviewed_by TEXT,
                    review_notes TEXT,
                    received_at TEXT NOT NULL,
                    reviewed_at TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS audit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL,
                    actor_type TEXT NOT NULL,
                    actor_name TEXT NOT NULL,
                    event_type TEXT NOT NULL,
                    description TEXT NOT NULL,
                    metadata_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (item_id) REFERENCES inbox_items(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS integration_runs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL,
                    system TEXT NOT NULL,
                    external_id TEXT NOT NULL,
                    status TEXT NOT NULL,
                    payload_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (item_id) REFERENCES inbox_items(id) ON DELETE CASCADE
                );
                """
            )
            connection.commit()
        self.seed_if_empty()

    def seed_if_empty(self) -> None:
        with self.connect() as connection:
            row = connection.execute("SELECT COUNT(*) AS count FROM inbox_items").fetchone()
            if row is not None and row["count"] > 0:
                return

        for seed in SEED_REQUESTS:
            received_at = iso_hours_ago(int(seed["hours_ago"]))
            created = self.create_item(
                {
                    "sender_name": seed["sender_name"],
                    "sender_email": seed["sender_email"],
                    "company": seed["company"],
                    "source": seed["source"],
                    "subject": seed["subject"],
                    "body": seed["body"],
                },
                received_at=received_at,
            )
            decision = seed.get("decision")
            if not decision:
                continue
            reviewed_at = offset_iso(received_at, minutes=int(decision["review_after_minutes"]))
            self.review_item(
                created["id"],
                {
                    "decision": decision["decision"],
                    "reviewer_name": decision["reviewer_name"],
                    "review_notes": decision["review_notes"],
                },
                reviewed_at=reviewed_at,
                allow_repeat=True,
            )

    def list_items(self, status: str | None = None, search: str | None = None) -> list[dict[str, Any]]:
        conditions: list[str] = []
        params: list[Any] = []
        if status and status != "all":
            conditions.append("status = ?")
            params.append(status)
        if search:
            conditions.append("(subject LIKE ? OR sender_name LIKE ? OR sender_email LIKE ? OR ai_summary LIKE ?)")
            needle = f"%{search}%"
            params.extend([needle, needle, needle, needle])

        where_clause = f"WHERE {' AND '.join(conditions)}" if conditions else ""
        order_clause = """
            ORDER BY
                CASE status
                    WHEN 'awaiting_review' THEN 0
                    WHEN 'approved' THEN 1
                    ELSE 2
                END,
                CASE priority
                    WHEN 'critical' THEN 0
                    WHEN 'high' THEN 1
                    WHEN 'medium' THEN 2
                    ELSE 3
                END,
                datetime(received_at) DESC
        """
        with self.connect() as connection:
            rows = connection.execute(f"SELECT * FROM inbox_items {where_clause} {order_clause}", params).fetchall()
        return [serialize_item(row) for row in rows]

    def get_item(self, item_id: int) -> dict[str, Any] | None:
        with self.connect() as connection:
            row = connection.execute("SELECT * FROM inbox_items WHERE id = ?", (item_id,)).fetchone()
            if row is None:
                return None
            audit_rows = connection.execute(
                "SELECT * FROM audit_events WHERE item_id = ? ORDER BY datetime(created_at) ASC, id ASC",
                (item_id,),
            ).fetchall()
            integration_rows = connection.execute(
                "SELECT * FROM integration_runs WHERE item_id = ? ORDER BY datetime(created_at) DESC, id DESC",
                (item_id,),
            ).fetchall()
        item = serialize_item(row)
        item["audit_trail"] = [serialize_audit_event(event) for event in audit_rows]
        item["integration_runs"] = [serialize_integration_run(run) for run in integration_rows]
        item["workflow_steps"] = build_workflow_steps(item)
        return item

    def list_audit_events(self, item_id: int) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT * FROM audit_events WHERE item_id = ? ORDER BY datetime(created_at) ASC, id ASC",
                (item_id,),
            ).fetchall()
        return [serialize_audit_event(row) for row in rows]

    def list_integration_runs(self, item_id: int) -> list[dict[str, Any]]:
        with self.connect() as connection:
            rows = connection.execute(
                "SELECT * FROM integration_runs WHERE item_id = ? ORDER BY datetime(created_at) DESC, id DESC",
                (item_id,),
            ).fetchall()
        return [serialize_integration_run(row) for row in rows]

    def create_item(self, payload: dict[str, Any], received_at: str | None = None) -> dict[str, Any]:
        sender_name = normalize_text(payload.get("sender_name"))
        sender_email = normalize_text(payload.get("sender_email"))
        company = normalize_text(payload.get("company"))
        source = normalize_text(payload.get("source")) or "email"
        subject = normalize_text(payload.get("subject"))
        body = normalize_paragraph(payload.get("body"))
        if not all((sender_name, sender_email, company, subject, body)):
            raise ValueError("sender_name, sender_email, company, subject, and body are required")

        classification = classify_message(subject, body, sender_email, company)
        created_at = received_at or utc_now()

        with self.connect() as connection:
            cursor = connection.execute(
                """
                INSERT INTO inbox_items (
                    external_id,
                    source,
                    sender_name,
                    sender_email,
                    company,
                    subject,
                    body,
                    status,
                    priority,
                    category,
                    category_label,
                    ai_summary,
                    ai_rationale,
                    ai_recommended_action,
                    confidence,
                    confidence_label,
                    suggested_integration,
                    selected_integration,
                    integration_status,
                    integration_reference,
                    reviewed_by,
                    review_notes,
                    received_at,
                    reviewed_at,
                    created_at,
                    updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "PENDING",
                    source,
                    sender_name,
                    sender_email,
                    company,
                    subject,
                    body,
                    "awaiting_review",
                    classification["priority"],
                    classification["category"],
                    classification["category_label"],
                    classification["ai_summary"],
                    classification["ai_rationale"],
                    classification["ai_recommended_action"],
                    classification["confidence"],
                    classification["confidence_label"],
                    classification["suggested_integration"],
                    classification["suggested_integration"],
                    "pending" if classification["suggested_integration"] != "manual_queue" else "manual",
                    None,
                    None,
                    None,
                    created_at,
                    None,
                    created_at,
                    created_at,
                ),
            )
            item_id = int(cursor.lastrowid)
            external_id = format_external_id(item_id)
            connection.execute("UPDATE inbox_items SET external_id = ? WHERE id = ?", (external_id, item_id))
            self._record_audit(
                connection,
                item_id,
                actor_type="system",
                actor_name="inbox-ingest",
                event_type="message_received",
                description="Inbound request captured in the AI ops inbox.",
                metadata={"source": source, "external_id": external_id},
                created_at=created_at,
            )
            self._record_audit(
                connection,
                item_id,
                actor_type="ai",
                actor_name="ops-triager-v1",
                event_type="ai_classified",
                description=f"AI classified the request as {classification['category_label']} at {int(float(classification['confidence']) * 100)}% confidence.",
                metadata={
                    "category": classification["category"],
                    "confidence": classification["confidence"],
                    "suggested_integration": classification["suggested_integration"],
                },
                created_at=offset_iso(created_at, minutes=1),
            )
            self._record_audit(
                connection,
                item_id,
                actor_type="system",
                actor_name="review-queue",
                event_type="review_requested",
                description="Item queued for human review and approval.",
                metadata={"status": "awaiting_review"},
                created_at=offset_iso(created_at, minutes=2),
            )
            connection.commit()
        created = self.get_item(item_id)
        if created is None:
            raise RuntimeError("Failed to create inbox item")
        return created

    def review_item(
        self,
        item_id: int,
        payload: dict[str, Any],
        reviewed_at: str | None = None,
        allow_repeat: bool = False,
    ) -> dict[str, Any]:
        decision = parse_review(payload)
        timestamp = reviewed_at or utc_now()

        with self.connect() as connection:
            current = connection.execute("SELECT * FROM inbox_items WHERE id = ?", (item_id,)).fetchone()
            if current is None:
                raise LookupError("Inbox item not found")
            current_item = serialize_item(current)
            if current_item["status"] != "awaiting_review" and not allow_repeat:
                raise ValueError("Item has already been reviewed")

            next_status = "approved" if decision.decision == "approve" else "rejected"
            integration_status = current_item["integration_status"]
            integration_reference = current_item["integration_reference"]
            selected_integration = decision.integration_target or current_item["selected_integration"]

            connection.execute(
                """
                UPDATE inbox_items
                SET status = ?, selected_integration = ?, reviewed_by = ?, review_notes = ?, reviewed_at = ?, updated_at = ?, integration_status = ?, integration_reference = ?
                WHERE id = ?
                """,
                (
                    next_status,
                    selected_integration,
                    decision.reviewer_name,
                    decision.review_notes,
                    timestamp,
                    timestamp,
                    "completed" if decision.decision == "approve" and selected_integration in stub_keys() else ("skipped" if decision.decision == "reject" else integration_status),
                    integration_reference,
                    item_id,
                ),
            )
            self._record_audit(
                connection,
                item_id,
                actor_type="human",
                actor_name=decision.reviewer_name,
                event_type="review_completed",
                description="Reviewer approved the request." if decision.decision == "approve" else "Reviewer rejected the request.",
                metadata={"decision": decision.decision, "notes": decision.review_notes, "selected_integration": selected_integration},
                created_at=timestamp,
            )

            if decision.decision == "approve" and selected_integration in stub_keys():
                approved_item = {
                    **current_item,
                    "status": next_status,
                    "selected_integration": selected_integration,
                    "reviewed_by": decision.reviewer_name,
                    "review_notes": decision.review_notes,
                    "reviewed_at": timestamp,
                    "updated_at": timestamp,
                }
                run_payload = dispatch_integration(approved_item, selected_integration, timestamp)
                connection.execute(
                    """
                    INSERT INTO integration_runs (item_id, system, external_id, status, payload_json, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        item_id,
                        run_payload["system"],
                        run_payload["external_id"],
                        run_payload["status"],
                        json.dumps(run_payload, separators=(",", ":"), sort_keys=True),
                        timestamp,
                    ),
                )
                connection.execute(
                    """
                    UPDATE inbox_items
                    SET integration_status = ?, integration_reference = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (run_payload["status"], run_payload["external_id"], timestamp, item_id),
                )
                self._record_audit(
                    connection,
                    item_id,
                    actor_type="integration",
                    actor_name=selected_integration,
                    event_type="integration_dispatched",
                    description=f"{selected_integration.replace('_', ' ').title()} stub executed and returned {run_payload['external_id']}.",
                    metadata=run_payload,
                    created_at=offset_iso(timestamp, minutes=1),
                )
            elif decision.decision == "approve":
                self._record_audit(
                    connection,
                    item_id,
                    actor_type="system",
                    actor_name="manual-followup",
                    event_type="manual_followup",
                    description="Approval recorded without an external automation stub.",
                    metadata={"selected_integration": selected_integration},
                    created_at=offset_iso(timestamp, minutes=1),
                )

            connection.commit()

        reviewed = self.get_item(item_id)
        if reviewed is None:
            raise RuntimeError("Failed to load reviewed item")
        return reviewed

    def dashboard(self, status: str | None = None, search: str | None = None) -> dict[str, Any]:
        return {
            "items": self.list_items(status=status, search=search),
            "metrics": self.metrics(),
            "integrations": self.integration_catalog(),
            "workflow": self.workflow_overview(),
            "review_queue": self.review_queue(),
            "workflow_story": self.workflow_story(),
        }

    def metrics(self) -> dict[str, Any]:
        with self.connect() as connection:
            totals = connection.execute(
                """
                SELECT
                    COUNT(*) AS total,
                    SUM(CASE WHEN status = 'awaiting_review' THEN 1 ELSE 0 END) AS awaiting_review,
                    SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
                    SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
                    AVG(confidence) AS average_confidence,
                    AVG(CASE WHEN reviewed_at IS NOT NULL THEN (julianday(reviewed_at) - julianday(received_at)) * 24 END) AS average_review_hours
                FROM inbox_items
                """
            ).fetchone()
            category_rows = connection.execute(
                "SELECT category_label, COUNT(*) AS count FROM inbox_items GROUP BY category_label ORDER BY count DESC, category_label ASC"
            ).fetchall()
            confidence_rows = connection.execute(
                """
                SELECT
                    SUM(CASE WHEN confidence >= 0.9 THEN 1 ELSE 0 END) AS high,
                    SUM(CASE WHEN confidence >= 0.78 AND confidence < 0.9 THEN 1 ELSE 0 END) AS moderate,
                    SUM(CASE WHEN confidence < 0.78 THEN 1 ELSE 0 END) AS review_needed
                FROM inbox_items
                """
            ).fetchone()
            integration_rows = connection.execute(
                """
                SELECT system, COUNT(*) AS count, MAX(created_at) AS last_run_at
                FROM integration_runs
                GROUP BY system
                ORDER BY count DESC, system ASC
                """
            ).fetchall()
            recent_rows = connection.execute(
                """
                SELECT external_id, subject, status, reviewed_by, reviewed_at, selected_integration
                FROM inbox_items
                WHERE reviewed_at IS NOT NULL
                ORDER BY datetime(reviewed_at) DESC
                LIMIT 6
                """
            ).fetchall()

        total_items = int(totals["total"] or 0)
        average_confidence = float(totals["average_confidence"] or 0.0)
        automation_total = sum(int(row["count"]) for row in integration_rows)
        total_reviewed = int(totals["approved"] or 0) + int(totals["rejected"] or 0)
        approval_rate = round((int(totals["approved"] or 0) / total_reviewed) * 100) if total_reviewed else 0
        automation_rate = round((automation_total / int(totals["approved"] or 0)) * 100) if int(totals["approved"] or 0) else 0
        review_queue = self.review_queue()
        return {
            "kpis": [
                {"label": "Inbox volume", "value": total_items, "tone": "neutral"},
                {"label": "Awaiting review", "value": int(totals["awaiting_review"] or 0), "tone": "warning"},
                {"label": "Approved", "value": int(totals["approved"] or 0), "tone": "success"},
                {"label": "Rejected", "value": int(totals["rejected"] or 0), "tone": "danger"},
                {"label": "Automations run", "value": automation_total, "tone": "accent"},
                {"label": "Average confidence", "value": f"{round(average_confidence * 100)}%", "tone": "neutral"},
            ],
            "status_counts": {
                "awaiting_review": int(totals["awaiting_review"] or 0),
                "approved": int(totals["approved"] or 0),
                "rejected": int(totals["rejected"] or 0),
            },
            "category_counts": [
                {"label": row["category_label"], "count": int(row["count"])}
                for row in category_rows
            ],
            "confidence_bands": [
                {"label": "High confidence", "count": int(confidence_rows["high"] or 0)},
                {"label": "Moderate confidence", "count": int(confidence_rows["moderate"] or 0)},
                {"label": "Needs review", "count": int(confidence_rows["review_needed"] or 0)},
            ],
            "average_review_hours": round(float(totals["average_review_hours"] or 0.0), 1),
            "integration_activity": [
                {
                    "system": row["system"],
                    "count": int(row["count"]),
                    "last_run_at": row["last_run_at"],
                }
                for row in integration_rows
            ],
            "recent_reviews": [
                {
                    "external_id": row["external_id"],
                    "subject": row["subject"],
                    "status": row["status"],
                    "reviewed_by": row["reviewed_by"],
                    "reviewed_at": row["reviewed_at"],
                    "selected_integration": row["selected_integration"],
                }
                for row in recent_rows
            ],
            "approval_rate": approval_rate,
            "automation_rate": automation_rate,
            "review_queue": {
                "at_risk_count": review_queue["at_risk_count"],
                "oldest_wait_hours": review_queue["oldest_wait_hours"],
                "average_confidence_percent": review_queue["average_confidence_percent"],
            },
        }

    def integration_catalog(self) -> dict[str, Any]:
        catalog = available_integrations()
        with self.connect() as connection:
            counts = {
                row["system"]: {
                    "count": int(row["count"]),
                    "last_run_at": row["last_run_at"],
                }
                for row in connection.execute(
                    "SELECT system, COUNT(*) AS count, MAX(created_at) AS last_run_at FROM integration_runs GROUP BY system"
                ).fetchall()
            }
            recent_runs = connection.execute(
                """
                SELECT
                    integration_runs.system,
                    integration_runs.external_id AS integration_external_id,
                    integration_runs.status,
                    integration_runs.created_at,
                    inbox_items.external_id AS item_external_id,
                    inbox_items.subject
                FROM integration_runs
                JOIN inbox_items ON inbox_items.id = integration_runs.item_id
                ORDER BY datetime(integration_runs.created_at) DESC, integration_runs.id DESC
                LIMIT 6
                """
            ).fetchall()

        systems = []
        for integration in catalog:
            summary = counts.get(integration["key"], {"count": 0, "last_run_at": None})
            systems.append({**integration, **summary})

        return {
            "systems": systems,
            "recent_runs": [
                {
                    "system": row["system"],
                    "external_id": row["integration_external_id"],
                    "status": row["status"],
                    "subject": row["subject"],
                    "item_external_id": row["item_external_id"],
                    "created_at": row["created_at"],
                }
                for row in recent_runs
            ],
        }

    def workflow_overview(self) -> dict[str, Any]:
        spotlight = self.workflow_story()
        return {
            "title": "One workflow from intake to approval",
            "steps": [
                "Create or pick an inbound request in the inbox.",
                "Inspect the AI classification, rationale, and confidence score.",
                "Approve in the review panel to trigger the recommended integration stub.",
                "Verify the audit trail and automation reference in the same record.",
            ],
            "spotlight": spotlight,
        }

    def review_queue(self) -> dict[str, Any]:
        pending = self.list_items(status="awaiting_review")
        oldest_wait_hours = round(max((item["age_hours"] for item in pending), default=0.0), 1)
        critical_count = sum(1 for item in pending if item["priority"] == "critical")
        at_risk_count = sum(1 for item in pending if item["sla_status"] in {"at_risk", "breached"})
        average_confidence_percent = round(
            sum(item["confidence_percent"] for item in pending) / len(pending),
            1,
        ) if pending else 0.0
        return {
            "pending_count": len(pending),
            "critical_count": critical_count,
            "at_risk_count": at_risk_count,
            "oldest_wait_hours": oldest_wait_hours,
            "average_confidence_percent": average_confidence_percent,
            "next_items": pending[:3],
        }

    def workflow_story(self) -> dict[str, Any]:
        with self.connect() as connection:
            row = connection.execute(
                """
                SELECT id
                FROM inbox_items
                WHERE status = 'approved' AND integration_reference IS NOT NULL
                ORDER BY datetime(reviewed_at) DESC, id DESC
                LIMIT 1
                """
            ).fetchone()

        if row is None:
            return {
                "title": "No completed workflow yet",
                "item_external_id": None,
                "subject": None,
                "status": "pending",
                "integration_reference": None,
                "steps": [],
            }

        item = self.get_item(int(row["id"]))
        if item is None:
            raise RuntimeError("Failed to load workflow story item")

        return {
            "title": f"{item['external_id']} completed end-to-end",
            "item_external_id": item["external_id"],
            "subject": item["subject"],
            "status": item["status"],
            "integration_reference": item["integration_reference"],
            "selected_integration": item["selected_integration"],
            "reviewed_by": item["reviewed_by"],
            "steps": item["workflow_steps"],
        }

    def _record_audit(
        self,
        connection: sqlite3.Connection,
        item_id: int,
        actor_type: str,
        actor_name: str,
        event_type: str,
        description: str,
        metadata: dict[str, Any],
        created_at: str,
    ) -> None:
        connection.execute(
            """
            INSERT INTO audit_events (item_id, actor_type, actor_name, event_type, description, metadata_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                item_id,
                actor_type,
                actor_name,
                event_type,
                description,
                json.dumps(metadata, separators=(",", ":"), sort_keys=True),
                created_at,
            ),
        )


def serialize_item(row: sqlite3.Row) -> dict[str, Any]:
    received_at = row["received_at"]
    reviewed_at = row["reviewed_at"]
    status = row["status"]
    priority = row["priority"]
    age_hours = round(elapsed_hours(received_at, reviewed_at if status != "awaiting_review" else None), 1)
    review_turnaround_hours = round(elapsed_hours(received_at, reviewed_at), 1) if reviewed_at else None
    sla_target_hours = REVIEW_SLA_HOURS.get(priority, 24.0)
    sla_status = classify_sla(status, priority, received_at, reviewed_at)
    sla_remaining_hours = None if reviewed_at else round(max(sla_target_hours - age_hours, 0.0), 1)

    return {
        "id": row["id"],
        "external_id": row["external_id"],
        "source": row["source"],
        "sender_name": row["sender_name"],
        "sender_email": row["sender_email"],
        "company": row["company"],
        "subject": row["subject"],
        "body": row["body"],
        "status": status,
        "priority": priority,
        "category": row["category"],
        "category_label": row["category_label"],
        "ai_summary": row["ai_summary"],
        "ai_rationale": row["ai_rationale"],
        "ai_recommended_action": row["ai_recommended_action"],
        "confidence": round(float(row["confidence"]), 2),
        "confidence_percent": round(float(row["confidence"]) * 100),
        "confidence_label": row["confidence_label"],
        "suggested_integration": row["suggested_integration"],
        "selected_integration": row["selected_integration"],
        "integration_status": row["integration_status"],
        "integration_reference": row["integration_reference"],
        "reviewed_by": row["reviewed_by"],
        "review_notes": row["review_notes"],
        "received_at": received_at,
        "reviewed_at": reviewed_at,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "age_hours": age_hours,
        "review_turnaround_hours": review_turnaround_hours,
        "sla_target_hours": sla_target_hours,
        "sla_remaining_hours": sla_remaining_hours,
        "sla_status": sla_status,
        "status_label": status.replace("_", " ").title(),
        "priority_label": priority.title(),
        "workflow_stage": workflow_stage_for(status, row["integration_reference"], reviewed_at),
    }


def serialize_audit_event(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "actor_type": row["actor_type"],
        "actor_name": row["actor_name"],
        "event_type": row["event_type"],
        "description": row["description"],
        "metadata": json.loads(row["metadata_json"]),
        "created_at": row["created_at"],
    }


def serialize_integration_run(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "system": row["system"],
        "external_id": row["external_id"],
        "status": row["status"],
        "payload": json.loads(row["payload_json"]),
        "created_at": row["created_at"],
    }


def parse_review(payload: dict[str, Any]) -> ReviewDecision:
    decision = normalize_text(payload.get("decision")).lower()
    reviewer_name = normalize_text(payload.get("reviewer_name"))
    review_notes = normalize_paragraph(payload.get("review_notes"))
    integration_target = normalize_text(payload.get("integration_target"))
    if decision not in {"approve", "reject"}:
        raise ValueError("decision must be approve or reject")
    if not reviewer_name:
        raise ValueError("reviewer_name is required")
    return ReviewDecision(
        decision=decision,
        reviewer_name=reviewer_name,
        review_notes=review_notes,
        integration_target=integration_target,
    )


def format_external_id(item_id: int) -> str:
    return f"INB-{1000 + item_id}"


def stub_keys() -> set[str]:
    return {"jira", "hubspot", "google_calendar"}


def normalize_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(value.strip().split())


def normalize_paragraph(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    return "\n".join(line.strip() for line in value.strip().splitlines() if line.strip())


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def iso_hours_ago(hours_ago: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=hours_ago)).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def offset_iso(timestamp: str, minutes: int = 0, hours: int = 0) -> str:
    parsed = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    adjusted = parsed + timedelta(hours=hours, minutes=minutes)
    return adjusted.replace(microsecond=0).isoformat().replace("+00:00", "Z")


def elapsed_hours(started_at: str, ended_at: str | None = None) -> float:
    start = datetime.fromisoformat(started_at.replace("Z", "+00:00"))
    end = datetime.fromisoformat((ended_at or utc_now()).replace("Z", "+00:00"))
    return max((end - start).total_seconds() / 3600, 0.0)


def classify_sla(status: str, priority: str, received_at: str, reviewed_at: str | None) -> str:
    target_hours = REVIEW_SLA_HOURS.get(priority, 24.0)
    elapsed = elapsed_hours(received_at, reviewed_at if status != "awaiting_review" else None)

    if status != "awaiting_review":
        return "met" if elapsed <= target_hours else "breached"
    if elapsed >= target_hours:
        return "breached"
    if elapsed >= (target_hours * 0.75):
        return "at_risk"
    return "on_track"


def workflow_stage_for(status: str, integration_reference: str | None, reviewed_at: str | None) -> str:
    if status == "awaiting_review":
        return "Awaiting human review"
    if status == "rejected":
        return "Closed without automation"
    if status == "approved" and integration_reference:
        return "Approved and dispatched"
    if status == "approved" and reviewed_at:
        return "Approved for manual follow-up"
    return "Queued"


def build_workflow_steps(item: dict[str, Any]) -> list[dict[str, Any]]:
    audit_events = item.get("audit_trail") or []
    return [
        {
            "title": event["description"],
            "timestamp": event["created_at"],
            "actor": event["actor_name"],
            "actor_type": event["actor_type"],
        }
        for event in audit_events
    ]
