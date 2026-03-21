from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, Text, create_engine, func, or_, select
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, selectinload, sessionmaker

from .ai import classify_message
from .integrations import available_integrations, dispatch_integration


ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
DB_PATH = DATA_DIR / "ai_ops_inbox.sqlite3"
STATUS_ORDER = {"awaiting_review": 0, "approved": 1, "rejected": 2}
PRIORITY_ORDER = {"critical": 0, "high": 1, "medium": 2, "low": 3}
REVIEW_SLA_HOURS = {"critical": 1.0, "high": 4.0, "medium": 12.0, "low": 24.0}


class Base(DeclarativeBase):
    pass


class InboxItemModel(Base):
    __tablename__ = "inbox_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    external_id: Mapped[str] = mapped_column(String(32), unique=True, nullable=False)
    source: Mapped[str] = mapped_column(String(32), nullable=False)
    sender_name: Mapped[str] = mapped_column(String(255), nullable=False)
    sender_email: Mapped[str] = mapped_column(String(255), nullable=False)
    company: Mapped[str] = mapped_column(String(255), nullable=False)
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    priority: Mapped[str] = mapped_column(String(32), nullable=False)
    category: Mapped[str] = mapped_column(String(64), nullable=False)
    category_label: Mapped[str] = mapped_column(String(128), nullable=False)
    ai_summary: Mapped[str] = mapped_column(Text, nullable=False)
    ai_rationale: Mapped[str] = mapped_column(Text, nullable=False)
    ai_recommended_action: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)
    confidence_label: Mapped[str] = mapped_column(String(64), nullable=False)
    suggested_integration: Mapped[str] = mapped_column(String(64), nullable=False)
    selected_integration: Mapped[str] = mapped_column(String(64), nullable=False)
    integration_status: Mapped[str] = mapped_column(String(32), nullable=False)
    integration_reference: Mapped[str | None] = mapped_column(String(64))
    reviewed_by: Mapped[str | None] = mapped_column(String(255))
    review_notes: Mapped[str | None] = mapped_column(Text)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    audit_events: Mapped[list["AuditEventModel"]] = relationship(
        back_populates="item",
        cascade="all, delete-orphan",
    )
    integration_runs: Mapped[list["IntegrationRunModel"]] = relationship(
        back_populates="item",
        cascade="all, delete-orphan",
    )


class AuditEventModel(Base):
    __tablename__ = "audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("inbox_items.id", ondelete="CASCADE"), nullable=False)
    actor_type: Mapped[str] = mapped_column(String(32), nullable=False)
    actor_name: Mapped[str] = mapped_column(String(255), nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    item: Mapped[InboxItemModel] = relationship(back_populates="audit_events")


class IntegrationRunModel(Base):
    __tablename__ = "integration_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    item_id: Mapped[int] = mapped_column(ForeignKey("inbox_items.id", ondelete="CASCADE"), nullable=False)
    system: Mapped[str] = mapped_column(String(64), nullable=False)
    external_id: Mapped[str] = mapped_column(String(64), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    payload_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)

    item: Mapped[InboxItemModel] = relationship(back_populates="integration_runs")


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
        self.engine = create_engine(
            f"sqlite:///{self.db_path}",
            connect_args={"check_same_thread": False},
            future=True,
        )
        self.session_factory = sessionmaker(
            bind=self.engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
            future=True,
        )

    def initialize(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        Base.metadata.create_all(self.engine)
        self.seed_if_empty()

    def seed_if_empty(self) -> None:
        with self.session_factory() as session:
            count = session.scalar(select(func.count()).select_from(InboxItemModel)) or 0
            if count > 0:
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
        with self.session_factory() as session:
            query = select(InboxItemModel)
            if status and status != "all":
                query = query.where(InboxItemModel.status == status)
            if search:
                needle = f"%{normalize_text(search).lower()}%"
                query = query.where(
                    or_(
                        func.lower(InboxItemModel.subject).like(needle),
                        func.lower(InboxItemModel.sender_name).like(needle),
                        func.lower(InboxItemModel.sender_email).like(needle),
                        func.lower(InboxItemModel.ai_summary).like(needle),
                    )
                )
            rows = list(session.scalars(query))

        items = [serialize_item(row) for row in rows]
        items.sort(
            key=lambda item: (
                STATUS_ORDER.get(item["status"], 99),
                PRIORITY_ORDER.get(item["priority"], 99),
                -parse_iso(item["received_at"]).timestamp(),
            )
        )
        return items

    def get_item(self, item_id: int) -> dict[str, Any] | None:
        with self.session_factory() as session:
            query = (
                select(InboxItemModel)
                .where(InboxItemModel.id == item_id)
                .options(
                    selectinload(InboxItemModel.audit_events),
                    selectinload(InboxItemModel.integration_runs),
                )
            )
            item = session.scalars(query).first()
            if item is None:
                return None

            serialized = serialize_item(item)
            serialized["audit_trail"] = [
                serialize_audit_event(event)
                for event in sorted(item.audit_events, key=lambda event: (event.created_at, event.id))
            ]
            serialized["integration_runs"] = [
                serialize_integration_run(run)
                for run in sorted(item.integration_runs, key=lambda run: (run.created_at, run.id), reverse=True)
            ]
            serialized["workflow_steps"] = build_workflow_steps(serialized)
            return serialized

    def list_audit_events(self, item_id: int) -> list[dict[str, Any]]:
        with self.session_factory() as session:
            query = select(AuditEventModel).where(AuditEventModel.item_id == item_id)
            rows = list(session.scalars(query))
        rows.sort(key=lambda row: (row.created_at, row.id))
        return [serialize_audit_event(row) for row in rows]

    def list_integration_runs(self, item_id: int) -> list[dict[str, Any]]:
        with self.session_factory() as session:
            query = select(IntegrationRunModel).where(IntegrationRunModel.item_id == item_id)
            rows = list(session.scalars(query))
        rows.sort(key=lambda row: (row.created_at, row.id), reverse=True)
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
        created_at = parse_iso(received_at) if received_at else utc_now()

        with self.session_factory() as session:
            item = InboxItemModel(
                external_id="PENDING",
                source=source,
                sender_name=sender_name,
                sender_email=sender_email,
                company=company,
                subject=subject,
                body=body,
                status="awaiting_review",
                priority=str(classification["priority"]),
                category=str(classification["category"]),
                category_label=str(classification["category_label"]),
                ai_summary=str(classification["ai_summary"]),
                ai_rationale=str(classification["ai_rationale"]),
                ai_recommended_action=str(classification["ai_recommended_action"]),
                confidence=float(classification["confidence"]),
                confidence_label=str(classification["confidence_label"]),
                suggested_integration=str(classification["suggested_integration"]),
                selected_integration=str(classification["suggested_integration"]),
                integration_status="pending" if classification["suggested_integration"] != "manual_queue" else "manual",
                integration_reference=None,
                reviewed_by=None,
                review_notes=None,
                received_at=created_at,
                reviewed_at=None,
                created_at=created_at,
                updated_at=created_at,
            )
            session.add(item)
            session.flush()

            item.external_id = format_external_id(item.id)
            self._record_audit(
                session,
                item.id,
                actor_type="system",
                actor_name="inbox-ingest",
                event_type="message_received",
                description="Inbound request captured in the AI ops inbox.",
                metadata={"source": source, "external_id": item.external_id},
                created_at=created_at,
            )
            self._record_audit(
                session,
                item.id,
                actor_type="ai",
                actor_name="ops-triager-v1",
                event_type="ai_classified",
                description=f"AI classified the request as {classification['category_label']} at {int(float(classification['confidence']) * 100)}% confidence.",
                metadata={
                    "category": classification["category"],
                    "confidence": classification["confidence"],
                    "suggested_integration": classification["suggested_integration"],
                },
                created_at=offset_datetime(created_at, minutes=1),
            )
            self._record_audit(
                session,
                item.id,
                actor_type="system",
                actor_name="review-queue",
                event_type="review_requested",
                description="Item queued for human review and approval.",
                metadata={"status": "awaiting_review"},
                created_at=offset_datetime(created_at, minutes=2),
            )
            session.commit()
            item_id = item.id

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
        timestamp = parse_iso(reviewed_at) if reviewed_at else utc_now()
        valid_integrations = stub_keys() | {"manual_queue"}

        with self.session_factory() as session:
            query = select(InboxItemModel).where(InboxItemModel.id == item_id)
            item = session.scalars(query).first()
            if item is None:
                raise LookupError("Inbox item not found")
            if item.status != "awaiting_review" and not allow_repeat:
                raise ValueError("Item has already been reviewed")

            selected_integration = decision.integration_target or item.selected_integration
            if selected_integration not in valid_integrations:
                raise ValueError(f"Unsupported integration target: {selected_integration}")

            next_status = "approved" if decision.decision == "approve" else "rejected"
            item.status = next_status
            item.selected_integration = selected_integration
            item.reviewed_by = decision.reviewer_name
            item.review_notes = decision.review_notes
            item.reviewed_at = timestamp
            item.updated_at = timestamp
            if decision.decision == "approve" and selected_integration in stub_keys():
                item.integration_status = "completed"
            elif decision.decision == "reject":
                item.integration_status = "skipped"

            self._record_audit(
                session,
                item.id,
                actor_type="human",
                actor_name=decision.reviewer_name,
                event_type="review_completed",
                description="Reviewer approved the request." if decision.decision == "approve" else "Reviewer rejected the request.",
                metadata={
                    "decision": decision.decision,
                    "notes": decision.review_notes,
                    "selected_integration": selected_integration,
                },
                created_at=timestamp,
            )

            if decision.decision == "approve" and selected_integration in stub_keys():
                approved_item = {
                    **serialize_item(item),
                    "status": next_status,
                    "selected_integration": selected_integration,
                    "reviewed_by": decision.reviewer_name,
                    "review_notes": decision.review_notes,
                    "reviewed_at": to_iso(timestamp),
                    "updated_at": to_iso(timestamp),
                }
                run_payload = dispatch_integration(approved_item, selected_integration, to_iso(timestamp))
                item.integration_status = str(run_payload["status"])
                item.integration_reference = str(run_payload["external_id"])
                session.add(
                    IntegrationRunModel(
                        item_id=item.id,
                        system=str(run_payload["system"]),
                        external_id=str(run_payload["external_id"]),
                        status=str(run_payload["status"]),
                        payload_json=run_payload,
                        created_at=timestamp,
                    )
                )
                self._record_audit(
                    session,
                    item.id,
                    actor_type="integration",
                    actor_name=selected_integration,
                    event_type="integration_dispatched",
                    description=f"{selected_integration.replace('_', ' ').title()} stub executed and returned {run_payload['external_id']}.",
                    metadata=run_payload,
                    created_at=offset_datetime(timestamp, minutes=1),
                )
            elif decision.decision == "approve":
                self._record_audit(
                    session,
                    item.id,
                    actor_type="system",
                    actor_name="manual-followup",
                    event_type="manual_followup",
                    description="Approval recorded without an external automation stub.",
                    metadata={"selected_integration": selected_integration},
                    created_at=offset_datetime(timestamp, minutes=1),
                )

            session.commit()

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
        items = self.list_items()
        with self.session_factory() as session:
            integration_runs = list(session.scalars(select(IntegrationRunModel)))

        total_items = len(items)
        status_counts = {
            "awaiting_review": sum(1 for item in items if item["status"] == "awaiting_review"),
            "approved": sum(1 for item in items if item["status"] == "approved"),
            "rejected": sum(1 for item in items if item["status"] == "rejected"),
        }
        reviewed_items = [item for item in items if item["reviewed_at"]]
        average_confidence = (
            sum(float(item["confidence"]) for item in items) / total_items if total_items else 0.0
        )
        average_review_hours = (
            round(
                sum(float(item["review_turnaround_hours"] or 0.0) for item in reviewed_items) / len(reviewed_items),
                1,
            )
            if reviewed_items
            else 0.0
        )

        category_counts_map: dict[str, int] = {}
        for item in items:
            category_counts_map[item["category_label"]] = category_counts_map.get(item["category_label"], 0) + 1
        category_counts = [
            {"label": label, "count": count}
            for label, count in sorted(category_counts_map.items(), key=lambda pair: (-pair[1], pair[0]))
        ]

        confidence_bands = [
            {"label": "High confidence", "count": sum(1 for item in items if item["confidence"] >= 0.9)},
            {
                "label": "Moderate confidence",
                "count": sum(1 for item in items if 0.78 <= item["confidence"] < 0.9),
            },
            {"label": "Needs review", "count": sum(1 for item in items if item["confidence"] < 0.78)},
        ]

        integration_activity_map: dict[str, dict[str, Any]] = {}
        for run in integration_runs:
            existing = integration_activity_map.get(run.system)
            if existing is None:
                integration_activity_map[run.system] = {
                    "system": run.system,
                    "count": 1,
                    "last_run_at": to_iso(run.created_at),
                }
            else:
                existing["count"] += 1
                if run.created_at > parse_iso(existing["last_run_at"]):
                    existing["last_run_at"] = to_iso(run.created_at)
        integration_activity = sorted(
            integration_activity_map.values(),
            key=lambda row: (-int(row["count"]), str(row["system"])),
        )

        recent_reviews = [
            {
                "external_id": item["external_id"],
                "subject": item["subject"],
                "status": item["status"],
                "reviewed_by": item["reviewed_by"],
                "reviewed_at": item["reviewed_at"],
                "selected_integration": item["selected_integration"],
            }
            for item in sorted(
                reviewed_items,
                key=lambda row: parse_iso(str(row["reviewed_at"])),
                reverse=True,
            )[:6]
        ]

        automation_total = len(integration_runs)
        total_reviewed = status_counts["approved"] + status_counts["rejected"]
        approval_rate = round((status_counts["approved"] / total_reviewed) * 100) if total_reviewed else 0
        automation_rate = (
            round((automation_total / status_counts["approved"]) * 100) if status_counts["approved"] else 0
        )
        review_queue = self.review_queue()

        return {
            "kpis": [
                {"label": "Inbox volume", "value": total_items, "tone": "neutral"},
                {"label": "Awaiting review", "value": status_counts["awaiting_review"], "tone": "warning"},
                {"label": "Approved", "value": status_counts["approved"], "tone": "success"},
                {"label": "Rejected", "value": status_counts["rejected"], "tone": "danger"},
                {"label": "Automations run", "value": automation_total, "tone": "accent"},
                {"label": "Average confidence", "value": f"{round(average_confidence * 100)}%", "tone": "neutral"},
            ],
            "status_counts": status_counts,
            "category_counts": category_counts,
            "confidence_bands": confidence_bands,
            "average_review_hours": average_review_hours,
            "integration_activity": integration_activity,
            "recent_reviews": recent_reviews,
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
        with self.session_factory() as session:
            query = select(IntegrationRunModel).options(selectinload(IntegrationRunModel.item))
            runs = list(session.scalars(query))

        counts: dict[str, dict[str, Any]] = {}
        for run in runs:
            summary = counts.setdefault(run.system, {"count": 0, "last_run_at": None})
            summary["count"] += 1
            if summary["last_run_at"] is None or run.created_at > parse_iso(summary["last_run_at"]):
                summary["last_run_at"] = to_iso(run.created_at)

        systems = []
        for integration in catalog:
            summary = counts.get(integration["key"], {"count": 0, "last_run_at": None})
            systems.append({**integration, **summary})

        recent_runs = []
        for run in sorted(runs, key=lambda row: (row.created_at, row.id), reverse=True)[:6]:
            item_external_id = run.item.external_id if run.item else None
            subject = run.item.subject if run.item else None
            recent_runs.append(
                {
                    "system": run.system,
                    "external_id": run.external_id,
                    "status": run.status,
                    "subject": subject,
                    "item_external_id": item_external_id,
                    "created_at": to_iso(run.created_at),
                }
            )

        return {"systems": systems, "recent_runs": recent_runs}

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
        average_confidence_percent = (
            round(sum(item["confidence_percent"] for item in pending) / len(pending), 1) if pending else 0.0
        )
        return {
            "pending_count": len(pending),
            "critical_count": critical_count,
            "at_risk_count": at_risk_count,
            "oldest_wait_hours": oldest_wait_hours,
            "average_confidence_percent": average_confidence_percent,
            "next_items": pending[:3],
        }

    def workflow_story(self) -> dict[str, Any]:
        with self.session_factory() as session:
            query = (
                select(InboxItemModel)
                .where(
                    InboxItemModel.status == "approved",
                    InboxItemModel.integration_reference.is_not(None),
                )
                .order_by(InboxItemModel.reviewed_at.desc(), InboxItemModel.id.desc())
                .limit(1)
            )
            item = session.scalars(query).first()

        if item is None:
            return {
                "title": "No completed workflow yet",
                "item_external_id": None,
                "subject": None,
                "status": "pending",
                "integration_reference": None,
                "steps": [],
            }

        story = self.get_item(item.id)
        if story is None:
            raise RuntimeError("Failed to load workflow story item")

        return {
            "title": f"{story['external_id']} completed end-to-end",
            "item_external_id": story["external_id"],
            "subject": story["subject"],
            "status": story["status"],
            "integration_reference": story["integration_reference"],
            "selected_integration": story["selected_integration"],
            "reviewed_by": story["reviewed_by"],
            "steps": story["workflow_steps"],
        }

    def _record_audit(
        self,
        session: Session,
        item_id: int,
        actor_type: str,
        actor_name: str,
        event_type: str,
        description: str,
        metadata: dict[str, Any],
        created_at: datetime,
    ) -> None:
        session.add(
            AuditEventModel(
                item_id=item_id,
                actor_type=actor_type,
                actor_name=actor_name,
                event_type=event_type,
                description=description,
                metadata_json=metadata,
                created_at=created_at,
            )
        )


def serialize_item(row: InboxItemModel) -> dict[str, Any]:
    received_at = to_iso(row.received_at)
    reviewed_at = to_iso(row.reviewed_at) if row.reviewed_at else None
    status = row.status
    priority = row.priority
    age_hours = round(elapsed_hours(row.received_at, row.reviewed_at if status != "awaiting_review" else None), 1)
    review_turnaround_hours = round(elapsed_hours(row.received_at, row.reviewed_at), 1) if row.reviewed_at else None
    sla_target_hours = REVIEW_SLA_HOURS.get(priority, 24.0)
    sla_status = classify_sla(status, priority, row.received_at, row.reviewed_at)
    sla_remaining_hours = None if row.reviewed_at else round(max(sla_target_hours - age_hours, 0.0), 1)

    return {
        "id": row.id,
        "external_id": row.external_id,
        "source": row.source,
        "sender_name": row.sender_name,
        "sender_email": row.sender_email,
        "company": row.company,
        "subject": row.subject,
        "body": row.body,
        "status": status,
        "priority": priority,
        "category": row.category,
        "category_label": row.category_label,
        "ai_summary": row.ai_summary,
        "ai_rationale": row.ai_rationale,
        "ai_recommended_action": row.ai_recommended_action,
        "confidence": round(float(row.confidence), 2),
        "confidence_percent": round(float(row.confidence) * 100),
        "confidence_label": row.confidence_label,
        "suggested_integration": row.suggested_integration,
        "selected_integration": row.selected_integration,
        "integration_status": row.integration_status,
        "integration_reference": row.integration_reference,
        "reviewed_by": row.reviewed_by,
        "review_notes": row.review_notes,
        "received_at": received_at,
        "reviewed_at": reviewed_at,
        "created_at": to_iso(row.created_at),
        "updated_at": to_iso(row.updated_at),
        "age_hours": age_hours,
        "review_turnaround_hours": review_turnaround_hours,
        "sla_target_hours": sla_target_hours,
        "sla_remaining_hours": sla_remaining_hours,
        "sla_status": sla_status,
        "status_label": status.replace("_", " ").title(),
        "priority_label": priority.title(),
        "workflow_stage": workflow_stage_for(status, row.integration_reference, reviewed_at),
    }


def serialize_audit_event(row: AuditEventModel) -> dict[str, Any]:
    return {
        "id": row.id,
        "actor_type": row.actor_type,
        "actor_name": row.actor_name,
        "event_type": row.event_type,
        "description": row.description,
        "metadata": row.metadata_json,
        "created_at": to_iso(row.created_at),
    }


def serialize_integration_run(row: IntegrationRunModel) -> dict[str, Any]:
    return {
        "id": row.id,
        "system": row.system,
        "external_id": row.external_id,
        "status": row.status,
        "payload": row.payload_json,
        "created_at": to_iso(row.created_at),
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


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def to_iso(value: datetime) -> str:
    return value.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc).replace(microsecond=0)


def iso_hours_ago(hours_ago: int) -> str:
    return to_iso(datetime.now(timezone.utc) - timedelta(hours=hours_ago))


def offset_datetime(timestamp: datetime, minutes: int = 0, hours: int = 0) -> datetime:
    return (timestamp + timedelta(hours=hours, minutes=minutes)).replace(microsecond=0)


def offset_iso(timestamp: str, minutes: int = 0, hours: int = 0) -> str:
    return to_iso(offset_datetime(parse_iso(timestamp), minutes=minutes, hours=hours))


def elapsed_hours(started_at: datetime, ended_at: datetime | None = None) -> float:
    end = ended_at or utc_now()
    # Normalize both to UTC-aware to avoid naive/aware mismatch
    if started_at.tzinfo is None:
        started_at = started_at.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    return max((end - started_at).total_seconds() / 3600, 0.0)


def classify_sla(status: str, priority: str, received_at: datetime, reviewed_at: datetime | None) -> str:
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
