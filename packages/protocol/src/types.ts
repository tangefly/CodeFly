/** The three sandbox file-effect modes. */
export const SANDBOX_MODES = [
  "read-only",
  "workspace-write",
  "danger-full-access",
] as const;

export type SandboxMode = (typeof SANDBOX_MODES)[number];

export const APPROVAL_POLICIES = ["ask", "never"] as const;

export type ApprovalPolicy = (typeof APPROVAL_POLICIES)[number];

/** How completely the active sandbox enforces the mode's promises. */
export type Enforcement = "full" | "partial";

export type RunnerName = "bwrap" | "landlock";

export type SandboxProbe = "full" | "partial" | "unusable";

/**
 * Chat sessions are plain model conversations and have no workspace; agent
 * sessions are bound to a workspace and can run tools inside it; paper
 * sessions are bound to the global paper library and can search/read papers;
 * schedule sessions are bound to the global schedule store.
 */
export type SessionKind = "chat" | "agent" | "paper" | "schedule";

interface SessionBase {
  id: string;
  title: string;
  /**
   * How the title was chosen. `default` titles are replaced with an
   * auto-generated summary once the first exchange exists.
   */
  titleSource?: "default" | "user" | "auto";
  mode: SandboxMode;
  approvalPolicy: ApprovalPolicy;
  /** Saved model profile for this session; null inherits the global default. */
  llmProfileId?: string | null;
  /** Per-session thinking override; null/undefined inherits the profile value. */
  llmThinking?: boolean | null;
  /** Per-session reasoning effort override; null/undefined inherits the profile value. */
  llmReasoningEffort?: ReasoningEffort | null;
  createdAt: string;
  updatedAt: string;
  /** The most recent command whose stderr looked like a sandbox denial. */
  lastDenial: DenialRecord | null;
  /** Internal delegation metadata; absent on ordinary user-created sessions. */
  origin?: "user" | "subagent";
  parentSessionId?: string;
  rootSessionId?: string;
  delegationDepth?: number;
}

export interface ChatSession extends SessionBase {
  kind: "chat";
  /** Chat sessions never bind a workspace. */
  workspaceRoot: null;
}

export interface AgentSession extends SessionBase {
  kind: "agent";
  /** Canonical absolute path. Immutable after creation. */
  workspaceRoot: string;
}

export interface PaperSession extends SessionBase {
  kind: "paper";
  /** Paper sessions never bind a filesystem workspace. */
  workspaceRoot: null;
  /** Papers pinned to this conversation's working context. */
  paperIds: string[];
}

export interface ScheduleSession extends SessionBase {
  kind: "schedule";
  /** Schedule sessions never bind a filesystem workspace. */
  workspaceRoot: null;
}

export type Session = ChatSession | AgentSession | PaperSession | ScheduleSession;
/** Sessions that can host delegated child tasks (all tool-using modes). */
export type DelegationSession = AgentSession | PaperSession | ScheduleSession;

/** An LLM turn currently executing on the server. */
export interface ActiveRun {
  sessionId: string;
  kind: SessionKind;
  executionId?: string;
}

export interface DenialRecord {
  command: string;
  mode: SandboxMode;
  at: string;
}

export interface Settings {
  /** Sandbox mode used for newly created sessions. */
  defaultPreset: SandboxMode;
}

export interface SandboxStatus {
  available: boolean;
  runner: RunnerName | null;
  probe: SandboxProbe;
  enforcement: Enforcement | null;
  platform: string;
  details: string;
}

export type ApprovalKind = "exec" | "fs";

export type ApprovalOutcome =
  | "allowed-once"
  | "rejected"
  | "cancelled"
  | "unavailable";

export interface ApprovalRequest {
  id: string;
  kind: ApprovalKind;
  toolName: string;
  sessionId: string;
  execId: string;
  currentMode: SandboxMode;
  requestedMode: SandboxMode;
  command?: string;
  path?: string;
  justification: string;
  createdAt: string;
  expiresAt: string;
}

export type ApprovalDecision = "allow_once" | "deny";

export type ChatRole = "system" | "user" | "assistant" | "tool";

export type ChatMessageStatus = "complete" | "streaming" | "error" | "cancelled";

/** Raster formats accepted for user-provided multimodal input. */
export const CHAT_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;
export type ChatImageMimeType = (typeof CHAT_IMAGE_MIME_TYPES)[number];

/** Keep clipboard drafts and JSON requests bounded to the existing body limit. */
export const CHAT_IMAGE_MAX_COUNT = 4;
export const CHAT_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const CHAT_IMAGE_DATA_URL_MAX_LENGTH = 3_000_000;

/** A user image carried with a chat message. */
export interface ChatImage {
  name?: string;
  mimeType: ChatImageMimeType;
  dataUrl: string;
}

/** Tool calls emitted by the model for an assistant message. */
export interface AgentToolCall {
  id: string;
  name: string;
  /** Raw JSON string exactly as emitted by the provider. */
  arguments: string;
}

export const TODO_STATUSES = ["pending", "in_progress", "completed"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

/** One entry of the model-maintained task list (todo_write). */
export interface TodoItem {
  content: string;
  status: TodoStatus;
}

/** One question shown to the user by ask_user_question. */
export interface AgentQuestionOption {
  label: string;
  description?: string;
}

export interface AgentQuestion {
  id: string;
  question: string;
  header?: string;
  options?: AgentQuestionOption[];
  multiSelect?: boolean;
}

/** The user's answer to one question. Empty selected + no custom means skipped. */
export interface AgentQuestionAnswer {
  id: string;
  selected: string[];
  custom?: string;
}

export type AgentQuestionOutcome = "answered" | "skipped" | "timeout" | "cancelled";

export const AGENT_TASK_STATUSES = [
  "pending",
  "running",
  "completed",
  "failed",
  "cancelled",
  "timeout",
  "interrupted",
] as const;
export type AgentTaskStatus = (typeof AGENT_TASK_STATUSES)[number];

export interface AgentTaskResult {
  output: string;
  stopReason: AgentTaskStatus;
  messageIds: string[];
}

/** Durable identity and lifecycle of one delegated agent execution. */
export interface AgentTask {
  id: string;
  executionId: string;
  rootSessionId: string;
  parentSessionId: string;
  childSessionId: string;
  parentToolCallId?: string;
  title: string;
  status: AgentTaskStatus;
  background: boolean;
  depth: number;
  result?: AgentTaskResult;
  error?: { code: string; message: string };
  outputFile?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  finishedAt?: string;
}

/** Structured display metadata for a persisted tool result. */
export interface AgentToolMeta {
  kind?:
    | "command"
    | "read"
    | "write"
    | "edit"
    | "patch"
    | "list"
    | "grep"
    | "glob"
    | "search"
    | "fetch"
    | "image"
    | "job"
    | "agent"
    | "todo"
    | "question"
    | "arxiv"
    | "scholar"
    | "paper"
    | "library"
    | "schedule"
    | "preferences"
    | "memory"
    | "error";
  command?: string;
  cwd?: string;
  path?: string;
  operation?: string;
  exitCode?: number | null;
  durationMs?: number;
  mode?: SandboxMode;
  stdout?: string;
  stderr?: string;
  bytes?: number;
  replacements?: number;
  edits?: number;
  startLine?: number;
  endLine?: number;
  totalLines?: number;
  pattern?: string;
  matches?: number;
  query?: string;
  resultCount?: number;
  /** web_fetch: request URL, response status and media type. */
  url?: string;
  statusCode?: number;
  contentType?: string;
  /** read_image: decoded image facts plus an inline data URL for UI/model. */
  mime?: string;
  width?: number;
  height?: number;
  imageDataUrl?: string;
  /** Paper tools: paper/arXiv identifiers and reading metadata. */
  paperId?: string;
  arxivId?: string;
  doi?: string;
  venue?: string;
  paperTitle?: string;
  authors?: string[];
  publishedAt?: string | null;
  pageCount?: number;
  pageRange?: string;
  charCount?: number;
  tags?: string[];
  libraryStatus?: PaperReadStatus;
  /** Paper tools: structured result for UI cards (never sent to the model). */
  data?: unknown;
  truncated?: boolean;
  denied?: boolean;
  spillPaths?: string[];
  /** apply_patch / edit_file: unified diff and changed-file summary. */
  diff?: string;
  filesChanged?: number;
  /** Background execution (run_command run_in_background, job_* tools). */
  jobId?: string;
  /** Delegated agent execution (spawn_agent and agent_* tools). */
  taskId?: string;
  childSessionId?: string;
  agentStatus?: AgentTaskStatus;
  running?: boolean;
  startedAt?: string;
  /** todo_write: the complete task list. */
  todos?: TodoItem[];
  /** ask_user_question: questions and the answers that came back. */
  questions?: AgentQuestion[];
  answers?: AgentQuestionAnswer[];
  questionOutcome?: AgentQuestionOutcome;
  /** Read version recorded for a file (mtimeMs:size) when it was read/edited. */
  fileVersion?: string;
  [key: string]: unknown;
}

/** A persisted chat/agent message. Tool-call records reuse this shape. */
export interface ChatMessageRecord {
  id: string;
  sessionId: string;
  role: ChatRole;
  content: string;
  /** User messages can carry raster images alongside their text. */
  images?: ChatImage[];
  /**
   * User messages: ephemeral model context (runtime snapshot, etc.) that
   * preceded this turn in the provider request. Persisted only so later
   * requests replay the exact same prompt prefix for KV-cache reuse; the UI
   * keeps hiding it from the visible transcript.
   */
  contextMessages?: string[];
  status: ChatMessageStatus;
  error?: string;
  model?: string;
  /** Assistant messages: token usage reported by the provider. */
  usage?: ChatUsage;
  /** Assistant messages: cost of this request under the model's pricing. */
  cost?: MessageCost;
  /** Assistant messages: milliseconds from request start to stream end. */
  durationMs?: number;
  /** Assistant messages: milliseconds from request start to first visible delta. */
  firstTokenMs?: number;
  /** Assistant messages: streamed reasoning/thinking text, when the provider returns it. */
  reasoning?: string;
  /** Assistant messages: tool calls requested by the model. */
  toolCalls?: AgentToolCall[];
  /** Tool messages: which assistant tool call this result answers. */
  toolCallId?: string;
  toolName?: string;
  /** Tool messages: raw JSON arguments of the call. */
  toolArguments?: string;
  /** Tool messages: structured display metadata. */
  meta?: AgentToolMeta;
  createdAt: string;
  updatedAt: string;
}

export const AGENT_TOOL_NAMES = [
  "run_command",
  "read_file",
  "write_file",
  "edit_file",
  "apply_patch",
  "list_files",
  "grep",
  "glob",
  "web_search",
  "web_fetch",
  "read_image",
  "job_output",
  "job_list",
  "job_kill",
  "write_stdin",
  "todo_write",
  "ask_user_question",
  "spawn_agent",
  "wait_agent",
  "list_agents",
  "agent_output",
  "agent_send",
  "agent_stop",
] as const;

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

export const DELEGATION_TOOL_NAMES = [
  "spawn_agent",
  "wait_agent",
  "list_agents",
  "agent_output",
  "agent_send",
  "agent_stop",
] as const;
export type DelegationToolName = (typeof DELEGATION_TOOL_NAMES)[number];

/** Tools available to paper sessions. Kept separate from AGENT_TOOL_NAMES. */
export const PAPER_TOOL_NAMES = [
  "arxiv_search",
  "arxiv_get",
  "scholar_search",
  "scholar_get",
  "web_search",
  "paper_outline",
  "paper_read",
  "paper_search",
  "library_add",
  "library_search",
  "library_update",
  "library_export",
  ...DELEGATION_TOOL_NAMES,
] as const;

export type PaperToolName = (typeof PAPER_TOOL_NAMES)[number];

export const SCHOLAR_SOURCES = [
  "semantic_scholar",
  "openalex",
  "crossref",
  "arxiv",
] as const;
export type ScholarSource = (typeof SCHOLAR_SOURCES)[number];

export const PAPER_SOURCES = ["arxiv", "upload", "scholar"] as const;
export type PaperSource = (typeof PAPER_SOURCES)[number];

export const PAPER_VENUE_TYPES = [
  "journal",
  "conference",
  "preprint",
  "other",
] as const;
export type PaperVenueType = (typeof PAPER_VENUE_TYPES)[number];

export const PAPER_READ_STATUSES = ["unread", "reading", "read"] as const;
export type PaperReadStatus = (typeof PAPER_READ_STATUSES)[number];

export const PAPER_TEXT_STATUSES = [
  "none",
  "pending",
  "ready",
  "error",
] as const;
export type PaperTextStatus = (typeof PAPER_TEXT_STATUSES)[number];

/** Normalized paper metadata from a non-arXiv academic index or aggregator. */
export interface AcademicPaper {
  title: string;
  authors: string[];
  abstract: string;
  publishedAt: string | null;
  venue: string | null;
  venueType: PaperVenueType | null;
  doi: string | null;
  arxivId: string | null;
  pdfUrl: string | null;
  absUrl: string;
  citationCount: number | null;
  categories: string[];
  primaryCategory: string | null;
  comment: string | null;
  journalRef: string | null;
  semanticScholarId: string | null;
  openAlexId: string | null;
  sources: ScholarSource[];
}

/** Normalized arXiv metadata shared by the arxiv tools and the library. */
export interface ArxivPaper {
  arxivId: string;
  version: number | null;
  title: string;
  authors: string[];
  abstract: string;
  categories: string[];
  primaryCategory: string | null;
  publishedAt: string;
  updatedAt: string;
  pdfUrl: string;
  absUrl: string;
  comment: string | null;
  journalRef: string | null;
  doi: string | null;
}

/** One detected section of an extracted PDF. Pages are 1-based and inclusive. */
export interface PaperSection {
  title: string;
  startPage: number;
  endPage: number;
}

/** A paper stored in the global library. */
export interface PaperRecord {
  id: string;
  source: PaperSource;
  arxivId: string | null;
  version: number | null;
  title: string;
  authors: string[];
  abstract: string;
  categories: string[];
  primaryCategory: string | null;
  publishedAt: string | null;
  /** Last revision date reported by arXiv (distinct from modifiedAt). */
  arxivUpdatedAt: string | null;
  journalRef: string | null;
  doi: string | null;
  comment: string | null;
  /** Journal or conference name reported by academic indexes. */
  venue: string | null;
  venueType: PaperVenueType | null;
  citationCount: number | null;
  semanticScholarId: string | null;
  openAlexId: string | null;
  pdfUrl: string | null;
  absUrl: string | null;
  addedAt: string;
  modifiedAt: string;
  lastReadAt: string | null;
  status: PaperReadStatus;
  starred: boolean;
  tags: string[];
  /** Reserved for a future collections UI. */
  collections: string[];
  /** User-authored notes. */
  notes: string;
  /** Model-authored structured notes. */
  summary: string;
  citationKey: string | null;
  textStatus: PaperTextStatus;
  pageCount: number | null;
  charCount: number | null;
  extractionError: string | null;
  /** SHA-256 of the PDF file, used to deduplicate uploads. */
  fileHash: string | null;
  fileName: string | null;
}

export interface PaperListResponse {
  papers: PaperRecord[];
  total: number;
}

export interface PaperQuery {
  query?: string;
  tags?: string[];
  status?: PaperReadStatus;
  starred?: boolean;
  collection?: string;
  arxivId?: string;
  sort?: "added" | "published" | "title" | "lastRead";
  limit?: number;
  offset?: number;
}

export interface PaperCreateInput {
  arxivId?: string;
  doi?: string;
  semanticScholarId?: string;
  openAlexId?: string;
  /** arXiv, DOI or index landing URL; the service extracts the identifier. */
  url?: string;
  tags?: string[];
  collections?: string[];
  status?: PaperReadStatus;
}

export interface PaperUpdateInput {
  title?: string;
  authors?: string[];
  abstract?: string;
  tags?: string[];
  collections?: string[];
  status?: PaperReadStatus;
  starred?: boolean;
  notes?: string;
  summary?: string;
  citationKey?: string | null;
}

export interface PaperUploadInput {
  title?: string;
  authors?: string[];
  tags?: string[];
  collections?: string[];
  status?: PaperReadStatus;
}

export interface PaperContextInput {
  add?: string[];
  remove?: string[];
  paperIds?: string[];
}

/** Structured outline returned by paper_outline. */
export interface PaperOutline {
  paperId: string;
  pageCount: number;
  charCount: number;
  sections: PaperSection[];
}

/** Tools available to schedule sessions. Kept separate from other modes. */
export const SCHEDULE_TOOL_NAMES = [
  "preferences_get",
  "preferences_update",
  "task_list",
  "task_upsert",
  "task_delete",
  "fixed_event_list",
  "fixed_event_upsert",
  "fixed_event_delete",
  "plan_get",
  "plan_schedule",
  "plan_replan",
  "block_update",
  "plan_render",
  "plan_email",
  "ask_user_question",
  ...DELEGATION_TOOL_NAMES,
] as const;

export type ScheduleToolName = (typeof SCHEDULE_TOOL_NAMES)[number];

export const SCHEDULE_MEMORY_CATEGORIES = [
  "preference",
  "constraint",
  "routine",
  "goal",
  "context",
] as const;
export type ScheduleMemoryCategory =
  (typeof SCHEDULE_MEMORY_CATEGORIES)[number];

/**
 * Legacy persisted document shape. The schedule assistant now keeps only the
 * single `scheduling_preferences` document; other memories are migrated into
 * `SchedulePreferences.rules` on startup.
 */
export interface ScheduleMemory {
  id: string;
  /** Stable unique slug used for deterministic lookups. */
  key: string;
  category: ScheduleMemoryCategory;
  title: string;
  content: string;
  /** Optional structured fields, e.g. scheduling_preferences. */
  data: Record<string, unknown> | null;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export const SCHEDULE_PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export type SchedulePriority = (typeof SCHEDULE_PRIORITIES)[number];

export const SCHEDULE_TASK_STATUSES = [
  "todo",
  "in_progress",
  "done",
  "cancelled",
] as const;
export type ScheduleTaskStatus = (typeof SCHEDULE_TASK_STATUSES)[number];

export const SCHEDULE_CONFIDENCE = ["low", "medium", "high"] as const;
export type ScheduleConfidence = (typeof SCHEDULE_CONFIDENCE)[number];

export const SCHEDULE_BLOCK_STATUSES = ["planned", "done", "skipped"] as const;
export type ScheduleBlockStatus = (typeof SCHEDULE_BLOCK_STATUSES)[number];

export const SCHEDULE_TIMES_OF_DAY = [
  "any",
  "morning",
  "afternoon",
  "evening",
] as const;
export type ScheduleTimeOfDay = (typeof SCHEDULE_TIMES_OF_DAY)[number];

export const SCHEDULE_FIXED_EVENT_KINDS = ["weekly", "once"] as const;
export type ScheduleFixedEventKind =
  (typeof SCHEDULE_FIXED_EVENT_KINDS)[number];

/**
 * A commitment that occupies wall-clock time every week (courses, meetings)
 * or on one specific day. Fixed events are not tasks: they need no estimate
 * and can form a valid weekly plan on their own. A non-busy event (busy
 * = false) keeps its slot in the plan while remaining schedulable time.
 */
export interface ScheduleFixedEvent {
  id: string;
  title: string;
  kind: ScheduleFixedEventKind;
  /** ISO weekday 1 (Monday) … 7 (Sunday); set when kind="weekly". */
  weekday: number | null;
  /** YYYY-MM-DD; set when kind="once". */
  date: string | null;
  /** Local wall-clock HH:mm. */
  start: string;
  end: string;
  location: string;
  note: string;
  /**
   * Whether the event truly occupies the user: busy events are carved out of
   * schedulable time; non-busy ones (a course the user attends but works
   * through) stay visible in the plan while tasks may be scheduled inside.
   */
  busy: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleFixedEventInput {
  title?: string;
  kind?: ScheduleFixedEventKind;
  weekday?: number | null;
  date?: string | null;
  start?: string;
  end?: string;
  location?: string;
  note?: string;
  busy?: boolean;
}

/**
 * One ordered piece of a task's work. Steps are optional: simple tasks keep an
 * empty list and are scheduled as before. When present, the planner uses each
 * step as the note of the block(s) covering it.
 */
export interface ScheduleTaskStep {
  id: string;
  /** Short, concrete description, e.g. "精读 3 篇基线论文并整理对比表". */
  title: string;
  /** Planned minutes for this piece; usually close to one focus block. */
  minutes: number;
}

/** A unit of work the user wants to finish. Tasks are global across weeks. */
export interface ScheduleTask {
  id: string;
  title: string;
  notes: string;
  project: string | null;
  priority: SchedulePriority;
  status: ScheduleTaskStatus;
  estimatedMinutes: number;
  /** Unfinished work not yet performed; done blocks reduce it. */
  remainingMinutes: number;
  actualMinutes: number;
  estimateConfidence: ScheduleConfidence;
  /** YYYY-MM-DD, inclusive. */
  deadline: string | null;
  splittable: boolean;
  minBlockMinutes: number;
  preferredTimeOfDay: ScheduleTimeOfDay;
  /** Optional ordered breakdown of the work; empty when no decomposition needed. */
  steps: ScheduleTaskStep[];
  createdAt: string;
  updatedAt: string;
}

/** One scheduled piece of a task. Times are local wall-clock HH:mm. */
export interface ScheduleBlock {
  id: string;
  taskId: string;
  /** YYYY-MM-DD. */
  date: string;
  start: string;
  end: string;
  status: ScheduleBlockStatus;
  actualMinutes: number | null;
  note: string;
  /**
   * Step covered by this block when the task was decomposed. Undefined/null
   * for undecomposed tasks and for blocks created before steps existed.
   */
  stepId?: string | null;
}

export const SCHEDULE_PLAN_STATUSES = ["draft", "active", "archived"] as const;
export type SchedulePlanStatus = (typeof SCHEDULE_PLAN_STATUSES)[number];

/** One week's plan. Blocks reference global tasks by id. */
export interface SchedulePlan {
  id: string;
  /** Monday of the planned week, YYYY-MM-DD. */
  weekStart: string;
  weekEnd: string;
  timezone: string;
  status: SchedulePlanStatus;
  blocks: ScheduleBlock[];
  /** Work that did not fit when the plan was last generated. */
  unscheduled: ScheduleUnscheduledTask[];
  warnings: string[];
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduleBreak {
  label: string;
  start: string;
  end: string;
}

/** Normalized scheduling preferences stored in the single preference document. */
export interface SchedulePreferences {
  timezone: string;
  /** ISO weekdays, Monday = 1 … Sunday = 7. */
  workdays: number[];
  workStart: string;
  workEnd: string;
  breaks: ScheduleBreak[];
  maxFocusMinutes: number;
  minBlockMinutes: number;
  /**
   * Extra time added to every estimate. 0 means the planner schedules exactly
   * the remaining minutes; there is no hidden confidence buffer.
   */
  bufferRatio: number;
  /** Wall-clock minutes left between adjacent blocks (0 = back-to-back). */
  gapMinutes: number;
  dailyFocusLimitMinutes: number;
  /** Free-form rules the planner cannot model structurally, one per entry. */
  rules: string[];
}

export interface ScheduleUnscheduledTask {
  taskId: string;
  title: string;
  remainingMinutes: number;
  reason: string;
}

/** How much of one task is actually placed in a planning window. */
export interface ScheduleTaskAllocation {
  taskId: string;
  title: string;
  estimatedMinutes: number;
  remainingMinutes: number;
  /** Non-skipped block minutes inside the window. */
  scheduledMinutes: number;
  blockCount: number;
}

export interface SchedulePlanSummary {
  rangeStart: string;
  rangeEnd: string;
  timezone: string;
  planId: string | null;
  totalPlannedMinutes: number;
  taskCount: number;
  doneMinutes: number;
  unscheduled: ScheduleUnscheduledTask[];
  warnings: string[];
}

/**
 * A rolling planning window assembled from the stored per-ISO-week plans.
 * Blocks are always date-sorted. A window may contain zero blocks: a window
 * with only fixed commitments (courses, meetings) is still a valid plan.
 */
export interface ScheduleWindow {
  startDate: string;
  endDate: string;
  timezone: string;
  blocks: ScheduleBlock[];
  unscheduled: ScheduleUnscheduledTask[];
  warnings: string[];
  notes: string;
}

/**
 * A task block scheduled inside a non-busy fixed event's window. Carried on
 * the fixed item so every surface can render course and task side by side.
 */
export interface ScheduleAgendaParallelBlock {
  blockId: string;
  title: string;
  /** Local wall-clock HH:mm. */
  start: string;
  end: string;
  status: ScheduleBlockStatus;
  priority: SchedulePriority | null;
}

/** One chronological entry in a day agenda: a fixed event or a task block. */
export interface ScheduleAgendaItem {
  id: string;
  kind: "fixed" | "task";
  title: string;
  /** Local wall-clock HH:mm. */
  start: string;
  end: string;
  status: ScheduleBlockStatus;
  actualMinutes: number | null;
  priority: SchedulePriority | null;
  location: string;
  note: string;
  /** Whether a fixed event occupies the user; null on task items. */
  busy: boolean | null;
  /** Task blocks running inside this non-busy fixed event's window. */
  parallelBlocks?: ScheduleAgendaParallelBlock[];
}

export interface ScheduleAgendaDay {
  date: string;
  /** Localized weekday label, e.g. 周五. */
  weekday: string;
  items: ScheduleAgendaItem[];
  /** Fixed events plus non-skipped task blocks. */
  plannedMinutes: number;
  /** Free minutes inside working hours; null on non-working days. */
  freeMinutes: number | null;
}

/**
 * An unfinished task due inside the rendered window. The agenda image lists
 * these in a footer so deadlines stay visible even when their work is spread
 * across days.
 */
export interface ScheduleAgendaDeadline {
  taskId: string;
  title: string;
  /** YYYY-MM-DD, inclusive. */
  deadline: string;
  /** Localized weekday label of the deadline, e.g. 周日. */
  weekday: string;
  priority: SchedulePriority;
  project: string | null;
  /** Days from `ScheduleAgendaModel.today`; 0 is today, 1 is tomorrow. */
  daysLeft: number;
  /** Unfinished work left on the task. */
  remainingMinutes: number;
}

/**
 * Day-by-day presentation model shared by the UI, tool cards and the PNG
 * renderer so all three surfaces stay consistent.
 */
export interface ScheduleAgendaModel {
  startDate: string;
  endDate: string;
  timezone: string;
  today: string;
  generatedAt: string;
  days: ScheduleAgendaDay[];
  /** Unfinished tasks whose deadline falls inside the window, date-sorted. */
  deadlines: ScheduleAgendaDeadline[];
  summary: SchedulePlanSummary;
  unscheduled: ScheduleUnscheduledTask[];
  warnings: string[];
  notes: string;
}

/** GET /api/schedule/overview response and tool card payload. */
export interface ScheduleOverview {
  timezone: string;
  today: string;
  /** First day of the rolling window (inclusive). */
  rangeStart: string;
  /** Last day of the rolling window (inclusive). */
  rangeEnd: string;
  preferences: SchedulePreferences;
  preferencesConfigured: boolean;
  tasks: ScheduleTask[];
  fixedEvents: ScheduleFixedEvent[];
  window: ScheduleWindow | null;
  agenda: ScheduleAgendaModel;
  summary: SchedulePlanSummary;
  calibration: ScheduleCalibration;
}

/** Actual/estimate calibration derived from completed tasks. */
export interface ScheduleCalibration {
  completedTasks: number;
  /** Average actual / estimated ratio; null when no history exists. */
  ratio: number | null;
}

export interface ScheduleEmailSettingsPublic {
  configured: boolean;
  host: string;
  port: number;
  secure: boolean;
  user: string;
  hasPassword: boolean;
  passwordHint: string | null;
  from: string;
  to: string;
  updatedAt: string | null;
}

export interface ScheduleEmailSettingsInput {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password?: string;
  clearPassword?: boolean;
  from: string;
  to: string;
}

export interface ScheduleEmailTestInput {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  password?: string;
  clearPassword?: boolean;
  from?: string;
  to?: string;
}

export interface ScheduleEmailTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
}

export interface ScheduleEmailSendResult {
  ok: boolean;
  message: string;
  to: string;
  messageId: string | null;
  imagePath: string;
}

/** One step accepted when creating or updating a task. */
export interface ScheduleTaskStepInput {
  id?: string;
  title: string;
  minutes: number;
}

export interface ScheduleTaskInput {
  title?: string;
  notes?: string;
  project?: string | null;
  priority?: SchedulePriority;
  status?: ScheduleTaskStatus;
  estimatedMinutes?: number;
  remainingMinutes?: number;
  actualMinutes?: number;
  estimateConfidence?: ScheduleConfidence;
  deadline?: string | null;
  splittable?: boolean;
  minBlockMinutes?: number;
  preferredTimeOfDay?: ScheduleTimeOfDay;
  /** Replaces the full step list. Empty array or null clears it. */
  steps?: ScheduleTaskStepInput[] | null;
}

export interface AgentSettingsPublic {
  commandTimeoutMs: number;
  enabledTools: AgentToolName[];
  /** Prepended to the harness-owned base prompt; empty when uncustomized. */
  personaPrefix: string;
  /** Appended after the base prompt and tool guidance; empty when uncustomized. */
  personaSuffix: string;
  updatedAt: string | null;
}

export interface AgentSettingsInput {
  commandTimeoutMs?: number;
  enabledTools?: AgentToolName[];
  personaPrefix?: string;
  personaSuffix?: string;
}

export interface ContextUsageBreakdown {
  /** Heuristic tokens of the system prompt in the last request. */
  systemTokens: number;
  /** Heuristic tokens of the tool definitions in the last request. */
  toolsTokens: number;
  /** Heuristic tokens of the conversation messages in the last request. */
  messageTokens: number;
}

export interface ChatUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  /** Prompt tokens served from a provider cache, when reported. */
  cachedTokens?: number;
  /** Reasoning tokens, included in completionTokens when reported. */
  reasoningTokens?: number;
  /**
   * Heuristic composition of the request context (system / tools / messages),
   * estimated from character counts when the provider reported prompt usage.
   */
  contextBreakdown?: ContextUsageBreakdown;
}

/**
 * The thinking level that sends no `reasoning_effort`, leaving the level to
 * the provider. Every profile's level list starts with it.
 */
export const DEFAULT_REASONING_EFFORT = "default";

/**
 * A named thinking level (sent as `reasoning_effort`). Levels are per model:
 * custom models start with only `default`, and the user adds the names their
 * provider accepts (e.g. `medium`, `minimal`).
 */
export type ReasoningEffort = string;

export type PricingCurrency = "CNY" | "USD";

/** Built-in clock that decides whether off-peak discounts apply. */
export type ModelPricingSchedule = "deepseek-cn";

/**
 * Per-million-token rates for one model. The three rates are the peak
 * (standard) prices; `offPeakMultiplier` discounts them outside the
 * provider's peak windows and `schedule` names the clock that decides them.
 */
export interface ModelPricing {
  currency: PricingCurrency;
  /** Input tokens not served from the provider cache. */
  inputPerMillion: number;
  /** Output tokens; reasoning tokens are already included. */
  outputPerMillion: number;
  /** Cached input tokens; falls back to the input rate when omitted. */
  cachedInputPerMillion?: number;
  /** Multiplier outside peak windows (e.g. 0.5 = half price). */
  offPeakMultiplier?: number;
  schedule?: ModelPricingSchedule;
}

/** Cost of one model request, fixed when its usage was reported. */
export interface MessageCost {
  amount: number;
  currency: PricingCurrency;
}

/**
 * DeepSeek V4 flash peak rates (CNY per million tokens); the off-peak
 * price is half. Peak: Beijing time Mon–Fri 9:00–12:00 and 14:00–18:00,
 * excluding Chinese statutory holidays.
 */
export const DEEPSEEK_FLASH_PRICING: ModelPricing = {
  currency: "CNY",
  inputPerMillion: 2,
  outputPerMillion: 8,
  cachedInputPerMillion: 0.04,
  offPeakMultiplier: 0.5,
  schedule: "deepseek-cn",
};

/**
 * DeepSeek V4 Pro peak rates (CNY per million tokens); off-peak is half.
 * Peak windows match {@link DEEPSEEK_FLASH_PRICING}.
 */
export const DEEPSEEK_V4_PRO_PRICING: ModelPricing = {
  currency: "CNY",
  inputPerMillion: 9,
  outputPerMillion: 27,
  cachedInputPerMillion: 0.3,
  offPeakMultiplier: 0.5,
  schedule: "deepseek-cn",
};

/** Pricing shipped with the provider catalog, keyed by provider and model. */
export const PRESET_MODEL_PRICING: Record<
  string,
  Record<string, ModelPricing>
> = {
  deepseek: {
    "deepseek-flash": DEEPSEEK_FLASH_PRICING,
    "deepseek-v4-pro": DEEPSEEK_V4_PRO_PRICING,
  },
};

/** Default context window in tokens when no model override is saved. */
export const DEFAULT_CONTEXT_WINDOW = 1_048_576;

/** Default maximum output tokens when no model override is saved. */
export const DEFAULT_MAX_TOKENS = 256_000;

/**
 * A saved model configuration. Profiles are keyed by Base URL + model, so
 * configuring another model keeps the previous one available for switching.
 */
export interface LlmProfilePublic {
  id: string;
  /** Stable provider identifier chosen by the user, e.g. `deepseek`. */
  providerId: string;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string | null;
  /** Context window in tokens; defaults to 1048576. */
  contextWindow: number | null;
  /** Maximum output tokens; defaults to 256000 (256k). */
  maxTokens: number | null;
  systemPrompt: string;
  timeoutMs: number;
  thinking: boolean;
  /** Thinking levels offered for this model; always starts with `default`. */
  reasoningEfforts: ReasoningEffort[];
  /** Level currently in use, always one of `reasoningEfforts`. */
  reasoningEffort: ReasoningEffort;
  /** Per-million-token rates; null when no price is configured. */
  pricing: ModelPricing | null;
  /** Whether this profile backs the configuration currently in use. */
  active: boolean;
  updatedAt: string;
}

export interface LlmSettingsPublic {
  configured: boolean;
  /** Provider identifier backing the active configuration. */
  providerId: string;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string | null;
  /** Context window in tokens; defaults to 1048576. */
  contextWindow: number | null;
  /** Maximum output tokens; defaults to 256000 (256k). */
  maxTokens: number | null;
  systemPrompt: string;
  /** Inactivity timeout in ms; 0 disables it. */
  timeoutMs: number;
  /** DeepSeek thinking mode. Enabled by default. */
  thinking: boolean;
  reasoningEfforts: ReasoningEffort[];
  reasoningEffort: ReasoningEffort;
  /** Per-million-token rates; null when no price is configured. */
  pricing: ModelPricing | null;
  /** Id of the saved profile backing the active configuration. */
  activeProfileId: string | null;
  /** Saved configurations, active first and newest first. */
  profiles: LlmProfilePublic[];
  updatedAt: string | null;
}

/** Input accepted by PUT /api/llm/settings. */
export interface LlmSettingsInput {
  /** User-chosen provider identifier; derived from Base URL when omitted. */
  providerId?: string;
  baseUrl: string;
  apiKey?: string;
  clearApiKey?: boolean;
  model: string;
  /** Null resets the saved override to the default capacity. */
  contextWindow?: number | null;
  /** Null resets the saved override to the default capacity. */
  maxTokens?: number | null;
  systemPrompt?: string;
  /** Inactivity timeout in ms; 0 disables it. */
  timeoutMs?: number;
  thinking?: boolean;
  /** Replaces the model's level list; `default` is always included. */
  reasoningEfforts?: ReasoningEffort[];
  /** Selects a level from the model's list; otherwise the saved one is kept. */
  reasoningEffort?: ReasoningEffort;
  /** Per-million-token rates; null clears the configured price. */
  pricing?: ModelPricing | null;
  /**
   * Saved profile the form was loaded from. When the submitted Base URL
   * matches it, an omitted API key falls back to that profile's key.
   */
  profileId?: string;
}

/** Input accepted by POST /api/llm/test; omitted fields fall back to saved config. */
export interface LlmTestInput {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  /** Saved profile the form was loaded from, for API-key inheritance. */
  profileId?: string;
}

export interface LlmTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  model: string;
}

/**
 * Web search provider settings. Stored separately from the model provider so
 * `web_search` can use a different vendor, key, or gateway.
 */
export interface SearchSettingsPublic {
  configured: boolean;
  baseUrl: string;
  /** Resolved POST endpoint, or null when no base URL is configured. */
  endpoint: string | null;
  hasApiKey: boolean;
  apiKeyHint: string | null;
  timeoutMs: number;
  updatedAt: string | null;
}

/** Input accepted by PUT /api/search/settings. */
export interface SearchSettingsInput {
  /** Search service base URL. Empty string disables web_search. */
  baseUrl: string;
  apiKey?: string;
  clearApiKey?: boolean;
  timeoutMs?: number;
}

/** Input accepted by POST /api/search/test; omitted fields fall back to saved config. */
export interface SearchTestInput {
  baseUrl?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  timeoutMs?: number;
}

export interface SearchTestResult {
  ok: boolean;
  message: string;
  latencyMs: number;
  resultCount: number;
}

export interface ChatHistoryResponse {
  messages: ChatMessageRecord[];
}

export type AuditType =
  | "session.created"
  | "session.deleted"
  | "session.titled"
  | "permission.changed"
  | "settings.changed"
  | "exec.started"
  | "exec.denied"
  | "exec.exit"
  | "approval.asked"
  | "approval.decided"
  | "fs.write"
  | "sandbox.unavailable"
  | "llm.config.changed"
  | "search.config.changed"
  | "llm.chat"
  | "agent.run"
  | "agent.tool"
  | "agent.delegation"
  | "agent.question"
  | "agent.answer"
  | "paper.run"
  | "paper.added"
  | "paper.updated"
  | "paper.deleted"
  | "paper.extracted"
  | "paper.context.changed"
  | "schedule.run"
  | "schedule.preferences.changed"
  | "schedule.memory.changed"
  | "schedule.task.changed"
  | "schedule.fixed_event.changed"
  | "schedule.plan.changed"
  | "schedule.email.sent";

export interface AuditEvent {
  ts: string;
  type: AuditType;
  sessionId?: string;
  [key: string]: unknown;
}

export interface SessionListResponse {
  sessions: Session[];
}

export interface FsListEntry {
  name: string;
  path: string;
  type: "directory" | "file" | "symlink" | "other";
  size: number | null;
  mtime: string | null;
}

/** GET /api/sessions/:id/fs/list response. */
export interface FsListResponse {
  path: string;
  entries: FsListEntry[];
}

/** GET /api/sessions/:id/fs/read response. */
export interface FsReadResponse {
  path: string;
  content: string;
  size: number;
  mtime: string;
}

export interface WorkspaceBrowseEntry {
  name: string;
  path: string;
}

/** GET /api/fs/browse: subdirectories for the new-session workspace picker. */
export interface WorkspaceBrowseResponse {
  /** Absolute, resolved path that was listed. */
  path: string;
  /** Parent directory, or null at the filesystem root. */
  parent: string | null;
  /** The server user's home directory, used as the picker's home shortcut. */
  home: string;
  /** Visible subdirectories, sorted by name. */
  entries: WorkspaceBrowseEntry[];
}

export interface CreateSessionResponse {
  session: Session;
}

export interface ExecAcceptedResponse {
  execId: string;
  status: string;
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  uptimeMs: number;
  sandbox: SandboxStatus;
  dev: boolean;
}
