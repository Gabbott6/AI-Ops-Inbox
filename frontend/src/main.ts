import { Fragment, createElement, useEffect, useState } from "react";
import type { Child } from "react";
import { createRoot } from "react-dom/client";

import { api } from "./api";

type Tone = "neutral" | "success" | "warning" | "danger" | "accent";

interface AuditEvent {
  id: number;
  actor_type: string;
  actor_name: string;
  event_type: string;
  description: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

interface IntegrationRun {
  id: number;
  system: string;
  external_id: string;
  status: string;
  payload: Record<string, unknown>;
  created_at: string;
}

interface InboxItem {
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
  audit_trail?: AuditEvent[];
  integration_runs?: IntegrationRun[];
}

interface KPI {
  label: string;
  value: string | number;
  tone: Tone;
}

interface CountRow {
  label: string;
  count: number;
}

interface IntegrationSummary {
  system: string;
  count: number;
  last_run_at: string | null;
}

interface ReviewSummary {
  external_id: string;
  subject: string;
  status: string;
  reviewed_by: string;
  reviewed_at: string;
  selected_integration: string;
}

interface Metrics {
  kpis: KPI[];
  status_counts: Record<string, number>;
  category_counts: CountRow[];
  confidence_bands: CountRow[];
  average_review_hours: number;
  integration_activity: IntegrationSummary[];
  recent_reviews: ReviewSummary[];
}

interface IntegrationSystem {
  key: string;
  label: string;
  headline: string;
  description: string;
  count: number;
  last_run_at: string | null;
}

interface IntegrationCatalog {
  systems: IntegrationSystem[];
  recent_runs: Array<{
    system: string;
    external_id: string;
    status: string;
    subject: string;
    item_external_id: string;
    created_at: string;
  }>;
}

interface WorkflowOverview {
  title: string;
  steps: string[];
}

interface DashboardPayload {
  items: InboxItem[];
  metrics: Metrics;
  integrations: IntegrationCatalog;
  workflow: WorkflowOverview;
}

interface AppState {
  activeTab: "inbox" | "metrics";
  loading: boolean;
  detailLoading: boolean;
  creating: boolean;
  reviewing: boolean;
  items: InboxItem[];
  selectedId: number | null;
  selectedItem: InboxItem | null;
  metrics: Metrics | null;
  integrations: IntegrationCatalog | null;
  workflow: WorkflowOverview | null;
  statusFilter: string;
  appliedSearch: string;
  banner: { message: string; tone: Tone } | null;
}

const h = createElement;

const STATUS_LABELS: Record<string, string> = {
  awaiting_review: "Awaiting Review",
  approved: "Approved",
  rejected: "Rejected",
};

const PRIORITY_LABELS: Record<string, string> = {
  critical: "Critical",
  high: "High",
  medium: "Medium",
  low: "Low",
};

const INTEGRATION_LABELS: Record<string, string> = {
  jira: "Jira",
  hubspot: "HubSpot",
  google_calendar: "Google Calendar",
  manual_queue: "Human Queue",
};

const SOURCE_LABELS: Record<string, string> = {
  email: "Email",
  web_form: "Web Form",
};

const INITIAL_STATE: AppState = {
  activeTab: "inbox",
  loading: true,
  detailLoading: false,
  creating: false,
  reviewing: false,
  items: [],
  selectedId: null,
  selectedItem: null,
  metrics: null,
  integrations: null,
  workflow: null,
  statusFilter: "all",
  appliedSearch: "",
  banner: null,
};

const SAMPLE_INTAKE = {
  sender_name: "Taylor Nguyen",
  sender_email: "taylor.nguyen@lighthousebank.com",
  company: "Lighthouse Bank",
  source: "email",
  subject: "Prospect needs pricing recap and a rescheduled pilot review",
  body: "Please send a pricing recap, confirm the security review owner, and move next Tuesday's pilot review to Thursday afternoon.",
};

let bannerTimeoutId = 0;

function App(): Child {
  const [state, setState] = useState<AppState>(INITIAL_STATE);

  const showBanner = (message: string, tone: Tone = "neutral"): void => {
    window.clearTimeout(bannerTimeoutId);
    setState((previous) => ({ ...previous, banner: { message, tone } }));
    bannerTimeoutId = window.setTimeout(() => {
      setState((previous) => ({ ...previous, banner: null }));
    }, 3600);
  };

  const loadItem = async (itemId: number): Promise<void> => {
    setState((previous) => ({ ...previous, detailLoading: true, selectedId: itemId }));
    try {
      const payload = await api.item(itemId);
      setState((previous) => ({
        ...previous,
        selectedId: payload.item.id,
        selectedItem: payload.item,
        detailLoading: false,
      }));
    } catch (error) {
      setState((previous) => ({ ...previous, detailLoading: false, selectedItem: null }));
      showBanner((error as Error).message, "danger");
    }
  };

  const loadDashboard = async (
    statusFilter: string = state.statusFilter,
    search: string = state.appliedSearch,
    preferredId: number | null = state.selectedId
  ): Promise<void> => {
    setState((previous) => ({
      ...previous,
      loading: true,
      statusFilter,
      appliedSearch: search,
    }));

    try {
      const payload = (await api.dashboard(statusFilter, search)) as DashboardPayload;
      const nextSelectedId = resolveSelectedId(payload.items, preferredId);
      setState((previous) => ({
        ...previous,
        loading: false,
        items: payload.items,
        metrics: payload.metrics,
        integrations: payload.integrations,
        workflow: payload.workflow,
        selectedId: nextSelectedId,
        selectedItem: nextSelectedId === previous.selectedItem?.id ? previous.selectedItem : null,
      }));

      if (nextSelectedId) {
        await loadItem(nextSelectedId);
      } else {
        setState((previous) => ({ ...previous, selectedItem: null, detailLoading: false }));
      }
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false }));
      showBanner((error as Error).message, "danger");
    }
  };

  const createInboxItem = async (
    payload: Record<string, unknown>,
    successMessage: string,
    form?: HTMLFormElement | null
  ): Promise<void> => {
    setState((previous) => ({ ...previous, creating: true }));
    try {
      const response = await api.createItem(payload);
      if (form) {
        form.reset();
      }
      showBanner(successMessage, "success");
      await loadDashboard(state.statusFilter, state.appliedSearch, response.item.id);
      setState((previous) => ({ ...previous, activeTab: "inbox" }));
    } catch (error) {
      showBanner((error as Error).message, "danger");
    } finally {
      setState((previous) => ({ ...previous, creating: false }));
    }
  };

  const reviewSelectedItem = async (decision: "approve" | "reject", form: HTMLFormElement): Promise<void> => {
    if (!state.selectedId) {
      return;
    }

    const formData = new FormData(form);
    const payload = {
      decision,
      reviewer_name: String(formData.get("reviewer_name") || ""),
      review_notes: String(formData.get("review_notes") || ""),
      integration_target: String(formData.get("integration_target") || ""),
    };

    setState((previous) => ({ ...previous, reviewing: true }));
    try {
      const response = await api.reviewItem(state.selectedId, payload);
      setState((previous) => ({ ...previous, selectedItem: response.item }));
      showBanner(
        decision === "approve" ? "Review approved and workflow advanced." : "Item rejected and logged in the audit trail.",
        decision === "approve" ? "accent" : "warning"
      );
      await loadDashboard(state.statusFilter, state.appliedSearch, response.item.id);
    } catch (error) {
      showBanner((error as Error).message, "danger");
    } finally {
      setState((previous) => ({ ...previous, reviewing: false }));
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, []);

  const handleTabChange = (tab: "inbox" | "metrics"): void => {
    setState((previous) => ({ ...previous, activeTab: tab }));
  };

  const handleCreateSubmit = (event: Event): void => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement | null;
    if (!form) {
      return;
    }
    const formData = new FormData(form);
    const payload = {
      sender_name: String(formData.get("sender_name") || ""),
      sender_email: String(formData.get("sender_email") || ""),
      company: String(formData.get("company") || ""),
      source: "email",
      subject: String(formData.get("subject") || ""),
      body: String(formData.get("body") || ""),
    };
    void createInboxItem(payload, "Inbound request created and queued for review.", form);
  };

  const handleSampleCreate = (): void => {
    void createInboxItem(SAMPLE_INTAKE, "Sample workflow created. Review it from the inbox to complete the handoff.");
  };

  const handleSearchSubmit = (event: Event): void => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement | null;
    if (!form) {
      return;
    }
    const value = String(new FormData(form).get("search") || "").trim();
    void loadDashboard(state.statusFilter, value, state.selectedId);
  };

  const handleClearSearch = (): void => {
    void loadDashboard(state.statusFilter, "", state.selectedId);
  };

  const handleFilterChange = (statusFilter: string): void => {
    void loadDashboard(statusFilter, state.appliedSearch, state.selectedId);
  };

  const handleSelectItem = (itemId: number): void => {
    void loadItem(itemId);
  };

  const handleReviewClick = (decision: "approve" | "reject", event: Event): void => {
    const button = event.currentTarget as HTMLElement | null;
    const form = button?.closest("form") as HTMLFormElement | null;
    if (!form) {
      return;
    }
    void reviewSelectedItem(decision, form);
  };

  return h(
    "main",
    { className: "app-shell" },
    renderTopbar(state, handleTabChange, showBanner, loadDashboard),
    renderHero(state, handleCreateSubmit, handleSampleCreate),
    state.activeTab === "inbox"
      ? renderInboxView(state, {
          onSelectItem: handleSelectItem,
          onFilterChange: handleFilterChange,
          onSearchSubmit: handleSearchSubmit,
          onClearSearch: handleClearSearch,
          onReviewClick: handleReviewClick,
          onRefresh: () => void loadDashboard(state.statusFilter, state.appliedSearch, state.selectedId),
        })
      : renderMetricsView(state),
    renderFooter(state)
  );
}

function renderTopbar(
  state: AppState,
  onTabChange: (tab: "inbox" | "metrics") => void,
  showBanner: (message: string, tone?: Tone) => void,
  loadDashboard: (statusFilter?: string, search?: string, preferredId?: number | null) => Promise<void>
): Child {
  const totalItems = state.metrics?.kpis[0]?.value || state.items.length;
  return h(
    "header",
    { className: "topbar" },
    h(
      "div",
      { className: "brand-lockup" },
      h("span", { className: "eyebrow" }, "AI Workflow Ops"),
      h("h1", null, "AI Ops Inbox"),
      h("p", { className: "topbar-copy" }, "Fast triage, human approval, and integration-ready handoff in one queue.")
    ),
    h(
      "div",
      { className: "topbar-actions" },
      h("span", { className: "meta-chip" }, `${totalItems} active items`),
      h(
        "nav",
        { className: "tab-row" },
        h(
          "button",
          {
            type: "button",
            className: classNames("tab-button", state.activeTab === "inbox" ? "is-active" : ""),
            onClick: () => onTabChange("inbox"),
          },
          "Inbox"
        ),
        h(
          "button",
          {
            type: "button",
            className: classNames("tab-button", state.activeTab === "metrics" ? "is-active" : ""),
            onClick: () => onTabChange("metrics"),
          },
          "Metrics"
        )
      ),
      h(
        "button",
        {
          type: "button",
          className: "secondary-button",
          onClick: () => {
            void loadDashboard(state.statusFilter, state.appliedSearch, state.selectedId);
            showBanner("Dashboard refreshed.", "neutral");
          },
        },
        "Refresh"
      )
    )
  );
}

function renderHero(state: AppState, onCreateSubmit: (event: Event) => void, onSampleCreate: () => void): Child {
  return h(
    "section",
    { className: "hero-grid" },
    h(
      "section",
      { className: "hero-card hero-copy" },
      h("span", { className: "section-kicker" }, "Review workflow"),
      h("h2", null, "Inbox decisions with AI classification and human approval."),
      h(
        "p",
        { className: "hero-text" },
        "Every inbound message gets a category, confidence score, recommended action, and suggested system handoff before a human reviewer approves the next step."
      ),
      h(
        "div",
        { className: "meta-row" },
        h("span", { className: "meta-chip" }, "FastAPI-style backend"),
        h("span", { className: "meta-chip" }, "React-style TypeScript UI"),
        h("span", { className: "meta-chip" }, "SQLite demo with Postgres-shaped schema")
      ),
      renderBanner(state.banner),
      state.workflow
        ? h(
            "div",
            { className: "workflow-card" },
            h("div", { className: "section-kicker" }, state.workflow.title),
            h(
              "div",
              { className: "workflow-steps" },
              state.workflow.steps.map((step, index) =>
                h(
                  "div",
                  { className: "workflow-step" },
                  h("span", { className: "step-number" }, `${index + 1}`),
                  h("p", null, step)
                )
              )
            )
          )
        : null
    ),
    h(
      "section",
      { className: "hero-card compose-card" },
      h(
        "div",
        { className: "panel-heading" },
        h("span", { className: "section-kicker" }, "Simulate intake"),
        h("h3", null, "Create a new inbox item")
      ),
      h(
        "form",
        { className: "compose-form", onSubmit: onCreateSubmit },
        renderField("Sender name", h("input", { name: "sender_name", type: "text", placeholder: "Avery Chen", required: true })),
        renderField("Sender email", h("input", { name: "sender_email", type: "email", placeholder: "avery@company.example", required: true })),
        renderField("Company", h("input", { name: "company", type: "text", placeholder: "Northwind Labs", required: true })),
        renderField("Subject", h("input", { name: "subject", type: "text", placeholder: "Production export broken after deploy", required: true, maxLength: 140 })),
        renderField(
          "Body",
          h("textarea", {
            name: "body",
            rows: "5",
            placeholder: "Describe the request, urgency, and any context that should influence routing.",
            required: true,
          })
        ),
        h(
          "div",
          { className: "button-row" },
          h("button", { type: "submit", className: "primary-button", disabled: state.creating }, state.creating ? "Creating..." : "Queue request"),
          h("button", { type: "button", className: "secondary-button", onClick: onSampleCreate, disabled: state.creating }, "Create sample workflow")
        )
      )
    )
  );
}

function renderInboxView(
  state: AppState,
  handlers: {
    onSelectItem: (itemId: number) => void;
    onFilterChange: (statusFilter: string) => void;
    onSearchSubmit: (event: Event) => void;
    onClearSearch: () => void;
    onReviewClick: (decision: "approve" | "reject", event: Event) => void;
    onRefresh: () => void;
  }
): Child {
  return h(
    "section",
    { className: "workspace" },
    h(
      "aside",
      { className: "surface-panel inbox-panel" },
      h(
        "div",
        { className: "panel-heading split-row" },
        h(
          "div",
          null,
          h("span", { className: "section-kicker" }, "Inbox"),
          h("h3", null, "AI-triaged queue")
        ),
        h("button", { type: "button", className: "secondary-button", onClick: handlers.onRefresh }, "Refresh")
      ),
      h(
        "form",
        { className: "search-row", onSubmit: handlers.onSearchSubmit },
        h("input", {
          name: "search",
          type: "search",
          placeholder: "Search sender, summary, or subject",
          value: state.appliedSearch,
        }),
        h("button", { type: "submit", className: "primary-button slim-button" }, "Apply"),
        h("button", { type: "button", className: "secondary-button slim-button", onClick: handlers.onClearSearch }, "Clear")
      ),
      renderFilterRow(state, handlers.onFilterChange),
      renderInboxList(state, handlers.onSelectItem)
    ),
    h("section", { className: "surface-panel detail-panel" }, renderDetail(state, handlers.onReviewClick))
  );
}

function renderMetricsView(state: AppState): Child {
  if (!state.metrics || !state.integrations) {
    return h("section", { className: "metrics-grid" }, h("div", { className: "empty-state" }, "Loading metrics..."));
  }

  const totalCategories = Math.max(state.metrics.kpis[0]?.value as number, 1);
  const totalConfidence = state.metrics.confidence_bands.reduce((total, item) => total + item.count, 0) || 1;
  const totalIntegrationRuns = state.integrations.systems.reduce((total, item) => total + item.count, 0) || 1;

  return h(
    "section",
    { className: "metrics-grid" },
    h(
      "div",
      { className: "kpi-grid" },
      state.metrics.kpis.map((card) =>
        h(
          "article",
          { className: classNames("kpi-card", `tone-${card.tone}`) },
          h("span", { className: "kpi-label" }, card.label),
          h("strong", { className: "kpi-value" }, String(card.value))
        )
      )
    ),
    h(
      Fragment,
      null,
      renderBarPanel("Category mix", "How the queue is currently distributed.", state.metrics.category_counts, totalCategories),
      renderBarPanel("Confidence bands", "Where the AI is decisive versus where human review matters most.", state.metrics.confidence_bands, totalConfidence),
      renderBarPanel(
        `Integration throughput · ${state.metrics.average_review_hours}h average review time`,
        "Completed stub handoffs by system.",
        state.integrations.systems.map((system) => ({ label: system.label, count: system.count })),
        totalIntegrationRuns
      ),
      h(
        "section",
        { className: "surface-panel metrics-panel" },
        h(
          "div",
          { className: "panel-heading" },
          h("span", { className: "section-kicker" }, "Recent review decisions"),
          h("h3", null, "Latest human approvals and rejections")
        ),
        h(
          "div",
          { className: "list-stack" },
          state.metrics.recent_reviews.map((review) =>
            h(
              "article",
              { className: "activity-card" },
              h(
                "div",
                { className: "activity-copy" },
                h("strong", null, `${review.external_id} · ${review.subject}`),
                h("span", null, `${review.reviewed_by} approved ${formatRelative(review.reviewed_at)}`)
              ),
              h(
                "div",
                { className: "activity-meta" },
                statusBadge(review.status),
                integrationBadge(review.selected_integration)
              )
            )
          )
        )
      ),
      h(
        "section",
        { className: "surface-panel metrics-panel" },
        h(
          "div",
          { className: "panel-heading" },
          h("span", { className: "section-kicker" }, "Integration stubs"),
          h("h3", null, "Connected workflows")
        ),
        h(
          "div",
          { className: "integration-grid" },
          state.integrations.systems.map((system) =>
            h(
              "article",
              { className: "integration-card" },
              h("div", { className: "integration-label" }, system.label),
              h("strong", null, system.headline),
              h("p", null, system.description),
              h(
                "div",
                { className: "integration-foot" },
                h("span", null, `${system.count} stub runs`),
                h("span", null, system.last_run_at ? formatRelative(system.last_run_at) : "No runs yet")
              )
            )
          )
        ),
        h(
          "div",
          { className: "list-stack recent-runs" },
          state.integrations.recent_runs.map((run) =>
            h(
              "article",
              { className: "run-card" },
              h("strong", null, `${INTEGRATION_LABELS[run.system] || run.system} · ${run.external_id}`),
              h("p", null, `${run.item_external_id} · ${run.subject}`),
              h("span", null, formatDate(run.created_at))
            )
          )
        )
      )
    )
  );
}

function renderFooter(state: AppState): Child {
  return h(
    "footer",
    { className: "footer-note" },
    h(
      "span",
      null,
      state.integrations
        ? `Stub systems available: ${state.integrations.systems.map((system) => system.label).join(", ")}.`
        : "Loading integration catalog..."
    )
  );
}

function renderBanner(banner: AppState["banner"]): Child {
  if (!banner) {
    return null;
  }
  return h("div", { className: classNames("banner", `tone-${banner.tone}`) }, banner.message);
}

function renderFilterRow(state: AppState, onFilterChange: (statusFilter: string) => void): Child {
  const totalCount =
    (state.metrics?.status_counts.awaiting_review || 0) +
    (state.metrics?.status_counts.approved || 0) +
    (state.metrics?.status_counts.rejected || 0);
  const filters = [
    { key: "all", label: "All", count: totalCount || state.items.length },
    { key: "awaiting_review", label: "Awaiting review", count: state.metrics?.status_counts.awaiting_review || 0 },
    { key: "approved", label: "Approved", count: state.metrics?.status_counts.approved || 0 },
    { key: "rejected", label: "Rejected", count: state.metrics?.status_counts.rejected || 0 },
  ];

  return h(
    "div",
    { className: "filter-row" },
    filters.map((filter) =>
      h(
        "button",
        {
          type: "button",
          className: classNames("filter-chip", state.statusFilter === filter.key ? "is-active" : ""),
          onClick: () => onFilterChange(filter.key),
        },
        h("span", null, filter.label),
        h("strong", null, String(filter.count))
      )
    )
  );
}

function renderInboxList(state: AppState, onSelectItem: (itemId: number) => void): Child {
  if (state.loading && !state.items.length) {
    return h("div", { className: "empty-state" }, "Loading inbox...");
  }

  if (!state.items.length) {
    return h(
      "div",
      { className: "empty-state" },
      h("strong", null, "No items match the current view."),
      h("p", null, "Create a new request or clear the active filters.")
    );
  }

  return h(
    "div",
    { className: "request-list" },
    state.items.map((item) =>
      h(
        "button",
        {
          type: "button",
          className: classNames("request-card", state.selectedId === item.id ? "is-selected" : ""),
          onClick: () => onSelectItem(item.id),
        },
        h(
          "div",
          { className: "request-card-top" },
          h("span", { className: "request-id" }, item.external_id),
          h(
            "div",
            { className: "badge-row" },
            statusBadge(item.status),
            priorityBadge(item.priority)
          )
        ),
        h("strong", null, item.subject),
        h("p", null, item.ai_summary),
        h(
          "div",
          { className: "request-card-bottom" },
          h("span", null, `${item.sender_name} · ${item.company}`),
          h("span", null, `${item.confidence_percent}% confidence`)
        )
      )
    )
  );
}

function renderDetail(state: AppState, onReviewClick: (decision: "approve" | "reject", event: Event) => void): Child {
  if (state.detailLoading && !state.selectedItem) {
    return h("div", { className: "empty-state detail-empty" }, "Loading request details...");
  }

  if (!state.selectedItem) {
    return h(
      "div",
      { className: "empty-state detail-empty" },
      h("strong", null, "Select an inbox item to review it."),
      h("p", null, "The classification, audit trail, and approval controls appear here.")
    );
  }

  const item = state.selectedItem;
  const confidenceStyle = `width:${item.confidence_percent}%`;

  return h(
    "div",
    { className: "detail-stack" },
    h(
      "div",
      { className: "detail-header" },
      h(
        "div",
        null,
        h("span", { className: "section-kicker" }, `${item.external_id} · ${SOURCE_LABELS[item.source] || item.source}`),
        h("h3", null, item.subject),
        h("p", { className: "detail-copy" }, item.ai_summary)
      ),
      h("div", { className: "badge-row" }, statusBadge(item.status), priorityBadge(item.priority), integrationBadge(item.selected_integration))
    ),
    h(
      "div",
      { className: "detail-meta-grid" },
      metaCell("Sender", `${item.sender_name} · ${item.sender_email}`),
      metaCell("Company", item.company),
      metaCell("Received", formatDate(item.received_at)),
      metaCell("Category", item.category_label),
      metaCell("Reviewed by", item.reviewed_by || "Pending"),
      metaCell("Integration ref", item.integration_reference || "Not dispatched")
    ),
    h(
      "div",
      { className: "analysis-grid" },
      h(
        "section",
        { className: "analysis-card" },
        h("span", { className: "section-kicker" }, "AI classification"),
        h("strong", null, item.category_label),
        h("p", null, item.ai_rationale)
      ),
      h(
        "section",
        { className: "analysis-card" },
        h("span", { className: "section-kicker" }, "Confidence score"),
        h("strong", null, `${item.confidence_percent}% · ${item.confidence_label}`),
        h("div", { className: "confidence-bar" }, h("span", { className: "confidence-fill", style: confidenceStyle })),
        h("p", null, item.ai_recommended_action)
      )
    ),
    h(
      "section",
      { className: "body-card" },
      h("span", { className: "section-kicker" }, "Inbound message"),
      h("p", null, item.body)
    ),
    item.status === "awaiting_review"
      ? renderReviewForm(item, state.reviewing, onReviewClick)
      : renderOutcomeCard(item),
    renderIntegrationRuns(item),
    renderAuditTrail(item)
  );
}

function renderReviewForm(item: InboxItem, reviewing: boolean, onReviewClick: (decision: "approve" | "reject", event: Event) => void): Child {
  return h(
    "section",
    { className: "review-card" },
    h(
      "div",
      { className: "panel-heading" },
      h("span", { className: "section-kicker" }, "Human review"),
      h("h3", null, "Approve the AI recommendation")
    ),
    h(
      "form",
      { className: "review-form" },
      renderField("Reviewer", h("input", { name: "reviewer_name", type: "text", value: "Casey Rivera", required: true })),
      renderField(
        "Integration target",
        h(
          "select",
          { name: "integration_target", value: item.selected_integration },
          h("option", { value: "jira" }, "Jira"),
          h("option", { value: "hubspot" }, "HubSpot"),
          h("option", { value: "google_calendar" }, "Google Calendar"),
          h("option", { value: "manual_queue" }, "Human Queue")
        )
      ),
      renderField(
        "Review notes",
        h("textarea", {
          name: "review_notes",
          rows: "4",
          placeholder: "Explain the approval or rejection context for the audit trail.",
        })
      ),
      h(
        "div",
        { className: "button-row" },
        h(
          "button",
          {
            type: "button",
            className: "primary-button",
            onClick: (event: Event) => onReviewClick("approve", event),
            disabled: reviewing,
          },
          reviewing ? "Submitting..." : "Approve and run stub"
        ),
        h(
          "button",
          {
            type: "button",
            className: "secondary-button tone-warning",
            onClick: (event: Event) => onReviewClick("reject", event),
            disabled: reviewing,
          },
          "Reject"
        )
      )
    )
  );
}

function renderOutcomeCard(item: InboxItem): Child {
  return h(
    "section",
    { className: "review-card outcome-card" },
    h("span", { className: "section-kicker" }, "Review outcome"),
    h(
      "div",
      { className: "outcome-grid" },
      metaCell("Decision", STATUS_LABELS[item.status]),
      metaCell("Reviewer", item.reviewed_by || "Unknown"),
      metaCell("Reviewed", item.reviewed_at ? formatDate(item.reviewed_at) : "Pending"),
      metaCell("Target", INTEGRATION_LABELS[item.selected_integration] || item.selected_integration)
    ),
    item.review_notes ? h("p", { className: "outcome-notes" }, item.review_notes) : null
  );
}

function renderIntegrationRuns(item: InboxItem): Child {
  if (!item.integration_runs?.length) {
    return h(
      "section",
      { className: "surface-subpanel" },
      h("span", { className: "section-kicker" }, "Integration activity"),
      h("p", { className: "empty-copy" }, "No external stub has been executed yet.")
    );
  }

  return h(
    "section",
    { className: "surface-subpanel" },
    h("span", { className: "section-kicker" }, "Integration activity"),
    h(
      "div",
      { className: "list-stack" },
      item.integration_runs.map((run) =>
        h(
          "article",
          { className: "run-card" },
          h("strong", null, `${INTEGRATION_LABELS[run.system] || run.system} · ${run.external_id}`),
          h("p", null, `Stub completed ${formatRelative(run.created_at)}.`),
          h("span", null, stringifyPayload(run.payload))
        )
      )
    )
  );
}

function renderAuditTrail(item: InboxItem): Child {
  return h(
    "section",
    { className: "surface-subpanel" },
    h("span", { className: "section-kicker" }, "Audit trail"),
    h(
      "div",
      { className: "timeline" },
      (item.audit_trail || []).map((entry) =>
        h(
          "article",
          { className: "timeline-item" },
          h("span", { className: classNames("timeline-dot", `actor-${entry.actor_type}`) }),
          h(
            "div",
            { className: "timeline-copy" },
            h("strong", null, entry.description),
            h("p", null, `${entry.actor_name} · ${formatDate(entry.created_at)}`),
            h("span", null, stringifyPayload(entry.metadata))
          )
        )
      )
    )
  );
}

function renderBarPanel(title: string, description: string, rows: CountRow[], total: number): Child {
  return h(
    "section",
    { className: "surface-panel metrics-panel" },
    h(
      "div",
      { className: "panel-heading" },
      h("span", { className: "section-kicker" }, title),
      h("p", { className: "panel-copy" }, description)
    ),
    h(
      "div",
      { className: "bar-stack" },
      rows.map((row) => {
        const width = total ? Math.max(Math.round((row.count / total) * 100), row.count ? 8 : 0) : 0;
        return h(
          "div",
          { className: "bar-row" },
          h(
            "div",
            { className: "bar-label" },
            h("span", null, row.label),
            h("strong", null, String(row.count))
          ),
          h("div", { className: "bar-track" }, h("span", { className: "bar-fill", style: `width:${width}%` }))
        );
      })
    )
  );
}

function renderField(label: string, control: Child): Child {
  return h("label", { className: "field-stack" }, h("span", null, label), control);
}

function metaCell(label: string, value: string): Child {
  return h("div", { className: "meta-cell" }, h("span", null, label), h("strong", null, value));
}

function statusBadge(status: string): Child {
  return h("span", { className: classNames("badge", `status-${status}`) }, STATUS_LABELS[status] || status);
}

function priorityBadge(priority: string): Child {
  return h("span", { className: classNames("badge", `priority-${priority}`) }, PRIORITY_LABELS[priority] || priority);
}

function integrationBadge(target: string): Child {
  return h("span", { className: classNames("badge", "integration-badge") }, INTEGRATION_LABELS[target] || target);
}

function resolveSelectedId(items: InboxItem[], preferredId: number | null): number | null {
  if (preferredId && items.some((item) => item.id === preferredId)) {
    return preferredId;
  }
  return items.length ? items[0].id : null;
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatRelative(value: string): string {
  const then = new Date(value).getTime();
  const now = Date.now();
  const diffMinutes = Math.round((then - now) / 60000);
  const absMinutes = Math.abs(diffMinutes);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

  if (absMinutes < 60) {
    return formatter.format(diffMinutes, "minute");
  }
  const diffHours = Math.round(diffMinutes / 60);
  if (Math.abs(diffHours) < 24) {
    return formatter.format(diffHours, "hour");
  }
  const diffDays = Math.round(diffHours / 24);
  return formatter.format(diffDays, "day");
}

function stringifyPayload(payload: Record<string, unknown>): string {
  return Object.entries(payload)
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${String(value)}`)
    .join(" · ");
}

function classNames(...values: Array<string | null | undefined | false>): string {
  return values.filter(Boolean).join(" ");
}

const rootElement = document.querySelector("#app");
if (!rootElement) {
  throw new Error("App root not found");
}

createRoot(rootElement).render(h(App, null));
