import type {
  InboxPayload,
  IntegrationCatalog,
  ItemPayload,
  Metrics,
  ReviewQueueSummary,
  WorkflowOverview,
} from "./types";

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
    ...options,
  });

  const text = await response.text();
  const payload = text ? safeParse(text) : null;

  if (!response.ok) {
    throw new Error(payload?.detail || payload?.error || `Request failed with status ${response.status}`);
  }

  return payload as T;
}

function safeParse(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function buildQuery(status?: string, search?: string): string {
  const params = new URLSearchParams();
  if (status && status !== "all") {
    params.set("status", status);
  }
  if (search) {
    params.set("search", search);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export const api = {
  inbox(status?: string, search?: string): Promise<InboxPayload> {
    return request(`/api/inbox${buildQuery(status, search)}`);
  },
  item(id: number): Promise<ItemPayload> {
    return request(`/api/inbox/${id}`);
  },
  createItem(payload: Record<string, unknown>): Promise<ItemPayload> {
    return request("/api/inbox", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  reviewItem(id: number, payload: Record<string, unknown>): Promise<ItemPayload> {
    return request(`/api/inbox/${id}/review`, {
      method: "POST",
      body: JSON.stringify(payload),
    });
  },
  metrics(): Promise<Metrics> {
    return request("/api/metrics");
  },
  integrations(): Promise<IntegrationCatalog> {
    return request("/api/integrations");
  },
  reviewQueue(): Promise<ReviewQueueSummary> {
    return request("/api/review-queue");
  },
  workflow(): Promise<WorkflowOverview> {
    return request("/api/workflow");
  },
};
