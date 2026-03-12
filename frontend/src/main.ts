import { Fragment, createElement, useEffect, useState } from "react";
import type { Child } from "react";
import { createRoot } from "react-dom/client";

import { api } from "./api";
import type {
  AppTab,
  InboxItem,
  IntegrationCatalog,
  Metrics,
  ReviewQueueSummary,
  Tone,
  WorkflowOverview,
} from "./types";
import { classNames, formatDate, formatRelative, stringifyPayload } from "./utils";

const h = createElement;

const STATUS_LABELS: Record<string, string> = {
  awaiting_review: "Awaiting review",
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
  manual_queue: "Human queue",
};

const SOURCE_LABELS: Record<string, string> = {
  email: "Email",
  web_form: "Web form",
};

const SAMPLE_INTAKE = {
  sender_name: "Taylor Nguyen",
  sender_email: "taylor.nguyen@lighthousebank.com",
  company: "Lighthouse Bank",
  source: "email",
  subject: "Prospect needs pricing recap and a rescheduled pilot review",
  body: "Please send a pricing recap, confirm the security review owner, and move next Tuesday's pilot review to Thursday afternoon.",
};

interface BannerState {
  message: string;
  tone: Tone;
}

interface AppState {
  activeTab: AppTab;
  loading: boolean;
  detailLoading: boolean;
  creating: boolean;
  reviewing: boolean;
  items: InboxItem[];
  selectedId: number | null;
  selectedItem: InboxItem | null;
  metrics: Metrics | null;
  integrations: IntegrationCatalog | null;
  reviewQueue: ReviewQueueSummary | null;
  workflow: WorkflowOverview | null;
  statusFilter: string;
  appliedSearch: string;
  banner: BannerState | null;
}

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
  reviewQueue: null,
  workflow: null,
  statusFilter: "all",
  appliedSearch: "",
  banner: null,
};

let bannerTimeoutId = 0;

function App(): Child {
  const [state, setState] = useState<AppState>(INITIAL_STATE);

  const showBanner = (message: string, tone: Tone = "neutral"): void => {
    window.clearTimeout(bannerTimeoutId);
    setState((previous) => ({ ...previous, banner: { message, tone } }));
    bannerTimeoutId = window.setTimeout(() => {
      setState((previous) => ({ ...previous, banner: null }));
    }, 3200);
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

  const refreshWorkspace = async (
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
      const [inboxPayload, metrics, integrations, reviewQueue, workflow] = await Promise.all([
        api.inbox(statusFilter, search),
        api.metrics(),
        api.integrations(),
        api.reviewQueue(),
        api.workflow(),
      ]);

      const nextSelectedId = resolveSelectedId(inboxPayload.items, preferredId);

      setState((previous) => ({
        ...previous,
        loading: false,
        items: inboxPayload.items,
        metrics,
        integrations,
        reviewQueue,
        workflow,
        selectedId: nextSelectedId,
        selectedItem: nextSelectedId === previous.selectedItem?.id ? previous.selectedItem : null,
      }));

      if (nextSelectedId) {
        await loadItem(nextSelectedId);
      } else {
        setState((previous) => ({ ...previous, detailLoading: false, selectedItem: null }));
      }
    } catch (error) {
      setState((previous) => ({ ...previous, loading: false, detailLoading: false }));
      showBanner((error as Error).message, "danger");
    }
  };

  const createInboxItem = async (
    payload: Record<string, unknown>,
    successMessage: string,
    nextTab: AppTab,
    form?: HTMLFormElement | null
  ): Promise<void> => {
    setState((previous) => ({ ...previous, creating: true }));
    try {
      const response = await api.createItem(payload);
      if (form) {
        form.reset();
      }
      await refreshWorkspace(state.statusFilter, state.appliedSearch, response.item.id);
      setState((previous) => ({ ...previous, activeTab: nextTab }));
      showBanner(successMessage, "success");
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
      setState((previous) => ({ ...previous, selectedItem: response.item, activeTab: "review" }));
      await refreshWorkspace(state.statusFilter, state.appliedSearch, response.item.id);
      showBanner(
        decision === "approve" ? "Review approved and integration stub dispatched." : "Request rejected and logged for audit.",
        decision === "approve" ? "accent" : "warning"
      );
    } catch (error) {
      showBanner((error as Error).message, "danger");
    } finally {
      setState((previous) => ({ ...previous, reviewing: false }));
    }
  };

  useEffect(() => {
    void refreshWorkspace();
  }, []);

  const handleComposeSubmit = (event: Event): void => {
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
      source: String(formData.get("source") || "email"),
      subject: String(formData.get("subject") || ""),
      body: String(formData.get("body") || ""),
    };
    void createInboxItem(payload, "Inbound request queued and opened in the review screen.", "review", form);
  };

  const handleSampleCreate = (): void => {
    void createInboxItem(SAMPLE_INTAKE, "Sample workflow created. Review it to complete the handoff.", "review");
  };

  const handleSearchSubmit = (event: Event): void => {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement | null;
    if (!form) {
      return;
    }
    const search = String(new FormData(form).get("search") || "").trim();
    void refreshWorkspace(state.statusFilter, search, state.selectedId);
  };

  const handleClearSearch = (): void => {
    void refreshWorkspace(state.statusFilter, "", state.selectedId);
  };

  const handleFilterChange = (statusFilter: string): void => {
    void refreshWorkspace(statusFilter, state.appliedSearch, state.selectedId);
  };

  const handleReviewClick = (decision: "approve" | "reject", event: Event): void => {
    const target = event.currentTarget as HTMLElement | null;
    const form = target?.closest("form") as HTMLFormElement | null;
    if (!form) {
      return;
    }
    void reviewSelectedItem(decision, form);
  };

  return h(
    "main",
    { className: "app-shell" },
    renderHeader(state, showBanner, refreshWorkspace),
    renderHero(state, handleComposeSubmit, handleSampleCreate),
    renderTabRow(state, (tab) => setState((previous) => ({ ...previous, activeTab: tab }))),
    state.activeTab === "inbox"
      ? renderInboxScreen(state, {
          onSelectItem: (itemId) => void loadItem(itemId),
          onFilterChange: handleFilterChange,
          onSearchSubmit: handleSearchSubmit,
          onClearSearch: handleClearSearch,
          onOpenReview: () => setState((previous) => ({ ...previous, activeTab: "review" })),
          onRefresh: () => void refreshWorkspace(state.statusFilter, state.appliedSearch, state.selectedId),
        })
      : state.activeTab === "review"
        ? renderReviewScreen(state, {
            onReviewClick: handleReviewClick,
            onBackToInbox: () => setState((previous) => ({ ...previous, activeTab: "inbox" })),
            onRefresh: () => void refreshWorkspace(state.statusFilter, state.appliedSearch, state.selectedId),
          })
        : renderMetricsScreen(state),
    renderFooter(state)
  );
}

function renderHeader(
  state: AppState,
  showBanner: (message: string, tone?: Tone) => void,
  refreshWorkspace: (statusFilter?: string, search?: string, preferredId?: number | null) => Promise<void>
): Child {
  return h(
    "header",
    { className: "topbar panel" },
    h(
      "div",
      { className: "brand-block" },
      h("span", { className: "eyebrow" }, "FastAPI workflow backend"),
      h("h1", null, "AI Ops Inbox"),
      h(
        "p",
        { className: "lede" },
        "Inbox triage, AI classification, confidence scoring, human approval, and integration stubs in one portable demo."
      )
    ),
    h(
      "div",
      { className: "topbar-actions" },
      h("span", { className: "stat-pill" }, `${state.reviewQueue?.pending_count || 0} awaiting review`),
      h("span", { className: "stat-pill" }, `${state.metrics?.approval_rate || 0}% approval rate`),
      h(
        "button",
        {
          type: "button",
          className: "secondary-button",
          onClick: () => {
            void refreshWorkspace(state.statusFilter, state.appliedSearch, state.selectedId);
            showBanner("Workspace refreshed.", "neutral");
          },
        },
        "Refresh"
      )
    )
  );
}

function renderHero(state: AppState, onComposeSubmit: (event: Event) => void, onSampleCreate: () => void): Child {
  return h(
    "section",
    { className: "hero-grid" },
    h(
      "section",
      { className: "panel hero-panel" },
      h("span", { className: "eyebrow" }, "Workflow brief"),
      h("h2", null, "Review the AI recommendation before the handoff leaves the queue."),
      h(
        "p",
        { className: "muted-copy" },
        "Every item lands with a category, confidence score, rationale, suggested action, and recommended integration target. Human review decides the final move."
      ),
      renderBanner(state.banner),
      h(
        "div",
        { className: "workflow-grid" },
        h(
          "section",
          { className: "subpanel workflow-card" },
          h("span", { className: "section-label" }, state.workflow?.title || "One workflow from intake to approval"),
          h(
            "div",
            { className: "workflow-steps" },
            (state.workflow?.steps || []).map((step, index) =>
              h(
                "div",
                { className: "workflow-step" },
                h("span", { className: "step-marker" }, `${index + 1}`),
                h("p", null, step)
              )
            )
          )
        ),
        renderWorkflowSpotlight(state)
      )
    ),
    h(
      "section",
      { className: "panel compose-panel" },
      h("span", { className: "eyebrow" }, "Simulate intake"),
      h("h3", null, "Queue a new request"),
      h(
        "form",
        { className: "compose-form", onSubmit: onComposeSubmit },
        renderField("Sender name", h("input", { name: "sender_name", type: "text", placeholder: "Avery Chen", required: true })),
        renderField("Sender email", h("input", { name: "sender_email", type: "email", placeholder: "avery@company.example", required: true })),
        renderField("Company", h("input", { name: "company", type: "text", placeholder: "Northwind Labs", required: true })),
        renderField(
          "Source",
          h(
            "select",
            { name: "source" },
            h("option", { value: "email" }, "Email"),
            h("option", { value: "web_form" }, "Web form")
          )
        ),
        renderField("Subject", h("input", { name: "subject", type: "text", placeholder: "Production export broken after deploy", required: true })),
        renderField(
          "Body",
          h("textarea", {
            name: "body",
            rows: "5",
            placeholder: "Describe the request, urgency, and the expected next action.",
            required: true,
          })
        ),
        h(
          "div",
          { className: "button-row" },
          h("button", { type: "submit", className: "primary-button", disabled: state.creating }, state.creating ? "Queueing..." : "Queue request"),
          h("button", { type: "button", className: "secondary-button", disabled: state.creating, onClick: onSampleCreate }, "Create sample workflow")
        )
      )
    )
  );
}

function renderWorkflowSpotlight(state: AppState): Child {
  const spotlight = state.workflow?.spotlight;
  if (!spotlight || !spotlight.item_external_id) {
    return h(
      "section",
      { className: "subpanel spotlight-card" },
      h("span", { className: "section-label" }, "Workflow spotlight"),
      h("strong", null, "No completed workflow yet"),
      h("p", { className: "muted-copy" }, "Approve a queued item to populate the completed end-to-end workflow story.")
    );
  }

  return h(
    "section",
    { className: "subpanel spotlight-card" },
    h("span", { className: "section-label" }, "Workflow spotlight"),
    h("strong", null, spotlight.title),
    h("p", { className: "muted-copy" }, spotlight.subject || "Completed request"),
    h(
      "div",
      { className: "badge-row" },
      statusBadge(spotlight.status),
      integrationBadge(spotlight.selected_integration || ""),
      h("span", { className: "meta-chip" }, spotlight.integration_reference || "No reference")
    ),
    h(
      "div",
      { className: "timeline compact-timeline" },
      spotlight.steps.slice(0, 4).map((step) =>
        h(
          "div",
          { className: "timeline-row compact" },
          h("div", { className: "timeline-marker" }),
          h(
            "div",
            null,
            h("strong", null, step.title),
            h("span", null, `${step.actor} • ${formatRelative(step.timestamp)}`)
          )
        )
      )
    )
  );
}

function renderTabRow(state: AppState, onTabChange: (tab: AppTab) => void): Child {
  const tabs: Array<{ key: AppTab; label: string }> = [
    { key: "inbox", label: "Inbox" },
    { key: "review", label: "Review" },
    { key: "metrics", label: "Metrics" },
  ];

  return h(
    "nav",
    { className: "tab-bar panel" },
    tabs.map((tab) =>
      h(
        "button",
        {
          type: "button",
          className: classNames("tab-button", state.activeTab === tab.key && "is-active"),
          onClick: () => onTabChange(tab.key),
        },
        tab.label
      )
    )
  );
}

function renderInboxScreen(
  state: AppState,
  handlers: {
    onSelectItem: (itemId: number) => void;
    onFilterChange: (statusFilter: string) => void;
    onSearchSubmit: (event: Event) => void;
    onClearSearch: () => void;
    onOpenReview: () => void;
    onRefresh: () => void;
  }
): Child {
  return h(
    "section",
    { className: "screen-stack" },
    h(
      "div",
      { className: "summary-grid" },
      summaryCard("Queue size", String(state.reviewQueue?.pending_count || 0), "Waiting for human approval"),
      summaryCard("Critical now", String(state.reviewQueue?.critical_count || 0), "High urgency requests in the lane"),
      summaryCard("At risk", String(state.reviewQueue?.at_risk_count || 0), "Approaching or past SLA"),
      summaryCard(
        "Oldest wait",
        `${state.reviewQueue?.oldest_wait_hours || 0}h`,
        `${state.reviewQueue?.average_confidence_percent || 0}% average queue confidence`
      )
    ),
    h(
      "div",
      { className: "workspace-grid" },
      h(
        "section",
        { className: "panel queue-panel" },
        h(
          "div",
          { className: "panel-header split" },
          h(
            "div",
            null,
            h("span", { className: "section-label" }, "Inbox"),
            h("h3", null, "Requests ready for triage")
          ),
          h("button", { type: "button", className: "secondary-button", onClick: handlers.onRefresh }, "Refresh")
        ),
        h(
          "form",
          { className: "search-row", onSubmit: handlers.onSearchSubmit },
          h("input", {
            name: "search",
            type: "search",
            value: state.appliedSearch,
            placeholder: "Search sender, company, or summary",
          }),
          h("button", { type: "submit", className: "primary-button slim" }, "Apply"),
          h("button", { type: "button", className: "secondary-button slim", onClick: handlers.onClearSearch }, "Clear")
        ),
        renderFilterRow(state, handlers.onFilterChange),
        renderInboxList(state, handlers.onSelectItem)
      ),
      h("section", { className: "panel snapshot-panel" }, renderInboxSnapshot(state, handlers.onOpenReview))
    )
  );
}

function renderInboxSnapshot(state: AppState, onOpenReview: () => void): Child {
  if (state.detailLoading && !state.selectedItem) {
    return emptyState("Loading request details...", "The selected request snapshot will appear here.");
  }

  if (!state.selectedItem) {
    return emptyState("Select a queue item", "Pick a request to inspect the AI routing packet before opening the review screen.");
  }

  const item = state.selectedItem;
  return h(
    "div",
    { className: "detail-stack" },
    h(
      "div",
      { className: "panel-header" },
      h("span", { className: "section-label" }, "Selected request"),
      h("h3", null, item.subject)
    ),
    h(
      "div",
      { className: "badge-row" },
      statusBadge(item.status),
      priorityBadge(item.priority),
      integrationBadge(item.selected_integration),
      slaBadge(item.sla_status)
    ),
    h("p", { className: "muted-copy" }, item.ai_summary),
    h(
      "div",
      { className: "meta-grid" },
      metaCell("Sender", `${item.sender_name} • ${item.sender_email}`),
      metaCell("Company", item.company),
      metaCell("Category", item.category_label),
      metaCell("Workflow stage", item.workflow_stage)
    ),
    h(
      "section",
      { className: "subpanel analysis-card" },
      h("span", { className: "section-label" }, "AI packet"),
      h("strong", null, `${item.confidence_percent}% confidence`),
      h("div", { className: "confidence-bar" }, h("span", { className: "confidence-fill", style: `width:${item.confidence_percent}%` })),
      h("p", null, item.ai_rationale)
    ),
    h(
      "section",
      { className: "subpanel" },
      h("span", { className: "section-label" }, "Queue timing"),
      h("strong", null, `${item.age_hours}h in queue`),
      h(
        "p",
        { className: "muted-copy" },
        item.sla_remaining_hours !== null
          ? `${item.sla_remaining_hours}h remaining before the ${item.priority_label.toLowerCase()}-priority SLA target.`
          : "This request has already been reviewed."
      )
    ),
    h(
      "div",
      { className: "button-row" },
      h("button", { type: "button", className: "primary-button", onClick: onOpenReview }, "Open review screen")
    )
  );
}

function renderReviewScreen(
  state: AppState,
  handlers: {
    onReviewClick: (decision: "approve" | "reject", event: Event) => void;
    onBackToInbox: () => void;
    onRefresh: () => void;
  }
): Child {
  if (state.detailLoading && !state.selectedItem) {
    return h("section", { className: "panel detail-panel" }, emptyState("Loading review packet...", "The selected item is still loading."));
  }

  if (!state.selectedItem) {
    return h(
      "section",
      { className: "panel detail-panel" },
      emptyState("No request selected", "Open an inbox item first, then come back here to approve or reject it.")
    );
  }

  const item = state.selectedItem;
  return h(
    "section",
    { className: "screen-stack" },
    h(
      "div",
      { className: "review-header panel" },
      h(
        "div",
        null,
        h("span", { className: "section-label" }, `${item.external_id} • ${SOURCE_LABELS[item.source] || item.source}`),
        h("h2", null, item.subject),
        h("p", { className: "muted-copy" }, item.ai_summary)
      ),
      h(
        "div",
        { className: "button-row" },
        h("button", { type: "button", className: "secondary-button", onClick: handlers.onBackToInbox }, "Back to inbox"),
        h("button", { type: "button", className: "secondary-button", onClick: handlers.onRefresh }, "Refresh")
      )
    ),
    h(
      "div",
      { className: "review-grid" },
      h(
        "section",
        { className: "panel review-main" },
        h(
          "div",
          { className: "badge-row" },
          statusBadge(item.status),
          priorityBadge(item.priority),
          integrationBadge(item.selected_integration),
          slaBadge(item.sla_status)
        ),
        h(
          "div",
          { className: "meta-grid" },
          metaCell("Requester", `${item.sender_name} • ${item.sender_email}`),
          metaCell("Company", item.company),
          metaCell("Received", formatDate(item.received_at)),
          metaCell("Workflow stage", item.workflow_stage),
          metaCell("Suggested action", INTEGRATION_LABELS[item.suggested_integration] || item.suggested_integration),
          metaCell("Integration ref", item.integration_reference || "Pending")
        ),
        h(
          "div",
          { className: "analysis-grid" },
          h(
            "section",
            { className: "subpanel analysis-card" },
            h("span", { className: "section-label" }, "Classification"),
            h("strong", null, item.category_label),
            h("p", null, item.ai_rationale)
          ),
          h(
            "section",
            { className: "subpanel analysis-card" },
            h("span", { className: "section-label" }, "Confidence"),
            h("strong", null, `${item.confidence_percent}% • ${item.confidence_label}`),
            h("div", { className: "confidence-bar" }, h("span", { className: "confidence-fill", style: `width:${item.confidence_percent}%` })),
            h("p", null, item.ai_recommended_action)
          )
        ),
        h(
          "section",
          { className: "subpanel body-card" },
          h("span", { className: "section-label" }, "Inbound message"),
          h("p", null, item.body)
        ),
        item.status === "awaiting_review"
          ? renderReviewForm(item, state.reviewing, handlers.onReviewClick)
          : renderOutcomeCard(item),
        renderIntegrationRuns(item)
      ),
      h(
        "aside",
        { className: "panel review-side" },
        h(
          "section",
          { className: "subpanel" },
          h("span", { className: "section-label" }, "Workflow timeline"),
          h(
            "div",
            { className: "timeline" },
            (item.workflow_steps || []).map((step) =>
              h(
                "div",
                { className: "timeline-row" },
                h("div", { className: "timeline-marker" }),
                h(
                  "div",
                  { className: "timeline-copy" },
                  h("strong", null, step.title),
                  h("span", null, `${step.actor} • ${formatDate(step.timestamp)}`)
                )
              )
            )
          )
        ),
        renderAuditTrail(item)
      )
    )
  );
}

function renderReviewForm(item: InboxItem, reviewing: boolean, onReviewClick: (decision: "approve" | "reject", event: Event) => void): Child {
  return h(
    "section",
    { className: "subpanel review-card" },
    h("span", { className: "section-label" }, "Human review"),
    h("h3", null, "Approve the recommendation or route it elsewhere"),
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
          h("option", { value: "manual_queue" }, "Human queue")
        )
      ),
      renderField(
        "Review notes",
        h("textarea", {
          name: "review_notes",
          rows: "4",
          placeholder: "Record the human reasoning that should appear in the audit trail.",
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
            disabled: reviewing,
            onClick: (event: Event) => onReviewClick("approve", event),
          },
          reviewing ? "Submitting..." : "Approve and run stub"
        ),
        h(
          "button",
          {
            type: "button",
            className: "secondary-button tone-warning",
            disabled: reviewing,
            onClick: (event: Event) => onReviewClick("reject", event),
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
    { className: "subpanel outcome-card" },
    h("span", { className: "section-label" }, "Review outcome"),
    h(
      "div",
      { className: "meta-grid" },
      metaCell("Decision", STATUS_LABELS[item.status] || item.status),
      metaCell("Reviewer", item.reviewed_by || "Unknown"),
      metaCell("Reviewed", item.reviewed_at ? formatDate(item.reviewed_at) : "Pending"),
      metaCell("Target", INTEGRATION_LABELS[item.selected_integration] || item.selected_integration)
    ),
    item.review_notes ? h("p", { className: "muted-copy" }, item.review_notes) : null
  );
}

function renderIntegrationRuns(item: InboxItem): Child {
  if (!item.integration_runs?.length) {
    return h(
      "section",
      { className: "subpanel" },
      h("span", { className: "section-label" }, "Integration activity"),
      h("p", { className: "muted-copy" }, "No stub has been dispatched yet.")
    );
  }

  return h(
    "section",
    { className: "subpanel" },
    h("span", { className: "section-label" }, "Integration activity"),
    h(
      "div",
      { className: "stack" },
      item.integration_runs.map((run) =>
        h(
          "article",
          { className: "run-card" },
          h("strong", null, `${INTEGRATION_LABELS[run.system] || run.system} • ${run.external_id}`),
          h("p", null, stringifyPayload(run.payload)),
          h("span", null, formatDate(run.created_at))
        )
      )
    )
  );
}

function renderAuditTrail(item: InboxItem): Child {
  return h(
    "section",
    { className: "subpanel" },
    h("span", { className: "section-label" }, "Audit trail"),
    h(
      "div",
      { className: "stack" },
      (item.audit_trail || []).map((event) =>
        h(
          "article",
          { className: "audit-card" },
          h(
            "div",
            { className: "audit-topline" },
            h("strong", null, event.description),
            h("span", null, formatDate(event.created_at))
          ),
          h("p", null, `${event.actor_name} • ${event.actor_type}`),
          h("span", { className: "audit-meta" }, stringifyPayload(event.metadata))
        )
      )
    )
  );
}

function renderMetricsScreen(state: AppState): Child {
  if (!state.metrics || !state.integrations || !state.reviewQueue) {
    return h("section", { className: "panel detail-panel" }, emptyState("Loading metrics...", "The analytics workspace is still initializing."));
  }

  const totalCategoryCount = Math.max(state.metrics.category_counts.reduce((total, row) => total + row.count, 0), 1);
  const totalConfidence = Math.max(state.metrics.confidence_bands.reduce((total, row) => total + row.count, 0), 1);
  const totalIntegrations = Math.max(state.integrations.systems.reduce((total, system) => total + system.count, 0), 1);

  return h(
    "section",
    { className: "screen-stack" },
    h(
      "div",
      { className: "summary-grid" },
      summaryCard("Approval rate", `${state.metrics.approval_rate}%`, "Share of reviewed items that were approved"),
      summaryCard("Automation rate", `${state.metrics.automation_rate}%`, "Approved items that executed a stub"),
      summaryCard("At-risk queue", String(state.metrics.review_queue.at_risk_count), "Requests close to or past SLA"),
      summaryCard("Avg review time", `${state.metrics.average_review_hours}h`, "End-to-end human review cycle")
    ),
    h(
      Fragment,
      null,
      h(
        "section",
        { className: "panel metrics-panel" },
        h("span", { className: "section-label" }, "KPI board"),
        h(
          "div",
          { className: "kpi-grid" },
          state.metrics.kpis.map((kpi) =>
            h(
              "article",
              { className: classNames("kpi-card", `tone-${kpi.tone}`) },
              h("span", { className: "kpi-label" }, kpi.label),
              h("strong", { className: "kpi-value" }, String(kpi.value))
            )
          )
        )
      ),
      h(
        "div",
        { className: "metrics-columns" },
        renderBarPanel("Category mix", "What the queue is being asked to do.", state.metrics.category_counts, totalCategoryCount),
        renderBarPanel("Confidence bands", "Where the AI is confident versus where human review matters most.", state.metrics.confidence_bands, totalConfidence),
        renderBarPanel(
          "Stub throughput",
          "Completed integration runs by system.",
          state.integrations.systems.map((system) => ({ label: system.label, count: system.count })),
          totalIntegrations
        )
      ),
      h(
        "div",
        { className: "metrics-columns wide" },
        h(
          "section",
          { className: "panel metrics-panel" },
          h("span", { className: "section-label" }, "Recent reviews"),
          h(
            "div",
            { className: "stack" },
            state.metrics.recent_reviews.map((review) =>
              h(
                "article",
                { className: "activity-card" },
                h(
                  "div",
                  { className: "activity-copy" },
                  h("strong", null, `${review.external_id} • ${review.subject}`),
                  h("span", null, `${review.reviewed_by} • ${formatRelative(review.reviewed_at)}`)
                ),
                h(
                  "div",
                  { className: "badge-row" },
                  statusBadge(review.status),
                  integrationBadge(review.selected_integration)
                )
              )
            )
          )
        ),
        h(
          "section",
          { className: "panel metrics-panel" },
          h("span", { className: "section-label" }, "Integration stubs"),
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
                  h("span", null, `${system.count} runs`),
                  h("span", null, system.last_run_at ? formatRelative(system.last_run_at) : "No runs yet")
                )
              )
            )
          ),
          h(
            "div",
            { className: "stack" },
            state.integrations.recent_runs.map((run) =>
              h(
                "article",
                { className: "run-card" },
                h("strong", null, `${INTEGRATION_LABELS[run.system] || run.system} • ${run.external_id}`),
                h("p", null, `${run.item_external_id} • ${run.subject}`),
                h("span", null, formatDate(run.created_at))
              )
            )
          )
        )
      )
    )
  );
}

function renderFilterRow(state: AppState, onFilterChange: (statusFilter: string) => void): Child {
  const totalCount = state.items.length;
  const filters = [
    { key: "all", label: "All", count: totalCount },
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
          className: classNames("filter-chip", state.statusFilter === filter.key && "is-active"),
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
    return emptyState("Loading inbox...", "Requests will appear here when the backend responds.");
  }

  if (!state.items.length) {
    return emptyState("No matching items", "Clear the filters or create a new request.");
  }

  return h(
    "div",
    { className: "request-list" },
    state.items.map((item) =>
      h(
        "button",
        {
          type: "button",
          className: classNames("request-card", state.selectedId === item.id && "is-selected"),
          onClick: () => onSelectItem(item.id),
        },
        h(
          "div",
          { className: "request-topline" },
          h("span", { className: "request-id" }, item.external_id),
          h(
            "div",
            { className: "badge-row" },
            priorityBadge(item.priority),
            statusBadge(item.status)
          )
        ),
        h("strong", null, item.subject),
        h("p", null, item.ai_summary),
        h(
          "div",
          { className: "request-meta" },
          h("span", null, `${item.sender_name} • ${item.company}`),
          h("span", null, `${item.confidence_percent}% confidence`)
        ),
        h(
          "div",
          { className: "badge-row" },
          integrationBadge(item.selected_integration),
          slaBadge(item.sla_status),
          h("span", { className: "meta-chip subtle" }, item.workflow_stage)
        )
      )
    )
  );
}

function renderBarPanel(title: string, copy: string, rows: Array<{ label: string; count: number }>, total: number): Child {
  return h(
    "section",
    { className: "panel metrics-panel" },
    h("span", { className: "section-label" }, title),
    h("p", { className: "muted-copy" }, copy),
    h(
      "div",
      { className: "stack" },
      rows.map((row) =>
        h(
          "article",
          { className: "bar-row" },
          h(
            "div",
            { className: "bar-label" },
            h("strong", null, row.label),
            h("span", null, String(row.count))
          ),
          h(
            "div",
            { className: "bar-track" },
            h("span", { className: "bar-fill", style: `width:${Math.max((row.count / total) * 100, 6)}%` })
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
    state.integrations
      ? `Connected stubs: ${state.integrations.systems.map((system) => system.label).join(", ")}.`
      : "Loading integration catalog..."
  );
}

function renderField(label: string, control: Child): Child {
  return h(
    "label",
    { className: "field-stack" },
    h("span", null, label),
    control
  );
}

function renderBanner(banner: BannerState | null): Child {
  if (!banner) {
    return null;
  }
  return h("div", { className: classNames("banner", `tone-${banner.tone}`) }, banner.message);
}

function summaryCard(label: string, value: string, copy: string): Child {
  return h(
    "article",
    { className: "summary-card" },
    h("span", { className: "summary-label" }, label),
    h("strong", { className: "summary-value" }, value),
    h("p", null, copy)
  );
}

function metaCell(label: string, value: string): Child {
  return h(
    "div",
    { className: "meta-cell" },
    h("span", null, label),
    h("strong", null, value)
  );
}

function emptyState(title: string, copy: string): Child {
  return h(
    "div",
    { className: "empty-state" },
    h("strong", null, title),
    h("p", null, copy)
  );
}

function statusBadge(status: string): Child {
  return badge(STATUS_LABELS[status] || status, `tone-status-${status}`);
}

function priorityBadge(priority: string): Child {
  return badge(PRIORITY_LABELS[priority] || priority, `tone-priority-${priority}`);
}

function integrationBadge(integration: string): Child {
  return badge(INTEGRATION_LABELS[integration] || integration, "tone-neutral");
}

function slaBadge(status: string): Child {
  return badge(
    status.replace("_", " "),
    status === "breached" ? "tone-danger" : status === "at_risk" ? "tone-warning" : "tone-success"
  );
}

function badge(label: string, toneClass: string): Child {
  return h("span", { className: classNames("badge", toneClass) }, label);
}

function resolveSelectedId(items: InboxItem[], preferredId: number | null): number | null {
  if (preferredId && items.some((item) => item.id === preferredId)) {
    return preferredId;
  }
  return items[0]?.id || null;
}

const root = document.getElementById("app");
if (!root) {
  throw new Error("App root not found");
}

createRoot(root).render(h(App, null));

