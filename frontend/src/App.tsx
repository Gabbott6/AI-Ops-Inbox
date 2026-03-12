import { startTransition, useEffect, useState } from "react";
import type { ChangeEvent, CSSProperties, FormEvent } from "react";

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
import { classNames, formatDate, formatPercent, formatRelative, stringifyPayload } from "./utils";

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

const EMPTY_COMPOSE_FORM = {
  sender_name: "",
  sender_email: "",
  company: "",
  source: "email",
  subject: "",
  body: "",
};

const REVIEWER_DEFAULT = "Avery Chen";
const REVIEW_OPTIONS = [
  { value: "jira", label: "Jira" },
  { value: "hubspot", label: "HubSpot" },
  { value: "google_calendar", label: "Google Calendar" },
  { value: "manual_queue", label: "Human queue" },
];

interface BannerState {
  message: string;
  tone: Tone;
}

interface ComposeFormState {
  sender_name: string;
  sender_email: string;
  company: string;
  source: string;
  subject: string;
  body: string;
}

interface ReviewFormState {
  reviewer_name: string;
  review_notes: string;
  integration_target: string;
}

function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("inbox");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [selectedItem, setSelectedItem] = useState<InboxItem | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationCatalog | null>(null);
  const [reviewQueue, setReviewQueue] = useState<ReviewQueueSummary | null>(null);
  const [workflow, setWorkflow] = useState<WorkflowOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [banner, setBanner] = useState<BannerState | null>(null);
  const [composeForm, setComposeForm] = useState<ComposeFormState>(EMPTY_COMPOSE_FORM);
  const [reviewForm, setReviewForm] = useState<ReviewFormState>({
    reviewer_name: REVIEWER_DEFAULT,
    review_notes: "",
    integration_target: "manual_queue",
  });

  useEffect(() => {
    void refreshWorkspace();
  }, []);

  useEffect(() => {
    if (!banner) {
      return undefined;
    }

    const timer = window.setTimeout(() => {
      setBanner(null);
    }, 3200);
    return () => window.clearTimeout(timer);
  }, [banner]);

  useEffect(() => {
    if (!selectedItem) {
      return;
    }
    setReviewForm((current) => ({
      ...current,
      integration_target: selectedItem.selected_integration || selectedItem.suggested_integration || "manual_queue",
    }));
  }, [selectedItem?.id]);

  async function refreshWorkspace(
    nextStatus: string = statusFilter,
    nextSearch: string = appliedSearch,
    preferredId: number | null = selectedId
  ): Promise<void> {
    setLoading(true);
    setStatusFilter(nextStatus);
    setAppliedSearch(nextSearch);

    try {
      const [inboxPayload, metricsPayload, integrationsPayload, reviewQueuePayload, workflowPayload] = await Promise.all([
        api.inbox(nextStatus, nextSearch),
        api.metrics(),
        api.integrations(),
        api.reviewQueue(),
        api.workflow(),
      ]);

      const nextSelectedId = resolveSelectedId(inboxPayload.items, preferredId);
      setItems(inboxPayload.items);
      setMetrics(metricsPayload);
      setIntegrations(integrationsPayload);
      setReviewQueue(reviewQueuePayload);
      setWorkflow(workflowPayload);
      setSelectedId(nextSelectedId);
      setLoading(false);

      if (nextSelectedId) {
        await loadItem(nextSelectedId);
      } else {
        setSelectedItem(null);
      }
    } catch (error) {
      setLoading(false);
      setDetailLoading(false);
      showBanner((error as Error).message, "danger");
    }
  }

  async function loadItem(itemId: number): Promise<void> {
    setDetailLoading(true);
    setSelectedId(itemId);
    try {
      const payload = await api.item(itemId);
      setSelectedItem(payload.item);
      setDetailLoading(false);
    } catch (error) {
      setDetailLoading(false);
      setSelectedItem(null);
      showBanner((error as Error).message, "danger");
    }
  }

  function showBanner(message: string, tone: Tone = "neutral"): void {
    setBanner({ message, tone });
  }

  async function createInboxItem(payload: ComposeFormState, successMessage: string, nextTab: AppTab): Promise<void> {
    setCreating(true);
    try {
      const response = await api.createItem(payload);
      setComposeForm(EMPTY_COMPOSE_FORM);
      await refreshWorkspace(statusFilter, appliedSearch, response.item.id);
      startTransition(() => {
        setActiveTab(nextTab);
      });
      showBanner(successMessage, "success");
    } catch (error) {
      showBanner((error as Error).message, "danger");
    } finally {
      setCreating(false);
    }
  }

  async function submitReview(decision: "approve" | "reject"): Promise<void> {
    if (!selectedId) {
      return;
    }

    setReviewing(true);
    try {
      const response = await api.reviewItem(selectedId, {
        decision,
        reviewer_name: reviewForm.reviewer_name,
        review_notes: reviewForm.review_notes,
        integration_target: reviewForm.integration_target,
      });
      setSelectedItem(response.item);
      await refreshWorkspace(statusFilter, appliedSearch, response.item.id);
      showBanner(
        decision === "approve" ? "Review approved and integration stub dispatched." : "Review rejected and captured in the audit trail.",
        decision === "approve" ? "accent" : "warning"
      );
    } catch (error) {
      showBanner((error as Error).message, "danger");
    } finally {
      setReviewing(false);
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void refreshWorkspace(statusFilter, searchInput.trim(), selectedId);
  }

  function handleComposeSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void createInboxItem(composeForm, "Inbound request queued and opened in the review workspace.", "review");
  }

  function handleComposeChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>): void {
    const { name, value } = event.target;
    setComposeForm((current) => ({ ...current, [name]: value }));
  }

  function handleReviewChange(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>): void {
    const { name, value } = event.target;
    setReviewForm((current) => ({ ...current, [name]: value }));
  }

  function handleSelectItem(itemId: number): void {
    startTransition(() => {
      setSelectedId(itemId);
    });
    void loadItem(itemId);
  }

  const spotlight = workflow?.spotlight ?? null;
  const pendingCount = reviewQueue?.pending_count ?? 0;
  const atRiskCount = reviewQueue?.at_risk_count ?? 0;
  const approvalRate = metrics?.approval_rate ?? 0;

  return (
    <div className="app-shell">
      <div className="app-glow app-glow--amber" />
      <div className="app-glow app-glow--cyan" />

      <header className="hero-card">
        <div className="hero-copy">
          <p className="eyebrow">AI Ops Inbox</p>
          <h1>Real-time AI triage with a human approval lane.</h1>
          <p className="hero-text">
            A single operating surface for inbound incidents, revenue follow-up, scheduling changes, and audit-safe
            automation handoff across Jira, HubSpot, and Google Calendar.
          </p>
          <div className="hero-actions">
            <button
              className="button button--primary"
              type="button"
              onClick={() =>
                void createInboxItem(
                  SAMPLE_INTAKE,
                  "Demo workflow created and opened in review.",
                  "review"
                )
              }
              disabled={creating}
            >
              {creating ? "Queuing demo..." : "Run demo workflow"}
            </button>
            <button className="button button--ghost" type="button" onClick={() => setActiveTab("metrics")}>
              View metrics
            </button>
          </div>
        </div>

        <div className="hero-panels">
          <SummaryCard
            label="Pending review"
            value={pendingCount}
            detail={`${reviewQueue?.critical_count ?? 0} critical • ${atRiskCount} at risk`}
          />
          <SummaryCard
            label="Approval rate"
            value={formatPercent(approvalRate)}
            detail={`${metrics?.automation_rate ?? 0}% of approved work auto-dispatched`}
          />
          <SummaryCard
            label="Workflow spotlight"
            value={spotlight?.item_external_id ?? "Ready"}
            detail={spotlight?.integration_reference ?? "Create a request and push it through review"}
          />
        </div>
      </header>

      {banner ? <div className={classNames("banner", `banner--${banner.tone}`)}>{banner.message}</div> : null}

      <nav className="tab-strip" aria-label="Workspace views">
        {(["inbox", "review", "metrics"] as AppTab[]).map((tab) => (
          <button
            key={tab}
            type="button"
            className={classNames("tab", activeTab === tab && "tab--active")}
            onClick={() => setActiveTab(tab)}
          >
            {tab === "inbox" ? "Inbox" : tab === "review" ? "Review" : "Metrics"}
          </button>
        ))}
      </nav>

      <main className="workspace">
        <aside className="sidebar">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Inbox queue</p>
                <h2>Review-ready requests</h2>
              </div>
              <span className="quiet-chip">{items.length} visible</span>
            </div>

            <form className="stack" onSubmit={handleSearchSubmit}>
              <div className="field-row">
                <input
                  className="input"
                  name="search"
                  placeholder="Search sender, subject, or summary"
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                />
                <button className="button button--secondary" type="submit">
                  Search
                </button>
              </div>

              <div className="field-row">
                <select
                  className="input"
                  value={statusFilter}
                  onChange={(event) => {
                    const nextValue = event.target.value;
                    setStatusFilter(nextValue);
                    void refreshWorkspace(nextValue, appliedSearch, selectedId);
                  }}
                >
                  <option value="all">All statuses</option>
                  <option value="awaiting_review">Awaiting review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                </select>
                <button
                  className="button button--ghost"
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    void refreshWorkspace(statusFilter, "", selectedId);
                  }}
                >
                  Clear
                </button>
              </div>
            </form>

            <div className="queue-list">
              {loading ? <p className="empty-state">Loading inbox...</p> : null}
              {!loading && items.length === 0 ? <p className="empty-state">No inbox items match this view.</p> : null}
              {!loading
                ? items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={classNames("queue-item", selectedId === item.id && "queue-item--selected")}
                      onClick={() => handleSelectItem(item.id)}
                    >
                      <div className="queue-item__topline">
                        <span className="queue-item__id">{item.external_id}</span>
                        <span className={classNames("status-pill", `status-pill--${item.status}`)}>
                          {STATUS_LABELS[item.status] ?? item.status_label}
                        </span>
                      </div>
                      <h3>{item.subject}</h3>
                      <p>{item.ai_summary}</p>
                      <div className="queue-item__meta">
                        <span>{item.sender_name}</span>
                        <span>{PRIORITY_LABELS[item.priority] ?? item.priority_label}</span>
                        <span>{formatRelative(item.received_at)}</span>
                      </div>
                    </button>
                  ))
                : null}
            </div>
          </section>

          <section className="panel">
            <div className="panel-heading">
              <div>
                <p className="eyebrow">Compose</p>
                <h2>Queue a new request</h2>
              </div>
            </div>

            <form className="stack" onSubmit={handleComposeSubmit}>
              <div className="field-grid">
                <label className="field">
                  <span>Sender name</span>
                  <input className="input" name="sender_name" value={composeForm.sender_name} onChange={handleComposeChange} />
                </label>
                <label className="field">
                  <span>Sender email</span>
                  <input className="input" name="sender_email" value={composeForm.sender_email} onChange={handleComposeChange} />
                </label>
                <label className="field">
                  <span>Company</span>
                  <input className="input" name="company" value={composeForm.company} onChange={handleComposeChange} />
                </label>
                <label className="field">
                  <span>Source</span>
                  <select className="input" name="source" value={composeForm.source} onChange={handleComposeChange}>
                    <option value="email">Email</option>
                    <option value="web_form">Web form</option>
                  </select>
                </label>
              </div>

              <label className="field">
                <span>Subject</span>
                <input className="input" name="subject" value={composeForm.subject} onChange={handleComposeChange} />
              </label>

              <label className="field">
                <span>Body</span>
                <textarea className="textarea" name="body" rows={5} value={composeForm.body} onChange={handleComposeChange} />
              </label>

              <div className="field-row">
                <button className="button button--primary" type="submit" disabled={creating}>
                  {creating ? "Queuing..." : "Queue request"}
                </button>
                <button
                  className="button button--ghost"
                  type="button"
                  onClick={() => setComposeForm(SAMPLE_INTAKE)}
                >
                  Load sample
                </button>
              </div>
            </form>
          </section>
        </aside>

        <section className="stage">
          {activeTab === "inbox" ? (
            <InboxView
              item={selectedItem}
              detailLoading={detailLoading}
              reviewQueue={reviewQueue}
              workflow={workflow}
              onOpenReview={() => setActiveTab("review")}
            />
          ) : null}

          {activeTab === "review" ? (
            <ReviewView
              item={selectedItem}
              detailLoading={detailLoading}
              reviewForm={reviewForm}
              reviewing={reviewing}
              integrations={integrations}
              onReviewChange={handleReviewChange}
              onApprove={() => void submitReview("approve")}
              onReject={() => void submitReview("reject")}
            />
          ) : null}

          {activeTab === "metrics" ? (
            <MetricsView metrics={metrics} reviewQueue={reviewQueue} workflow={workflow} integrations={integrations} />
          ) : null}
        </section>
      </main>
    </div>
  );
}

function InboxView({
  item,
  detailLoading,
  reviewQueue,
  workflow,
  onOpenReview,
}: {
  item: InboxItem | null;
  detailLoading: boolean;
  reviewQueue: ReviewQueueSummary | null;
  workflow: WorkflowOverview | null;
  onOpenReview: () => void;
}) {
  if (detailLoading) {
    return <div className="panel stage-panel empty-state">Loading request detail...</div>;
  }

  if (!item) {
    return <div className="panel stage-panel empty-state">Select an inbox item to inspect the AI packet.</div>;
  }

  return (
    <div className="stage-stack">
      <section className="panel stage-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Inbox detail</p>
            <h2>{item.subject}</h2>
          </div>
          <button className="button button--primary" type="button" onClick={onOpenReview}>
            Open review lane
          </button>
        </div>

        <div className="meta-grid">
          <MetaCard label="Requester" value={item.sender_name} subvalue={`${item.sender_email} • ${item.company}`} />
          <MetaCard
            label="Route"
            value={item.category_label}
            subvalue={INTEGRATION_LABELS[item.suggested_integration] ?? item.suggested_integration}
          />
          <MetaCard label="Confidence" value={`${item.confidence_percent}%`} subvalue={item.confidence_label} />
          <MetaCard label="SLA" value={`${item.sla_target_hours}h target`} subvalue={item.sla_status.replace("_", " ")} />
        </div>

        <div className="content-grid">
          <article className="story-card">
            <p className="story-label">AI summary</p>
            <h3>{item.ai_summary}</h3>
            <p>{item.body}</p>
          </article>

          <article className="story-card story-card--highlight">
            <p className="story-label">Recommended action</p>
            <h3>{item.ai_recommended_action}</h3>
            <p>{item.ai_rationale}</p>
          </article>
        </div>
      </section>

      <section className="panel stage-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Operational context</p>
            <h2>Queue pressure and workflow story</h2>
          </div>
        </div>

        <div className="content-grid">
          <div className="story-card">
            <p className="story-label">Review queue</p>
            <ul className="plain-list">
              <li>{reviewQueue?.pending_count ?? 0} items awaiting review</li>
              <li>{reviewQueue?.critical_count ?? 0} critical requests</li>
              <li>{reviewQueue?.at_risk_count ?? 0} items at SLA risk</li>
              <li>{reviewQueue?.average_confidence_percent ?? 0}% average confidence</li>
            </ul>
          </div>

          <div className="story-card">
            <p className="story-label">Workflow spotlight</p>
            <h3>{workflow?.spotlight.title ?? "No workflow yet"}</h3>
            <ul className="plain-list">
              {(workflow?.spotlight.steps ?? []).slice(0, 4).map((step) => (
                <li key={`${step.title}-${step.timestamp}`}>
                  {step.title} • {formatDate(step.timestamp)}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="timeline">
          {(item.audit_trail ?? []).map((event) => (
            <article key={event.id} className="timeline-row">
              <div className="timeline-dot" />
              <div>
                <p className="timeline-title">{event.description}</p>
                <p className="timeline-subtitle">
                  {event.actor_name} • {formatDate(event.created_at)}
                </p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}

function ReviewView({
  item,
  detailLoading,
  reviewForm,
  reviewing,
  integrations,
  onReviewChange,
  onApprove,
  onReject,
}: {
  item: InboxItem | null;
  detailLoading: boolean;
  reviewForm: ReviewFormState;
  reviewing: boolean;
  integrations: IntegrationCatalog | null;
  onReviewChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  if (detailLoading) {
    return <div className="panel stage-panel empty-state">Loading request detail...</div>;
  }

  if (!item) {
    return <div className="panel stage-panel empty-state">Select an inbox item to review, approve, or reject.</div>;
  }

  return (
    <div className="stage-stack">
      <section className="panel stage-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Human review</p>
            <h2>{item.external_id} · {item.subject}</h2>
          </div>
          <div className="panel-tags">
            <span className={classNames("status-pill", `status-pill--${item.status}`)}>
              {STATUS_LABELS[item.status] ?? item.status_label}
            </span>
            <span className={classNames("status-pill", `status-pill--priority-${item.priority}`)}>
              {PRIORITY_LABELS[item.priority] ?? item.priority_label}
            </span>
          </div>
        </div>

        <div className="content-grid">
          <div className="story-card story-card--highlight">
            <p className="story-label">AI classification packet</p>
            <h3>{item.category_label} • {item.confidence_percent}% confidence</h3>
            <p>{item.ai_rationale}</p>
            <dl className="definition-list">
              <div>
                <dt>Suggested system</dt>
                <dd>{INTEGRATION_LABELS[item.suggested_integration] ?? item.suggested_integration}</dd>
              </div>
              <div>
                <dt>Workflow stage</dt>
                <dd>{item.workflow_stage}</dd>
              </div>
              <div>
                <dt>Received</dt>
                <dd>{formatDate(item.received_at)}</dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>{SOURCE_LABELS[item.source] ?? item.source}</dd>
              </div>
            </dl>
          </div>

          <form className="story-card stack" onSubmit={(event) => event.preventDefault()}>
            <p className="story-label">Reviewer decision</p>
            <label className="field">
              <span>Reviewer</span>
              <input className="input" name="reviewer_name" value={reviewForm.reviewer_name} onChange={onReviewChange} />
            </label>
            <label className="field">
              <span>Integration target</span>
              <select className="input" name="integration_target" value={reviewForm.integration_target} onChange={onReviewChange}>
                {REVIEW_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Review notes</span>
              <textarea
                className="textarea"
                name="review_notes"
                rows={5}
                value={reviewForm.review_notes}
                onChange={onReviewChange}
              />
            </label>
            <div className="field-row">
              <button className="button button--primary" type="button" onClick={onApprove} disabled={reviewing}>
                {reviewing ? "Processing..." : "Approve and dispatch"}
              </button>
              <button className="button button--ghost-danger" type="button" onClick={onReject} disabled={reviewing}>
                Reject
              </button>
            </div>
          </form>
        </div>
      </section>

      <section className="panel stage-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Automation targets</p>
            <h2>Integration stubs</h2>
          </div>
        </div>

        <div className="integration-grid">
          {(integrations?.systems ?? []).map((system) => (
            <article key={system.key} className="integration-card">
              <p className="story-label">{system.label}</p>
              <h3>{system.headline}</h3>
              <p>{system.description}</p>
              <div className="integration-card__meta">
                <span>{system.count} runs</span>
                <span>{system.last_run_at ? formatRelative(system.last_run_at) : "No runs yet"}</span>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="panel stage-panel">
        <div className="content-grid">
          <div className="story-card">
            <p className="story-label">Audit trail</p>
            <div className="timeline">
              {(item.audit_trail ?? []).map((event) => (
                <article key={event.id} className="timeline-row">
                  <div className="timeline-dot" />
                  <div>
                    <p className="timeline-title">{event.description}</p>
                    <p className="timeline-subtitle">
                      {event.actor_name} • {formatDate(event.created_at)}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>

          <div className="story-card">
            <p className="story-label">Integration runs</p>
            {(item.integration_runs ?? []).length === 0 ? <p>No automation run recorded yet.</p> : null}
            <div className="stack">
              {(item.integration_runs ?? []).map((run) => (
                <article key={run.id} className="run-card">
                  <div className="run-card__header">
                    <strong>{INTEGRATION_LABELS[run.system] ?? run.system}</strong>
                    <span>{run.external_id}</span>
                  </div>
                  <p>{stringifyPayload(run.payload)}</p>
                  <p className="timeline-subtitle">{formatDate(run.created_at)}</p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function MetricsView({
  metrics,
  reviewQueue,
  workflow,
  integrations,
}: {
  metrics: Metrics | null;
  reviewQueue: ReviewQueueSummary | null;
  workflow: WorkflowOverview | null;
  integrations: IntegrationCatalog | null;
}) {
  if (!metrics) {
    return <div className="panel stage-panel empty-state">Loading metrics...</div>;
  }

  return (
    <div className="stage-stack">
      <section className="panel stage-panel">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">Metrics</p>
            <h2>Ops performance snapshot</h2>
          </div>
        </div>

        <div className="kpi-grid">
          {metrics.kpis.map((kpi) => (
            <article key={kpi.label} className={classNames("kpi-card", `kpi-card--${kpi.tone}`)}>
              <p>{kpi.label}</p>
              <strong>{kpi.value}</strong>
            </article>
          ))}
        </div>
      </section>

      <section className="panel stage-panel">
        <div className="content-grid">
          <MetricBars title="Category mix" rows={metrics.category_counts} />
          <MetricBars title="Confidence bands" rows={metrics.confidence_bands} />
        </div>
      </section>

      <section className="panel stage-panel">
        <div className="content-grid">
          <div className="story-card">
            <p className="story-label">Review queue pressure</p>
            <ul className="plain-list">
              <li>{reviewQueue?.pending_count ?? 0} items waiting for approval</li>
              <li>{reviewQueue?.critical_count ?? 0} critical items in queue</li>
              <li>{reviewQueue?.oldest_wait_hours ?? 0} hours on the oldest request</li>
              <li>{reviewQueue?.average_confidence_percent ?? 0}% average confidence in the queue</li>
            </ul>
          </div>

          <div className="story-card">
            <p className="story-label">Recent reviews</p>
            <div className="stack">
              {metrics.recent_reviews.map((review) => (
                <article key={`${review.external_id}-${review.reviewed_at}`} className="run-card">
                  <div className="run-card__header">
                    <strong>{review.external_id}</strong>
                    <span>{INTEGRATION_LABELS[review.selected_integration] ?? review.selected_integration}</span>
                  </div>
                  <p>{review.subject}</p>
                  <p className="timeline-subtitle">
                    {review.reviewed_by} • {formatDate(review.reviewed_at)}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="panel stage-panel">
        <div className="content-grid">
          <div className="story-card">
            <p className="story-label">Integration throughput</p>
            <div className="stack">
              {(integrations?.systems ?? []).map((system) => (
                <article key={system.key} className="run-card">
                  <div className="run-card__header">
                    <strong>{system.label}</strong>
                    <span>{system.count} runs</span>
                  </div>
                  <p>{system.headline}</p>
                  <p className="timeline-subtitle">
                    {system.last_run_at ? `Last run ${formatRelative(system.last_run_at)}` : "No runs yet"}
                  </p>
                </article>
              ))}
            </div>
          </div>

          <div className="story-card">
            <p className="story-label">End-to-end workflow</p>
            <h3>{workflow?.spotlight.title ?? "No approved workflow yet"}</h3>
            <ul className="plain-list">
              {(workflow?.spotlight.steps ?? []).map((step) => (
                <li key={`${step.title}-${step.timestamp}`}>
                  {step.title} • {formatDate(step.timestamp)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}

function SummaryCard({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <article className="summary-card">
      <p>{label}</p>
      <strong>{value}</strong>
      <span>{detail}</span>
    </article>
  );
}

function MetaCard({ label, value, subvalue }: { label: string; value: string; subvalue: string }) {
  return (
    <article className="meta-card">
      <p>{label}</p>
      <strong>{value}</strong>
      <span>{subvalue}</span>
    </article>
  );
}

function MetricBars({ title, rows }: { title: string; rows: Array<{ label: string; count: number }> }) {
  const largest = rows.reduce((max, row) => Math.max(max, row.count), 0);

  return (
    <div className="story-card">
      <p className="story-label">{title}</p>
      <div className="bar-list">
        {rows.map((row) => {
          const width = largest > 0 ? (row.count / largest) * 100 : 0;
          const style = { width: `${Math.max(width, row.count > 0 ? 14 : 0)}%` } as CSSProperties;
          return (
            <article key={row.label} className="bar-row">
              <div className="bar-row__header">
                <span>{row.label}</span>
                <strong>{row.count}</strong>
              </div>
              <div className="bar-track">
                <span className="bar-fill" style={style} />
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

function resolveSelectedId(items: InboxItem[], preferredId: number | null): number | null {
  if (preferredId && items.some((item) => item.id === preferredId)) {
    return preferredId;
  }
  return items[0]?.id ?? null;
}

export default App;
