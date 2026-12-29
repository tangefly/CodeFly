import type {
  AgentEvent,
  AgentToolCall,
  ChatImage,
  ChatMessageRecord,
  ScheduleSession,
} from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import { AppError } from "../http/errors.js";
import type { LlmChatMessage, LlmClientLike } from "../llm/client.js";
import type { LlmConfigStore } from "../llm/config-store.js";
import {
  compactHistory,
  resolveHistoryBudgetTokens,
} from "../llm/history-budget.js";
import { estimateToolDefinitionsTokens } from "../llm/tokens.js";
import type { MessageStore } from "../llm/messages.js";
import type { SessionRunLock } from "../llm/run-lock.js";
import type { SteerInboxLike } from "../llm/steer-inbox.js";
import {
  recordsToLlmMessages,
  runToolLoop,
  type ToolCallContext,
} from "../llm/tool-loop.js";
import { loadPromptFile } from "../prompt-file.js";
import type { SessionStore } from "../session/store.js";
import type { AgentDelegationPort } from "../agent/delegation-port.js";
import {
  DELEGATION_GUIDANCE,
  isDelegationTool,
} from "../agent/delegation-tools.js";
import type { ToolResult } from "../agent/tools.js";
import type { QuestionServiceLike } from "../interaction/ask-user-question.js";
import type { ScheduleEmailConfigStore } from "./email.js";
import type { ScheduleStore } from "./store.js";
import type { ScheduleToolContext, ScheduleToolExecutor } from "./tools.js";
import { nowClockInTimezone, todayInTimezone, weekdayLabel } from "./time.js";

export const DEFAULT_SCHEDULE_PROMPT = loadPromptFile(import.meta.url);

export interface ScheduleServiceDeps {
  messages: MessageStore;
  delegations?: AgentDelegationPort;
  llmConfig: LlmConfigStore;
  audit: AuditLog;
  client: LlmClientLike;
  lock: SessionRunLock;
  sessions: SessionStore;
  store: ScheduleStore;
  email: ScheduleEmailConfigStore;
  tools: ScheduleToolExecutor;
  questions: QuestionServiceLike;
  /** Steering queue; omitted in unit tests that never steer. */
  steerInbox?: SteerInboxLike;
  maxSteps: number;
}

const READ_ONLY_SCHEDULE_TOOLS = new Set<string>([
  "preferences_get",
  "task_list",
  "fixed_event_list",
  "plan_get",
]);

export class ScheduleService {
  private readonly deps: ScheduleServiceDeps;

  constructor(deps: ScheduleServiceDeps) {
    this.deps = deps;
  }

  assertReady(session: ScheduleSession): void {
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
    session: ScheduleSession,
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
      ? `${DEFAULT_SCHEDULE_PROMPT}\n\n# Subagent delegation\n${DELEGATION_GUIDANCE}`
      : DEFAULT_SCHEDULE_PROMPT;
    const historyBudgetTokens = resolveHistoryBudgetTokens({
      contextWindow: config.contextWindow,
      maxTokens: config.maxTokens,
      overheadTokens: estimateToolDefinitionsTokens(toolDefinitions),
    });
    const prior = this.deps.messages.list(session.id);

    await runToolLoop(
      {
        runKind: "schedule",
        sessionId: session.id,
        executionId: options.executionId,
        config,
        maxSteps: options.maxSteps ?? this.deps.maxSteps,
        systemPrompt,
        toolDefinitions,
        contextMessages: [
          runtimeContextMessage(
            this.deps.store,
            this.deps.email,
            toolDefinitions.map((definition) => definition.function.name),
          ),
        ],
        messages: this.deps.messages,
        lock: this.deps.lock,
        steerInbox: this.deps.steerInbox,
        audit: this.deps.audit,
        client: this.deps.client,
        priorMessages: recordsToLlmMessages(prior),
        compactHistory: (messages, options) =>
          compactScheduleHistory(
            messages,
            historyBudgetTokens,
            options?.aggressive === true,
            options?.pinnedPrefix ?? 0,
          ),
        isParallelTool: (name) => READ_ONLY_SCHEDULE_TOOLS.has(name),
        executeTool: (call, context) =>
          this.executeToolCall(session, call, context, exposedTools),
        auditType: "schedule.run",
      },
      content,
      clientSignal,
      emit,
      images,
    );
  }

  private async executeToolCall(
    session: ScheduleSession,
    call: AgentToolCall,
    context: ToolCallContext,
    exposedTools: ReadonlySet<string>,
  ): Promise<ToolResult> {
    if (!exposedTools.has(call.name)) {
      return {
        content: `Tool "${call.name}" is not available for this agent session.`,
        status: "error",
        meta: { kind: "error" },
      };
    }
    const toolContext: ScheduleToolContext = {
      session,
      delegations: this.deps.delegations,
      signal: context.signal,
      emit: context.emit,
      progress: context.progress,
      toolCallId: context.toolCallId,
      messageId: context.messageId,
      questions: this.deps.questions,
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
 * Volatile facts refreshed every turn: current date/timezone, preference
 * status, registered fixed events, backlog size and this week's plan. The
 * system prompt stays stable.
 */
function runtimeContextMessage(
  store: ScheduleStore,
  email: ScheduleEmailConfigStore,
  availableTools: string[],
): LlmChatMessage {
  const preferences = store.getPreferences();
  const today = todayInTimezone(preferences.timezone);
  const overview = store.overview(today);
  const activeTasks = overview.tasks.filter(
    (task) =>
      (task.status === "todo" || task.status === "in_progress") &&
      task.remainingMinutes > 0,
  );
  const remaining = activeTasks.reduce(
    (total, task) => total + task.remainingMinutes,
    0,
  );
  const upcoming = activeTasks
    .filter((task) => task.deadline !== null)
    .sort((a, b) => (a.deadline ?? "").localeCompare(b.deadline ?? ""))
    .slice(0, 5)
    .map((task) => `${task.title}（${task.deadline}）`);
  const planBlocks = overview.window?.blocks.length ?? 0;
  const unscheduled = overview.window?.unscheduled.length ?? 0;
  const overdueBlocks = store.listOverduePlannedBlocks();
  const taskTitles = new Map(
    store
      .listTasks({ includeDone: true, limit: 200 })
      .map((task) => [task.id, task.title] as const),
  );
  const overdueByTask = new Map<string, number>();
  for (const block of overdueBlocks) {
    const title = taskTitles.get(block.taskId) ?? "未知任务";
    overdueByTask.set(title, (overdueByTask.get(title) ?? 0) + 1);
  }
  const overdueTasks = [...overdueByTask.entries()].map(
    ([title, count]) => `${title}×${count}`,
  );
  const fixedEvents = overview.fixedEvents;
  const weeklyFixed = fixedEvents.filter((event) => event.kind === "weekly");
  const onceFixed = fixedEvents.filter((event) => event.kind === "once");
  const WEEKDAY_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
  const MAX_LISTED_EVENTS = 15;
  const fixedList = fixedEvents
    .slice()
    .sort((a, b) => a.start.localeCompare(b.start))
    .slice(0, MAX_LISTED_EVENTS)
    .map((event) => {
      const when =
        event.kind === "weekly"
          ? (WEEKDAY_LABELS[(event.weekday ?? 1) - 1] ?? "")
          : `${event.date ?? ""}`;
      const location =
        event.location.trim() === "" ? "" : ` @${event.location.trim()}`;
      // Non-busy events keep their slot schedulable; flag them so the agent
      // plans tasks into that time instead of treating it as blocked.
      const parallel = event.busy ? "" : " · 可并行安排任务";
      return `${when} ${event.start}-${event.end} ${event.title}${location}${parallel}`;
    });

  const lines = [
    `<runtime_context>`,
    `Current environment (refreshed every turn, never persisted):`,
    `- Now: ${new Date().toISOString()} · local ${today} ${weekdayLabel(
      today,
    )} ${nowClockInTimezone(preferences.timezone)} · timezone ${preferences.timezone}`,
    `- Rolling window (today → +6 days): ${overview.rangeStart} ~ ${overview.rangeEnd}`,
    `- Scheduling preferences: ${
      overview.preferencesConfigured
        ? `configured · workdays ${preferences.workdays.join(",")} · ${preferences.workStart}-${preferences.workEnd} · breaks ${
            preferences.breaks.length === 0
              ? "none"
              : preferences.breaks
                  .map(
                    (brk) =>
                      `${brk.label === "" ? "" : brk.label}${brk.start}-${brk.end}`,
                  )
                  .join(",")
          } · max focus ${preferences.maxFocusMinutes}m · daily limit ${preferences.dailyFocusLimitMinutes}m · buffer ${Math.round(
            preferences.bufferRatio * 100,
          )}% · gap ${preferences.gapMinutes}m`
        : "NOT CONFIGURED — ask the user with ask_user_question and save with preferences_update"
    }`,
    `- Scheduling rules (${
      preferences.rules.length
    }): ${
      preferences.rules.length === 0
        ? "none"
        : preferences.rules.join("; ")
    }`,
    `- Fixed events (${fixedEvents.length} total · ${weeklyFixed.length} weekly · ${onceFixed.length} one-off): ${
      fixedList.length === 0
        ? "none registered — register courses/meetings with fixed_event_upsert; a week with only fixed events can still be planned"
        : fixedList.join("; ") +
          (fixedEvents.length > MAX_LISTED_EVENTS
            ? `; …and ${fixedEvents.length - MAX_LISTED_EVENTS} more`
            : "")
    }`,
    `- Active tasks: ${activeTasks.length} · remaining ${Math.round(
      remaining / 6,
    ) / 10}h`,
    upcoming.length > 0
      ? `- Upcoming deadlines: ${upcoming.join("; ")}`
      : `- Upcoming deadlines: none`,
    `- This window's plan: ${
      overview.window === null
        ? "none"
        : `${planBlocks} blocks · ${unscheduled} unscheduled · warnings ${overview.window.warnings.length}`
    }`,
    `- Overdue unconfirmed blocks: ${
      overdueBlocks.length === 0
        ? "none"
        : `${overdueBlocks.length}（最早 ${
            overdueBlocks[0]?.date ?? ""
          } · ${overdueTasks.slice(0, 5).join(" · ")}${
            overdueTasks.length > 5 ? " …" : ""
          }）— planned blocks whose time has passed with no recorded outcome; plan_schedule/plan_replan refuse until they are confirmed with the user (plan_get lists ids)`
    }`,
    `- Estimate calibration: ${
      overview.calibration.ratio === null
        ? "no completed-task history"
        : `${overview.calibration.completedTasks} completed · actual/estimate ${overview.calibration.ratio}`
    }`,
    `- Email: ${email.isConfigured() ? "configured" : "not configured"}`,
    `- Enabled tools: ${availableTools.length > 0 ? availableTools.join(", ") : "(none)"}`,
    `</runtime_context>`,
  ];
  return { role: "user", content: lines.join("\n") };
}

/**
 * Schedule tool results that dump a whole plan or task list; they go stale as
 * soon as the next plan/CRUD call lands.
 */
const STALE_DUMP_TOOLS = new Set<string>([
  "plan_schedule",
  "plan_replan",
  "plan_get",
  "plan_render",
  "plan_email",
  "task_list",
]);

/**
 * Keeps the model-facing schedule conversation within the model-derived token
 * budget using the shared progressive compaction algorithm.
 */
export function compactScheduleHistory(
  messages: LlmChatMessage[],
  budgetTokens: number,
  aggressive = false,
  pinnedPrefix = 0,
): LlmChatMessage[] {
  return compactHistory(messages, {
    budgetTokens,
    compactableTools: STALE_DUMP_TOOLS,
    pinnedPrefix,
    ...(aggressive ? { force: true } : {}),
  });
}

/**
 * Converts persisted records and applies the same budget, preserving the
 * schedule-specific stub text (date range) when a dump is fully compacted.
 */
export function scheduleHistoryForModel(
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
    compactableTools: STALE_DUMP_TOOLS,
    stub: (toolName, oldChars, toolCallId) =>
      (toolCallId !== undefined ? stubsByCallId.get(toolCallId) : undefined) ??
      `[Older schedule output omitted from model context: ${toolName} · ${oldChars} chars. Call ${toolName} again if this content is still needed.]`,
  });
}

function stubFor(record: ChatMessageRecord): string {
  const rangeStart = record.meta?.rangeStart;
  const rangeEnd = record.meta?.rangeEnd;
  const range =
    typeof rangeStart === "string" && typeof rangeEnd === "string"
      ? ` · ${rangeStart}~${rangeEnd}`
      : "";
  return `[Older schedule output omitted from model context: ${record.toolName ?? "tool"}${range} · ${record.content.length} chars. Call ${record.toolName ?? "plan_get"} again if this content is still needed.]`;
}
