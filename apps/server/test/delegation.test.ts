import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Fastify from "fastify";
import type {
  AgentEvent,
  AgentSession,
  AgentTask,
  ChatImage,
  ChatMessageRecord,
  DelegationSession,
  PaperSession,
  ScheduleSession,
} from "@codefly/protocol";
import type { AuditLog } from "../src/audit/log.js";
import { AgentConfigStore } from "../src/agent/config-store.js";
import { AgentDelegationManager } from "../src/agent/delegation.js";
import type { AgentService, AgentRunOptions } from "../src/agent/service.js";
import type { PaperService } from "../src/paper/service.js";
import type { ScheduleService } from "../src/schedule/service.js";
import { AgentTaskStore } from "../src/agent/task-store.js";
import { MessageStore } from "../src/llm/messages.js";
import { RunHub } from "../src/llm/run-hub.js";
import { SessionRunLock } from "../src/llm/run-lock.js";
import { SteerInbox } from "../src/llm/steer-inbox.js";
import { SessionStore } from "../src/session/store.js";
import { registerDelegationRoutes } from "../src/routes/delegations.js";

type RunImpl = (
  session: AgentSession,
  content: string,
  signal: AbortSignal,
  emit: (event: AgentEvent) => void,
  options: AgentRunOptions,
) => Promise<void>;

interface Harness {
  dir: string;
  dataDir: string;
  sessions: SessionStore;
  messages: MessageStore;
  tasks: AgentTaskStore;
  lock: SessionRunLock;
  steerInbox: SteerInbox;
  manager: AgentDelegationManager;
  parent: AgentSession;
  events: AgentEvent[];
  setRun: (run: RunImpl) => void;
  lastOptions: () => AgentRunOptions | undefined;
}

function record(
  sessionId: string,
  role: ChatMessageRecord["role"],
  content: string,
  status: ChatMessageRecord["status"] = "complete",
): ChatMessageRecord {
  const now = new Date().toISOString();
  return {
    id: `m_${Math.random().toString(36).slice(2)}`,
    sessionId,
    role,
    content,
    status,
    createdAt: now,
    updatedAt: now,
  };
}

async function immediateRun(
  harness: Pick<Harness, "messages">,
  session: { id: string },
  content: string,
  emit: (event: AgentEvent) => void,
): Promise<void> {
  const user = record(session.id, "user", content);
  const assistant = record(session.id, "assistant", "");
  await harness.messages.appendMany(session.id, [user, assistant]);
  emit({ type: "agent.started", userMessage: user });
  const completed = await harness.messages.update(session.id, assistant.id, {
    content: `done: ${content}`,
  });
  const message = completed ?? { ...assistant, content: `done: ${content}` };
  emit({ type: "agent.message", message });
  emit({ type: "agent.done", message });
}

async function createHarness(): Promise<Harness> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "codefly-delegation-"));
  const dataDir = path.join(dir, "data");
  const workspace = path.join(dir, "workspace");
  await mkdir(workspace, { recursive: true });
  const sessions = new SessionStore(path.join(dataDir, "sessions.json"));
  await sessions.init();
  const messages = new MessageStore(path.join(dataDir, "messages.json"));
  await messages.init();
  const tasks = new AgentTaskStore(path.join(dataDir, "agent-tasks.json"));
  await tasks.init();
  const agentConfig = new AgentConfigStore(path.join(dataDir, "agent.json"));
  await agentConfig.init();
  const lock = new SessionRunLock();
  const runHub = new RunHub(10);
  const steerInbox = new SteerInbox(messages);
  const parent = (await sessions.create(
    workspace,
    "parent",
    "workspace-write",
    "agent",
  )) as AgentSession;
  const events: AgentEvent[] = [];
  let runImpl: RunImpl;
  let lastOptions: AgentRunOptions | undefined;
  runImpl = async (session, content, _signal, emit) => {
    await immediateRun({ messages }, session, content, emit);
  };
  const agent = {
    assertReady: () => undefined,
    run: async (
      session: AgentSession,
      content: string,
      signal: AbortSignal,
      emit: (event: AgentEvent) => void,
      _images: readonly ChatImage[],
      options: AgentRunOptions,
    ) => {
      lastOptions = options;
      await runImpl(session, content, signal, emit, options);
    },
  } as unknown as AgentService;
  const manager = new AgentDelegationManager({
    agent,
    agentConfig,
    sessions,
    tasks,
    messages,
    runHub,
    lock,
    steerInbox,
    audit: { append: async () => undefined } as unknown as AuditLog,
    agentsDir: path.join(dataDir, "agents"),
    options: {
      maxActiveSubagents: 2,
      maxTotalAgents: 8,
      executionTimeoutMs: 1_000,
      maxSteps: 5,
    },
  });
  return {
    dir,
    dataDir,
    sessions,
    messages,
    tasks,
    lock,
    steerInbox,
    manager,
    parent,
    events,
    setRun: (run) => {
      runImpl = run;
    },
    lastOptions: () => lastOptions,
  };
}

function spawnInput(
  harness: Harness,
  prompt = "task",
  background = true,
) {
  return {
    parent: harness.parent,
    prompt,
    background,
    parentToolCallId: "call-1",
    signal: new AbortController().signal,
    emit: (event: AgentEvent) => harness.events.push(event),
  };
}

describe("AgentDelegationManager", () => {
  let harness: Harness | undefined;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    if (harness !== undefined) {
      await harness.manager.cancelTree(harness.parent.id);
      await rm(harness.dir, { recursive: true, force: true });
    }
    harness = undefined;
  });

  it("runs an isolated child and returns its persisted result", async () => {
    const current = harness!;
    const started = await current.manager.spawn(spawnInput(current, "hello"));
    const waited = await current.manager.wait({
      taskId: started.id,
      parent: current.parent,
      timeoutMs: 1_000,
      signal: new AbortController().signal,
    });

    expect(waited.timedOut).toBe(false);
    expect(waited.task.status).toBe("completed");
    expect(waited.task.result?.output).toBe("done: hello");
    expect(current.manager.list(current.parent)).toHaveLength(1);
    expect(current.manager.output({
      taskId: started.id,
      parent: current.parent,
    }).output).toBe("done: hello");
    const child = current.sessions.get(started.childSessionId) as AgentSession;
    expect(child).toMatchObject({
      origin: "subagent",
      parentSessionId: current.parent.id,
      rootSessionId: current.parent.id,
      delegationDepth: 1,
    });
    expect(current.lastOptions()?.enabledTools).not.toContain("spawn_agent");
    await expect(readFile(started.outputFile!, "utf8")).resolves.toBe(
      "done: hello",
    );
    expect(current.events.some((event) => event.type === "agent.delegation.finished")).toBe(
      true,
    );
  });

  it("supports foreground spawn and terminal resume with a new execution", async () => {
    const current = harness!;
    const first = await current.manager.spawn(
      spawnInput(current, "first", false),
    );
    expect(first.status).toBe("completed");
    const oldExecution = first.executionId;

    const resumed = await current.manager.send({
      taskId: first.id,
      parent: current.parent,
      message: "continue",
      signal: new AbortController().signal,
      emit: (event) => current.events.push(event),
    });
    expect(resumed.executionId).not.toBe(oldExecution);
    const waited = await current.manager.wait({
      taskId: first.id,
      parent: current.parent,
      timeoutMs: 1_000,
      signal: new AbortController().signal,
    });
    expect(waited.task.result?.output).toBe("done: continue");
  });

  it("stops a running child without completing it as a success", async () => {
    const current = harness!;
    current.setRun(async (session, _content, signal, emit) => {
      const user = record(session.id, "user", "hold");
      const assistant = record(session.id, "assistant", "", "streaming");
      await current.messages.appendMany(session.id, [user, assistant]);
      emit({ type: "agent.started", userMessage: user });
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
      const cancelled = await current.messages.update(session.id, assistant.id, {
        status: "cancelled",
      });
      if (cancelled !== null) emit({ type: "agent.message", message: cancelled });
    });
    const started = await current.manager.spawn(spawnInput(current));
    const stopped = await current.manager.stop({
      taskId: started.id,
      parent: current.parent,
      signal: new AbortController().signal,
    });
    expect(stopped.status).toBe("cancelled");
    const waited = await current.manager.wait({
      taskId: started.id,
      parent: current.parent,
      timeoutMs: 1_000,
      signal: new AbortController().signal,
    });
    expect(waited.task.status).toBe("cancelled");
    expect(waited.task.result?.stopReason).toBe("cancelled");
  });

  it("steers a running child through its inbox", async () => {
    const current = harness!;
    current.setRun(async (session, _content, signal, emit) => {
      const runSignal = current.lock.acquire(session.id, "agent", "run-steer");
      const combined = AbortSignal.any([signal, runSignal]);
      current.steerInbox.open(session.id);
      try {
        const user = record(session.id, "user", "start");
        const assistant = record(session.id, "assistant", "", "streaming");
        await current.messages.appendMany(session.id, [user, assistant]);
        emit({ type: "agent.started", userMessage: user });
        while (!combined.aborted) {
          const steered = current.steerInbox.take(session.id);
          if (steered.length > 0) {
            const completed = await current.messages.update(
              session.id,
              assistant.id,
              { content: `steered: ${steered[0]!.content}` },
            );
            const message = completed ?? {
              ...assistant,
              content: `steered: ${steered[0]!.content}`,
            };
            emit({ type: "agent.message", message });
            emit({ type: "agent.done", message });
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      } finally {
        current.steerInbox.close(session.id);
        current.lock.release(session.id);
      }
    });
    const started = await current.manager.spawn(spawnInput(current));
    await current.manager.send({
      taskId: started.id,
      parent: current.parent,
      message: "continue",
      signal: new AbortController().signal,
      emit: (event) => current.events.push(event),
    });
    const waited = await current.manager.wait({
      taskId: started.id,
      parent: current.parent,
      timeoutMs: 1_000,
      signal: new AbortController().signal,
    });
    expect(waited.task.status).toBe("completed");
    expect(waited.task.result?.output).toBe("steered: continue");
  });

  it("exposes task query and cancellation routes", async () => {
    const current = harness!;
    current.setRun(async (session, _content, signal, emit) => {
      const user = record(session.id, "user", "hold");
      await current.messages.appendMany(session.id, [user]);
      emit({ type: "agent.started", userMessage: user });
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });
    const started = await current.manager.spawn(spawnInput(current));
    const app = Fastify();
    registerDelegationRoutes(app, {
      sessions: current.sessions,
      tasks: current.tasks,
      manager: current.manager,
    });
    await app.ready();
    try {
      const list = await app.inject({
        method: "GET",
        url: `/api/agents?sessionId=${current.parent.id}`,
      });
      expect(list.statusCode).toBe(200);
      expect(list.json().tasks).toHaveLength(1);
      const detail = await app.inject({
        method: "GET",
        url: `/api/agents/${started.id}`,
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().task.id).toBe(started.id);
      const cancelled = await app.inject({
        method: "POST",
        url: `/api/agents/${started.id}/cancel`,
        payload: {},
      });
      expect(cancelled.statusCode).toBe(200);
      expect(cancelled.json().task.status).toBe("cancelled");
    } finally {
      await app.close();
    }
  });

  it("enforces the per-tree active child capacity", async () => {
    const current = harness!;
    current.setRun(async (session, _content, signal, emit) => {
      const user = record(session.id, "user", "hold");
      await current.messages.appendMany(session.id, [user]);
      emit({ type: "agent.started", userMessage: user });
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });
    const results = await Promise.allSettled([
      current.manager.spawn(spawnInput(current, "one")),
      current.manager.spawn(spawnInput(current, "two")),
      current.manager.spawn(spawnInput(current, "three")),
    ]);
    const tasks = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    const errors = results.flatMap((result) =>
      result.status === "rejected" ? [result.reason] : [],
    );
    expect(tasks).toHaveLength(2);
    expect(errors[0]).toMatchObject({ code: "AGENT_CAPACITY_EXCEEDED" });
    for (const task of tasks) {
      await current.manager.stop({
        taskId: task.id,
        parent: current.parent,
        signal: new AbortController().signal,
      });
    }
  });
});

describe("AgentDelegationManager for paper and schedule modes", () => {
  async function createSessionHarness(kind: "paper" | "schedule") {
    const dir = await mkdtemp(path.join(os.tmpdir(), "codefly-delegation-kind-"));
    const dataDir = path.join(dir, "data");
    const sessions = new SessionStore(path.join(dataDir, "sessions.json"));
    await sessions.init();
    const messages = new MessageStore(path.join(dataDir, "messages.json"));
    await messages.init();
    const tasks = new AgentTaskStore(path.join(dataDir, "agent-tasks.json"));
    await tasks.init();
    const agentConfig = new AgentConfigStore(path.join(dataDir, "agent.json"));
    await agentConfig.init();
    const lock = new SessionRunLock();
    const runHub = new RunHub(10);
    const steerInbox = new SteerInbox(messages);
    const parent = (await sessions.create(
      undefined,
      `${kind} parent`,
      "read-only",
      kind,
    )) as PaperSession | ScheduleSession;
    if (parent.kind === "paper") {
      await sessions.updatePaperContext(parent.id, ["p_1"]);
    }
    let seenChild: DelegationSession | undefined;
    const seenOptions: Array<Record<string, unknown>> = [];
    const runner = {
      assertReady: () => undefined,
      run: async (
        session: DelegationSession,
        content: string,
        _signal: AbortSignal,
        emit: (event: AgentEvent) => void,
        _images: readonly ChatImage[],
        options: Record<string, unknown>,
      ) => {
        seenChild = session;
        seenOptions.push(options);
        await immediateRun({ messages }, session, content, emit);
      },
    };
    const manager = new AgentDelegationManager({
      agent: {} as unknown as AgentService,
      paper: kind === "paper" ? (runner as unknown as PaperService) : undefined,
      schedule:
        kind === "schedule"
          ? (runner as unknown as ScheduleService)
          : undefined,
      agentConfig,
      sessions,
      tasks,
      messages,
      runHub,
      lock,
      steerInbox,
      audit: { append: async () => undefined } as unknown as AuditLog,
      agentsDir: path.join(dataDir, "agents"),
      options: { maxActiveSubagents: 2, maxTotalAgents: 8, executionTimeoutMs: 1_000 },
    });
    return { dir, sessions, manager, parent, seenChild: () => seenChild, seenOptions };
  }

  it.each(["paper", "schedule"] as const)(
    "runs a %s child session in the same mode without recursive delegation tools",
    async (kind) => {
      const harness = await createSessionHarness(kind);
      try {
        const spawned = await harness.manager.spawn({
          parent: harness.parent,
          prompt: "research subtask",
          background: true,
          parentToolCallId: "call-1",
          signal: new AbortController().signal,
          emit: () => undefined,
        });
        const waited = await harness.manager.wait({
          taskId: spawned.id,
          parent: harness.parent,
          timeoutMs: 1_000,
          signal: new AbortController().signal,
        });
        expect(waited.timedOut).toBe(false);
        expect(waited.task.status).toBe("completed");
        expect(waited.task.result?.output).toBe("done: research subtask");
        const child = harness.seenChild();
        expect(child?.kind).toBe(kind);
        expect(child).toMatchObject({
          origin: "subagent",
          parentSessionId: harness.parent.id,
          rootSessionId: harness.parent.id,
          delegationDepth: 1,
        });
        if (kind === "paper") {
          expect((child as PaperSession).paperIds).toEqual(["p_1"]);
        }
        const options = harness.seenOptions[0] ?? {};
        expect(options.executionId).toBe(spawned.executionId);
        expect(options.excludedTools).toEqual(
          expect.arrayContaining([
            "spawn_agent",
            "wait_agent",
            "list_agents",
            "agent_output",
            "agent_send",
            "agent_stop",
            "ask_user_question",
          ]),
        );
      } finally {
        await rm(harness.dir, { recursive: true, force: true });
      }
    },
  );
});

describe("AgentTaskStore", () => {
  it("fences stale executions and marks active tasks interrupted on reload", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "codefly-task-store-"));
    const file = path.join(dir, "tasks.json");
    try {
      const store = new AgentTaskStore(file);
      await store.init();
      const now = new Date().toISOString();
      const task: AgentTask = {
        id: "a_1",
        executionId: "e_1",
        rootSessionId: "s_root",
        parentSessionId: "s_parent",
        childSessionId: "s_child",
        title: "child",
        status: "running",
        background: true,
        depth: 1,
        createdAt: now,
        updatedAt: now,
      };
      await store.create(task);
      const advanced = await store.update(
        task.id,
        { executionId: "e_2", status: "running" },
        "e_1",
      );
      expect(advanced?.executionId).toBe("e_2");
      expect(
        await store.update(task.id, { status: "failed" }, "e_1"),
      ).toBeNull();
      expect(store.get(task.id)?.status).toBe("running");

      const reloaded = new AgentTaskStore(file);
      await reloaded.init();
      expect(reloaded.get(task.id)?.status).toBe("interrupted");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
