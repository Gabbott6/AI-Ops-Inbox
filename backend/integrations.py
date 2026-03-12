from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any


INTEGRATION_CATALOG: tuple[dict[str, str], ...] = (
    {
        "key": "jira",
        "label": "Jira",
        "headline": "Incident and ops task handoff",
        "description": "Creates a stub issue with summary, priority, and requester context for engineering or IT follow-up.",
    },
    {
        "key": "hubspot",
        "label": "HubSpot",
        "headline": "Revenue follow-up handoff",
        "description": "Creates a stub contact/deal touchpoint so commercial requests enter the revenue workflow.",
    },
    {
        "key": "google_calendar",
        "label": "Google Calendar",
        "headline": "Scheduling handoff",
        "description": "Creates a stub calendar action so meeting changes can be completed without re-keying details.",
    },
)


def available_integrations() -> list[dict[str, str]]:
    return [dict(item) for item in INTEGRATION_CATALOG]


def dispatch_integration(item: dict[str, Any], target: str, timestamp: str) -> dict[str, Any]:
    dispatchers = {
        "jira": _dispatch_jira,
        "hubspot": _dispatch_hubspot,
        "google_calendar": _dispatch_google_calendar,
    }
    if target not in dispatchers:
        raise ValueError(f"Unsupported integration target: {target}")
    return dispatchers[target](item, timestamp)


def _dispatch_jira(item: dict[str, Any], timestamp: str) -> dict[str, Any]:
    issue_key = f"AIOPS-{4100 + int(item['id'])}"
    payload = {
        "system": "jira",
        "status": "completed",
        "external_id": issue_key,
        "title": item["subject"],
        "project": "AIOPS",
        "issue_type": "Incident" if item["category"] == "incident" else "Task",
        "priority": item["priority"].title(),
        "reported_by": item["sender_email"],
        "url": f"https://jira.example.local/browse/{issue_key}",
        "synced_at": timestamp,
    }
    return payload


def _dispatch_hubspot(item: dict[str, Any], timestamp: str) -> dict[str, Any]:
    record_id = f"HS-{61000 + int(item['id'])}"
    payload = {
        "system": "hubspot",
        "status": "completed",
        "external_id": record_id,
        "title": item["subject"],
        "pipeline_stage": "Qualified",
        "company": item["company"],
        "contact_email": item["sender_email"],
        "url": f"https://app.hubspot.example.local/contacts/{record_id}",
        "synced_at": timestamp,
    }
    return payload


def _dispatch_google_calendar(item: dict[str, Any], timestamp: str) -> dict[str, Any]:
    base_time = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
    proposed_start = (base_time + timedelta(days=1, hours=2)).astimezone(timezone.utc)
    event_id = f"GCAL-{71000 + int(item['id'])}"
    payload = {
        "system": "google_calendar",
        "status": "completed",
        "external_id": event_id,
        "title": item["subject"],
        "proposed_start": proposed_start.replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "organizer": item["sender_email"],
        "url": f"https://calendar.google.example.local/event?eid={event_id}",
        "synced_at": timestamp,
    }
    return payload
