import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AGENT_TOOL_NAMES,
  type AgentEvent,
  type AgentSession,
  type AgentToolName,
  type AuditEvent,
} from "@codefly/protocol";
import type { AuditLog } from "../src/audit/log.js";
import type { ApprovalService } from "../src/approval/service.js";
import type { ExecService } from "../src/exec/service.js";
import { FileVersionStore } from "../src/fs/file-versions.js";
import type { QuestionService } from "../src/interaction/questions.js";
import {
  LlmError,
  type LlmChatMessage,
  type LlmClientLike,
  type LlmCompleteResult,
  type LlmStreamResult,
  type LlmToolDefinition,
  type StreamChatOptions,
} from "../src/llm/client.js";
import { LlmConfigStore, type LlmInternalConfig } from "../src/llm/config-store.js";
import { MessageStore } from "../src/llm/messages.js";
import { SessionRunLock } from "../src/llm/run-lock.js";
import { SteerInbox } from "../src/llm/steer-inbox.js";
import { AgentConfigStore } from "../src/agent/config-store.js";
import { AgentService } from "../src/agent/service.js";
import type {
  AgentToolExecutorLike,
  ToolExecutionContext,
  ToolResult,
} from "../src/agent/tools.js";

class FakeAgentClient implements LlmClientLike {
  mode:
    | "two-step"
    | "always-tool"
    | "error"
    | "abort"
    | "multi-read"
    | "image"
    | "final" = "two-step";
  reasoning = "";
  calls: LlmChatMessage[][] = [];
  configs: LlmInternalConfig[] = [];
  toolSets: LlmToolDefinition[][] = [];
  /** Runs once before the first response, e.g. to steer mid-stream. */
  onFirstStream?: () => Promise<void>;
  private count = 0;

  async streamChat(
    _config: LlmInternalConfig,
    messages: LlmChatMessage[],
    onDelta: (text: string) => void,
    signal: AbortSignal,
    options?: StreamChatOptions,
  ): Promise<LlmStreamResult> {
    // Snapshot the conversation: the loop keeps mutating its array, and a
    // test comparing request N must see what the provider actually got.
    this.configs.push(_config);
    this.calls.push([...messages]);
    this.toolSets.push(options?.tools ?? []);

    if (this.mode === "error") {
      throw new LlmError("LLM_HTTP_ERROR", "upstream failed", 502);
    }

    if (this.reasoning !== "") {
      options?.onReasoningDelta?.(this.reasoning);
    }

    if (this.mode === "abort") {
      onDelta("partial");
      await new Promise<never>((_resolve, reject) => {
        if (signal.aborted) {
          reject(new LlmError("LLM_ABORTED", "aborted", 499));
          return;
        }
        signal.addEventListener(
          "abort",
          () => reject(new LlmError("LLM_ABORTED", "aborted", 499)),
          { once: true },
        );
      });
    }

    if (this.mode === "always-tool") {
      this.count += 1;
      onDelta("checking…");
      return {
        content: "checking…",
        finishReason: "tool_calls",
        toolCalls: [
          {
            id: `call_${this.count}`,
            name: "run_command",
            arguments: '{"command":"echo hi"}',
          },
        ],
      };
    }

    if (this.mode === "image" && this.count === 0) {
      this.count += 1;
      onDelta("looking");
      return {
        content: "looking",
        finishReason: "tool_calls",
        toolCalls: [
          { id: "call_img", name: "read_image", arguments: '{"path":"shot.png"}' },
        ],
      };
    }

    if (this.mode === "multi-read" && this.count === 0) {
      this.count += 1;
      onDelta("reading");
      return {
        content: "reading",
        finishReason: "tool_calls",
        toolCalls: [
          { id: "call_r1", name: "read_file", arguments: '{"path":"a.txt"}' },
          { id: "call_r2", name: "read_file", arguments: '{"path":"b.txt"}' },
          { id: "call_r3", name: "read_file", arguments: '{"path":"c.txt"}' },
        ],
      };
    }

    if (this.mode === "final") {
      if (this.count === 0) await this.onFirstStream?.();
      this.count += 1;
      onDelta("final answer");
      return { content: "final answer", finishReason: "stop", toolCalls: [] };
    }

    if (this.count === 0) {
      this.count += 1;
      onDelta("working");
      return {
        content: "working",
        reasoningContent: this.reasoning !== "" ? this.reasoning : undefined,
        finishReason: "tool_calls",
        usage: {
          promptTokens: 100,
          completionTokens: 5,
          totalTokens: 105,
          cachedTokens: 60,
        },
        durationMs: 42,
        firstTokenMs: 10,
        toolCalls: [
          {
            id: "call_1",
            name: "run_command",
            arguments: '{"command":"echo hi"}',
          },
        ],
      };
    }

    onDelta("done");
    return {
      content: "done",
      reasoningContent: this.reasoning !== "" ? this.reasoning : undefined,
      finishReason: "stop",
      usage: {
        promptTokens: 120,
        completionTokens: 8,
        totalTokens: 128,
        cachedTokens: 90,
      },
      toolCalls: [],
    };
  }

  async complete(): Promise<LlmCompleteResult> {
    return { content: "OK", latencyMs: 1, model: "test-model" };
  }
}

class FakeTools implements AgentToolExecutorLike {
  executed: Array<{ name: string; args: string }> = [];
  emitApproval = false;
  delayMs = 0;
  active = 0;
  maxActive = 0;
  /** Runs while a tool is executing, e.g. to steer mid-turn. */
  onExecute?: (ctx: ToolExecutionContext) => Promise<void>;

  definitions(enabledTools: AgentToolName[]): LlmToolDefinition[] {
    return enabledTools.map((name) => ({
      type: "function",
      function: {
        name,
        description: `fake ${name}`,
        parameters: { type: "object", properties: {} },
      },
    }));
  }

  async execute(
    name: string,
    rawArguments: string,
    ctx: ToolExecutionContext,
  ): Promise<ToolResult> {
    this.executed.push({ name, args: rawArguments });
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    try {
      await this.onExecute?.(ctx);
      if (this.delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.delayMs));
      }
      if (this.emitApproval) {
        ctx.emit({
          type: "agent.approval_required",
          approvalId: "a_fake",
          execId: "e_fake",
          toolCallId: ctx.toolCallId,
          kind: "exec",
          command: "echo hi",
          currentMode: "workspace-write",
          requestedMode: "danger-full-access",
          justification: "test",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
      }
      if (name === "read_image") {
        return {
          content: "Read image shot.png (image/png, 1x1, 70 bytes).",
          status: "complete",
          meta: {
            kind: "image",
            path: "shot.png",
            mime: "image/png",
            width: 1,
            height: 1,
            imageDataUrl: "data:image/png;base64,AAAA",
          },
        };
      }
      return {
        content: "tool output",
        status: "complete",
        meta: { kind: "command", command: "echo hi", exitCode: 0 },
      };
    } finally {
      this.active -= 1;
    }
  }
}

const audit = (events: AuditEvent[]): AuditLog =>
  ({
    append: async (event: AuditEvent) => {
      events.push({ ...event, ts: new Date().toISOString() });
    },
    recent: async () => [],
  }) as unknown as AuditLog;

function makeSession(): AgentSession {
  return {
    id: "s_agent",
    kind: "agent",
    title: "agent",
    workspaceRoot: "/tmp",
    mode: "workspace-write",
    approvalPolicy: "ask",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastDenial: null,
  };
}

describe("AgentService", () => {
  let dir: string;
  let messageStore: MessageStore;
  let agentConfig: AgentConfigStore;
  let llmConfig: LlmConfigStore;
  let client: FakeAgentClient;
  let tools: FakeTools;
  let lock: SessionRunLock;
  let steerInbox: SteerInbox;
  let auditEvents: AuditEvent[];
  let service: AgentService;
  let session: AgentSession;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-agent-"));
    llmConfig = new LlmConfigStore(path.join(dir, "llm.json"));
    await llmConfig.init();
    await llmConfig.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "key",
    });
    agentConfig = new AgentConfigStore(path.join(dir, "agent.json"));
    await agentConfig.init();
    messageStore = new MessageStore(path.join(dir, "messages.json"));
    await messageStore.init();
    client = new FakeAgentClient();
    tools = new FakeTools();
    lock = new SessionRunLock();
    steerInbox = new SteerInbox(messageStore);
    auditEvents = [];
    service = new AgentService({
      messages: messageStore,
      llmConfig,
      agentConfig,
      audit: audit(auditEvents),
      client,
      tools,
      lock,
      steerInbox,
      exec: {} as ExecService,
      approvals: {} as ApprovalService,
      questions: {} as QuestionService,
      fileVersions: new FileVersionStore(),
      approvalTimeoutMs: 1_200,
      dataDir: path.join(dir, "data"),
      maxReadBytes: 2 * 1024 * 1024,
      maxWriteBytes: 5 * 1024 * 1024,
    });
    session = makeSession();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("uses the session model without changing the global profile", async () => {
    const alpha = await llmConfig.update({
      baseUrl: "https://alpha.example.com/v1",
      model: "alpha",
      apiKey: "alpha-key",
      reasoningEfforts: ["default", "high"],
    });
    await llmConfig.update({
      baseUrl: "https://beta.example.com/v1",
      model: "beta",
      apiKey: "beta-key",
    });
    client.mode = "final";

    await service.run(
      {
        ...session,
        llmProfileId: alpha.activeProfileId!,
        llmThinking: false,
        llmReasoningEffort: "high",
      },
      "please check",
      new AbortController().signal,
      () => undefined,
    );

    expect(client.configs[0]).toMatchObject({
      model: "alpha",
      apiKey: "alpha-key",
      thinking: false,
      reasoningEffort: "high",
    });
    expect(llmConfig.getInternal().model).toBe("beta");
  });

  it("runs a tool-call step and then a final answer", async () => {
    const events: AgentEvent[] = [];
    await service.run(session, "please check", new AbortController().signal, (event) =>
      events.push(event),
    );

    const records = messageStore.list(session.id);
    expect(records.map((record) => record.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);
    expect(records[0]).toMatchObject({ content: "please check" });
    expect(records[1]).toMatchObject({ content: "working", status: "complete" });
    expect(records[1]!.usage).toMatchObject({
      promptTokens: 100,
      completionTokens: 5,
      totalTokens: 105,
      cachedTokens: 60,
    });
    expect(records[1]!.usage?.contextBreakdown).toEqual({
      systemTokens: expect.any(Number),
      toolsTokens: expect.any(Number),
      messageTokens: expect.any(Number),
    });
    expect(records[1]!.durationMs).toBe(42);
    expect(records[1]!.firstTokenMs).toBe(10);
    expect(records[1]!.toolCalls).toEqual([
      {
        id: "call_1",
        name: "run_command",
        arguments: '{"command":"echo hi"}',
      },
    ]);
    expect(records[2]).toMatchObject({
      role: "tool",
      toolCallId: "call_1",
      toolName: "run_command",
      content: "tool output",
      status: "complete",
    });
    expect(records[3]).toMatchObject({ content: "done", status: "complete" });
    expect(records[3]!.usage).toMatchObject({
      promptTokens: 120,
      completionTokens: 8,
      totalTokens: 128,
      cachedTokens: 90,
    });
    expect(records[3]!.usage?.contextBreakdown).toEqual({
      systemTokens: expect.any(Number),
      toolsTokens: expect.any(Number),
      messageTokens: expect.any(Number),
    });

    expect(tools.executed).toEqual([
      { name: "run_command", args: '{"command":"echo hi"}' },
    ]);
    expect(client.toolSets[0]?.map((tool) => tool.function.name)).toEqual([
      ...AGENT_TOOL_NAMES,
    ]);

    const secondCall = client.calls[1]!;
    const assistantToolCall = secondCall.find(
      (message) => message.role === "assistant" && message.tool_calls?.length,
    );
    expect(assistantToolCall?.tool_calls?.[0]).toMatchObject({
      id: "call_1",
      type: "function",
      function: { name: "run_command", arguments: '{"command":"echo hi"}' },
    });
    expect(
      secondCall.find((message) => message.role === "tool"),
    ).toMatchObject({ tool_call_id: "call_1", content: "tool output" });

    expect(events.map((event) => event.type)).toEqual([
      "agent.started",
      "agent.step",
      "agent.delta",
      "agent.message",
      "agent.tool.started",
      "agent.tool.finished",
      "agent.step",
      "agent.delta",
      "agent.message",
      "agent.done",
    ]);
    expect(events.at(-1)).toMatchObject({ type: "agent.done" });
    expect(lock.isBusy(session.id)).toBe(false);
    expect(auditEvents.some((event) => event.type === "agent.run")).toBe(true);
    expect(auditEvents.some((event) => event.type === "agent.tool")).toBe(true);
  });

  it("injects runtime context and AGENTS.md as ephemeral user messages", async () => {
    await writeFile(
      path.join(dir, "AGENTS.md"),
      "# 项目约定\n- 回答前先跑 pnpm test。\n",
      "utf8",
    );
    session.workspaceRoot = dir;
    await service.run(session, "please check", new AbortController().signal, () =>
      undefined,
    );

    const firstCall = client.calls[0]!;
    expect(firstCall[0]).toMatchObject({ role: "system" });
    const system = String(firstCall[0]!.content);
    // Stable prompt: guidance follows enabled tools; volatile facts are out.
    expect(system).toContain("Tool guidance:");
    expect(system).toContain("run_command");
    expect(system).toContain("Inspect files with read_file");
    expect(system).toContain("clickable Markdown link");
    expect(system).toContain("[src/App.tsx](./src/App.tsx)");
    expect(system).not.toContain("Workspace root");

    const userMessages = firstCall.filter((message) => message.role === "user");
    // Stable workspace instructions stay in the pinned prefix; the volatile
    // runtime snapshot is placed right before the current user turn.
    expect(userMessages[0]!.content).toContain("<project_instructions");
    expect(userMessages[0]!.content).toContain("AGENTS.md");
    expect(userMessages[0]!.content).toContain("回答前先跑 pnpm test");
    expect(userMessages[1]!.content).toContain("<runtime_context>");
    expect(userMessages[1]!.content).toContain(dir);
    expect(userMessages[1]!.content).toContain("workspace-write");
    expect(userMessages[1]!.content).toContain("run_command");
    expect(userMessages[2]!.content).toBe("please check");

    // Hidden from the transcript but snapshotted on the user record so the
    // next request replays the same prompt prefix instead of rewriting it.
    const records = messageStore.list(session.id);
    expect(
      records.some((record) => record.content.includes("runtime_context")),
    ).toBe(false);
    expect(records[0]).toMatchObject({ role: "user", content: "please check" });
    expect(records[0]!.contextMessages?.[0]).toContain("<runtime_context>");
  });

  it("streams reasoning and echoes it back when tools are present", async () => {
    client.reasoning = "check first";
    const events: AgentEvent[] = [];
    await service.run(session, "please check", new AbortController().signal, (event) =>
      events.push(event),
    );

    expect(events.some((event) => event.type === "agent.reasoning")).toBe(true);
    const records = messageStore.list(session.id);
    expect(records[1]).toMatchObject({
      content: "working",
      reasoning: "check first",
    });

    const secondCall = client.calls[1]!;
    const assistantToolCall = secondCall.find(
      (message) => message.role === "assistant" && message.tool_calls?.length,
    );
    expect(assistantToolCall?.reasoning_content).toBe("check first");
  });

  it("persists an LLM error and emits agent.error", async () => {
    client.mode = "error";
    const events: AgentEvent[] = [];
    await service.run(session, "fail", new AbortController().signal, (event) =>
      events.push(event),
    );

    const records = messageStore.list(session.id);
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({ role: "assistant", status: "error" });
    expect(records[1]!.error).toContain("upstream failed");
    expect(
      events.some(
        (event) => event.type === "agent.error" && event.code === "LLM_HTTP_ERROR",
      ),
    ).toBe(true);
    expect(lock.isBusy(session.id)).toBe(false);
  });

  it("cancels on client abort and releases the lock", async () => {
    client.mode = "abort";
    const controller = new AbortController();
    const events: AgentEvent[] = [];
    const pending = service.run(session, "cancel", controller.signal, (event) =>
      events.push(event),
    );

    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (events.some((event) => event.type === "agent.delta")) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    controller.abort();
    await pending;

    const records = messageStore.list(session.id);
    expect(records[1]).toMatchObject({ status: "cancelled" });
    expect(events.some((event) => event.type === "agent.error")).toBe(false);
    expect(lock.isBusy(session.id)).toBe(false);
  });

  it("cancels when the run is cancelled server-side", async () => {
    client.mode = "abort";
    const events: AgentEvent[] = [];
    const pending = service.run(
      session,
      "cancel",
      new AbortController().signal,
      (event) => events.push(event),
    );

    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (events.some((event) => event.type === "agent.delta")) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(lock.cancel(session.id)).toBe("agent");
    await pending;

    const records = messageStore.list(session.id);
    expect(records[1]).toMatchObject({ status: "cancelled" });
    expect(events.some((event) => event.type === "agent.error")).toBe(false);
    expect(lock.isBusy(session.id)).toBe(false);
  });

  it("runs read-only tool calls in parallel while preserving order", async () => {
    client.mode = "multi-read";
    tools.delayMs = 40;
    const events: AgentEvent[] = [];
    await service.run(session, "read files", new AbortController().signal, (event) =>
      events.push(event),
    );

    expect(tools.maxActive).toBeGreaterThan(1);
    expect(tools.executed.map((entry) => entry.args)).toEqual([
      '{"path":"a.txt"}',
      '{"path":"b.txt"}',
      '{"path":"c.txt"}',
    ]);

    const records = messageStore.list(session.id);
    expect(records.map((record) => record.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "tool",
      "tool",
      "assistant",
    ]);
    expect(records.slice(2, 5).map((record) => record.toolCallId)).toEqual([
      "call_r1",
      "call_r2",
      "call_r3",
    ]);

    const finished = events
      .filter(
        (event): event is Extract<AgentEvent, { type: "agent.tool.finished" }> =>
          event.type === "agent.tool.finished",
      )
      .map((event) => event.message.toolCallId);
    expect(finished).toEqual(["call_r1", "call_r2", "call_r3"]);
  });

  it("sends read_image tool results as text+image content parts", async () => {
    client.mode = "image";
    await service.run(session, "look at the screenshot", new AbortController().signal, () =>
      undefined,
    );

    const records = messageStore.list(session.id);
    expect(records.map((record) => record.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);
    expect(records[2]).toMatchObject({
      toolName: "read_image",
      meta: { kind: "image", mime: "image/png" },
    });

    const toolMessage = client.calls[1]!.find((message) => message.role === "tool");
    expect(toolMessage?.content).toEqual([
      { type: "text", text: "Read image shot.png (image/png, 1x1, 70 bytes)." },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ]);
  });

  it("forwards approval events from tools", async () => {
    tools.emitApproval = true;
    const events: AgentEvent[] = [];
    await service.run(session, "approve", new AbortController().signal, (event) =>
      events.push(event),
    );

    const approval = events.find(
      (event) => event.type === "agent.approval_required",
    );
    expect(approval).toMatchObject({
      type: "agent.approval_required",
      approvalId: "a_fake",
      toolCallId: "call_1",
      requestedMode: "danger-full-access",
    });
  });

  it("delivers a steered message at the next step boundary", async () => {
    tools.onExecute = async () => {
      const steered = await steerInbox.enqueue(session.id, "also check the logs");
      expect(steered).not.toBeNull();
    };
    const events: AgentEvent[] = [];

    await service.run(session, "first", new AbortController().signal, (event) =>
      events.push(event),
    );

    expect(client.calls).toHaveLength(2);
    // The first request predates the steer; the second one carries it.
    expect(
      client.calls[0]!.some((message) => message.content === "also check the logs"),
    ).toBe(false);
    expect(
      client.calls[1]!.some((message) => message.content === "also check the logs"),
    ).toBe(true);
    expect(events.some((event) => event.type === "agent.steered")).toBe(true);

    const records = messageStore.list(session.id);
    expect(
      records.filter((record) => record.content === "also check the logs"),
    ).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: "agent.done" });
  });

  it("keeps the turn alive when a steer arrives during the final answer", async () => {
    client.mode = "final";
    client.onFirstStream = async () => {
      await steerInbox.enqueue(session.id, "one more thing");
    };
    const events: AgentEvent[] = [];

    await service.run(session, "first", new AbortController().signal, (event) =>
      events.push(event),
    );

    expect(client.calls).toHaveLength(2);
    expect(
      client.calls[1]!.some((message) => message.content === "one more thing"),
    ).toBe(true);
    expect(events.filter((event) => event.type === "agent.done")).toHaveLength(1);
    expect(events.at(-1)).toMatchObject({ type: "agent.done" });
  });

  it("rejects steering when no tool-loop run is open", async () => {
    await expect(steerInbox.enqueue(session.id, "late")).resolves.toBeNull();
  });
});
