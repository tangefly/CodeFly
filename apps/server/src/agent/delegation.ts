import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  AgentEvent,
  AgentTask,
  AgentTaskStatus,
  DelegationSession,
} from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import { AppError } from "../http/errors.js";
import type { AgentConfigStore } from "./config-store.js";
import type {
  AgentDelegationPort,
  DelegationOutputInput,
  DelegationSendInput,
  DelegationSpawnInput,
  DelegationStopInput,
  DelegationWaitInput,
} from "./delegation-port.js";
import type { MessageStore } from "../llm/messages.js";
import type { RunChannel, RunHub } from "../llm/run-hub.js";
import type { SessionRunLock } from "../llm/run-lock.js";
import type { SteerInbox } from "../llm/steer-inbox.js";
import type { SessionStore } from "../session/store.js";
import type { PaperService } from "../paper/service.js";
import type { ScheduleService } from "../schedule/service.js";
import type { AgentService } from "./service.js";
import type { AgentTaskStore } from "./task-store.js";

const ACTIVE_STATUSES = new Set<AgentTaskStatus>(["pending", "running"]);
const TERMINAL_STATUSES = new Set<AgentTaskStatus>([
  "completed",
  "failed",
  "cancelled",
  "timeout",
  "interrupted",
]);
const CHILD_DISABLED_TOOLS = new Set<string>([
  "spawn_agent",
  "wait_agent",
  "list_agents",
  "agent_output",
  "agent_send",
  "agent_stop",
  "ask_user_question",
]);
const MAX_RESULT_CHARS = 30_000;
const MAX_ARTIFACT_CHARS = 100_000;
const DEFAULT_OUTPUT_CHARS = 20_000;

interface Runtime {
  task: AgentTask;
  child: DelegationSession;
  controller: AbortController;
  channel: RunChannel;
  done: Promise<void>;
  resolveDone: () => void;
  ready: Promise<void>;
  markReady: () => void;
  parentEmit: (event: AgentEvent) => void;
  parentSignal: AbortSignal;
  onParentAbort: () => void;
  timeoutTimer?: NodeJS.Timeout;
  timedOut: boolean;
  sawDone: boolean;
  sawError: boolean;
  error?: { code: string; message: string };
  finalOutput: string;
  cleaned: boolean;
}

export interface AgentDelegationManagerDeps {
  agent: AgentService;
  paper?: PaperService;
  schedule?: ScheduleService;
  agentConfig: AgentConfigStore;
  sessions: SessionStore;
  tasks: AgentTaskStore;
  messages: MessageStore;
  runHub: RunHub;
  lock: SessionRunLock;
  steerInbox: SteerInbox;
  audit: AuditLog;
  agentsDir: string;
  options?: {
    maxActiveSubagents?: number;
    maxTotalAgents?: number;
    executionTimeoutMs?: number;
    maxSteps?: number;
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(error: unknown): string {
  return error instanceof AppError ? error.code : "AGENT_TASK_ERROR";
}

function isTerminal(status: AgentTaskStatus): boolean {
  return TERMINAL_STATUSES.has(status);
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const marker = "\n\n[... output omitted ...]\n\n";
  const head = Math.floor((maxChars - marker.length) * 0.7);
  const tail = maxChars - marker.length - head;
  return `${text.slice(0, head)}${marker}${text.slice(-tail)}`;
}

/**
 * Owns the in-process runtime handles for delegated agents. Durable state is
 * always written through AgentTaskStore; this map is only a scheduling aid.
 * Runtime handles are process-local: use one server instance per data directory
 * until a cross-process ownership lease is added.
 */
export class AgentDelegationManager implements AgentDelegationPort {
  private readonly deps: AgentDelegationManagerDeps;
  private readonly runtimes = new Map<string, Runtime>();
  private spawnQueue: Promise<void> = Promise.resolve();
  private readonly maxActiveSubagents: number;
  private readonly maxTotalAgents: number;
  private readonly executionTimeoutMs: number;
  private readonly maxSteps: number;

  constructor(deps: AgentDelegationManagerDeps) {
    this.deps = deps;
    this.maxActiveSubagents = deps.options?.maxActiveSubagents ?? 2;
    this.maxTotalAgents = deps.options?.maxTotalAgents ?? 16;
    this.executionTimeoutMs = deps.options?.executionTimeoutMs ?? 600_000;
    this.maxSteps = deps.options?.maxSteps ?? 40;
  }

  async spawn(input: DelegationSpawnInput): Promise<AgentTask> {
    const { task, runtime } = await this.createAndStart(input);
    if (!input.background) {
      const waited = await this.waitForRuntime(
        runtime,
        Number.POSITIVE_INFINITY,
        input.signal,
      );
      return waited.task;
    }
    return this.deps.tasks.get(task.id) ?? task;
  }

  /** Serializes only creation/startup; foreground waits happen outside it. */
  private async createAndStart(
    input: DelegationSpawnInput,
  ): Promise<{ task: AgentTask; runtime: Runtime }> {
    const previous = this.spawnQueue;
    let release!: () => void;
    this.spawnQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      if (input.signal.aborted) {
        throw new AppError("AGENT_TASK_CANCELLED", "父任务已取消。", 400);
      }
      if (input.parent.origin === "subagent") {
        throw new AppError(
          "RECURSIVE_DELEGATION_NOT_ALLOWED",
          "子 Agent 不能再创建子 Agent。",
          400,
        );
      }
      this.assertCapacity(input.parent);

      const child = await this.deps.sessions.createChild(
        input.parent,
        input.title,
      );
      const taskId = `a_${randomUUID()}`;
      const outputFile = path.join(this.deps.agentsDir, taskId, "output.txt");
      const now = new Date().toISOString();
      const task: AgentTask = {
        id: taskId,
        executionId: `e_${randomUUID()}`,
        rootSessionId: child.rootSessionId ?? input.parent.id,
        parentSessionId: input.parent.id,
        childSessionId: child.id,
        parentToolCallId: input.parentToolCallId,
        title: child.title,
        status: "pending",
        background: input.background,
        depth: child.delegationDepth ?? 1,
        outputFile,
        createdAt: now,
        updatedAt: now,
      };
      await mkdir(path.dirname(outputFile), { recursive: true });
      await this.deps.tasks.create(task);
      input.emit({ type: "agent.delegation.started", task });
      void this.deps.audit.append({
        type: "agent.delegation",
        sessionId: task.parentSessionId,
        taskId: task.id,
        childSessionId: task.childSessionId,
        status: task.status,
      });

      const runtime = await this.startExecution(task, input.prompt, {
        parentEmit: input.emit,
        parentSignal: input.signal,
      });
      if (runtime === null) {
        throw new AppError(
          "AGENT_TASK_START_FAILED",
          "子 Agent 启动失败，请查看任务错误。",
          500,
        );
      }
      return { task, runtime };
    } finally {
      release();
    }
  }

  async wait(
    input: DelegationWaitInput,
  ): Promise<{ task: AgentTask; timedOut: boolean }> {
    const task = this.accessibleTask(input.taskId, input.parent);
    const runtime = this.runtimes.get(task.id);
    if (runtime === undefined || runtime.cleaned) {
      return { task, timedOut: false };
    }
    const waited = await this.waitForRuntime(
      runtime,
      input.timeoutMs,
      input.signal,
    );
    return {
      task: this.deps.tasks.get(task.id) ?? waited.task,
      timedOut: waited.timedOut,
    };
  }

  list(parent: DelegationSession): AgentTask[] {
    return this.deps.tasks
      .list()
      .filter((task) => task.parentSessionId === parent.id);
  }

  output(input: DelegationOutputInput): { task: AgentTask; output: string } {
    const task = this.accessibleTask(input.taskId, input.parent);
    const records = this.deps.messages.list(task.childSessionId);
    const assistants = records.filter((record) => record.role === "assistant");
    const lastAssistant = [...assistants].reverse().find(
      (record) => record.content.trim() !== "",
    );
    const lastTool = [...records].reverse().find(
      (record) => record.role === "tool" && record.content.trim() !== "",
    );
    const output =
      task.result?.output ??
      lastAssistant?.content ??
      lastTool?.content ??
      task.error?.message ??
      "";
    return {
      task,
      output: truncateText(output, input.maxChars ?? DEFAULT_OUTPUT_CHARS),
    };
  }

  async send(input: DelegationSendInput): Promise<AgentTask> {
    const task = this.accessibleTask(input.taskId, input.parent);
    const runtime = this.runtimes.get(task.id);
    if (runtime !== undefined && !isTerminal(task.status)) {
      await Promise.race([runtime.ready, runtime.done]);
      const steered = await this.deps.steerInbox.enqueue(
        task.childSessionId,
        input.message,
      );
      if (steered !== null) {
        const updated = await this.deps.tasks.update(
          task.id,
          {},
          runtime.task.executionId,
        );
        if (updated !== null) {
          runtime.task = updated;
          input.emit({ type: "agent.delegation.updated", task: updated });
          runtime.channel.emit({ type: "agent.delegation.updated", task: updated });
          return updated;
        }
      }
      if (this.deps.lock.isBusy(task.childSessionId)) {
        throw new AppError(
          "AGENT_TASK_NOT_READY",
          "子 Agent 正在执行工具，请稍后再发送。",
          409,
        );
      }
      await runtime.done;
      const latest = this.deps.tasks.get(task.id);
      if (
        latest !== undefined &&
        !isTerminal(latest.status) &&
        !this.runtimes.has(task.id)
      ) {
        throw new AppError(
          "AGENT_TASK_NOT_READY",
          "子任务尚未进入可恢复状态。",
          409,
        );
      }
      return this.send(input);
    }

    const previous = this.runtimes.get(task.id);
    if (previous !== undefined) await previous.done;
    const current = this.deps.tasks.get(task.id) ?? task;
    if (!isTerminal(current.status)) {
      throw new AppError(
        "AGENT_TASK_NOT_READY",
        "子任务尚未进入可恢复状态。",
        409,
      );
    }
    const executionId = `e_${randomUUID()}`;
    const updated = await this.deps.tasks.update(
      current.id,
      {
        executionId,
        status: "pending",
        result: undefined,
        error: undefined,
        startedAt: undefined,
        finishedAt: undefined,
      },
      current.executionId,
    );
    if (updated === null) {
      throw new AppError(
        "AGENT_TASK_STALE_EXECUTION",
        "子任务已被新的执行更新，请重试。",
        409,
      );
    }
    const resumed = await this.startExecution(updated, input.message, {
      parentEmit: input.emit,
      parentSignal: input.signal,
    });
    if (resumed === null) {
      throw new AppError(
        "AGENT_TASK_START_FAILED",
        "子 Agent 恢复失败。",
        500,
      );
    }
    return this.deps.tasks.get(current.id) ?? updated;
  }

  async stop(input: DelegationStopInput): Promise<AgentTask> {
    const task = this.accessibleTask(input.taskId, input.parent);
    return this.stopTask(task);
  }

  async cancelTree(sessionId: string): Promise<void> {
    const descendants = new Set(
      this.deps.sessions.descendants(sessionId).map((session) => session.id),
    );
    const selected = this.deps.tasks.list().filter((task) => {
      return (
        task.rootSessionId === sessionId ||
        task.parentSessionId === sessionId ||
        task.childSessionId === sessionId ||
        descendants.has(task.parentSessionId) ||
        descendants.has(task.childSessionId)
      );
    });
    for (const task of selected) await this.stopTask(task);
  }

  private requireDelegationSession(sessionId: string): DelegationSession {
    const session = this.deps.sessions.getOrThrow(sessionId);
    if (session.kind === "chat") {
      throw new AppError(
        "AGENT_TASK_INVALID_SESSION",
        "普通对话会话不能用于子 Agent 任务。",
        400,
      );
    }
    return session;
  }

  private assertChildReady(child: DelegationSession): void {
    if (child.kind === "agent") {
      this.deps.agent.assertReady(child);
      return;
    }
    if (child.kind === "paper") {
      if (this.deps.paper === undefined) {
        throw new AppError(
          "AGENT_DELEGATION_UNAVAILABLE",
          "论文模式主从编排尚未启用。",
          500,
        );
      }
      this.deps.paper.assertReady(child);
      return;
    }
    if (this.deps.schedule === undefined) {
      throw new AppError(
        "AGENT_DELEGATION_UNAVAILABLE",
        "日程模式主从编排尚未启用。",
        500,
      );
    }
    this.deps.schedule.assertReady(child);
  }

  private assertCapacity(parent: DelegationSession): void {
    const rootSessionId = parent.rootSessionId ?? parent.id;
    const active = this.deps.tasks
      .list()
      .filter((task) => ACTIVE_STATUSES.has(task.status));
    const treeActive = active.filter(
      (task) => task.rootSessionId === rootSessionId,
    );
    if (treeActive.length >= this.maxActiveSubagents) {
      throw new AppError(
        "AGENT_CAPACITY_EXCEEDED",
        `同一任务树最多允许 ${this.maxActiveSubagents} 个活跃子 Agent。`,
        409,
      );
    }
    if (active.length >= this.maxTotalAgents) {
      throw new AppError(
        "AGENT_TOTAL_CAPACITY_EXCEEDED",
        `同时活跃的子 Agent 不能超过 ${this.maxTotalAgents} 个。`,
        409,
      );
    }
  }

  private accessibleTask(taskId: string, parent: DelegationSession): AgentTask {
    const task = this.deps.tasks.get(taskId);
    if (task === undefined || task.parentSessionId !== parent.id) {
      throw new AppError("AGENT_TASK_NOT_FOUND", "找不到子任务。", 404);
    }
    return task;
  }

  private async startExecution(
    task: AgentTask,
    prompt: string,
    options: {
      parentEmit: (event: AgentEvent) => void;
      parentSignal: AbortSignal;
    },
  ): Promise<Runtime | null> {
    if (options.parentSignal.aborted) return null;
    const child = this.requireDelegationSession(task.childSessionId);
    const controller = new AbortController();
    let channel: RunChannel;
    try {
      this.assertChildReady(child);
      channel = this.deps.runHub.begin(
        child.id,
        child.kind,
        () => controller.abort(),
        { executionId: task.executionId, background: true },
      );
    } catch (error) {
      const updated = await this.deps.tasks.update(
        task.id,
        {
          status: "failed",
          error: { code: errorCode(error), message: errorMessage(error) },
          finishedAt: new Date().toISOString(),
        },
        task.executionId,
      );
      if (updated !== null) {
        options.parentEmit({ type: "agent.delegation.finished", task: updated });
      }
      return null;
    }

    let resolveDone!: () => void;
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    let markReady!: () => void;
    const ready = new Promise<void>((resolve) => {
      markReady = resolve;
    });
    const runtime: Runtime = {
      task,
      child,
      controller,
      channel,
      done,
      resolveDone,
      ready,
      markReady,
      parentEmit: options.parentEmit,
      parentSignal: options.parentSignal,
      onParentAbort: () => undefined,
      timedOut: false,
      sawDone: false,
      sawError: false,
      finalOutput: "",
      cleaned: false,
    };
    runtime.onParentAbort = () => {
      void this.cancelTree(task.parentSessionId);
    };
    options.parentSignal.addEventListener("abort", runtime.onParentAbort, {
      once: true,
    });
    this.runtimes.set(task.id, runtime);

    const running = await this.deps.tasks.update(
      task.id,
      {
        status: "running",
        startedAt: new Date().toISOString(),
        finishedAt: undefined,
        error: undefined,
      },
      task.executionId,
    );
    if (running === null) {
      this.finishRuntime(runtime);
      return null;
    }
    runtime.task = running;
    options.parentEmit({ type: "agent.delegation.updated", task: running });
    runtime.channel.emit({ type: "agent.delegation.updated", task: running });
    this.armTimeout(runtime);
    void this.execute(runtime, prompt);
    return runtime;
  }

  private async execute(runtime: Runtime, prompt: string): Promise<void> {
    const emit = (event: AgentEvent): void => {
      runtime.channel.emit(event);
      if (event.type === "agent.started") runtime.markReady();
      if (
        event.type === "agent.approval_required" ||
        event.type === "agent.approval_decided" ||
        event.type === "agent.question_required" ||
        event.type === "agent.question_answered"
      ) {
        runtime.parentEmit({ ...event, sessionId: runtime.child.id });
      }
      if (event.type === "agent.done") {
        runtime.sawDone = true;
        runtime.finalOutput = event.message.content;
      } else if (event.type === "agent.error") {
        runtime.sawError = true;
        runtime.error = { code: event.code, message: event.message };
      } else if (
        event.type === "agent.message" &&
        event.message.role === "assistant" &&
        (event.message.toolCalls?.length ?? 0) === 0 &&
        event.message.content.trim() !== ""
      ) {
        runtime.finalOutput = event.message.content;
      }
    };

    try {
      const child = runtime.child;
      if (child.kind === "agent") {
        const enabledTools = this.deps.agentConfig
          .getInternal()
          .enabledTools.filter((name) => !CHILD_DISABLED_TOOLS.has(name));
        await this.deps.agent.run(
          child,
          prompt,
          runtime.controller.signal,
          emit,
          [],
          {
            executionId: runtime.task.executionId,
            maxSteps: this.maxSteps,
            enabledTools,
          },
        );
      } else if (child.kind === "paper") {
        if (this.deps.paper === undefined) {
          throw new AppError(
            "AGENT_DELEGATION_UNAVAILABLE",
            "论文模式主从编排尚未启用。",
            500,
          );
        }
        await this.deps.paper.run(
          child,
          prompt,
          runtime.controller.signal,
          emit,
          [],
          {
            executionId: runtime.task.executionId,
            excludedTools: [...CHILD_DISABLED_TOOLS],
          },
        );
      } else {
        if (this.deps.schedule === undefined) {
          throw new AppError(
            "AGENT_DELEGATION_UNAVAILABLE",
            "日程模式主从编排尚未启用。",
            500,
          );
        }
        await this.deps.schedule.run(
          child,
          prompt,
          runtime.controller.signal,
          emit,
          [],
          {
            executionId: runtime.task.executionId,
            excludedTools: [...CHILD_DISABLED_TOOLS],
          },
        );
      }
    } catch (error) {
      runtime.sawError = true;
      runtime.error = { code: errorCode(error), message: errorMessage(error) };
    } finally {
      await this.finalize(runtime);
    }
  }

  private async finalize(runtime: Runtime): Promise<void> {
    const current = this.deps.tasks.get(runtime.task.id);
    if (
      current === undefined ||
      current.executionId !== runtime.task.executionId
    ) {
      this.finishRuntime(runtime);
      return;
    }

    const records = this.deps.messages.list(runtime.child.id);
    const assistants = records.filter((record) => record.role === "assistant");
    const lastAssistant = assistants.at(-1);
    const lastNonEmpty = [...assistants].reverse().find(
      (record) => record.content.trim() !== "",
    );
    let status: AgentTaskStatus;
    if (runtime.timedOut || current.status === "timeout") {
      status = "timeout";
    } else if (
      current.status === "cancelled" ||
      current.status === "interrupted" ||
      runtime.controller.signal.aborted ||
      lastAssistant?.status === "cancelled"
    ) {
      status = current.status === "interrupted" ? "interrupted" : "cancelled";
    } else if (runtime.sawDone) {
      status = "completed";
    } else {
      status = "failed";
    }

    const error =
      status === "completed"
        ? undefined
        : status === "timeout"
          ? {
              code: "AGENT_TASK_TIMEOUT",
              message: `子任务超过 ${this.executionTimeoutMs} ms 未完成。`,
            }
          : status === "cancelled"
            ? current.error ?? {
                code: "AGENT_TASK_CANCELLED",
                message: "子任务已取消。",
              }
            : runtime.error ??
              current.error ?? {
                code: "AGENT_TASK_FAILED",
                message: "子任务未正常完成。",
              };
    const output = truncateText(
      runtime.finalOutput ||
        lastNonEmpty?.content ||
        error?.message ||
        (status === "cancelled" ? "子任务已取消。" : "子任务未返回内容。"),
      MAX_RESULT_CHARS,
    );
    const updated = await this.deps.tasks.update(
      runtime.task.id,
      {
        status,
        result: {
          output,
          stopReason: status,
          messageIds: assistants.slice(-20).map((record) => record.id),
        },
        error,
        finishedAt: new Date().toISOString(),
      },
      runtime.task.executionId,
    );
    if (updated !== null) {
      runtime.task = updated;
      await this.writeArtifacts(updated, output);
      runtime.channel.emit({ type: "agent.delegation.finished", task: updated });
      runtime.parentEmit({ type: "agent.delegation.finished", task: updated });
      void this.deps.audit.append({
        type: "agent.delegation",
        sessionId: updated.parentSessionId,
        taskId: updated.id,
        childSessionId: updated.childSessionId,
        status: updated.status,
      });
    }
    this.finishRuntime(runtime);
  }

  private async writeArtifacts(task: AgentTask, output: string): Promise<void> {
    if (task.outputFile === undefined) return;
    try {
      await mkdir(path.dirname(task.outputFile), { recursive: true });
      await writeFile(
        task.outputFile,
        truncateText(output, MAX_ARTIFACT_CHARS),
        "utf8",
      );
      const metadataFile = path.join(path.dirname(task.outputFile), "metadata.json");
      await writeFile(metadataFile, JSON.stringify(task, null, 2), "utf8");
    } catch (error) {
      console.error("[agents] failed to write task artifacts", error);
    }
  }

  private armTimeout(runtime: Runtime): void {
    if (this.executionTimeoutMs <= 0) return;
    runtime.timeoutTimer = setTimeout(() => {
      void this.timeoutRuntime(runtime);
    }, this.executionTimeoutMs);
    runtime.timeoutTimer.unref?.();
  }

  private async timeoutRuntime(runtime: Runtime): Promise<void> {
    if (
      this.runtimes.get(runtime.task.id) !== runtime ||
      isTerminal(runtime.task.status)
    ) {
      return;
    }
    runtime.timedOut = true;
    await this.deps.tasks.update(
      runtime.task.id,
      {
        status: "timeout",
        error: {
          code: "AGENT_TASK_TIMEOUT",
          message: `子任务超过 ${this.executionTimeoutMs} ms 未完成。`,
        },
      },
      runtime.task.executionId,
    );
    runtime.controller.abort();
    this.deps.lock.cancel(runtime.child.id, runtime.task.executionId);
  }

  private async stopTask(task: AgentTask): Promise<AgentTask> {
    const current = this.deps.tasks.get(task.id) ?? task;
    if (isTerminal(current.status)) return current;
    const runtime = this.runtimes.get(current.id);
    if (runtime === undefined || runtime.task.executionId !== current.executionId) {
      return current;
    }
    const updated = await this.deps.tasks.update(
      current.id,
      {
        status: "cancelled",
        error: { code: "AGENT_TASK_CANCELLED", message: "子任务已停止。" },
      },
      current.executionId,
    );
    if (updated !== null) {
      runtime.task = updated;
      runtime.parentEmit({ type: "agent.delegation.updated", task: updated });
      runtime.channel.emit({ type: "agent.delegation.updated", task: updated });
    }
    runtime.controller.abort();
    this.deps.lock.cancel(current.childSessionId, current.executionId);
    // Do not report a stopped task before its final result and artifacts have
    // been written. A misbehaving tool can delay this, so keep it bounded.
    await this.waitForRuntime(
      runtime,
      5_000,
      new AbortController().signal,
    ).catch(() => undefined);
    return this.deps.tasks.get(current.id) ?? updated ?? current;
  }

  private async waitForRuntime(
    runtime: Runtime,
    timeoutMs: number,
    signal: AbortSignal,
  ): Promise<{ task: AgentTask; timedOut: boolean }> {
    if (signal.aborted) {
      throw new AppError("AGENT_TASK_WAIT_CANCELLED", "等待已取消。", 400);
    }
    if (runtime.cleaned) {
      return {
        task: this.deps.tasks.get(runtime.task.id) ?? runtime.task,
        timedOut: false,
      };
    }
    if (timeoutMs === 0) {
      return {
        task: runtime.task,
        timedOut: !isTerminal(runtime.task.status),
      };
    }

    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      if (Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => resolve("timeout"), timeoutMs);
        timer.unref?.();
      }
    });
    const aborted = new Promise<"aborted">((resolve) => {
      onAbort = () => resolve("aborted");
      signal.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const outcome = await Promise.race([
        runtime.done.then(() => "done" as const),
        timeout,
        aborted,
      ]);
      if (outcome === "aborted") {
        throw new AppError("AGENT_TASK_WAIT_CANCELLED", "等待已取消。", 400);
      }
      return {
        task: this.deps.tasks.get(runtime.task.id) ?? runtime.task,
        timedOut: outcome === "timeout",
      };
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (onAbort !== undefined) signal.removeEventListener("abort", onAbort);
    }
  }

  private finishRuntime(runtime: Runtime): void {
    if (runtime.cleaned) return;
    runtime.cleaned = true;
    if (runtime.timeoutTimer !== undefined) clearTimeout(runtime.timeoutTimer);
    runtime.parentSignal.removeEventListener("abort", runtime.onParentAbort);
    if (this.runtimes.get(runtime.task.id) === runtime) {
      this.runtimes.delete(runtime.task.id);
    }
    runtime.channel.finish();
    runtime.markReady();
    runtime.resolveDone();
  }
}
