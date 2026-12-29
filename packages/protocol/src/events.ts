import type {
  AgentQuestion,
  AgentQuestionAnswer,
  AgentQuestionOutcome,
  AgentTask,
  AgentToolCall,
  ApprovalKind,
  ApprovalOutcome,
  ChatMessageRecord,
  ChatUsage,
  Enforcement,
  RunnerName,
  SandboxMode,
  Session,
  TodoItem,
} from "./types.js";

/** The event union pushed over the exec SSE stream. */
export type ExecEvent =
  | {
      type: "exec.queued";
      execId: string;
      command: string;
      cwd: string;
      mode: SandboxMode;
    }
  | {
      type: "approval.required";
      approvalId: string;
      execId: string;
      kind: ApprovalKind;
      command: string;
      path?: string;
      currentMode: SandboxMode;
      requestedMode: SandboxMode;
      justification: string;
      expiresAt: string;
    }
  | {
      type: "approval.decided";
      approvalId: string;
      outcome: ApprovalOutcome;
      reason: string;
    }
  | {
      type: "exec.started";
      execId: string;
      mode: SandboxMode;
      runner: RunnerName | "none";
      enforcement: Enforcement;
    }
  | { type: "stdout"; data: string }
  | { type: "stderr"; data: string }
  | {
      type: "exec.denied";
      mode: SandboxMode;
      message: string;
      command: string;
      canEscalateTo: SandboxMode[];
    }
  | {
      type: "exec.exit";
      code: number | null;
      signal: string | null;
      durationMs: number;
      truncated: boolean;
      cancelled: boolean;
      timedOut: boolean;
      spillPaths: string[];
    }
  /** A foreground command hit its timeout and kept running as a job. */
  | {
      type: "exec.promoted";
      execId: string;
      timeoutMs: number;
      spillPaths: string[];
    }
  | { type: "exec.error"; code: string; message: string };

export type ExecEventType = ExecEvent["type"];

/** The event union pushed over the chat SSE stream. */
export type ChatEvent =
  | {
      type: "chat.started";
      userMessage: ChatMessageRecord;
      assistantMessage: ChatMessageRecord;
    }
  | { type: "chat.delta"; messageId: string; data: string }
  | { type: "chat.reasoning"; messageId: string; data: string }
  | { type: "chat.done"; message: ChatMessageRecord; usage?: ChatUsage }
  | { type: "chat.error"; messageId: string; code: string; message: string }
  /** The session was retitled (first-exchange summary); emitted when ready. */
  | { type: "session.updated"; session: Session };

/**
 * Agent mode events. Each model step gets an assistant message; tool calls
 * produce one persisted tool message each, executed sequentially.
 */
export type AgentEvent =
  | { type: "agent.started"; userMessage: ChatMessageRecord }
  /**
   * A user message steered into a running turn reached a step boundary. The
   * message is already persisted; this event marks the point where the model
   * will see it in its next request.
   */
  | { type: "agent.steered"; message: ChatMessageRecord }
  | { type: "agent.step"; message: ChatMessageRecord }
  | { type: "agent.delta"; messageId: string; data: string }
  | { type: "agent.reasoning"; messageId: string; data: string }
  | { type: "agent.message"; message: ChatMessageRecord; usage?: ChatUsage }
  | { type: "agent.tool.started"; message: ChatMessageRecord; toolCall: AgentToolCall }
  /** Transient progress text for a long-running tool (not persisted). */
  | { type: "agent.tool.progress"; messageId: string; data: string }
  | { type: "agent.tool.finished"; message: ChatMessageRecord }
  | {
      type: "agent.approval_required";
      /** Present when a delegated child event is forwarded to its parent. */
      sessionId?: string;
      approvalId: string;
      execId: string;
      toolCallId: string;
      kind: ApprovalKind;
      command: string;
      path?: string;
      currentMode: SandboxMode;
      requestedMode: SandboxMode;
      justification: string;
      expiresAt: string;
    }
  | {
      type: "agent.approval_decided";
      sessionId?: string;
      approvalId: string;
      outcome: ApprovalOutcome;
      reason: string;
    }
  /** todo_write replaced the session's task list. */
  | { type: "agent.todo.updated"; messageId: string; todos: TodoItem[] }
  /** ask_user_question is blocking while the UI collects answers. */
  | {
      type: "agent.question_required";
      sessionId?: string;
      questionId: string;
      toolCallId: string;
      messageId: string;
      questions: AgentQuestion[];
      expiresAt: string;
    }
  | {
      type: "agent.question_answered";
      sessionId?: string;
      questionId: string;
      answers: AgentQuestionAnswer[];
      outcome: AgentQuestionOutcome;
    }
  | { type: "agent.delegation.started"; task: AgentTask }
  | { type: "agent.delegation.updated"; task: AgentTask }
  | { type: "agent.delegation.finished"; task: AgentTask }
  | { type: "agent.done"; message: ChatMessageRecord }
  | { type: "agent.error"; code: string; message: string; messageId?: string }
  /** The session was retitled (first-exchange summary); emitted when ready. */
  | { type: "session.updated"; session: Session };

/** The event union pushed over the paper translator SSE stream. */
export type TranslationEvent =
  | { type: "translation.delta"; data: string }
  | { type: "translation.done"; text: string }
  | { type: "translation.error"; code: string; message: string };

/** Mock chat only exists to exercise the streaming markdown renderer. */
export type MockChatEvent =
  | { type: "chunk"; data: string }
  | { type: "done" }
  | { type: "error"; message: string };
