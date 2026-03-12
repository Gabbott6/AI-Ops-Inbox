from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Iterable


@dataclass(frozen=True)
class RoutingRule:
    category: str
    label: str
    keywords: tuple[str, ...]
    integration: str
    recommended_action: str
    rationale: str
    default_priority: str


ROUTING_RULES: tuple[RoutingRule, ...] = (
    RoutingRule(
        category="incident",
        label="Incident Response",
        keywords=("outage", "error", "incident", "bug", "deployment", "sev", "500", "broken", "offline", "urgent"),
        integration="jira",
        recommended_action="Open a Jira incident with owner assignment and capture impact scope.",
        rationale="Operational incidents should land in Jira so engineering can coordinate response and status updates.",
        default_priority="high",
    ),
    RoutingRule(
        category="it_ops",
        label="IT Operations",
        keywords=("vpn", "okta", "laptop", "access", "login", "device", "provision", "zoom room", "password"),
        integration="jira",
        recommended_action="Create a Jira ops task for access or device remediation with requester context attached.",
        rationale="Access and device workflows benefit from a tracked ops ticket and clear ownership.",
        default_priority="medium",
    ),
    RoutingRule(
        category="sales",
        label="Revenue Operations",
        keywords=("lead", "pricing", "quote", "renewal", "demo", "prospect", "contract", "proposal", "rfp", "security review"),
        integration="hubspot",
        recommended_action="Create or update the HubSpot contact and route the opportunity to revenue operations.",
        rationale="Commercial follow-up belongs in HubSpot so pipeline data and ownership stay current.",
        default_priority="medium",
    ),
    RoutingRule(
        category="calendar",
        label="Scheduling",
        keywords=("calendar", "invite", "meeting", "reschedule", "availability", "book time", "slot", "qbr", "briefing"),
        integration="google_calendar",
        recommended_action="Draft the next Google Calendar action and preserve the requester context for the organizer.",
        rationale="Scheduling changes are fastest to close when the calendar action is prepared immediately.",
        default_priority="low",
    ),
    RoutingRule(
        category="people_ops",
        label="People Operations",
        keywords=("payroll", "pto", "benefits", "leave", "manager", "onboarding", "direct deposit", "workday"),
        integration="manual_queue",
        recommended_action="Route to people operations for policy review and a manual follow-up response.",
        rationale="Policy-sensitive requests require a human review path instead of direct automation.",
        default_priority="medium",
    ),
    RoutingRule(
        category="finance",
        label="Finance",
        keywords=("invoice", "billing", "payment", "expense", "purchase order", "po ", "reimbursement"),
        integration="manual_queue",
        recommended_action="Hand off to finance operations with the billing context and any disputed line items.",
        rationale="Finance issues need verification before any external system update is triggered.",
        default_priority="medium",
    ),
)

CRITICAL_HINTS = ("sev1", "sev 1", "customer impact", "production", "cannot log in", "down", "board", "executive")
HIGH_PRIORITY_HINTS = ("today", "asap", "before noon", "this afternoon", "blocked", "urgent", "tomorrow")


def classify_message(subject: str, body: str, sender_email: str, company: str) -> dict[str, object]:
    combined = " ".join(part for part in (subject, body, sender_email, company) if part).lower()
    winning_rule = ROUTING_RULES[-1]
    winning_matches: list[str] = []

    for rule in ROUTING_RULES:
        matches = [keyword for keyword in rule.keywords if signal_present(combined, keyword)]
        if len(matches) > len(winning_matches):
            winning_rule = rule
            winning_matches = matches

    if not winning_matches:
        winning_rule = ROUTING_RULES[1]
        winning_matches = ["general triage"]

    urgency_hits = [hint for hint in CRITICAL_HINTS if signal_present(combined, hint)]
    if urgency_hits:
        priority = "critical"
    elif any(signal_present(combined, hint) for hint in HIGH_PRIORITY_HINTS):
        priority = "high" if winning_rule.default_priority != "critical" else winning_rule.default_priority
    else:
        priority = winning_rule.default_priority

    confidence = min(0.58 + (len(winning_matches) * 0.1) + (0.07 if "@" in sender_email else 0.0) + (0.05 if subject else 0.0), 0.97)
    if confidence >= 0.9:
        confidence_label = "High confidence"
    elif confidence >= 0.78:
        confidence_label = "Moderate confidence"
    else:
        confidence_label = "Needs human review"

    summary = build_summary(subject, body)
    matched_terms = ", ".join(dict.fromkeys([*winning_matches, *urgency_hits]))
    ai_rationale = f"Matched {matched_terms}; {winning_rule.rationale}"

    return {
        "category": winning_rule.category,
        "category_label": winning_rule.label,
        "confidence": round(confidence, 2),
        "confidence_label": confidence_label,
        "priority": priority,
        "ai_summary": summary,
        "ai_rationale": ai_rationale,
        "ai_recommended_action": winning_rule.recommended_action,
        "suggested_integration": winning_rule.integration,
    }


def build_summary(subject: str, body: str) -> str:
    first_line = next((line.strip() for line in body.splitlines() if line.strip()), "")
    if not first_line:
        return truncate(subject.strip(), 160)
    summary = f"{subject.strip()}: {first_line}"
    return truncate(summary, 180)


def truncate(value: str, limit: int) -> str:
    if len(value) <= limit:
        return value
    return value[: limit - 1].rstrip() + "..."


def describe_terms(values: Iterable[str]) -> str:
    return ", ".join(value for value in values if value)


def signal_present(text: str, keyword: str) -> bool:
    pattern = r"\b" + re.escape(keyword.lower()) + r"\b"
    return re.search(pattern, text) is not None
