export type Tone = "neutral" | "success" | "warning" | "danger" | "accent";
export type AppTab = "inbox" | "review" | "metrics";

export interface AuditEvent {
  id: number;
  actor_type: string;
  actor_name: string;
  event_type: string;
  description: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface IntegrationRun {
  id: number;
  system: string;
  external_id: string;
  status: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface WorkflowStep {
  title: string;
  timestamp: string;
  actor: string;
  actor_type: string;
}

export interface InboxItem {
  id: number;
  external_id: string;
  source: string;
  sender_name: string;
  sender_email: string;
  company: string;
  subject: string;
  body: string;
  status: string;
  priority: string;
  category: string;
  category_label: string;
  ai_summary: string;
  ai_rationale: string;
  ai_recommended_action: string;
  confidence: number;
  confidence_percent: number;
  confidence_label: string;
  suggested_integration: string;
  selected_integration: string;
  integration_status: string;
  integration_reference: string | null;
  reviewed_by: string | null;
  review_notes: string | null;
  received_at: string;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  age_hours: number;
  review_turnaround_hours: number | null;
  sla_target_hours: number;
  sla_remaining_hours: number | null;
  sla_status: string;
  status_label: string;
  priority_label: string;
  workflow_stage: string;
  audit_trail?: AuditEvent[];
  integration_runs?: IntegrationRun[];
  workflow_steps?: WorkflowStep[];
}

export interface KPI {
  label: string;
  value: string | number;
  tone: Tone;
}

export interface CountRow {
  label: string;
  count: number;
}

export interface IntegrationSummary {
  system: string;
  count: number;
  last_run_at: string | null;
}

export interface ReviewSummary {
  external_id: string;
  subject: string;
  status: string;
  reviewed_by: string;
  reviewed_at: string;
  selected_integration: string;
}

export interface Metrics {
  kpis: KPI[];
  status_counts: Record<string, number>;
  category_counts: CountRow[];
  confidence_bands: CountRow[];
  average_review_hours: number;
  integration_activity: IntegrationSummary[];
  recent_reviews: ReviewSummary[];
  approval_rate: number;
  automation_rate: number;
  review_queue: {
    at_risk_count: number;
    oldest_wait_hours: number;
    average_confidence_percent: number;
  };
}

export interface IntegrationSystem {
  key: string;
  label: string;
  headline: string;
  description: string;
  count: number;
  last_run_at: string | null;
}

export interface IntegrationCatalog {
  systems: IntegrationSystem[];
  recent_runs: Array<{
    system: string;
    external_id: string;
    status: string;
    subject: string | null;
    item_external_id: string | null;
    created_at: string;
  }>;
}

export interface WorkflowStory {
  title: string;
  item_external_id: string | null;
  subject: string | null;
  status: string;
  integration_reference: string | null;
  selected_integration?: string;
  reviewed_by?: string | null;
  steps: WorkflowStep[];
}

export interface WorkflowOverview {
  title: string;
  steps: string[];
  spotlight: WorkflowStory;
}

export interface ReviewQueueSummary {
  pending_count: number;
  critical_count: number;
  at_risk_count: number;
  oldest_wait_hours: number;
  average_confidence_percent: number;
  next_items: InboxItem[];
}

export interface InboxPayload {
  items: InboxItem[];
}

export interface ItemPayload {
  item: InboxItem;
}
