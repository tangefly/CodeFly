import { z } from "zod";
import type {
  AgentEvent,
  AgentTask,
  AgentToolMeta,
  DelegationSession,
  DelegationToolName,
} from "@codefly/protocol";
import { AppError } from "../http/errors.js";
import type { LlmToolDefinition } from "../llm/client.js";
import type { AgentDelegationPort } from "./delegation-port.js";
import type { ToolResult } from "./tools.js";

const spawnAgentArgs = z
  .object({
    prompt: z.string().trim().min(1).max(50_000),
    title: z.string().trim().min(1).max(120).optional(),
    background: z.boolean().optional(),
  })
  .strict();

const waitAgentArgs = z
  .object({
    task_id: z.string().trim().min(1).max(200),
    timeout_ms: z.number().int().min(0).max(3_600_000).optional(),
  })
  .strict();

const listAgentsArgs = z.object({}).strict();

const agentOutputArgs = z
  .object({
    task_id: z.string().trim().min(1).max(200),
    max_chars: z.number().int().min(1_000).max(100_000).optional(),
  })
  .strict();

const agentSendArgs = z
  .object({
    task_id: z.string().trim().min(1).max(200),
    message: z.string().trim().min(1).max(50_000),
  })
  .strict();

const agentStopArgs = z.object({ task_id: z.string().trim().min(1).max(200) }).strict();

const DELEGATION_DEFINITIONS: Record<DelegationToolName, LlmToolDefinition> = {
  spawn_agent: {
    type: "function",
    function: {
      name: "spawn_agent",
      description:
        "Delegate a self-contained subtask to an isolated child agent in the same mode and data scope. The child does not inherit this conversation history. By default it starts in the background and returns a task id; set background=false to wait for its result. Use wait_agent to collect background results.",
      parameters: {
        type: "object",
        properties: {
          prompt: {
            type: "string",
            description: "Complete instructions and context for the child task.",
          },
          title: {
            type: "string",
            description: "Optional short title for the child session.",
          },
          background: {
            type: "boolean",
            description:
              "Start asynchronously (default true). Set false to wait for completion in this call.",
          },
        },
        required: ["prompt"],
        additionalProperties: false,
      },
    },
  },
  wait_agent: {
    type: "function",
    function: {
      name: "wait_agent",
      description:
        "Wait for a child agent task and return its final output or current status. timeout_ms only bounds how long this call waits; it is not the child execution deadline.",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "Task id from spawn_agent." },
          timeout_ms: {
            type: "integer",
            minimum: 0,
            maximum: 3600000,
            description:
              "Maximum milliseconds to wait (default 30000; 0 polls once).",
          },
        },
        required: ["task_id"],
        additionalProperties: false,
      },
    },
  },
  list_agents: {
    type: "function",
    function: {
      name: "list_agents",
      description:
        "List direct child agent tasks of this session with ids and statuses.",
      parameters: { type: "object", properties: {}, additionalProperties: false },
    },
  },
  agent_output: {
    type: "function",
    function: {
      name: "agent_output",
      description: "Read the latest output or final result of a child agent task.",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "Task id from spawn_agent." },
          max_chars: {
            type: "integer",
            minimum: 1000,
            maximum: 100000,
            description:
              "Maximum characters to return (default 20000).",
          },
        },
        required: ["task_id"],
        additionalProperties: false,
      },
    },
  },
  agent_send: {
    type: "function",
    function: {
      name: "agent_send",
      description:
        "Send a message to a running child agent, or resume a finished child session with a new execution.",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "Task id from spawn_agent." },
          message: {
            type: "string",
            description: "Message for the child agent.",
          },
        },
        required: ["task_id", "message"],
        additionalProperties: false,
      },
    },
  },
  agent_stop: {
    type: "function",
    function: {
      name: "agent_stop",
      description:
        "Stop a running child agent task without cancelling the parent turn.",
      parameters: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "Task id from spawn_agent." },
        },
        required: ["task_id"],
        additionalProperties: false,
      },
    },
  },
};

export const DELEGATION_TOOL_DEFINITIONS: Record<
  DelegationToolName,
  LlmToolDefinition
> = DELEGATION_DEFINITIONS;

export const DELEGATION_TOOL_NAME_SET = new Set<string>(
  Object.values(DELEGATION_DEFINITIONS).map(
    (definition) => definition.function.name,
  ),
);

export function isDelegationTool(name: string): boolean {
  return DELEGATION_TOOL_NAME_SET.has(name);
}

export const DELEGATION_GUIDANCE =
  "You can delegate self-contained subtasks with spawn_agent when parallel work or an isolated context would help. Prefer background=true for independent research/reading tasks, then collect results with wait_agent. Inspect progress with list_agents/agent_output and stop work with agent_stop. Do not delegate recursively from a child agent; child tasks do not inherit this conversation history, so include all required context and constraints in each prompt.";

export interface DelegationToolContext {
  session: DelegationSession;
  delegations?: AgentDelegationPort;
  signal: AbortSignal;
  emit: (event: AgentEvent) => void;
  toolCallId: string;
}

function toolError(message: string, meta: AgentToolMeta = {}): ToolResult {
  return {
    content: message,
    status: "error",
    meta: { kind: "error", ...meta },
  };
}

function parseArgs<T>(
  schema: z.ZodType<T>,
  raw: string,
): { ok: true; data: T } | { ok: false; message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim() === "" ? "{}" : raw);
  } catch {
    return { ok: false, message: "Tool arguments must be valid JSON." };
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("; ");
    return { ok: false, message: `Invalid tool arguments: ${details}` };
  }
  return { ok: true, data: result.data };
}

function delegationMeta(task: AgentTask): AgentToolMeta {
  return {
    kind: "agent",
    taskId: task.id,
    childSessionId: task.childSessionId,
    agentStatus: task.status,
    running: task.status === "pending" || task.status === "running",
    data: task,
  };
}

function delegationResult(task: AgentTask, content: string): ToolResult {
  const status =
    task.status === "failed" ||
    task.status === "timeout" ||
    task.status === "interrupted"
      ? "error"
      : task.status === "cancelled"
        ? "cancelled"
        : "complete";
  return { content, status, meta: delegationMeta(task) };
}

function delegationFailure(error: unknown): ToolResult {
  return toolError(
    error instanceof Error ? error.message : String(error),
    { kind: "agent" },
  );
}

function requireDelegations(ctx: DelegationToolContext): AgentDelegationPort {
  if (ctx.delegations === undefined) {
    throw new AppError(
      "AGENT_DELEGATION_UNAVAILABLE",
      "主从 Agent 编排尚未启用。",
      500,
    );
  }
  return ctx.delegations;
}

async function spawnAgentResult(
  rawArgs: string,
  ctx: DelegationToolContext,
): Promise<ToolResult> {
  const parsed = parseArgs(spawnAgentArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "agent" });
  try {
    const task = await requireDelegations(ctx).spawn({
      parent: ctx.session,
      prompt: parsed.data.prompt,
      title: parsed.data.title,
      background: parsed.data.background ?? true,
      parentToolCallId: ctx.toolCallId,
      signal: ctx.signal,
      emit: ctx.emit,
    });
    const output = task.result?.output;
    return delegationResult(
      task,
      [
        `子任务 ${task.id} 已创建，状态：${task.status}。`,
        output === undefined || output === ""
          ? "使用 wait_agent 获取结果。"
          : `结果：\n${output}`,
      ].join("\n"),
    );
  } catch (error) {
    return delegationFailure(error);
  }
}

async function waitAgentResult(
  rawArgs: string,
  ctx: DelegationToolContext,
): Promise<ToolResult> {
  const parsed = parseArgs(waitAgentArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "agent" });
  try {
    const { task, timedOut } = await requireDelegations(ctx).wait({
      taskId: parsed.data.task_id,
      parent: ctx.session,
      timeoutMs: parsed.data.timeout_ms ?? 30_000,
      signal: ctx.signal,
    });
    const content = timedOut
      ? `等待超时，子任务 ${task.id} 当前状态：${task.status}。`
      : task.result?.output ||
        task.error?.message ||
        `子任务 ${task.id} 状态：${task.status}。`;
    return delegationResult(task, content);
  } catch (error) {
    return delegationFailure(error);
  }
}

function listAgentsResult(
  rawArgs: string,
  ctx: DelegationToolContext,
): ToolResult {
  const parsed = parseArgs(listAgentsArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "agent" });
  try {
    const tasks = requireDelegations(ctx).list(ctx.session);
    if (tasks.length === 0) {
      return {
        content: "当前会话没有子任务。",
        status: "complete",
        meta: { kind: "agent", data: [] },
      };
    }
    const lines = tasks.map(
      (task) =>
        `${task.id}  ${task.status}  ${task.title}  ${task.childSessionId}`,
    );
    return {
      content: `子任务（最新优先）：\n${lines.join("\n")}`,
      status: "complete",
      meta: { kind: "agent", data: tasks },
    };
  } catch (error) {
    return delegationFailure(error);
  }
}

function agentOutputResult(
  rawArgs: string,
  ctx: DelegationToolContext,
): ToolResult {
  const parsed = parseArgs(agentOutputArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "agent" });
  try {
    const { task, output } = requireDelegations(ctx).output({
      taskId: parsed.data.task_id,
      parent: ctx.session,
      maxChars: parsed.data.max_chars,
    });
    return delegationResult(
      task,
      output || `子任务 ${task.id} 暂无输出，状态：${task.status}。`,
    );
  } catch (error) {
    return delegationFailure(error);
  }
}

async function agentSendResult(
  rawArgs: string,
  ctx: DelegationToolContext,
): Promise<ToolResult> {
  const parsed = parseArgs(agentSendArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "agent" });
  try {
    const task = await requireDelegations(ctx).send({
      taskId: parsed.data.task_id,
      parent: ctx.session,
      message: parsed.data.message,
      signal: ctx.signal,
      emit: ctx.emit,
    });
    return delegationResult(
      task,
      `已向子任务 ${task.id} 发送消息，当前状态：${task.status}。`,
    );
  } catch (error) {
    return delegationFailure(error);
  }
}

async function agentStopResult(
  rawArgs: string,
  ctx: DelegationToolContext,
): Promise<ToolResult> {
  const parsed = parseArgs(agentStopArgs, rawArgs);
  if (!parsed.ok) return toolError(parsed.message, { kind: "agent" });
  try {
    const task = await requireDelegations(ctx).stop({
      taskId: parsed.data.task_id,
      parent: ctx.session,
      signal: ctx.signal,
    });
    return delegationResult(
      task,
      `子任务 ${task.id} 已停止，当前状态：${task.status}。`,
    );
  } catch (error) {
    return delegationFailure(error);
  }
}

export async function executeDelegationTool(
  name: string,
  rawArgs: string,
  ctx: DelegationToolContext,
): Promise<ToolResult> {
  switch (name) {
    case "spawn_agent":
      return spawnAgentResult(rawArgs, ctx);
    case "wait_agent":
      return waitAgentResult(rawArgs, ctx);
    case "list_agents":
      return listAgentsResult(rawArgs, ctx);
    case "agent_output":
      return agentOutputResult(rawArgs, ctx);
    case "agent_send":
      return agentSendResult(rawArgs, ctx);
    case "agent_stop":
      return agentStopResult(rawArgs, ctx);
    default:
      return toolError(`Unknown delegation tool: ${name}`, { kind: "agent" });
  }
}
