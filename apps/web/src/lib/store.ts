import { create } from "zustand";
import type {
  AgentEvent,
  AgentQuestion,
  AgentQuestionAnswer,
  AgentSession,
  AgentTask,
  AgentSettingsInput,
  AgentSettingsPublic,
  AgentToolCall,
  AgentToolMeta,
  ApprovalDecision,
  ApprovalRequest,
  AuditEvent,
  ChatEvent,
  ChatImage,
  ChatMessageRecord,
  ChatSession,
  ChatUsage,
  LlmSettingsInput,
  LlmSettingsPublic,
  LlmTestInput,
  LlmTestResult,
  MessageCost,
  ModelPricing,
  PaperReadStatus,
  PaperRecord,
  PaperSession,
  PaperUpdateInput,
  ReasoningEffort,
  SandboxMode,
  SandboxStatus,
  ScheduleEmailSettingsInput,
  ScheduleEmailSettingsPublic,
  ScheduleEmailTestInput,
  ScheduleEmailTestResult,
  ScheduleFixedEventInput,
  ScheduleOverview,
  SchedulePreferencesUpdateInput,
  ScheduleSession,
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
  TodoItem,
} from "@codefly/protocol";
import { api, asApiError, clearToken, getToken, saveToken } from "./api.js";
import { dingWhenAway } from "./ding.js";
import { isAbortError, streamSse } from "./sse.js";
import { MODE_LABEL, uid } from "./utils.js";
import { resolveWorkspacePath } from "../components/agent/file-viewer-utils.js";

interface BaseMessage {
  id: string;
  createdAt: number;
  /** Last server update; for finished steps this is the completion time. */
  updatedAt?: number;
}

export interface UserMessage extends BaseMessage {
  kind: "user";
  text: string;
  images?: ChatImage[];
}

export interface AssistantMessage extends BaseMessage {
  kind: "assistant";
  text: string;
  /** Streamed reasoning/thinking text, when the provider returns it. */
  reasoning?: string;
  streaming: boolean;
  error?: string;
  cancelled?: boolean;
  model?: string;
  usage?: ChatUsage;
  /** Cost of this request, fixed by the server under the model's price. */
  cost?: MessageCost;
  durationMs?: number;
  firstTokenMs?: number;
  toolCalls?: AgentToolCall[];
}

export interface ToolMessage extends BaseMessage {
  kind: "tool";
  toolCallId: string;
  toolName: string;
  arguments: string;
  content: string;
  status: "running" | "complete" | "error" | "cancelled";
  /** Transient progress text from SSE; not persisted. */
  progress?: string;
  meta?: AgentToolMeta;
}

export interface SystemMessage extends BaseMessage {
  kind: "system";
  text: string;
}

/**
 * A message the user submitted while a turn was running. It waits above the
 * composer: steering delivers it into the running turn immediately, while
 * otherwise it is sent as the next turn once the current one finishes.
 */
export interface QueuedMessage {
  id: string;
  text: string;
  images?: ChatImage[];
  createdAt: number;
}

/** A blocking ask_user_question call waiting for the user's answer. */
export interface PendingQuestion {
  id: string;
  sessionId: string;
  toolCallId: string;
  messageId: string;
  questions: AgentQuestion[];
  expiresAt: string;
}

export type ChatMessage =
  | UserMessage
  | AssistantMessage
  | SystemMessage
  | ToolMessage;

export type AppPhase = "loading" | "token-required" | "error" | "ready";

export type SettingsTab = "general" | "models";

/** One model row in a provider batch save from the settings panel. */
export interface LlmProviderModelSaveInput {
  /** Existing profile backing this model, when it has one. */
  profileId?: string;
  model: string;
  contextWindow: number | null;
  maxTokens: number | null;
  thinking: boolean;
  /** Levels offered for this model; always includes `default`. */
  reasoningEfforts: ReasoningEffort[];
  /** Level selected for this model. */
  reasoningEffort: ReasoningEffort;
  /** Per-million-token rates; null leaves the model unpriced. */
  pricing: ModelPricing | null;
}

/**
 * A provider card save: all of one provider's models, the shared fields, and
 * the profiles its editor no longer shows. Providers are grouped in the UI
 * over profiles keyed by Base URL + model, so one card write is several
 * profile writes plus any deletions.
 */
export interface LlmProviderSaveInput {
  providerId: string;
  baseUrl: string;
  /** New key typed in the card; omitted keeps the saved key. */
  apiKey?: string;
  /** Remove the saved key from every profile in the provider. */
  clearApiKey?: boolean;
  /** Saved profile used to inherit the key for newly added models. */
  profileId?: string;
  timeoutMs: number;
  /** Profiles removed in the editor; deleted before the model writes land. */
  removeProfileIds: string[];
  models: LlmProviderModelSaveInput[];
  /**
   * Profile to reactivate after the writes. Editing a provider that is not in
   * use should not move the composer onto one of its models just because the
   * save path activates what it writes.
   */
  restoreActiveProfileId?: string;
}

export interface FileViewerTarget {
  path: string;
  type: "file" | "directory";
}

export interface FileViewerTab {
  path: string;
  type: "file";
}

interface UiState {
  sidebarOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  auditOpen: boolean;
  paperLibraryOpen: boolean;
  schedulePanelOpen: boolean;
  scheduleEmailSettingsOpen: boolean;
  fileViewerOpen: boolean;
  fileViewerTarget: FileViewerTarget | null;
  fileViewerTabs: FileViewerTab[];
  rightPanelTab: "files" | "agents";
  selectedAgentTaskId: string | null;
  /** Subagent task ids whose right-panel tabs the user closed. */
  closedAgentTaskIds: string[];
}

interface Notification {
  id: number;
  kind: "info" | "error";
  message: string;
}

export interface AppState {
  phase: AppPhase;
  /** Which of the two independent UIs is active. */
  mode: SessionKind;
  error: string | null;
  notification: Notification | null;
  sessions: Session[];
  currentSessionId: string | null;
  messages: Record<string, ChatMessage[]>;
  approvals: ApprovalRequest[];
  /** Pending ask_user_question calls across agent runs. */
  questions: PendingQuestion[];
  settings: Settings | null;
  llmSettings: LlmSettingsPublic | null;
  searchSettings: SearchSettingsPublic | null;
  agentSettings: AgentSettingsPublic | null;
  sandbox: SandboxStatus | null;
  dev: boolean;
  audit: AuditEvent[];
  /** Per-session chat request in flight, including before the first token. */
  chatBusy: Record<string, boolean>;
  /** Per-session agent run in flight. */
  agentBusy: Record<string, boolean>;
  /** Durable delegated agent tasks, keyed by task id. */
  agentTasks: Record<string, AgentTask>;
  /** Per-session paper run in flight. */
  paperBusy: Record<string, boolean>;
  /** Per-session schedule run in flight. */
  scheduleBusy: Record<string, boolean>;
  /**
   * Draft messages submitted during a run, shown above the composer until
   * they are steered or sent as the next turn.
   */
  queuedMessages: Record<string, QueuedMessage[]>;
  /** A chat session creation request is in flight. */
  chatCreating: boolean;
  /** A paper session creation request is in flight. */
  paperCreating: boolean;
  /** A schedule session creation request is in flight. */
  scheduleCreating: boolean;
  /** Global schedule store snapshot for the current week. */
  scheduleOverview: ScheduleOverview | null;
  scheduleLoading: boolean;
  scheduleEmailSettings: ScheduleEmailSettingsPublic | null;
  /** Filtered library view used by the drawer. */
  papers: PaperRecord[];
  /** Every paper seen so far, regardless of the active library filter. */
  paperIndex: Record<string, PaperRecord>;
  paperTotal: number;
  paperTags: string[];
  paperCollections: string[];
  paperLoading: boolean;
  paperUploading: boolean;
  paperDetailId: string | null;
  paperQuery: {
    query: string;
    status: PaperReadStatus | "";
    tag: string;
    collection: string;
    sort: "added" | "published" | "title" | "lastRead";
  };
  ui: UiState;
  /** Increments when another surface asks the composer's workspace menu to open. */
  workspaceMenuRequest: number;

  init(): Promise<void>;
  setToken(token: string): Promise<void>;
  setMode(mode: SessionKind): void;
  selectSession(id: string): void;
  ensureSessionLoaded(sessionId: string): Promise<void>;
  ensureMessagesLoaded(
    sessionId: string,
    options?: { refresh?: boolean },
  ): Promise<void>;
  loadAgentTasks(sessionId?: string): Promise<void>;
  cancelAgentTask(taskId: string): Promise<void>;
  createSession(workspaceRoot: string, title?: string): Promise<boolean>;
  createChatSession(title?: string): Promise<boolean>;
  createPaperSession(title?: string): Promise<boolean>;
  createScheduleSession(title?: string): Promise<boolean>;
  deleteSession(sessionId: string): Promise<boolean>;
  /** Delete every Code session bound to a workspace, removing the workspace. */
  deleteWorkspace(workspaceRoot: string): Promise<boolean>;
  updatePermissions(mode: SandboxMode, confirmRisk?: boolean): Promise<boolean>;
  decideApproval(approvalId: string, decision: ApprovalDecision): Promise<void>;
  answerQuestion(
    questionId: string,
    answers: AgentQuestionAnswer[],
  ): Promise<void>;
  sendChat(text: string, images?: readonly ChatImage[]): Promise<void>;
  cancelChat(): void;
  sendAgent(text: string, images?: readonly ChatImage[]): Promise<void>;
  cancelAgent(): void;
  sendPaper(text: string, images?: readonly ChatImage[]): Promise<void>;
  cancelPaper(): void;
  sendSchedule(text: string, images?: readonly ChatImage[]): Promise<void>;
  cancelSchedule(): void;
  /** Queue a draft above the composer instead of sending it now. */
  queueDraft(text: string, images?: readonly ChatImage[]): void;
  /** Drop one queued message. */
  removeQueuedMessage(id: string): void;
  /** Rewrite one queued message in place. */
  editQueuedMessage(id: string, text: string): void;
  /**
   * Send one queued message now: steer into the running turn when it is
   * still running, otherwise start the next turn with it.
   */
  sendQueuedMessage(id: string): Promise<boolean>;
  loadScheduleOverview(startDate?: string): Promise<void>;
  updateSchedulePreferences(
    input: SchedulePreferencesUpdateInput,
  ): Promise<boolean>;
  createScheduleFixedEvent(input: ScheduleFixedEventInput): Promise<boolean>;
  updateScheduleFixedEvent(
    eventId: string,
    input: ScheduleFixedEventInput,
  ): Promise<boolean>;
  deleteScheduleFixedEvent(eventId: string): Promise<boolean>;
  updateScheduleTask(taskId: string, input: ScheduleTaskInput): Promise<boolean>;
  deleteScheduleTask(taskId: string): Promise<boolean>;
  loadScheduleEmailSettings(): Promise<void>;
  saveScheduleEmailSettings(
    input: ScheduleEmailSettingsInput,
  ): Promise<boolean>;
  testScheduleEmail(
    input: ScheduleEmailTestInput,
  ): Promise<ScheduleEmailTestResult>;
  sendScheduleEmailNow(startDate?: string, days?: number): Promise<boolean>;
  openSchedulePanel(): void;
  closeSchedulePanel(): void;
  openScheduleEmailSettings(): void;
  closeScheduleEmailSettings(): void;
  loadPapers(): Promise<void>;
  addPaperByArxiv(ref: string): Promise<PaperRecord | null>;
  addPaperByRef(ref: {
    arxivId?: string;
    doi?: string;
    semanticScholarId?: string;
    openAlexId?: string;
    url?: string;
  }): Promise<PaperRecord | null>;
  updatePaper(paperId: string, patch: PaperUpdateInput): Promise<boolean>;
  deletePaper(paperId: string): Promise<boolean>;
  uploadPaper(file: File): Promise<boolean>;
  extractPaper(paperId: string): Promise<boolean>;
  addPaperToContext(paperId: string): Promise<boolean>;
  removePaperFromContext(paperId: string): Promise<boolean>;
  openPaperDetail(paperId: string): void;
  closePaperDetail(): void;
  openPaperLibrary(): void;
  closePaperLibrary(): void;
  setPaperQuery(patch: Partial<AppState["paperQuery"]>): void;
  saveLlmSettings(input: LlmSettingsInput): Promise<boolean>;
  /** Save one provider card as a batch of model profiles, reporting failures inline. */
  saveLlmProvider(
    input: LlmProviderSaveInput,
  ): Promise<{ ok: boolean; error?: string }>;
  activateLlmProfile(profileId: string): Promise<boolean>;
  /** Change only one session's model/thinking overrides. */
  updateSessionLlm(
    sessionId: string,
    input: SessionLlmUpdateInput,
  ): Promise<boolean>;
  /** Change the active profile's thinking mode / reasoning effort. */
  setLlmThinking(
    thinking: boolean,
    effort?: ReasoningEffort,
  ): Promise<boolean>;
  deleteLlmProfile(profileId: string): Promise<boolean>;
  /** Delete several profiles (one provider) with a single notification. */
  deleteLlmProfiles(
    profileIds: string[],
  ): Promise<{ ok: boolean; error?: string }>;
  testLlm(input: LlmTestInput): Promise<LlmTestResult>;
  saveSearchSettings(input: SearchSettingsInput): Promise<boolean>;
  testSearch(input: SearchTestInput): Promise<SearchTestResult>;
  saveAgentSettings(input: AgentSettingsInput): Promise<boolean>;
  refreshAudit(): Promise<void>;
  saveDefaultPreset(mode: SandboxMode): Promise<boolean>;
  notify(kind: Notification["kind"], message: string): void;
  clearNotification(): void;
  toggleSidebar(): void;
  closeSidebar(): void;
  /** Start a Code session in the current workspace, or open the picker. */
  newAgentSession(): Promise<void>;
  /** Ask the composer's workspace menu to open (empty Code state). */
  requestWorkspaceMenu(): void;
  openSettings(tab?: SettingsTab): void;
  closeSettings(): void;
  openLlmSettings(): void;
  openAudit(): void;
  closeAudit(): void;
  openFileViewer(target?: FileViewerTarget): void;
  selectFileViewerTab(path: string): void;
  closeFileViewerTab(path: string): void;
  closeFileViewer(): void;
  toggleFileViewer(): void;
  openAgentTaskPanel(taskId?: string): void;
  selectAgentTask(taskId: string): void;
  closeAgentTaskTab(taskId: string): void;
}

const MODE_KEY = "codefly.mode";
const CURRENT_SESSION_KEYS: Record<SessionKind, string> = {
  chat: "codefly.currentSession.chat",
  agent: "codefly.currentSession.agent",
  paper: "codefly.currentSession.paper",
  schedule: "codefly.currentSession.schedule",
};
/** Key written before chat and agent were split; still read for agent mode. */
const LEGACY_CURRENT_SESSION_KEY = "codefly.currentSession";

const chatAborters = new Map<string, AbortController>();
const agentAborters = new Map<string, AbortController>();
const paperAborters = new Map<string, AbortController>();
const scheduleAborters = new Map<string, AbortController>();
const loadedSessionIds = new Set<string>();
const deletedSessionIds = new Set<string>();

function abortersForKind(kind: SessionKind): Map<string, AbortController> {
  if (kind === "chat") return chatAborters;
  if (kind === "agent") return agentAborters;
  if (kind === "paper") return paperAborters;
  return scheduleAborters;
}

/** Child sessions belong to delegated tasks; their completion is silent. */
function isSubagentSession(state: AppState, sessionId: string): boolean {
  const session = state.sessions.find((candidate) => candidate.id === sessionId);
  if (session?.kind === "agent" && session.origin === "subagent") return true;
  return Object.values(state.agentTasks).some(
    (task) => task.childSessionId === sessionId,
  );
}

function isSessionBusy(
  state: AppState,
  sessionId: string,
  kind: SessionKind,
): boolean {
  if (kind === "chat") return state.chatBusy[sessionId] === true;
  if (kind === "agent") return state.agentBusy[sessionId] === true;
  if (kind === "paper") return state.paperBusy[sessionId] === true;
  return state.scheduleBusy[sessionId] === true;
}

function withBusyFlag(
  state: AppState,
  kind: SessionKind,
  sessionId: string,
  busy: boolean,
): Partial<AppState> {
  if (kind === "chat") {
    return { chatBusy: { ...state.chatBusy, [sessionId]: busy } };
  }
  if (kind === "agent") {
    return { agentBusy: { ...state.agentBusy, [sessionId]: busy } };
  }
  if (kind === "paper") {
    return { paperBusy: { ...state.paperBusy, [sessionId]: busy } };
  }
  return { scheduleBusy: { ...state.scheduleBusy, [sessionId]: busy } };
}

function readStoredSessionId(kind: SessionKind): string | null {
  try {
    const stored = localStorage.getItem(CURRENT_SESSION_KEYS[kind]);
    if (stored !== null) return stored;
    if (kind === "agent") {
      return localStorage.getItem(LEGACY_CURRENT_SESSION_KEY);
    }
  } catch {
    // localStorage can be unavailable; selection still works in memory.
  }
  return null;
}

function storeCurrentSessionId(kind: SessionKind, id: string | null): void {
  try {
    if (id === null) localStorage.removeItem(CURRENT_SESSION_KEYS[kind]);
    else localStorage.setItem(CURRENT_SESSION_KEYS[kind], id);
  } catch {
    // Ignore storage failures.
  }
}

function readStoredMode(): SessionKind {
  if (typeof window !== "undefined") {
    const hash = window.location.hash.replace(/^#\/?/, "");
    if (hash === "code") return "agent";
    if (hash === "agent") {
      // Legacy links keep working; the visible URL uses the new name.
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#/code`,
      );
      return "agent";
    }
    if (hash === "chat" || hash === "paper" || hash === "schedule") return hash;
  }
  try {
    const stored = localStorage.getItem(MODE_KEY);
    if (
      stored === "chat" ||
      stored === "agent" ||
      stored === "paper" ||
      stored === "schedule"
    ) {
      return stored;
    }
  } catch {
    // Ignore storage failures.
  }
  return "agent";
}

function writeStoredMode(mode: SessionKind): void {
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    // Ignore storage failures.
  }
  if (typeof window === "undefined") return;
  const hashMode = mode === "agent" ? "code" : mode;
  const next = `${window.location.pathname}${window.location.search}#/${hashMode}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) {
    window.history.replaceState(null, "", next);
  }
}

function sessionMatchesMode(session: Session, mode: SessionKind): boolean {
  return session.kind === mode && session.origin !== "subagent";
}

function sessionLlmConfigured(
  state: AppState,
  session: Session | undefined,
): boolean {
  if (
    session?.llmProfileId != null &&
    state.llmSettings?.profiles.some(
      (profile) => profile.id === session.llmProfileId,
    )
  ) {
    return true;
  }
  return Boolean(state.llmSettings?.configured);
}

type Setter = (updater: (state: AppState) => Partial<AppState>) => void;
type Getter = () => AppState;

function withMessages(
  state: AppState,
  sessionId: string,
  updater: (list: ChatMessage[]) => ChatMessage[],
): Partial<AppState> {
  return {
    messages: {
      ...state.messages,
      [sessionId]: updater(state.messages[sessionId] ?? []),
    },
  };
}

function patchAssistant(
  state: AppState,
  sessionId: string,
  messageId: string,
  updater: (message: AssistantMessage) => AssistantMessage,
): Partial<AppState> {
  return withMessages(state, sessionId, (list) => {
    // Streaming deltas almost always target the newest message; scan backward
    // and copy once instead of mapping every message in long transcripts.
    let index = -1;
    for (let cursor = list.length - 1; cursor >= 0; cursor -= 1) {
      const message = list[cursor]!;
      if (message.id === messageId && message.kind === "assistant") {
        index = cursor;
        break;
      }
    }
    if (index < 0) return list;
    const next = list.slice();
    next[index] = updater(list[index] as AssistantMessage);
    return next;
  });
}

function upsertPaper(list: PaperRecord[], paper: PaperRecord): PaperRecord[] {
  const index = list.findIndex((candidate) => candidate.id === paper.id);
  if (index < 0) return [paper, ...list];
  const next = [...list];
  next[index] = paper;
  return next;
}

function systemMessage(text: string): SystemMessage {
  return { id: uid(), kind: "system", text, createdAt: Date.now() };
}

function storedToUi(record: ChatMessageRecord, live = false): ChatMessage | null {
  const parsed = Date.parse(record.createdAt);
  const createdAt = Number.isNaN(parsed) ? Date.now() : parsed;
  const parsedUpdated = Date.parse(record.updatedAt);
  const updatedAt = Number.isNaN(parsedUpdated) ? createdAt : parsedUpdated;
  if (record.role === "user") {
    return {
      id: record.id,
      kind: "user",
      text: record.content,
      images: record.images,
      createdAt,
      updatedAt,
    };
  }
  if (record.role === "assistant") {
    const interrupted = record.status === "streaming" && !live;
    return {
      id: record.id,
      kind: "assistant",
      text: record.content,
      reasoning: record.reasoning,
      streaming: live && record.status === "streaming",
      error: record.status === "error" ? record.error : undefined,
      cancelled: record.status === "cancelled" || interrupted,
      model: record.model,
      usage: record.usage,
      cost: record.cost,
      durationMs: record.durationMs,
      firstTokenMs: record.firstTokenMs,
      toolCalls: record.toolCalls,
      createdAt,
      updatedAt,
    };
  }
  if (record.role === "tool") {
    const status =
      record.status === "streaming"
        ? "running"
        : record.status === "error"
          ? "error"
          : record.status === "cancelled"
            ? "cancelled"
            : "complete";
    return {
      id: record.id,
      kind: "tool",
      toolCallId: record.toolCallId ?? "",
      toolName: record.toolName ?? "tool",
      arguments: record.toolArguments ?? "",
      content: record.content,
      status,
      meta: record.meta,
      createdAt,
      updatedAt,
    };
  }
  return null;
}

function settleStreaming(
  state: AppState,
  sessionId: string,
  update: { error?: string; cancelled?: boolean },
): Partial<AppState> {
  return withMessages(state, sessionId, (list) =>
    list.map((message) =>
      message.kind === "assistant" && message.streaming
        ? {
            ...message,
            streaming: false,
            ...(update.error !== undefined ? { error: update.error } : {}),
            ...(update.cancelled ? { cancelled: true } : {}),
          }
        : message,
    ),
  );
}

function settleAgentStreaming(
  state: AppState,
  sessionId: string,
  update: { error?: string; cancelled?: boolean },
): Partial<AppState> {
  return withMessages(state, sessionId, (list) =>
    list.map((message) => {
      if (message.kind === "assistant" && message.streaming) {
        return {
          ...message,
          streaming: false,
          ...(update.error !== undefined ? { error: update.error } : {}),
          ...(update.cancelled ? { cancelled: true } : {}),
        };
      }
      if (message.kind === "tool" && message.status === "running") {
        return {
          ...message,
          status: update.cancelled ? "cancelled" : "error",
          content: message.content || update.error || "",
        };
      }
      return message;
    }),
  );
}

function upsertStoredMessage(
  state: AppState,
  sessionId: string,
  record: ChatMessageRecord,
  live = true,
): Partial<AppState> {
  return upsertStoredMessages(state, sessionId, [record], live);
}

function upsertStoredMessages(
  state: AppState,
  sessionId: string,
  records: ChatMessageRecord[],
  live = true,
): Partial<AppState> {
  return withMessages(state, sessionId, (list) => {
    const next = [...list];
    for (const record of records) {
      const message = storedToUi(record, live);
      if (!message) continue;
      let index = -1;
      for (let cursor = next.length - 1; cursor >= 0; cursor -= 1) {
        if (next[cursor]!.id === message.id) {
          index = cursor;
          break;
        }
      }
      if (index < 0) next.push(message);
      else next[index] = { ...next[index], ...message } as ChatMessage;
    }
    return next;
  });
}

interface RunStreamContext {
  finished: boolean;
  holdQueue: boolean;
  approvalsAdded: Set<string>;
}

export function agentTasksForSession(
  state: AppState,
  session: AgentSession | PaperSession | ScheduleSession,
): AgentTask[] {
  const rootSessionId = session.rootSessionId ?? session.id;
  return Object.values(state.agentTasks).filter(
    (task) => task.rootSessionId === rootSessionId,
  );
}

function currentDelegationSession(
  state: AppState,
): AgentSession | PaperSession | ScheduleSession | null {
  const current = state.sessions.find(
    (candidate) => candidate.id === state.currentSessionId,
  );
  return current !== undefined && current.kind !== "chat" ? current : null;
}

function collectSessionTreeIds(
  sessions: readonly Session[],
  rootId: string,
): Set<string> {
  const ids = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const session of sessions) {
      if (ids.has(session.id)) continue;
      if (
        session.parentSessionId !== undefined &&
        ids.has(session.parentSessionId)
      ) {
        ids.add(session.id);
        changed = true;
      }
    }
  }
  return ids;
}

function taskTouchesSessions(
  task: AgentTask,
  sessionIds: ReadonlySet<string>,
): boolean {
  return (
    sessionIds.has(task.rootSessionId) ||
    sessionIds.has(task.parentSessionId) ||
    sessionIds.has(task.childSessionId)
  );
}

/** Session ids the server deletes together with rootId, including task children. */
function collectRemovedSessionIds(
  state: AppState,
  rootId: string,
): Set<string> {
  const ids = collectSessionTreeIds(state.sessions, rootId);
  for (const task of Object.values(state.agentTasks)) {
    if (!taskTouchesSessions(task, ids)) continue;
    ids.add(task.childSessionId);
    for (const id of collectSessionTreeIds(state.sessions, task.childSessionId)) {
      ids.add(id);
    }
  }
  return ids;
}

function sessionTreeIsBusy(
  state: AppState,
  sessionIds: ReadonlySet<string>,
): boolean {
  for (const id of sessionIds) {
    if (
      state.chatBusy[id] ||
      state.agentBusy[id] ||
      state.paperBusy[id] ||
      state.scheduleBusy[id] ||
      chatAborters.has(id) ||
      agentAborters.has(id) ||
      paperAborters.has(id) ||
      scheduleAborters.has(id)
    ) {
      return true;
    }
  }
  return Object.values(state.agentTasks).some(
    (task) =>
      (task.status === "pending" || task.status === "running") &&
      taskTouchesSessions(task, sessionIds),
  );
}

export function preferredAgentTask(
  tasks: readonly AgentTask[],
): AgentTask | undefined {
  return tasks.find((task) => task.result?.output) ?? tasks[0];
}

export const useAppStore = create<AppState>()((set, get) => {
  /**
   * Send the oldest queued message as the next turn once the current one has
   * finished. Only the viewing session is flushed: another session's run must
   * not pull its queue into a view the user left.
   */
  const flushQueued = (sessionId: string): void => {
    const state = get();
    if (state.currentSessionId !== sessionId) return;
    const session = state.sessions.find(
      (candidate) => candidate.id === sessionId,
    );
    if (!sessionLlmConfigured(state, session)) return;
    const next = (state.queuedMessages[sessionId] ?? [])[0];
    if (!session || session.kind === "chat" || !next) return;

    set((current) => ({
      queuedMessages: {
        ...current.queuedMessages,
        [sessionId]: (current.queuedMessages[sessionId] ?? []).slice(1),
      },
    }));
    if (session.kind === "agent") void get().sendAgent(next.text, next.images);
    else if (session.kind === "paper") void get().sendPaper(next.text, next.images);
    else void get().sendSchedule(next.text, next.images);
  };

  /**
   * Child sessions are created on the server when a delegation starts; the
   * task event only carries their id. Fetch the session metadata lazily so the
   * embedded timeline can render it like any other Code conversation.
   */
  const sessionLoads = new Map<string, Promise<void>>();
  const ensureSessionLoadedInternal = (sessionId: string): Promise<void> => {
    if (get().sessions.some((session) => session.id === sessionId)) {
      return Promise.resolve();
    }
    const pending = sessionLoads.get(sessionId);
    if (pending !== undefined) return pending;
    const load = api
      .getSession(sessionId)
      .then(({ session }) => {
        if (deletedSessionIds.has(session.id)) return;
        set((current) => {
          const exists = current.sessions.some(
            (candidate) => candidate.id === session.id,
          );
          return {
            sessions: exists
              ? current.sessions.map((candidate) =>
                  candidate.id === session.id ? session : candidate,
                )
              : [...current.sessions, session],
          };
        });
      })
      .catch(() => {
        // A deleted or unavailable child session is simply not cached.
      })
      .finally(() => {
        sessionLoads.delete(sessionId);
      });
    sessionLoads.set(sessionId, load);
    return load;
  };

  const applyChatEvent = (
    sessionId: string,
    event: ChatEvent,
    ctx: RunStreamContext,
  ): void => {
    if (event.type === "chat.started") {
      set((current) =>
        upsertStoredMessages(current, sessionId, [
          event.userMessage,
          event.assistantMessage,
        ]),
      );
    } else if (event.type === "chat.delta") {
      set((current) =>
        patchAssistant(current, sessionId, event.messageId, (message) => ({
          ...message,
          text: message.text + event.data,
        })),
      );
    } else if (event.type === "chat.reasoning") {
      set((current) =>
        patchAssistant(current, sessionId, event.messageId, (message) => ({
          ...message,
          reasoning: (message.reasoning ?? "") + event.data,
        })),
      );
    } else if (event.type === "chat.done") {
      ctx.finished = true;
      set((current) =>
        patchAssistant(current, sessionId, event.message.id, (message) => ({
          ...message,
          text: event.message.content || message.text,
          streaming: false,
          error: undefined,
          cancelled: false,
          model: event.message.model,
          usage: event.message.usage ?? event.usage ?? message.usage,
          cost: event.message.cost ?? message.cost,
          durationMs: event.message.durationMs ?? message.durationMs,
          firstTokenMs: event.message.firstTokenMs ?? message.firstTokenMs,
        })),
      );
      dingWhenAway();
    } else if (event.type === "chat.error") {
      ctx.finished = true;
      if (event.messageId === "") {
        get().notify("error", event.message);
      } else {
        set((current) =>
          patchAssistant(current, sessionId, event.messageId, (message) => ({
            ...message,
            streaming: false,
            error: event.message,
            cancelled: false,
          })),
        );
      }
      dingWhenAway();
    } else if (event.type === "session.updated") {
      set((current) => ({
        sessions: current.sessions.map((session) =>
          session.id === event.session.id ? event.session : session,
        ),
      }));
    }
  };

  const applyAgentEvent = (
    sessionId: string,
    event: AgentEvent,
    ctx: RunStreamContext,
  ): void => {
    switch (event.type) {
      case "agent.started":
        set((current) =>
          upsertStoredMessage(current, sessionId, event.userMessage),
        );
        break;
      case "agent.steered":
        // The model reached a step boundary and picked up the steered
        // message; the transcript already shows it from the steer call.
        set((current) =>
          upsertStoredMessage(current, sessionId, event.message),
        );
        break;
      case "agent.step":
        set((current) =>
          upsertStoredMessage(current, sessionId, event.message, true),
        );
        break;
      case "agent.delta":
        set((current) =>
          patchAssistant(current, sessionId, event.messageId, (message) => ({
            ...message,
            text: message.text + event.data,
          })),
        );
        break;
      case "agent.reasoning":
        set((current) =>
          patchAssistant(current, sessionId, event.messageId, (message) => ({
            ...message,
            reasoning: (message.reasoning ?? "") + event.data,
          })),
        );
        break;
      case "agent.message":
        set((current) =>
          upsertStoredMessage(current, sessionId, event.message),
        );
        break;
      case "agent.tool.started":
      case "agent.tool.finished":
        set((current) =>
          upsertStoredMessage(current, sessionId, event.message),
        );
        break;
      case "agent.tool.progress":
        set((current) =>
          withMessages(current, sessionId, (list) =>
            list.map((message) =>
              message.kind === "tool" && message.id === event.messageId
                ? { ...message, progress: event.data }
                : message,
            ),
          ),
        );
        break;
      case "agent.approval_required": {
        const approval: ApprovalRequest = {
          id: event.approvalId,
          kind: event.kind,
          toolName: event.kind === "fs" ? "write_file" : "run_command",
          sessionId: event.sessionId ?? sessionId,
          execId: event.execId,
          currentMode: event.currentMode,
          requestedMode: event.requestedMode,
          command: event.command,
          path: event.path,
          justification: event.justification,
          createdAt: new Date().toISOString(),
          expiresAt: event.expiresAt,
        };
        ctx.approvalsAdded.add(approval.id);
        set((current) => ({
          approvals: [
            ...current.approvals.filter(
              (candidate) => candidate.id !== approval.id,
            ),
            approval,
          ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        }));
        // The run is blocked on the user's approval decision.
        dingWhenAway();
        break;
      }
      case "agent.approval_decided":
        set((current) => ({
          approvals: current.approvals.filter(
            (candidate) => candidate.id !== event.approvalId,
          ),
        }));
        break;
      case "agent.todo.updated":
        set((current) =>
          withMessages(current, sessionId, (list) =>
            list.map((message) =>
              message.kind === "tool" && message.id === event.messageId
                ? {
                    ...message,
                    meta: {
                      ...message.meta,
                      kind: "todo",
                      todos: event.todos as TodoItem[],
                    },
                  }
                : message,
            ),
          ),
        );
        break;
      case "agent.question_required": {
        const pending: PendingQuestion = {
          id: event.questionId,
          sessionId: event.sessionId ?? sessionId,
          toolCallId: event.toolCallId,
          messageId: event.messageId,
          questions: event.questions,
          expiresAt: event.expiresAt,
        };
        set((current) => ({
          questions: [
            ...current.questions.filter(
              (candidate) => candidate.id !== pending.id,
            ),
            pending,
          ],
        }));
        // The run is paused waiting for the user's answers.
        dingWhenAway();
        break;
      }
      case "agent.question_answered":
        set((current) => ({
          questions: current.questions.filter(
            (question) => question.id !== event.questionId,
          ),
        }));
        break;
      case "agent.delegation.started":
      case "agent.delegation.updated":
      case "agent.delegation.finished":
        set((current) => ({
          agentTasks: {
            ...current.agentTasks,
            [event.task.id]: event.task,
          },
        }));
        void ensureSessionLoadedInternal(event.task.childSessionId);
        if (event.type === "agent.delegation.finished") {
          // While the child stream is attached its events already produced
          // the final transcript. Otherwise re-read the persisted records so
          // a previously opened panel shows the completed turn.
          const childSessionId = event.task.childSessionId;
          if (
            loadedSessionIds.has(childSessionId) &&
            !agentAborters.has(childSessionId)
          ) {
            void get().ensureMessagesLoaded(childSessionId, { refresh: true });
          }
        }
        break;
      case "agent.done":
        ctx.finished = true;
        set((current) =>
          upsertStoredMessage(current, sessionId, event.message),
        );
        if (!isSubagentSession(get(), sessionId)) dingWhenAway();
        break;
      case "agent.error": {
        ctx.finished = true;
        const messageId = event.messageId;
        if (messageId) {
          set((current) =>
            patchAssistant(current, sessionId, messageId, (message) => ({
              ...message,
              streaming: false,
              error: event.message,
            })),
          );
        } else {
          get().notify("error", event.message);
        }
        if (!isSubagentSession(get(), sessionId)) dingWhenAway();
        break;
      }
      case "session.updated":
        set((current) => ({
          sessions: current.sessions.map((candidate) =>
            candidate.id === event.session.id ? event.session : candidate,
          ),
        }));
        break;
    }
  };

  const finalizeChatRun = (sessionId: string): void => {
    chatAborters.delete(sessionId);
    set((current) => withBusyFlag(current, "chat", sessionId, false));
  };

  const finalizeToolRun = (
    sessionId: string,
    kind: "agent" | "paper" | "schedule",
    ctx: RunStreamContext,
  ): void => {
    abortersForKind(kind).delete(sessionId);
    if (kind === "agent") {
      set((current) => ({
        ...withBusyFlag(current, kind, sessionId, false),
        questions: current.questions.filter(
          (question) => question.sessionId !== sessionId,
        ),
        ...(ctx.approvalsAdded.size > 0
          ? {
          approvals: current.approvals.filter(
            (approval) =>
              !ctx.approvalsAdded.has(approval.id) ||
              approval.sessionId !== sessionId,
          ),
            }
          : {}),
      }));
    } else if (kind === "paper") {
      set((current) => withBusyFlag(current, kind, sessionId, false));
    } else {
      set((current) => ({
        ...withBusyFlag(current, kind, sessionId, false),
        questions: current.questions.filter(
          (question) => question.sessionId !== sessionId,
        ),
      }));
      void get().loadScheduleOverview();
    }
    if (ctx.finished && !ctx.holdQueue) flushQueued(sessionId);
  };

  const refreshSessionMessages = async (sessionId: string): Promise<void> => {
    try {
      const { messages: records, activeRun } = await api.messages(sessionId);
      const ui = records
        .map((record) => storedToUi(record, activeRun !== null))
        .filter((message): message is ChatMessage => message !== null);
      set((state) => ({
        messages: { ...state.messages, [sessionId]: ui },
        ...(activeRun !== null
          ? withBusyFlag(state, activeRun, sessionId, true)
          : {}),
      }));
    } catch {
      // Keep the transcript already built from replayed events.
    }
  };

  /**
   * Reattach to a turn still running on the server (for example after a
   * browser refresh). The server replays buffered events from the start of
   * the run, rebuilding the same transcript the original stream produced,
   * and then keeps streaming live updates.
   */
  const attachActiveRun = async (
    sessionId: string,
    kind: SessionKind,
  ): Promise<void> => {
    const aborters = abortersForKind(kind);
    if (aborters.has(sessionId)) return;
    const controller = new AbortController();
    aborters.set(sessionId, controller);
    if (!isSessionBusy(get(), sessionId, kind)) {
      set((current) => withBusyFlag(current, kind, sessionId, true));
    }
    const ctx: RunStreamContext = {
      finished: false,
      holdQueue: false,
      approvalsAdded: new Set(),
    };
    try {
      const streamed = await streamSse<AgentEvent | ChatEvent>({
        url: `/api/sessions/${sessionId}/run`,
        method: "GET",
        signal: controller.signal,
        onEvent: (event) => {
          if (kind === "chat") {
            applyChatEvent(sessionId, event as ChatEvent, ctx);
          } else {
            applyAgentEvent(sessionId, event as AgentEvent, ctx);
          }
        },
      });
      if (!streamed) {
        // The run finished between loading messages and attaching.
        await refreshSessionMessages(sessionId);
      } else if (!ctx.finished) {
        ctx.holdQueue = true;
        if (kind === "chat") {
          set((current) =>
            settleStreaming(current, sessionId, { cancelled: true }),
          );
        } else {
          set((current) =>
            settleAgentStreaming(current, sessionId, { cancelled: true }),
          );
        }
        if (!isSubagentSession(get(), sessionId)) dingWhenAway();
      }
    } catch (error) {
      if (isAbortError(error)) {
        ctx.holdQueue = true;
        if (!ctx.finished) {
          if (kind === "chat") {
            set((current) =>
              settleStreaming(current, sessionId, { cancelled: true }),
            );
          } else {
            set((current) =>
              settleAgentStreaming(current, sessionId, { cancelled: true }),
            );
          }
        }
      } else {
        const message = asApiError(error).message;
        if (kind === "chat") {
          set((current) =>
            settleStreaming(current, sessionId, { error: message }),
          );
        } else {
          set((current) =>
            settleAgentStreaming(current, sessionId, { error: message }),
          );
        }
        get().notify("error", message);
        if (!isSubagentSession(get(), sessionId)) dingWhenAway();
      }
    } finally {
      if (kind === "chat") finalizeChatRun(sessionId);
      else finalizeToolRun(sessionId, kind, ctx);
    }
  };

  /**
   * Shared streaming loop for Agent, paper and schedule sessions. Their SSE
   * event contract is identical; only the endpoint and busy bookkeeping differ.
   */
  const streamToolRun = async (
    kind: "agent" | "paper" | "schedule",
    text: string,
    images: readonly ChatImage[] = [],
  ): Promise<void> => {
    const state = get();
    const sessionId = state.currentSessionId;
    if (!sessionId) return;
    const session = state.sessions.find((candidate) => candidate.id === sessionId);
    if (!session || session.kind !== kind) return;
    const content = text.trim();
    if (!content && images.length === 0) return;

    if (!sessionLlmConfigured(state, session)) {
      get().notify(
        "info",
        kind === "paper"
          ? "论文助手需要先配置模型 API"
          : kind === "schedule"
            ? "日程助手需要先配置模型 API"
            : "Code 需要先配置模型 API",
      );
      get().openLlmSettings();
      return;
    }
    if (
      state.chatBusy[sessionId] ||
      state.agentBusy[sessionId] ||
      state.paperBusy[sessionId] ||
      state.scheduleBusy[sessionId] ||
      chatAborters.has(sessionId) ||
      agentAborters.has(sessionId) ||
      paperAborters.has(sessionId) ||
      scheduleAborters.has(sessionId)
    ) {
      get().notify("info", "当前会话正在执行回合，请等待结束或先停止");
      return;
    }

    const controller = new AbortController();
    abortersForKind(kind).set(sessionId, controller);
    set((current) => withBusyFlag(current, kind, sessionId, true));

    const ctx: RunStreamContext = {
      finished: false,
      holdQueue: false,
      approvalsAdded: new Set(),
    };
    try {
      await streamSse<AgentEvent>({
        url: `/api/sessions/${sessionId}/${kind}`,
        method: "POST",
        body: {
          message: content,
          ...(images.length > 0 ? { images: [...images] } : {}),
        },
        signal: controller.signal,
        onEvent: (event) => applyAgentEvent(sessionId, event, ctx),
      });

      if (!ctx.finished) {
        ctx.holdQueue = true;
        set((current) =>
          settleAgentStreaming(current, sessionId, { cancelled: true }),
        );
        // The stream ended without agent.done/agent.error — abnormal stop.
        dingWhenAway();
      }
    } catch (error) {
      if (isAbortError(error)) {
        ctx.holdQueue = true;
        if (!ctx.finished) {
          set((current) =>
            settleAgentStreaming(current, sessionId, { cancelled: true }),
          );
        }
      } else {
        const message = asApiError(error).message;
        set((current) =>
          settleAgentStreaming(current, sessionId, { error: message }),
        );
        get().notify("error", message);
        dingWhenAway();
      }
    } finally {
      finalizeToolRun(sessionId, kind, ctx);
    }
  };

  /**
   * Insert a message into the running turn instead of starting a new one.
   * The server persists it and delivers it at the next step boundary; the
   * transcript shows it right away. Returns false when the turn has already
   * ended.
   */
  const steerRun = async (
    text: string,
    images: readonly ChatImage[] = [],
  ): Promise<boolean> => {
    const sessionId = get().currentSessionId;
    const content = text.trim();
    if (!sessionId || (!content && images.length === 0)) return false;
    try {
      const result = await api.steerRun(sessionId, content, images);
      if (!result.accepted) return false;
      set((current) =>
        upsertStoredMessage(current, sessionId, result.message),
      );
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  };

  return {
  phase: "loading",
  mode: readStoredMode(),
  error: null,
  notification: null,
  sessions: [],
  currentSessionId: null,
  messages: {},
  approvals: [],
  questions: [],
  settings: null,
  llmSettings: null,
  searchSettings: null,
  agentSettings: null,
  sandbox: null,
  dev: false,
  audit: [],
  chatBusy: {},
  agentBusy: {},
  agentTasks: {},
  paperBusy: {},
  scheduleBusy: {},
  queuedMessages: {},
  chatCreating: false,
  paperCreating: false,
  scheduleCreating: false,
  scheduleOverview: null,
  scheduleLoading: false,
  scheduleEmailSettings: null,
  papers: [],
  paperIndex: {},
  paperTotal: 0,
  paperTags: [],
  paperCollections: [],
  paperLoading: false,
  paperUploading: false,
  paperDetailId: null,
  paperQuery: {
    query: "",
    status: "",
    tag: "",
    collection: "",
    sort: "added",
  },
  ui: {
    sidebarOpen: false,
    settingsOpen: false,
    settingsTab: "general",
    auditOpen: false,
    paperLibraryOpen: false,
    schedulePanelOpen: false,
    scheduleEmailSettingsOpen: false,
    fileViewerOpen: false,
    fileViewerTarget: null,
    fileViewerTabs: [],
    rightPanelTab: "files",
    selectedAgentTaskId: null,
    closedAgentTaskIds: [],
  },
  workspaceMenuRequest: 0,

  init: async () => {
    // Token auth is optional on the server, so do not gate on a stored token:
    // try the API and fall back to the token screen only on a 401.
    set({ phase: "loading", error: null });
    try {
      const [
        health,
        sessionsResponse,
        activeRunsResponse,
        settingsResponse,
        llmResponse,
        searchResponse,
        agentResponse,
        paperResponse,
        paperTagResponse,
        scheduleResponse,
        scheduleEmailResponse,
      ] = await Promise.all([
        api.health(),
        api.listSessions(),
        api.listActiveRuns(),
        api.getSettings(),
        api.getLlmSettings(),
        api.getSearchSettings(),
        api.getAgentSettings(),
        api.listPapers({ limit: 200 }),
        api.paperTags(),
        api.scheduleOverview(),
        api.getScheduleEmailSettings(),
      ]);

      const sessions = sessionsResponse.sessions;
      const chatBusy: Record<string, boolean> = {};
      const agentBusy: Record<string, boolean> = {};
      const paperBusy: Record<string, boolean> = {};
      const scheduleBusy: Record<string, boolean> = {};
      for (const run of activeRunsResponse.runs) {
        const target =
          run.kind === "chat"
            ? chatBusy
            : run.kind === "agent"
              ? agentBusy
              : run.kind === "paper"
                ? paperBusy
                : scheduleBusy;
        target[run.sessionId] = true;
      }
      const mode = readStoredMode();
      const remembered = readStoredSessionId(mode);
      const candidates = sessions.filter((session) =>
        sessionMatchesMode(session, mode),
      );
      const current =
        sessions.find(
          (session) =>
            session.id === get().currentSessionId &&
            sessionMatchesMode(session, mode),
        )?.id ??
        candidates.find((session) => session.id === remembered)?.id ??
        candidates[0]?.id ??
        null;

      set({
        phase: "ready",
        mode,
        error: null,
        sessions,
        currentSessionId: current,
        ui: {
          ...get().ui,
          fileViewerOpen: false,
          fileViewerTarget: null,
          fileViewerTabs: [],
        },
        settings: settingsResponse.settings,
        llmSettings: llmResponse.settings,
        searchSettings: searchResponse.settings,
        agentSettings: agentResponse.settings,
        papers: paperResponse.papers,
        paperIndex: Object.fromEntries(
          paperResponse.papers.map((paper) => [paper.id, paper]),
        ),
        paperTotal: paperResponse.total,
        paperTags: paperTagResponse.tags,
        paperCollections: paperTagResponse.collections,
        scheduleOverview: scheduleResponse.overview,
        scheduleEmailSettings: scheduleEmailResponse.settings,
        sandbox: health.sandbox,
        dev: health.dev,
        chatBusy,
        agentBusy,
        paperBusy,
        scheduleBusy,
      });
      writeStoredMode(mode);

      if (current) {
        storeCurrentSessionId(mode, current);
        void get().ensureMessagesLoaded(current);
      }
      void get().loadAgentTasks();
    } catch (error) {
      const apiError = asApiError(error);
      if (apiError.status === 401) {
        const hadToken = getToken() !== null;
        clearToken();
        set({
          phase: "token-required",
          error: hadToken ? "令牌无效或已过期，请重新输入。" : null,
        });
      } else {
        set({ phase: "error", error: apiError.message });
      }
    }
  },

  setToken: async (token: string) => {
    saveToken(token);
    await get().init();
  },

  setMode: (mode: SessionKind) => {
    const state = get();
    if (state.mode === mode) {
      set({ ui: { ...state.ui, sidebarOpen: false } });
      if (mode === "schedule") void get().loadScheduleOverview();
      return;
    }

    writeStoredMode(mode);
    const candidates = state.sessions.filter((session) =>
      sessionMatchesMode(session, mode),
    );
    const remembered = readStoredSessionId(mode);
    const current =
      candidates.find((session) => session.id === remembered)?.id ??
      candidates[0]?.id ??
      null;

    set({
      mode,
      currentSessionId: current,
      ui: {
        ...state.ui,
        sidebarOpen: false,
        fileViewerOpen: false,
        fileViewerTarget: null,
        fileViewerTabs: [],
      },
    });
    if (current) {
      storeCurrentSessionId(mode, current);
      void get().ensureMessagesLoaded(current);
    }
    if (mode === "schedule") void get().loadScheduleOverview();
  },

  selectSession: (id: string) => {
    const session = get().sessions.find((candidate) => candidate.id === id);
    if (!session || session.kind !== get().mode) return;
    storeCurrentSessionId(session.kind, id);
    set({
      currentSessionId: id,
      ui: {
        ...get().ui,
        sidebarOpen: false,
        fileViewerOpen: false,
        fileViewerTarget: null,
        fileViewerTabs: [],
      },
    });
    void get().ensureMessagesLoaded(id);
  },

  ensureSessionLoaded: (sessionId: string) =>
    ensureSessionLoadedInternal(sessionId),

  ensureMessagesLoaded: async (
    sessionId: string,
    options?: { refresh?: boolean },
  ) => {
    const refresh = options?.refresh === true;
    await ensureSessionLoadedInternal(sessionId);
    if (refresh || !loadedSessionIds.has(sessionId)) {
      if (!refresh) loadedSessionIds.add(sessionId);
      try {
        const { messages: records, activeRun } = await api.messages(sessionId);
        const ui = records
          .map((record) => storedToUi(record, activeRun !== null))
          .filter((message): message is ChatMessage => message !== null);

        if (refresh) {
          set((state) => ({
            messages: { ...state.messages, [sessionId]: ui },
            ...(activeRun !== null
              ? withBusyFlag(state, activeRun, sessionId, true)
              : {}),
          }));
        } else {
          set((state) => {
            const existing = state.messages[sessionId] ?? [];
            const existingIds = new Set(existing.map((message) => message.id));
            const older = ui.filter((message) => !existingIds.has(message.id));
            return {
              messages: { ...state.messages, [sessionId]: [...older, ...existing] },
              ...(activeRun !== null
                ? withBusyFlag(state, activeRun, sessionId, true)
                : {}),
            };
          });
        }
        loadedSessionIds.add(sessionId);
      } catch (error) {
        if (!refresh) loadedSessionIds.delete(sessionId);
        get().notify(
          "error",
          `加载聊天记录失败：${asApiError(error).message}`,
        );
        return;
      }
    }

    const state = get();
    const session = state.sessions.find(
      (candidate) => candidate.id === sessionId,
    );
    if (!session) return;
    const delegatedActive = Object.values(state.agentTasks).some(
      (task) =>
        task.childSessionId === sessionId &&
        (task.status === "pending" || task.status === "running"),
    );
    if (
      (isSessionBusy(state, sessionId, session.kind) || delegatedActive) &&
      !abortersForKind(session.kind).has(sessionId)
    ) {
      void attachActiveRun(sessionId, session.kind);
    }
  },

  loadAgentTasks: async (sessionId?: string) => {
    try {
      const { tasks } = await api.listAgentTasks(sessionId);
      set((state) => ({
        agentTasks: {
          ...state.agentTasks,
          ...Object.fromEntries(
            tasks.map((task) => {
              const current = state.agentTasks[task.id];
              return [
                task.id,
                current !== undefined && current.updatedAt > task.updatedAt
                  ? current
                  : task,
              ] as const;
            }),
          ),
        },
      }));
      const childSessionIds = [
        ...new Set(tasks.map((task) => task.childSessionId)),
      ];
      await Promise.all(
        childSessionIds.map((childSessionId) =>
          ensureSessionLoadedInternal(childSessionId),
        ),
      );
    } catch {
      // Task cards can still use the metadata embedded in tool messages.
    }
  },

  cancelAgentTask: async (taskId: string) => {
    try {
      const { task } = await api.cancelAgentTask(taskId);
      set((state) => ({
        agentTasks: { ...state.agentTasks, [task.id]: task },
      }));
    } catch (error) {
      get().notify("error", asApiError(error).message);
    }
  },

  createSession: async (workspaceRoot: string, title?: string) => {
    try {
      const { session } = await api.createSession({
        kind: "agent",
        workspaceRoot,
        title,
      });
      loadedSessionIds.add(session.id);
      set((state) => ({
        sessions: [session, ...state.sessions],
        currentSessionId: session.id,
        messages: { ...state.messages, [session.id]: [] },
        ui: {
          ...state.ui,
          sidebarOpen: false,
          fileViewerOpen: false,
          fileViewerTarget: null,
          fileViewerTabs: [],
        },
      }));
      storeCurrentSessionId("agent", session.id);
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  createChatSession: async (title?: string) => {
    if (get().chatCreating) return false;
    set({ chatCreating: true });
    try {
      const { session } = await api.createSession({ kind: "chat", title });
      loadedSessionIds.add(session.id);
      set((state) => ({
        sessions: [session, ...state.sessions],
        currentSessionId: session.id,
        chatCreating: false,
        messages: { ...state.messages, [session.id]: [] },
        ui: {
          ...state.ui,
          sidebarOpen: false,
          fileViewerOpen: false,
          fileViewerTarget: null,
          fileViewerTabs: [],
        },
      }));
      storeCurrentSessionId("chat", session.id);
      return true;
    } catch (error) {
      set({ chatCreating: false });
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  createPaperSession: async (title?: string) => {
    if (get().paperCreating) return false;
    set({ paperCreating: true });
    try {
      const { session } = await api.createSession({ kind: "paper", title });
      loadedSessionIds.add(session.id);
      set((state) => ({
        sessions: [session, ...state.sessions],
        currentSessionId: session.id,
        paperCreating: false,
        messages: { ...state.messages, [session.id]: [] },
        ui: {
          ...state.ui,
          sidebarOpen: false,
          fileViewerOpen: false,
          fileViewerTarget: null,
          fileViewerTabs: [],
        },
      }));
      storeCurrentSessionId("paper", session.id);
      return true;
    } catch (error) {
      set({ paperCreating: false });
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  createScheduleSession: async (title?: string) => {
    if (get().scheduleCreating) return false;
    set({ scheduleCreating: true });
    try {
      const { session } = await api.createSession({ kind: "schedule", title });
      loadedSessionIds.add(session.id);
      set((state) => ({
        sessions: [session, ...state.sessions],
        currentSessionId: session.id,
        scheduleCreating: false,
        messages: { ...state.messages, [session.id]: [] },
        ui: {
          ...state.ui,
          sidebarOpen: false,
          fileViewerOpen: false,
          fileViewerTarget: null,
          fileViewerTabs: [],
        },
      }));
      storeCurrentSessionId("schedule", session.id);
      void get().loadScheduleOverview();
      return true;
    } catch (error) {
      set({ scheduleCreating: false });
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  deleteSession: async (sessionId: string) => {
    const state = get();
    const target = state.sessions.find((session) => session.id === sessionId);
    if (!target) return false;
    const removedIds = collectRemovedSessionIds(state, sessionId);
    if (sessionTreeIsBusy(state, removedIds)) {
      get().notify("info", "当前会话或子任务正在执行回合，请先停止后再删除");
      return false;
    }

    try {
      await api.deleteSession(sessionId);
    } catch (error) {
      const apiError = asApiError(error);
      if (apiError.code !== "SESSION_NOT_FOUND") {
        get().notify("error", apiError.message);
        return false;
      }
    }

    for (const id of removedIds) {
      loadedSessionIds.delete(id);
      deletedSessionIds.add(id);
      sessionLoads.delete(id);
    }
    const currentState = get();
    const wasCurrent =
      currentState.currentSessionId !== null &&
      removedIds.has(currentState.currentSessionId);
    const remaining = currentState.sessions.filter(
      (session) => !removedIds.has(session.id),
    );
    const nextId = wasCurrent
      ? (remaining.find((session) =>
          sessionMatchesMode(session, target.kind),
        )?.id ?? null)
      : currentState.currentSessionId;
    const removedTaskIds = new Set(
      Object.entries(currentState.agentTasks)
        .filter(([, task]) => taskTouchesSessions(task, removedIds))
        .map(([id]) => id),
    );

    set((current) => {
      const messages = { ...current.messages };
      const chatBusy = { ...current.chatBusy };
      const agentBusy = { ...current.agentBusy };
      const paperBusy = { ...current.paperBusy };
      const scheduleBusy = { ...current.scheduleBusy };
      const queuedMessages = { ...current.queuedMessages };
      for (const id of removedIds) {
        delete messages[id];
        delete chatBusy[id];
        delete agentBusy[id];
        delete paperBusy[id];
        delete scheduleBusy[id];
        delete queuedMessages[id];
      }
      const agentTasks = { ...current.agentTasks };
      for (const id of removedTaskIds) delete agentTasks[id];
      const selectedAgentTaskId =
        current.ui.selectedAgentTaskId !== null &&
        removedTaskIds.has(current.ui.selectedAgentTaskId)
          ? null
          : current.ui.selectedAgentTaskId;
      return {
        sessions: current.sessions.filter(
          (session) => !removedIds.has(session.id),
        ),
        currentSessionId: nextId,
        messages,
        chatBusy,
        agentBusy,
        paperBusy,
        scheduleBusy,
        queuedMessages,
        agentTasks,
        approvals: current.approvals.filter(
          (approval) => !removedIds.has(approval.sessionId),
        ),
        questions: current.questions.filter(
          (question) => !removedIds.has(question.sessionId),
        ),
        ui: {
          ...current.ui,
          selectedAgentTaskId,
          closedAgentTaskIds: current.ui.closedAgentTaskIds.filter(
            (id) => !removedTaskIds.has(id),
          ),
          ...(wasCurrent
            ? {
                fileViewerOpen: false,
                fileViewerTarget: null,
                fileViewerTabs: [],
              }
            : {}),
        },
      };
    });

    if (wasCurrent) storeCurrentSessionId(target.kind, nextId);

    if (nextId) void get().ensureMessagesLoaded(nextId);
    get().notify("info", "会话已删除");
    return true;
  },

  deleteWorkspace: async (workspaceRoot: string) => {
    const state = get();
    const targets = state.sessions.filter(
      (session) =>
        session.kind === "agent" &&
        session.workspaceRoot === workspaceRoot &&
        session.origin !== "subagent",
    );
    if (targets.length === 0) return false;

    const removedIds = new Set<string>();
    for (const session of targets) {
      for (const id of collectRemovedSessionIds(state, session.id)) {
        removedIds.add(id);
      }
    }
    if (sessionTreeIsBusy(state, removedIds)) {
      get().notify(
        "info",
        "工作区内有会话正在执行回合，请先停止后再删除",
      );
      return false;
    }

    for (const session of targets) {
      const deleted = await get().deleteSession(session.id);
      if (!deleted) return false;
    }
    get().notify("info", `工作区已删除（${targets.length} 个会话）`);
    return true;
  },

  updatePermissions: async (mode: SandboxMode, confirmRisk?: boolean) => {
    const state = get();
    const session = state.sessions.find(
      (candidate) => candidate.id === state.currentSessionId,
    );
    if (!session || session.kind !== "agent") return false;
    try {
      const { session: updated } = await api.updatePermissions(session.id, {
        mode,
        confirmRisk: confirmRisk === true ? true : undefined,
      });
      set((current) => ({
        sessions: current.sessions.map((candidate) =>
          candidate.id === updated.id ? updated : candidate,
        ),
        ...withMessages(current, updated.id, (list) => [
          ...list,
          systemMessage(`权限已切换为「${MODE_LABEL[updated.mode]}」`),
        ]),
      }));
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  decideApproval: async (approvalId: string, decision: ApprovalDecision) => {
    const approval = get().approvals.find((candidate) => candidate.id === approvalId);
    if (!approval) return;
    try {
      await api.decideAgentApproval(approvalId, decision);
      set((state) => ({
        approvals: state.approvals.filter((candidate) => candidate.id !== approvalId),
      }));
    } catch (error) {
      const apiError = asApiError(error);
      get().notify("error", apiError.message);
      if (apiError.code === "APPROVAL_NOT_PENDING") {
        set((state) => ({
          approvals: state.approvals.filter((candidate) => candidate.id !== approvalId),
        }));
      }
    }
  },
  answerQuestion: async (
    questionId: string,
    answers: AgentQuestionAnswer[],
  ) => {
    try {
      await api.answerQuestion(questionId, answers);
      set((state) => ({
        questions: state.questions.filter(
          (candidate) => candidate.id !== questionId,
        ),
      }));
    } catch (error) {
      const apiError = asApiError(error);
      get().notify("error", apiError.message);
      if (apiError.code === "QUESTION_NOT_PENDING") {
        set((state) => ({
          questions: state.questions.filter(
            (candidate) => candidate.id !== questionId,
          ),
        }));
      }
    }
  },

  sendChat: async (text: string, images: readonly ChatImage[] = []) => {
    const state = get();
    const sessionId = state.currentSessionId;
    if (!sessionId) return;
    const session = state.sessions.find((candidate) => candidate.id === sessionId);
    if (!session || session.kind !== "chat") return;
    const content = text.trim();
    if (!content && images.length === 0) return;

    if (!sessionLlmConfigured(state, session)) {
      get().notify("info", "聊天需要先配置模型 API");
      get().openLlmSettings();
      return;
    }
    if (
      state.chatBusy[sessionId] ||
      state.agentBusy[sessionId] ||
      state.paperBusy[sessionId] ||
      state.scheduleBusy[sessionId] ||
      chatAborters.has(sessionId) ||
      agentAborters.has(sessionId) ||
      paperAborters.has(sessionId) ||
      scheduleAborters.has(sessionId)
    ) {
      get().notify("info", "当前会话正在执行回合，请等待结束或先停止");
      return;
    }

    const controller = new AbortController();
    chatAborters.set(sessionId, controller);
    set((current) => withBusyFlag(current, "chat", sessionId, true));

    const ctx: RunStreamContext = {
      finished: false,
      holdQueue: false,
      approvalsAdded: new Set(),
    };
    try {
      await streamSse<ChatEvent>({
        url: `/api/sessions/${sessionId}/chat`,
        method: "POST",
        body: {
          message: content,
          ...(images.length > 0 ? { images: [...images] } : {}),
        },
        signal: controller.signal,
        onEvent: (event) => applyChatEvent(sessionId, event, ctx),
      });

      if (!ctx.finished) {
        set((current) =>
          settleStreaming(current, sessionId, { cancelled: true }),
        );
        // The stream ended without chat.done/chat.error — abnormal stop.
        dingWhenAway();
      }
    } catch (error) {
      if (isAbortError(error)) {
        if (!ctx.finished) {
          set((current) =>
            settleStreaming(current, sessionId, { cancelled: true }),
          );
        }
      } else {
        const message = asApiError(error).message;
        set((current) => settleStreaming(current, sessionId, { error: message }));
        get().notify("error", message);
        dingWhenAway();
      }
    } finally {
      finalizeChatRun(sessionId);
    }
  },

  cancelChat: () => {
    const sessionId = get().currentSessionId;
    if (!sessionId) return;
    // Ask the server to abort the upstream model request as well; closing the
    // SSE connection is not always observed by every proxy hop.
    void api.cancelRun(sessionId).catch(() => undefined);
    chatAborters.get(sessionId)?.abort();
  },

  saveLlmSettings: async (input: LlmSettingsInput) => {
    try {
      const { settings } = await api.updateLlmSettings(input);
      set({ llmSettings: settings });
      get().notify("info", "模型配置已保存");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  saveLlmProvider: async (input: LlmProviderSaveInput) => {
    // A provider card maps onto profiles keyed by Base URL + model. Model
    // writes land first and removals after, so a failed write never leaves
    // the provider short of the profiles that were never replaced. The last
    // write activates its profile, so the caller orders models to keep the
    // previous active one when it still exists.
    try {
      let settings = get().llmSettings;
      for (const model of input.models) {
        const profileId = model.profileId ?? input.profileId;
        const result = await api.updateLlmSettings({
          providerId: input.providerId,
          baseUrl: input.baseUrl,
          model: model.model,
          contextWindow: model.contextWindow,
          maxTokens: model.maxTokens,
          thinking: model.thinking,
          reasoningEfforts: model.reasoningEfforts,
          reasoningEffort: model.reasoningEffort,
          pricing: model.pricing,
          timeoutMs: input.timeoutMs,
          ...(input.apiKey !== undefined && input.apiKey !== ""
            ? { apiKey: input.apiKey }
            : {}),
          ...(input.clearApiKey === true ? { clearApiKey: true } : {}),
          ...(profileId !== undefined ? { profileId } : {}),
        });
        settings = result.settings;
      }
      for (const profileId of input.removeProfileIds) {
        const result = await api.deleteLlmProfile(profileId);
        settings = result.settings;
      }
      if (input.restoreActiveProfileId !== undefined) {
        const result = await api.activateLlmProfile(
          input.restoreActiveProfileId,
        );
        settings = result.settings;
      }
      if (settings !== null) set({ llmSettings: settings });
      get().notify("info", "模型配置已保存");
      return { ok: true };
    } catch (error) {
      // A batch can fail halfway; resync so the panel reflects what landed.
      try {
        const { settings } = await api.getLlmSettings();
        set({ llmSettings: settings });
      } catch {
        // Keep the last known snapshot.
      }
      return { ok: false, error: asApiError(error).message };
    }
  },

  updateSessionLlm: async (sessionId, input) => {
    try {
      const { session } = await api.updateSessionLlm(sessionId, input);
      set((current) => ({
        sessions: current.sessions.map((candidate) =>
          candidate.id === session.id ? session : candidate,
        ),
      }));
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  activateLlmProfile: async (profileId: string) => {
    try {
      const { settings } = await api.activateLlmProfile(profileId);
      set({ llmSettings: settings });
      get().notify("info", `已切换到 ${settings.model}`);
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  setLlmThinking: async (thinking: boolean, effort?: ReasoningEffort) => {
    const active = get().llmSettings?.profiles.find(
      (profile) => profile.active,
    );
    if (active === undefined) return false;
    try {
      const { settings } = await api.updateLlmSettings({
        providerId: active.providerId,
        baseUrl: active.baseUrl,
        model: active.model,
        profileId: active.id,
        thinking,
        ...(effort !== undefined ? { reasoningEffort: effort } : {}),
      });
      set({ llmSettings: settings });
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  deleteLlmProfile: async (profileId: string) => {
    try {
      const { settings } = await api.deleteLlmProfile(profileId);
      set({ llmSettings: settings });
      get().notify("info", "模型配置已删除");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  deleteLlmProfiles: async (profileIds: string[]) => {
    try {
      let settings = get().llmSettings;
      for (const profileId of profileIds) {
        const result = await api.deleteLlmProfile(profileId);
        settings = result.settings;
      }
      if (settings !== null) set({ llmSettings: settings });
      get().notify("info", "模型提供商已删除");
      return { ok: true };
    } catch (error) {
      try {
        const { settings } = await api.getLlmSettings();
        set({ llmSettings: settings });
      } catch {
        // Keep the last known snapshot.
      }
      return { ok: false, error: asApiError(error).message };
    }
  },

  testLlm: async (input: LlmTestInput) => {
    return api.testLlm(input);
  },

  saveSearchSettings: async (input: SearchSettingsInput) => {
    try {
      const { settings } = await api.updateSearchSettings(input);
      set({ searchSettings: settings });
      get().notify("info", "搜索 API 配置已保存");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  testSearch: async (input: SearchTestInput) => {
    return api.testSearch(input);
  },

  sendAgent: (text: string, images: readonly ChatImage[] = []) =>
    streamToolRun("agent", text, images),

  cancelAgent: () => {
    const sessionId = get().currentSessionId;
    if (!sessionId) return;
    // Same as chat: stop the server-side run even if the stream close is
    // swallowed, so the model request and any running tool are cancelled.
    void api.cancelRun(sessionId).catch(() => undefined);
    agentAborters.get(sessionId)?.abort();
  },

  sendPaper: (text: string, images: readonly ChatImage[] = []) =>
    streamToolRun("paper", text, images),

  cancelPaper: () => {
    const sessionId = get().currentSessionId;
    if (!sessionId) return;
    void api.cancelRun(sessionId).catch(() => undefined);
    paperAborters.get(sessionId)?.abort();
  },

  sendSchedule: (text: string, images: readonly ChatImage[] = []) =>
    streamToolRun("schedule", text, images),

  cancelSchedule: () => {
    const sessionId = get().currentSessionId;
    if (!sessionId) return;
    void api.cancelRun(sessionId).catch(() => undefined);
    scheduleAborters.get(sessionId)?.abort();
  },

  queueDraft: (text: string, images: readonly ChatImage[] = []) => {
    const sessionId = get().currentSessionId;
    const content = text.trim();
    const session = get().sessions.find(
      (candidate) => candidate.id === sessionId,
    );
    if (
      !sessionId ||
      !session ||
      session.kind === "chat" ||
      (!content && images.length === 0)
    )
      return;
    set((current) => ({
      queuedMessages: {
        ...current.queuedMessages,
        [sessionId]: [
          ...(current.queuedMessages[sessionId] ?? []),
          {
            id: uid(),
            text: content,
            ...(images.length > 0 ? { images: [...images] } : {}),
            createdAt: Date.now(),
          },
        ],
      },
    }));
  },

  removeQueuedMessage: (id: string) => {
    const sessionId = get().currentSessionId;
    if (!sessionId) return;
    set((current) => ({
      queuedMessages: {
        ...current.queuedMessages,
        [sessionId]: (current.queuedMessages[sessionId] ?? []).filter(
          (message) => message.id !== id,
        ),
      },
    }));
  },

  editQueuedMessage: (id: string, text: string) => {
    const sessionId = get().currentSessionId;
    const content = text.trim();
    if (!sessionId) return;
    const item = (get().queuedMessages[sessionId] ?? []).find(
      (message) => message.id === id,
    );
    if (!item || (!content && (item.images?.length ?? 0) === 0)) return;
    set((current) => ({
      queuedMessages: {
        ...current.queuedMessages,
        [sessionId]: (current.queuedMessages[sessionId] ?? []).map((message) =>
          message.id === id ? { ...message, text: content } : message,
        ),
      },
    }));
  },

  sendQueuedMessage: async (id: string) => {
    const state = get();
    const sessionId = state.currentSessionId;
    const session = state.sessions.find(
      (candidate) => candidate.id === sessionId,
    );
    const item = (sessionId ? state.queuedMessages[sessionId] : undefined)
      ?.find((candidate) => candidate.id === id);
    if (!sessionId || !session || session.kind === "chat" || !item) {
      return false;
    }
    if (!sessionLlmConfigured(state, session)) {
      get().notify("info", "需要先配置模型 API");
      get().openLlmSettings();
      return false;
    }

    const busy = Boolean(
      state.chatBusy[sessionId] ||
        state.agentBusy[sessionId] ||
        state.paperBusy[sessionId] ||
        state.scheduleBusy[sessionId],
    );
    // Remove the row before awaiting so a concurrent auto-flush cannot send
    // the same message twice.
    set((current) => ({
      queuedMessages: {
        ...current.queuedMessages,
        [sessionId]: (current.queuedMessages[sessionId] ?? []).filter(
          (message) => message.id !== id,
        ),
      },
    }));

    if (busy) {
      if (await steerRun(item.text, item.images)) return true;
      // The turn ended between the click and the request: put it back so it
      // can be sent as the next turn instead of being dropped.
      set((current) => ({
        queuedMessages: {
          ...current.queuedMessages,
          [sessionId]: [item, ...(current.queuedMessages[sessionId] ?? [])],
        },
      }));
      get().notify("info", "当前回合已结束，消息已保留在排队列表");
      return false;
    }

    if (session.kind === "agent") await get().sendAgent(item.text, item.images);
    else if (session.kind === "paper") await get().sendPaper(item.text, item.images);
    else await get().sendSchedule(item.text, item.images);
    return true;
  },

  loadScheduleOverview: async (startDate?: string) => {
    set({ scheduleLoading: true });
    try {
      const { overview } = await api.scheduleOverview(startDate);
      set({ scheduleOverview: overview, scheduleLoading: false });
    } catch (error) {
      set({ scheduleLoading: false });
      get().notify("error", asApiError(error).message);
    }
  },

  updateSchedulePreferences: async (input: SchedulePreferencesUpdateInput) => {
    try {
      await api.updateSchedulePreferences(input);
      await get().loadScheduleOverview(get().scheduleOverview?.rangeStart);
      get().notify("info", "排期偏好已保存");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  createScheduleFixedEvent: async (input: ScheduleFixedEventInput) => {
    try {
      await api.createScheduleFixedEvent(input);
      await get().loadScheduleOverview(get().scheduleOverview?.rangeStart);
      get().notify("info", "固定安排已添加");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  updateScheduleFixedEvent: async (
    eventId: string,
    input: ScheduleFixedEventInput,
  ) => {
    try {
      await api.updateScheduleFixedEvent(eventId, input);
      await get().loadScheduleOverview(get().scheduleOverview?.rangeStart);
      get().notify("info", "固定安排已更新");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  deleteScheduleFixedEvent: async (eventId: string) => {
    try {
      await api.deleteScheduleFixedEvent(eventId);
      await get().loadScheduleOverview(get().scheduleOverview?.rangeStart);
      get().notify("info", "固定安排已删除");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  updateScheduleTask: async (taskId: string, input: ScheduleTaskInput) => {
    try {
      await api.updateScheduleTask(taskId, input);
      await get().loadScheduleOverview(get().scheduleOverview?.rangeStart);
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  deleteScheduleTask: async (taskId: string) => {
    try {
      await api.deleteScheduleTask(taskId);
      await get().loadScheduleOverview(get().scheduleOverview?.rangeStart);
      get().notify("info", "任务已删除");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  loadScheduleEmailSettings: async () => {
    try {
      const { settings } = await api.getScheduleEmailSettings();
      set({ scheduleEmailSettings: settings });
    } catch (error) {
      get().notify("error", asApiError(error).message);
    }
  },

  saveScheduleEmailSettings: async (input: ScheduleEmailSettingsInput) => {
    try {
      const { settings } = await api.updateScheduleEmailSettings(input);
      set({ scheduleEmailSettings: settings });
      get().notify("info", "邮件设置已保存");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  testScheduleEmail: async (input: ScheduleEmailTestInput) => {
    const { result } = await api.testScheduleEmail(input);
    return result;
  },

  sendScheduleEmailNow: async (startDate?: string, days?: number) => {
    try {
      const result = await api.sendScheduleEmail(startDate, days);
      get().notify("info", `日程已发送到 ${result.to}`);
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  loadPapers: async () => {
    const query = get().paperQuery;
    set({ paperLoading: true });
    try {
      const [response, tagResponse, allResponse] = await Promise.all([
        api.listPapers({
          query: query.query.trim() || undefined,
          status: query.status || undefined,
          tags: query.tag ? [query.tag] : undefined,
          collection: query.collection || undefined,
          sort: query.sort,
          limit: 200,
        }),
        api.paperTags(),
        api.listPapers({ limit: 200 }),
      ]);
      set((state) => {
        const index = { ...state.paperIndex };
        for (const paper of allResponse.papers) index[paper.id] = paper;
        for (const paper of response.papers) index[paper.id] = paper;
        return {
          papers: response.papers,
          paperIndex: index,
          paperTotal: allResponse.total,
          paperTags: tagResponse.tags,
          paperCollections: tagResponse.collections,
          paperLoading: false,
        };
      });
    } catch (error) {
      set({ paperLoading: false });
      get().notify("error", asApiError(error).message);
    }
  },

  setPaperQuery: (patch) => {
    set((state) => ({ paperQuery: { ...state.paperQuery, ...patch } }));
    void get().loadPapers();
  },

  addPaperByArxiv: async (ref: string) =>
    get().addPaperByRef({ arxivId: ref }),

  addPaperByRef: async (ref: {
    arxivId?: string;
    doi?: string;
    semanticScholarId?: string;
    openAlexId?: string;
    url?: string;
  }) => {
    try {
      const { paper, created } = await api.addPaper(ref);
      set((state) => ({
        papers: upsertPaper(state.papers, paper),
        paperIndex: { ...state.paperIndex, [paper.id]: paper },
        paperTotal: state.paperIndex[paper.id]
          ? state.paperTotal
          : state.paperTotal + 1,
      }));
      get().notify("info", created ? "论文已加入论文库" : "论文已在论文库中");
      void get().loadPapers();
      return paper;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return null;
    }
  },

  updatePaper: async (paperId: string, patch: PaperUpdateInput) => {
    try {
      const { paper } = await api.updatePaper(paperId, patch);
      set((state) => ({
        papers: upsertPaper(state.papers, paper),
        paperIndex: { ...state.paperIndex, [paper.id]: paper },
      }));
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  deletePaper: async (paperId: string) => {
    try {
      await api.deletePaper(paperId);
      set((state) => {
        const paperIndex = { ...state.paperIndex };
        delete paperIndex[paperId];
        return {
          papers: state.papers.filter((paper) => paper.id !== paperId),
          paperIndex,
          paperTotal: Math.max(0, state.paperTotal - 1),
          paperDetailId:
            state.paperDetailId === paperId ? null : state.paperDetailId,
          sessions: state.sessions.map((session) =>
            session.kind === "paper" && session.paperIds.includes(paperId)
              ? {
                  ...session,
                  paperIds: session.paperIds.filter((id) => id !== paperId),
                }
              : session,
          ),
        };
      });
      get().notify("info", "论文已从论文库删除");
      void get().loadPapers();
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  uploadPaper: async (file: File) => {
    set({ paperUploading: true });
    try {
      const form = new FormData();
      form.append("file", file);
      const { paper } = await api.uploadPaper(form);
      set((state) => ({
        papers: upsertPaper(state.papers, paper),
        paperIndex: { ...state.paperIndex, [paper.id]: paper },
        paperTotal: state.paperIndex[paper.id]
          ? state.paperTotal
          : state.paperTotal + 1,
        paperUploading: false,
      }));
      get().notify("info", "PDF 已上传并加入论文库");
      void get().loadPapers();
      return true;
    } catch (error) {
      set({ paperUploading: false });
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  extractPaper: async (paperId: string) => {
    try {
      const { paper } = await api.extractPaper(paperId);
      set((state) => ({
        papers: upsertPaper(state.papers, paper),
        paperIndex: { ...state.paperIndex, [paper.id]: paper },
      }));
      get().notify("info", "PDF 文本解析完成");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  addPaperToContext: async (paperId: string) => {
    const session = get().sessions.find(
      (candidate) => candidate.id === get().currentSessionId,
    );
    if (!session || session.kind !== "paper") {
      get().notify("info", "请先选择或创建一个论文会话");
      return false;
    }
    try {
      const { session: updated } = await api.updatePaperContext(session.id, {
        add: [paperId],
      });
      set((state) => ({
        sessions: state.sessions.map((candidate) =>
          candidate.id === updated.id ? updated : candidate,
        ),
      }));
      get().notify("info", "已加入当前论文上下文");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  removePaperFromContext: async (paperId: string) => {
    const session = get().sessions.find(
      (candidate) => candidate.id === get().currentSessionId,
    );
    if (!session || session.kind !== "paper") return false;
    try {
      const { session: updated } = await api.updatePaperContext(session.id, {
        remove: [paperId],
      });
      set((state) => ({
        sessions: state.sessions.map((candidate) =>
          candidate.id === updated.id ? updated : candidate,
        ),
      }));
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  openPaperDetail: (paperId: string) => {
    set({ paperDetailId: paperId });
  },

  closePaperDetail: () => set({ paperDetailId: null }),

  openPaperLibrary: () => {
    set((state) => ({
      ui: { ...state.ui, paperLibraryOpen: true },
    }));
    void get().loadPapers();
  },

  closePaperLibrary: () =>
    set((state) => ({ ui: { ...state.ui, paperLibraryOpen: false } })),

  openSchedulePanel: () => {
    set((state) => ({
      ui: { ...state.ui, schedulePanelOpen: true },
    }));
    void get().loadScheduleOverview();
  },

  closeSchedulePanel: () =>
    set((state) => ({ ui: { ...state.ui, schedulePanelOpen: false } })),

  openScheduleEmailSettings: () => {
    set((state) => ({
      ui: {
        ...state.ui,
        scheduleEmailSettingsOpen: true,
        settingsOpen: false,
      },
    }));
    void get().loadScheduleEmailSettings();
  },

  closeScheduleEmailSettings: () =>
    set((state) => ({
      ui: { ...state.ui, scheduleEmailSettingsOpen: false },
    })),

  saveAgentSettings: async (input: AgentSettingsInput) => {
    try {
      const { settings } = await api.updateAgentSettings(input);
      set({ agentSettings: settings });
      get().notify("info", "Code 配置已保存");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  refreshAudit: async () => {
    const sessionId = get().currentSessionId;
    if (!sessionId) {
      set({ audit: [] });
      return;
    }
    try {
      const { events } = await api.audit(sessionId);
      set({ audit: events });
    } catch (error) {
      get().notify("error", asApiError(error).message);
    }
  },

  saveDefaultPreset: async (mode: SandboxMode) => {
    try {
      const { settings } = await api.updateSettings(mode);
      set({ settings });
      get().notify("info", "新会话默认权限已更新");
      return true;
    } catch (error) {
      get().notify("error", asApiError(error).message);
      return false;
    }
  },

  notify: (kind, message) => {
    const id = Date.now();
    set({ notification: { id, kind, message } });
    window.setTimeout(() => {
      if (get().notification?.id === id) set({ notification: null });
    }, 5000);
  },

  clearNotification: () => set({ notification: null }),

  toggleSidebar: () =>
    set((state) => ({ ui: { ...state.ui, sidebarOpen: !state.ui.sidebarOpen } })),
  closeSidebar: () =>
    set((state) => ({ ui: { ...state.ui, sidebarOpen: false } })),

  /**
   * New Code session without a modal: start a blank session in the current
   * workspace, or open the composer's workspace picker when there is no
   * workspace yet (deepseek-harness's inline new-session flow).
   */
  newAgentSession: async () => {
    const state = get();
    const current =
      state.sessions.find(
        (session) =>
          session.kind === "agent" &&
          session.id === state.currentSessionId,
      ) ?? state.sessions.find((session) => session.kind === "agent");
    if (current && current.kind === "agent") {
      await get().createSession(current.workspaceRoot);
      return;
    }
    get().requestWorkspaceMenu();
  },

  requestWorkspaceMenu: () =>
    set((state) => ({
      workspaceMenuRequest: state.workspaceMenuRequest + 1,
    })),

  openSettings: (tab = "general") =>
    set((state) => ({
      ui: { ...state.ui, settingsOpen: true, settingsTab: tab },
    })),
  closeSettings: () =>
    set((state) => ({ ui: { ...state.ui, settingsOpen: false } })),
  // Model-config callers land on the Models tab of the unified settings view.
  openLlmSettings: () =>
    set((state) => ({
      ui: {
        ...state.ui,
        settingsOpen: true,
        settingsTab: "models",
        scheduleEmailSettingsOpen: false,
      },
    })),
  openAudit: () => {
    set((state) => ({ ui: { ...state.ui, auditOpen: true } }));
    void get().refreshAudit();
  },
  closeAudit: () => set((state) => ({ ui: { ...state.ui, auditOpen: false } })),
  openFileViewer: (target) =>
    set((state) => {
      const current = state.sessions.find(
        (candidate) => candidate.id === state.currentSessionId,
      );
      const session = current?.kind === "agent" ? current : null;
      const resolved =
        target && session
          ? {
              ...target,
              path: resolveWorkspacePath(session.workspaceRoot, target.path),
            }
          : target;

      if (!resolved) {
        return {
          ui: { ...state.ui, fileViewerOpen: true, rightPanelTab: "files" },
        };
      }
      if (resolved.type === "directory") {
        return {
          ui: {
            ...state.ui,
            fileViewerOpen: true,
            rightPanelTab: "files",
            fileViewerTarget: resolved,
          },
        };
      }

      const tab: FileViewerTab = { path: resolved.path, type: "file" };
      const existing = state.ui.fileViewerTabs.find(
        (candidate) => candidate.path === tab.path,
      );
      return {
        ui: {
          ...state.ui,
          fileViewerOpen: true,
          rightPanelTab: "files",
          fileViewerTarget: existing ?? tab,
          fileViewerTabs: existing
            ? state.ui.fileViewerTabs
            : [...state.ui.fileViewerTabs, tab],
        },
      };
    }),

  selectFileViewerTab: (path) =>
    set((state) => {
      const tab = state.ui.fileViewerTabs.find(
        (candidate) => candidate.path === path,
      );
      if (!tab) return {};
      return {
        ui: {
          ...state.ui,
          fileViewerOpen: true,
          rightPanelTab: "files",
          fileViewerTarget: tab,
        },
      };
    }),

  closeFileViewerTab: (path) =>
    set((state) => {
      const index = state.ui.fileViewerTabs.findIndex(
        (candidate) => candidate.path === path,
      );
      if (index < 0) return {};
      const fileViewerTabs = state.ui.fileViewerTabs.filter(
        (_, candidateIndex) => candidateIndex !== index,
      );
      let fileViewerTarget = state.ui.fileViewerTarget;
      if (fileViewerTarget?.type === "file" && fileViewerTarget.path === path) {
        const nextTab =
          index > 0 ? fileViewerTabs[index - 1] : fileViewerTabs[0];
        fileViewerTarget = nextTab ?? null;
      }
      return { ui: { ...state.ui, fileViewerTabs, fileViewerTarget } };
    }),

  closeFileViewer: () =>
    set((state) => ({ ui: { ...state.ui, fileViewerOpen: false } })),
  toggleFileViewer: () =>
    set((state) => ({
      ui: { ...state.ui, fileViewerOpen: !state.ui.fileViewerOpen },
    })),

  openAgentTaskPanel: (taskId) => {
    const state = get();
    const session = currentDelegationSession(state);
    const tasks = session === null ? [] : agentTasksForSession(state, session);
    const selected =
      tasks.find((task) => task.id === taskId) ??
      tasks.find((task) => task.id === state.ui.selectedAgentTaskId) ??
      preferredAgentTask(tasks);
    const closedAgentTaskIds =
      selected === undefined
        ? state.ui.closedAgentTaskIds
        : state.ui.closedAgentTaskIds.filter((id) => id !== selected.id);
    set((currentState) => ({
      ui: {
        ...currentState.ui,
        fileViewerOpen: true,
        rightPanelTab: "agents",
        selectedAgentTaskId: selected?.id ?? null,
        closedAgentTaskIds,
      },
    }));
    if (session !== null) {
      const rootSessionId = session.rootSessionId ?? session.id;
      void get()
        .loadAgentTasks(session.id)
        .then(() => {
          if (taskId === undefined) return;
          const latest = get();
          const task = latest.agentTasks[taskId];
          const activeSession = currentDelegationSession(latest);
          if (
            task === undefined ||
            activeSession === null ||
            (activeSession.rootSessionId ?? activeSession.id) !== rootSessionId
          ) {
            return;
          }
          if (latest.ui.selectedAgentTaskId === taskId) return;
          set((currentState) => ({
            ui: {
              ...currentState.ui,
              fileViewerOpen: true,
              rightPanelTab: "agents",
              selectedAgentTaskId: taskId,
              closedAgentTaskIds: currentState.ui.closedAgentTaskIds.filter(
                (id) => id !== taskId,
              ),
            },
          }));
          void get().ensureMessagesLoaded(task.childSessionId);
        });
    }
    if (selected !== undefined) {
      void get().ensureMessagesLoaded(selected.childSessionId);
    }
  },

  selectAgentTask: (taskId) => {
    const task = get().agentTasks[taskId];
    if (task === undefined) return;
    set((state) => ({
      ui: {
        ...state.ui,
        selectedAgentTaskId: taskId,
        closedAgentTaskIds: state.ui.closedAgentTaskIds.filter(
          (id) => id !== taskId,
        ),
      },
    }));
    void get().ensureMessagesLoaded(task.childSessionId);
  },

  closeAgentTaskTab: (taskId) => {
    const state = get();
    if (state.ui.closedAgentTaskIds.includes(taskId)) return;
    const closedAgentTaskIds = [...state.ui.closedAgentTaskIds, taskId];
    const closed = new Set(closedAgentTaskIds);
    const session = currentDelegationSession(state);
    const allTasks = session === null ? [] : agentTasksForSession(state, session);
    const sorted = [...allTasks].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const active =
      sorted.find((task) => task.id === state.ui.selectedAgentTaskId) ??
      preferredAgentTask(sorted);
    if (state.ui.rightPanelTab !== "agents" || active?.id !== taskId) {
      set((currentState) => ({
        ui: { ...currentState.ui, closedAgentTaskIds },
      }));
      return;
    }
    const next = preferredAgentTask(
      sorted.filter((task) => !closed.has(task.id)),
    );
    if (next !== undefined) {
      set((currentState) => ({
        ui: {
          ...currentState.ui,
          closedAgentTaskIds,
          selectedAgentTaskId: next.id,
        },
      }));
      void get().ensureMessagesLoaded(next.childSessionId);
      return;
    }
    set((currentState) => ({
      ui: {
        ...currentState.ui,
        closedAgentTaskIds,
        selectedAgentTaskId: null,
        rightPanelTab: "files",
      },
    }));
  },
  };
});

/** True once the user has sent at least one message in the conversation. */
export function hasUserMessage(messages: ChatMessage[] | undefined): boolean {
  return messages?.some((message) => message.kind === "user") ?? false;
}

/** Whether the selected session has loaded its message list. */
export function selectCurrentHasMessages(state: AppState): boolean {
  return selectCurrentMessages(state) !== undefined;
}

/** Boolean view so shells do not re-render on every streamed content delta. */
export function selectCurrentHasUserMessage(state: AppState): boolean {
  return hasUserMessage(selectCurrentMessages(state));
}

/**
 * Number of visible user questions in the selected session. Components that
 * only reserve the question-navigation gutter subscribe to this number instead
 * of the full message array.
 */
export function selectCurrentUserMessageCount(state: AppState): number {
  const messages = selectCurrentMessages(state);
  if (messages === undefined) return 0;
  let count = 0;
  for (const message of messages) {
    if (
      message.kind === "user" &&
      (message.text.trim() !== "" || (message.images?.length ?? 0) > 0)
    ) {
      count += 1;
    }
  }
  return count;
}

export function selectCurrentSession(state: AppState): Session | null {
  return (
    state.sessions.find((session) => session.id === state.currentSessionId) ??
    null
  );
}

export function selectCurrentLlmReady(state: AppState): boolean {
  return sessionLlmConfigured(state, selectCurrentSession(state) ?? undefined);
}

/** True while the selected session has a run in flight, of any kind. */
export function selectCurrentSessionBusy(state: AppState): boolean {
  const id = state.currentSessionId;
  if (id === null) return false;
  return (
    state.chatBusy[id] === true ||
    state.agentBusy[id] === true ||
    state.paperBusy[id] === true ||
    state.scheduleBusy[id] === true
  );
}

export function selectCurrentAgentSession(state: AppState): AgentSession | null {
  const session = selectCurrentSession(state);
  return session?.kind === "agent" ? session : null;
}

export function selectCurrentDelegationSession(
  state: AppState,
): AgentSession | PaperSession | ScheduleSession | null {
  const session = selectCurrentSession(state);
  return session !== null && session.kind !== "chat" ? session : null;
}

export function selectCurrentScheduleSession(
  state: AppState,
): ScheduleSession | null {
  const session = selectCurrentSession(state);
  return session?.kind === "schedule" ? session : null;
}

export function selectCurrentChatSession(state: AppState): ChatSession | null {
  const session = selectCurrentSession(state);
  return session?.kind === "chat" ? session : null;
}

export function selectCurrentPaperSession(state: AppState): PaperSession | null {
  const session = selectCurrentSession(state);
  return session?.kind === "paper" ? session : null;
}

export function selectCurrentMessages(state: AppState): ChatMessage[] | undefined {
  return state.currentSessionId
    ? state.messages[state.currentSessionId]
    : undefined;
}
