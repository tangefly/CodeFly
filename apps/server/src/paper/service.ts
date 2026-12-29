import type {
  AgentEvent,
  AgentToolCall,
  ChatImage,
  ChatMessageRecord,
  PaperSession,
} from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import { AppError } from "../http/errors.js";
import type { LlmChatMessage, LlmClientLike } from "../llm/client.js";
import type { LlmConfigStore } from "../llm/config-store.js";
import type { MessageStore } from "../llm/messages.js";
import {
  compactHistory,
  resolveHistoryBudgetTokens,
} from "../llm/history-budget.js";
import { estimateToolDefinitionsTokens } from "../llm/tokens.js";
import { loadPromptFile } from "../prompt-file.js";
import type { SessionRunLock } from "../llm/run-lock.js";
import type { SteerInboxLike } from "../llm/steer-inbox.js";
import {
  recordsToLlmMessages,
  runToolLoop,
  type ToolCallContext,
} from "../llm/tool-loop.js";
import type { SessionStore } from "../session/store.js";
import type { AgentDelegationPort } from "../agent/delegation-port.js";
import {
  DELEGATION_GUIDANCE,
  isDelegationTool,
} from "../agent/delegation-tools.js";
import type { ToolResult } from "../agent/tools.js";
import type { ArxivClient } from "./arxiv-client.js";
import type { PaperLibraryStore } from "./library-store.js";
import type { PaperTextStore } from "./text-store.js";
import type { PaperToolContext, PaperToolExecutor } from "./tools.js";

export const DEFAULT_PAPER_PROMPT = loadPromptFile(import.meta.url);

export interface PaperServiceDeps {
  messages: MessageStore;
  delegations?: AgentDelegationPort;
  llmConfig: LlmConfigStore;
  audit: AuditLog;
  client: LlmClientLike;
  lock: SessionRunLock;
  sessions: SessionStore;
  library: PaperLibraryStore;
  text: PaperTextStore;
  arxiv: ArxivClient;
  tools: PaperToolExecutor;
  /** Steering queue; omitted in unit tests that never steer. */
  steerInbox?: SteerInboxLike;
  maxSteps: number;
  maxReadChars: number;
}

/** Read-only paper tools may run concurrently; library writes stay ordered. */
const READ_ONLY_PAPER_TOOLS = new Set<string>([
  "arxiv_search",
  "arxiv_get",
  "scholar_search",
  "scholar_get",
  "web_search",
  "paper_outline",
  "paper_read",
  "paper_search",
  "library_search",
  "library_export",
]);

const MAX_CONTEXT_PAPERS = 20;

/** Bulky tool outputs older than the immediate context can be replaced with stubs. */
const PAPER_COMPACTABLE_TOOLS = new Set<string>([
  "paper_read",
  "paper_search",
  "arxiv_search",
  "scholar_search",
  "scholar_get",
  "web_search",
  "library_search",
]);

export class PaperService {
  private readonly deps: PaperServiceDeps;

  constructor(deps: PaperServiceDeps) {
    this.deps = deps;
  }

  assertReady(session: PaperSession): void {
    if (!this.deps.llmConfig.isConfiguredForSession(session)) {
      throw new AppError(
        "LLM_NOT_CONFIGURED",
        "尚未配置模型 API。请先填写 Base URL 与 Model。",
        400,
      );
    }
    if (this.deps.lock.isBusy(session.id)) {
      throw new AppError(
        "SESSION_BUSY",
        "当前会话正在执行回合，请等待结束或先停止。",
        409,
      );
    }
  }

  isBusy(sessionId: string): boolean {
    return this.deps.lock.isBusy(sessionId);
  }

  async run(
    session: PaperSession,
    content: string,
    clientSignal: AbortSignal,
    emit: (event: AgentEvent) => void,
    images: readonly ChatImage[] = [],
    options: {
      executionId?: string;
      maxSteps?: number;
      excludedTools?: readonly string[];
    } = {},
  ): Promise<void> {
    this.assertReady(session);
    if (clientSignal.aborted) return;

    const config = this.deps.llmConfig.getInternalForSession(session);
    const excluded = new Set(options.excludedTools ?? []);
    const toolDefinitions = this.deps.tools
      .definitions()
      .filter((definition) => !excluded.has(definition.function.name));
    const exposedTools = new Set(
      toolDefinitions.map((definition) => definition.function.name),
    );
    const systemPrompt = toolDefinitions.some((definition) =>
      isDelegationTool(definition.function.name),
    )
      ? `${DEFAULT_PAPER_PROMPT}\n\n# Subagent delegation\n${DELEGATION_GUIDANCE}`
      : DEFAULT_PAPER_PROMPT;
    const historyBudgetTokens = resolveHistoryBudgetTokens({
      contextWindow: config.contextWindow,
      maxTokens: config.maxTokens,
      overheadTokens: estimateToolDefinitionsTokens(toolDefinitions),
    });
    const prior = this.deps.messages.list(session.id);
    const contextMessages = [
      runtimeContextMessage(
        session,
        this.deps.library,
        toolDefinitions.map((definition) => definition.function.name),
      ),
    ];

    await runToolLoop(
      {
        runKind: "paper",
        sessionId: session.id,
        executionId: options.executionId,
        config,
        maxSteps: options.maxSteps ?? this.deps.maxSteps,
        systemPrompt,
        toolDefinitions,
        contextMessages,
        messages: this.deps.messages,
        lock: this.deps.lock,
        steerInbox: this.deps.steerInbox,
        audit: this.deps.audit,
        client: this.deps.client,
        priorMessages: recordsToLlmMessages(prior),
        compactHistory: (messages, options) =>
          compactPaperHistory(
            messages,
            historyBudgetTokens,
            options?.aggressive === true,
            options?.pinnedPrefix ?? 0,
          ),
        isParallelTool: (name) => READ_ONLY_PAPER_TOOLS.has(name),
        executeTool: (call, context) =>
          this.executeToolCall(session, call, context, emit, exposedTools),
        auditType: "paper.run",
        auditExtra: { paperIds: session.paperIds },
      },
      content,
      clientSignal,
      emit,
      images,
    );
  }

  private async executeToolCall(
    session: PaperSession,
    call: AgentToolCall,
    context: ToolCallContext,
    emit: (event: AgentEvent) => void,
    exposedTools: ReadonlySet<string>,
  ): Promise<ToolResult> {
    if (!exposedTools.has(call.name)) {
      return {
        content: `Tool "${call.name}" is not available for this agent session.`,
        status: "error",
        meta: { kind: "error" },
      };
    }
    const addToContext = async (paperId: string): Promise<PaperSession> => {
      const current = this.deps.sessions.getPaperOrThrow(session.id);
      if (current.paperIds.includes(paperId)) return current;
      const updated = await this.deps.sessions.addPaperToContext(
        session.id,
        paperId,
      );
      void this.deps.audit.append({
        type: "paper.context.changed",
        sessionId: session.id,
        add: paperId,
        paperIds: updated.paperIds,
      });
      emit({ type: "session.updated", session: updated });
      return updated;
    };

    const toolContext: PaperToolContext = {
      session,
      delegations: this.deps.delegations,
      signal: context.signal,
      emit,
      progress: context.progress,
      toolCallId: context.toolCallId,
      maxReadChars: this.deps.maxReadChars,
      addToContext,
    };

    try {
      return await this.deps.tools.execute(
        call.name,
        call.arguments,
        toolContext,
      );
    } catch (error) {
      return {
        content: `Tool execution failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        status: "error",
        meta: { kind: "error" },
      };
    }
  }
}

/**
 * Volatile per-run facts (date, library stats, session papers, tool list) as
 * one ephemeral user-role message. The system prompt stays stable; the model
 * always sees exactly the latest snapshot.
 */
function runtimeContextMessage(
  session: PaperSession,
  library: PaperLibraryStore,
  availableTools: string[],
): LlmChatMessage {
  const contextLines: string[] = [];
  for (const paperId of session.paperIds.slice(0, MAX_CONTEXT_PAPERS)) {
    const paper = library.get(paperId);
    if (paper === undefined) continue;
    const details = [
      paper.arxivId
        ? `arXiv ${paper.arxivId}`
        : paper.doi
          ? `DOI ${paper.doi}`
          : paper.source === "upload"
            ? "local PDF"
            : "scholar paper",
      paper.venue ? `venue: ${paper.venue}` : null,
      !library.isInLibrary(paper.id) ? "temporary (not in library)" : null,
      paper.status,
      paper.pageCount !== null ? `${paper.pageCount} pages` : null,
      paper.tags.length > 0 ? `tags: ${paper.tags.join(",")}` : null,
      paper.summary.trim() !== "" ? "has structured notes" : null,
    ].filter((item): item is string => item !== null);
    contextLines.push(
      `- ${paper.id} · ${paper.title} (${details.join(" · ")})`,
    );
  }

  const stats = library.list({ limit: 1 }).total;
  return {
    role: "user",
    content: `<runtime_context>
Current environment (refreshed every turn):
- Date: ${new Date().toISOString().slice(0, 10)}
- Library: ${stats} papers
- Papers in this session's context:
${contextLines.length > 0 ? contextLines.join("\n") : "- (empty — add papers with library_add using arXiv ID, DOI or URL, or read a paper temporarily)"}
- Enabled tools: ${availableTools.length > 0 ? availableTools.join(", ") : "(none)"}
</runtime_context>`,
  };
}

/**
 * Keeps the model-facing paper conversation within the model-derived token
 * budget using progressive compaction. UI records are untouched.
 */
export function compactPaperHistory(
  messages: LlmChatMessage[],
  budgetTokens: number,
  aggressive = false,
  pinnedPrefix = 0,
): LlmChatMessage[] {
  return compactHistory(messages, {
    budgetTokens,
    compactableTools: PAPER_COMPACTABLE_TOOLS,
    pinnedPrefix,
    ...(aggressive ? { force: true } : {}),
  });
}

/**
 * Converts persisted records and applies the same budget, preserving the
 * paper-specific stub text (title and page range) when a read is reduced to
 * its minimal form.
 */
export function paperHistoryForModel(
  records: ChatMessageRecord[],
  budgetTokens: number,
): ReturnType<typeof recordsToLlmMessages> {
  const stubsByCallId = new Map<string, string>();
  for (const record of records) {
    if (record.role === "tool" && record.toolCallId) {
      stubsByCallId.set(record.toolCallId, stubFor(record));
    }
  }
  return compactHistory(recordsToLlmMessages(records), {
    budgetTokens,
    compactableTools: PAPER_COMPACTABLE_TOOLS,
    stub: (toolName, oldChars, toolCallId) =>
      (toolCallId !== undefined ? stubsByCallId.get(toolCallId) : undefined) ??
      `[Older tool output omitted from model context: ${toolName} · ${oldChars} chars. Call ${toolName} again if this content is needed.]`,
  });
}

function stubFor(record: ChatMessageRecord): string {
  const meta = record.meta;
  const title =
    typeof meta?.paperTitle === "string"
      ? meta.paperTitle
      : typeof meta?.paperId === "string"
        ? meta.paperId
        : record.toolName ?? "tool";
  const pages =
    typeof meta?.pageRange === "string" ? ` pages ${meta.pageRange}` : "";
  return `[Older tool output omitted from model context: ${record.toolName ?? "tool"} · ${title}${pages} · ${record.content.length} chars. Call paper_read again if this content is needed.]`;
}
