import type {
  ActiveRun,
  AgentQuestionAnswer,
  AgentTask,
  AgentSettingsInput,
  AgentSettingsPublic,
  ApprovalDecision,
  AuditEvent,
  ChatImage,
  ChatMessageRecord,
  FsListResponse,
  FsReadResponse,
  HealthResponse,
  LlmSettingsInput,
  LlmSettingsPublic,
  LlmTestInput,
  LlmTestResult,
  PaperContextInput,
  PaperListResponse,
  PaperOutline,
  PaperRecord,
  PaperUpdateInput,
  SandboxMode,
  ScheduleEmailSettingsInput,
  ScheduleEmailSettingsPublic,
  ScheduleEmailTestInput,
  ScheduleEmailTestResult,
  ScheduleFixedEvent,
  ScheduleFixedEventInput,
  ScheduleOverview,
  SchedulePreferences,
  SchedulePreferencesUpdateInput,
  ScheduleTask,
  ScheduleTaskInput,
  SearchSettingsInput,
  SearchSettingsPublic,
  SearchTestInput,
  SearchTestResult,
  Session,
  SessionKind,
  SessionLlmUpdateInput,
  Settings,
  WorkspaceBrowseResponse,
} from "@codefly/protocol";

const TOKEN_KEY = "codefly.token";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Reads `?token=` once, stores it, and strips it from the address bar. */
export function bootstrapToken(): string | null {
  const url = new URL(window.location.href);
  const fromUrl = url.searchParams.get("token");
  if (fromUrl) {
    sessionStorage.setItem(TOKEN_KEY, fromUrl);
    url.searchParams.delete("token");
    window.history.replaceState({}, "", url.toString());
  }
  return sessionStorage.getItem(TOKEN_KEY);
}

export function getToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function saveToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token.trim());
}

export function clearToken(): void {
  sessionStorage.removeItem(TOKEN_KEY);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (
    init.body !== undefined &&
    !(init.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: { code?: string; message?: string; details?: unknown } }
      | null;
    throw new ApiError(
      response.status,
      payload?.error?.code ?? "HTTP_ERROR",
      payload?.error?.message ?? response.statusText,
      payload?.error?.details,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

async function requestBlob(path: string, init: RequestInit = {}): Promise<Blob> {
  const headers = new Headers(init.headers);
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(path, { ...init, headers });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as
      | { error?: { code?: string; message?: string; details?: unknown } }
      | null;
    throw new ApiError(
      response.status,
      payload?.error?.code ?? "HTTP_ERROR",
      payload?.error?.message ?? response.statusText,
      payload?.error?.details,
    );
  }
  return response.blob();
}

export const api = {
  health(): Promise<HealthResponse> {
    return request("/api/health");
  },

  listSessions(): Promise<{ sessions: Session[] }> {
    return request("/api/sessions");
  },

  getSession(sessionId: string): Promise<{ session: Session }> {
    return request(`/api/sessions/${encodeURIComponent(sessionId)}`);
  },

  listActiveRuns(): Promise<{ runs: ActiveRun[] }> {
    return request("/api/runs/active");
  },

  listAgentTasks(sessionId?: string): Promise<{ tasks: AgentTask[] }> {
    const query = sessionId === undefined
      ? ""
      : `?sessionId=${encodeURIComponent(sessionId)}`;
    return request(`/api/agents${query}`);
  },

  getAgentTask(
    taskId: string,
  ): Promise<{ task: AgentTask; session: Session | null }> {
    return request(`/api/agents/${encodeURIComponent(taskId)}`);
  },

  cancelAgentTask(taskId: string): Promise<{ task: AgentTask }> {
    return request(`/api/agents/${encodeURIComponent(taskId)}/cancel`, {
      method: "POST",
      body: "{}",
    });
  },

  createSession(input: {
    kind?: SessionKind;
    workspaceRoot?: string;
    title?: string;
  }): Promise<{ session: Session }> {
    return request("/api/sessions", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateSessionLlm(
    sessionId: string,
    input: SessionLlmUpdateInput,
  ): Promise<{ session: Session }> {
    return request(`/api/sessions/${sessionId}/llm`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteSession(sessionId: string): Promise<void> {
    return request(`/api/sessions/${sessionId}`, { method: "DELETE" });
  },

  cancelRun(
    sessionId: string,
  ): Promise<{
    cancelled: boolean;
    kind: "chat" | "agent" | "paper" | "schedule" | null;
  }> {
    return request(`/api/sessions/${sessionId}/cancel`, {
      method: "POST",
      body: "{}",
    });
  },

  /** Insert a user message into a running Code/paper/schedule turn. */
  steerRun(
    sessionId: string,
    message: string,
    images: readonly ChatImage[] = [],
  ): Promise<{ accepted: false } | { accepted: true; message: ChatMessageRecord }> {
    return request(`/api/sessions/${sessionId}/steer`, {
      method: "POST",
      body: JSON.stringify({
        message,
        ...(images.length > 0 ? { images: [...images] } : {}),
      }),
    });
  },

  browseWorkspaces(path?: string): Promise<WorkspaceBrowseResponse> {
    const query =
      path === undefined || path.trim() === ""
        ? ""
        : `?path=${encodeURIComponent(path)}`;
    return request(`/api/fs/browse${query}`);
  },

  mkdirWorkspace(parent: string, name: string): Promise<{ path: string }> {
    return request("/api/fs/mkdir", {
      method: "POST",
      body: JSON.stringify({ parent, name }),
    });
  },

  listFiles(sessionId: string, path?: string): Promise<FsListResponse> {
    const query =
      path === undefined || path.trim() === ""
        ? ""
        : `?path=${encodeURIComponent(path)}`;
    return request(`/api/sessions/${sessionId}/fs/list${query}`);
  },

  readFile(sessionId: string, path: string): Promise<FsReadResponse> {
    return request(
      `/api/sessions/${sessionId}/fs/read?path=${encodeURIComponent(path)}`,
    );
  },

  readFileBlob(
    sessionId: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<Blob> {
    return requestBlob(
      `/api/sessions/${sessionId}/fs/content?path=${encodeURIComponent(path)}`,
      { signal },
    );
  },

  updatePermissions(
    sessionId: string,
    body: { mode: SandboxMode; approvalPolicy?: "ask" | "never"; confirmRisk?: boolean },
  ): Promise<{ session: Session }> {
    return request(`/api/sessions/${sessionId}/permissions`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
  },

  decideApproval(execId: string, decision: ApprovalDecision): Promise<{ ok: boolean }> {
    return request(`/api/exec/${execId}/approval`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
  },

  /** Agent approvals cover both exec escalation and one-shot file writes. */
  decideAgentApproval(
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<{ ok: boolean }> {
    return request(`/api/agent/approvals/${approvalId}`, {
      method: "POST",
      body: JSON.stringify({ decision }),
    });
  },

  answerQuestion(
    questionId: string,
    answers: AgentQuestionAnswer[],
  ): Promise<{ ok: boolean }> {
    return request(`/api/agent/questions/${questionId}/answer`, {
      method: "POST",
      body: JSON.stringify({ answers }),
    });
  },

  audit(sessionId: string, limit = 200): Promise<{ events: AuditEvent[] }> {
    return request(`/api/sessions/${sessionId}/audit?limit=${limit}`);
  },

  getSettings(): Promise<{ settings: Settings }> {
    return request("/api/settings");
  },

  getLlmSettings(): Promise<{ settings: LlmSettingsPublic }> {
    return request("/api/llm/settings");
  },

  updateLlmSettings(
    input: LlmSettingsInput,
  ): Promise<{ settings: LlmSettingsPublic }> {
    return request("/api/llm/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  testLlm(input: LlmTestInput): Promise<LlmTestResult> {
    return request("/api/llm/test", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  activateLlmProfile(
    profileId: string,
  ): Promise<{ settings: LlmSettingsPublic }> {
    return request(
      `/api/llm/profiles/${encodeURIComponent(profileId)}/activate`,
      { method: "POST", body: "{}" },
    );
  },

  deleteLlmProfile(
    profileId: string,
  ): Promise<{ settings: LlmSettingsPublic }> {
    return request(`/api/llm/profiles/${encodeURIComponent(profileId)}`, {
      method: "DELETE",
    });
  },

  getSearchSettings(): Promise<{ settings: SearchSettingsPublic }> {
    return request("/api/search/settings");
  },

  updateSearchSettings(
    input: SearchSettingsInput,
  ): Promise<{ settings: SearchSettingsPublic }> {
    return request("/api/search/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  testSearch(input: SearchTestInput): Promise<SearchTestResult> {
    return request("/api/search/test", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  listPapers(query: {
    query?: string;
    tags?: string[];
    status?: string;
    starred?: boolean;
    collection?: string;
    sort?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<PaperListResponse> {
    const params = new URLSearchParams();
    if (query.query) params.set("query", query.query);
    if (query.tags && query.tags.length > 0) {
      params.set("tags", query.tags.join(","));
    }
    if (query.status) params.set("status", query.status);
    if (query.starred !== undefined) {
      params.set("starred", query.starred ? "true" : "false");
    }
    if (query.collection) params.set("collection", query.collection);
    if (query.sort) params.set("sort", query.sort);
    if (query.limit !== undefined) params.set("limit", String(query.limit));
    if (query.offset !== undefined) params.set("offset", String(query.offset));
    const suffix = params.toString() === "" ? "" : `?${params.toString()}`;
    return request(`/api/papers${suffix}`);
  },

  getPaper(paperId: string): Promise<{ paper: PaperRecord }> {
    return request(`/api/papers/${paperId}`);
  },

  paperTags(): Promise<{ tags: string[]; collections: string[] }> {
    return request("/api/papers/tags");
  },

  addPaper(input: {
    arxivId?: string;
    doi?: string;
    semanticScholarId?: string;
    openAlexId?: string;
    url?: string;
    tags?: string[];
    collections?: string[];
    status?: string;
  }): Promise<{ paper: PaperRecord; created: boolean }> {
    return request("/api/papers", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updatePaper(
    paperId: string,
    input: PaperUpdateInput,
  ): Promise<{ paper: PaperRecord }> {
    return request(`/api/papers/${paperId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deletePaper(paperId: string): Promise<void> {
    return request(`/api/papers/${paperId}`, { method: "DELETE" });
  },

  uploadPaper(form: FormData): Promise<{ paper: PaperRecord; created: boolean }> {
    return request("/api/papers/upload", {
      method: "POST",
      body: form,
    });
  },

  extractPaper(
    paperId: string,
  ): Promise<{ paper: PaperRecord; outline: PaperOutline }> {
    return request(`/api/papers/${paperId}/extract`, {
      method: "POST",
      body: "{}",
    });
  },

  exportPapers(input: {
    format: "bibtex" | "markdown";
    ids?: string[];
    collection?: string;
  }): Promise<{ format: string; count: number; content: string }> {
    const params = new URLSearchParams({ format: input.format });
    if (input.ids && input.ids.length > 0) {
      params.set("ids", input.ids.join(","));
    }
    if (input.collection) params.set("collection", input.collection);
    return request(`/api/papers/export?${params.toString()}`);
  },

  updatePaperContext(
    sessionId: string,
    input: PaperContextInput,
  ): Promise<{ session: Session }> {
    return request(`/api/sessions/${sessionId}/paper-context`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  paperPdf(paperId: string): Promise<Blob> {
    return requestBlob(`/api/papers/${paperId}/pdf`);
  },

  scheduleOverview(startDate?: string): Promise<{ overview: ScheduleOverview }> {
    const suffix =
      startDate === undefined || startDate === ""
        ? ""
        : `?start_date=${encodeURIComponent(startDate)}`;
    return request(`/api/schedule/overview${suffix}`);
  },

  updateSchedulePreferences(
    input: SchedulePreferencesUpdateInput,
  ): Promise<{ preferences: SchedulePreferences }> {
    return request("/api/schedule/preferences", {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  createScheduleFixedEvent(
    input: ScheduleFixedEventInput,
  ): Promise<{ event: ScheduleFixedEvent }> {
    return request("/api/schedule/fixed-events", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  updateScheduleFixedEvent(
    eventId: string,
    input: ScheduleFixedEventInput,
  ): Promise<{ event: ScheduleFixedEvent }> {
    return request(`/api/schedule/fixed-events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteScheduleFixedEvent(eventId: string): Promise<void> {
    return request(`/api/schedule/fixed-events/${eventId}`, {
      method: "DELETE",
    });
  },

  updateScheduleTask(
    taskId: string,
    input: ScheduleTaskInput,
  ): Promise<{ task: ScheduleTask }> {
    return request(`/api/schedule/tasks/${taskId}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
  },

  deleteScheduleTask(taskId: string): Promise<void> {
    return request(`/api/schedule/tasks/${taskId}`, { method: "DELETE" });
  },

  getScheduleEmailSettings(): Promise<{ settings: ScheduleEmailSettingsPublic }> {
    return request("/api/schedule/email/settings");
  },

  updateScheduleEmailSettings(
    input: ScheduleEmailSettingsInput,
  ): Promise<{ settings: ScheduleEmailSettingsPublic }> {
    return request("/api/schedule/email/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  testScheduleEmail(
    input: ScheduleEmailTestInput,
  ): Promise<{ result: ScheduleEmailTestResult }> {
    return request("/api/schedule/email/test", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  sendScheduleEmail(
    startDate?: string,
    days?: number,
  ): Promise<{
    ok: boolean;
    to: string;
    messageId: string | null;
    imagePath: string;
  }> {
    return request("/api/schedule/email/send", {
      method: "POST",
      body: JSON.stringify({
        ...(startDate === undefined ? {} : { start_date: startDate }),
        ...(days === undefined ? {} : { days }),
      }),
    });
  },

  getAgentSettings(): Promise<{ settings: AgentSettingsPublic }> {
    return request("/api/agent/settings");
  },

  updateAgentSettings(
    input: AgentSettingsInput,
  ): Promise<{ settings: AgentSettingsPublic }> {
    return request("/api/agent/settings", {
      method: "PUT",
      body: JSON.stringify(input),
    });
  },

  messages(
    sessionId: string,
  ): Promise<{ messages: ChatMessageRecord[]; activeRun: SessionKind | null }> {
    return request(`/api/sessions/${sessionId}/messages`);
  },

  updateSettings(defaultPreset: SandboxMode): Promise<{ settings: Settings }> {
    return request("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ defaultPreset }),
    });
  },
};

export function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError(
    0,
    "NETWORK_ERROR",
    error instanceof Error ? error.message : String(error),
  );
}
