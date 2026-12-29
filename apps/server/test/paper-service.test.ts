import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  AgentEvent,
  ArxivPaper,
  AuditEvent,
  PaperSession,
} from "@codefly/protocol";
import type { AuditLog } from "../src/audit/log.js";
import { PRUNE_MARKER } from "../src/llm/history-budget.js";
import {
  LlmError,
  type LlmChatMessage,
  type LlmClientLike,
  type LlmCompleteResult,
  type LlmStreamResult,
  type LlmToolDefinition,
  type StreamChatOptions,
} from "../src/llm/client.js";
import {
  LlmConfigStore,
  type LlmInternalConfig,
} from "../src/llm/config-store.js";
import { MessageStore } from "../src/llm/messages.js";
import { SessionRunLock } from "../src/llm/run-lock.js";
import { SessionStore } from "../src/session/store.js";
import type { ArxivClient } from "../src/paper/arxiv-client.js";
import { PaperLibraryStore } from "../src/paper/library-store.js";
import { PaperService } from "../src/paper/service.js";
import type { PaperTextStore } from "../src/paper/text-store.js";
import { PaperToolExecutor } from "../src/paper/tools.js";

const arxivPaper: ArxivPaper = {
  arxivId: "2501.01234",
  version: 1,
  title: "A Test Paper about Retrieval",
  authors: ["Ada Lovelace"],
  abstract: "We study retrieval augmented generation.",
  categories: ["cs.CL"],
  primaryCategory: "cs.CL",
  publishedAt: "2025-01-02T00:00:00Z",
  updatedAt: "2025-01-02T00:00:00Z",
  pdfUrl: "https://arxiv.org/pdf/2501.01234v1",
  absUrl: "https://arxiv.org/abs/2501.01234",
  comment: null,
  journalRef: null,
  doi: null,
};

class FakePaperClient implements LlmClientLike {
  calls: LlmChatMessage[][] = [];
  configs: LlmInternalConfig[] = [];
  toolSets: LlmToolDefinition[][] = [];
  overflowOnce = false;
  private overflowed = false;
  private count = 0;

  async streamChat(
    _config: LlmInternalConfig,
    messages: LlmChatMessage[],
    onDelta: (text: string) => void,
    _signal: AbortSignal,
    options?: StreamChatOptions,
  ): Promise<LlmStreamResult> {
    this.configs.push(_config);
    // Snapshot the conversation: the loop keeps mutating its array, and a
    // test comparing turns must see what the provider actually got.
    this.calls.push([...messages]);
    this.toolSets.push(options?.tools ?? []);
    if (this.overflowOnce && !this.overflowed) {
      this.overflowed = true;
      throw new LlmError("LLM_CONTEXT_EXCEEDED", "context length exceeded");
    }
    if (this.count === 0) {
      this.count += 1;
      onDelta("adding");
      return {
        content: "adding",
        finishReason: "tool_calls",
        usage: { promptTokens: 10, completionTokens: 2, totalTokens: 12 },
        toolCalls: [
          {
            id: "call_1",
            name: "library_add",
            arguments: '{"arxiv_id":"2501.01234","tags":["rag"]}',
          },
        ],
      };
    }
    onDelta("done");
    return { content: "done", finishReason: "stop", toolCalls: [] };
  }

  async complete(): Promise<LlmCompleteResult> {
    return { content: "OK", latencyMs: 1, model: "test-model" };
  }
}

function fakeText(): PaperTextStore {
  return {
    outline: async (paperId: string) => ({
      paperId,
      pageCount: 4,
      charCount: 12_000,
      sections: [{ title: "Abstract", startPage: 1, endPage: 1 }],
    }),
    readPages: async (
      _paperId: string,
      startPage: number,
      endPage: number,
    ) => ({
      text: "paper content",
      startPage,
      endPage,
      chars: 100,
    }),
    readSection: async () => ({
      text: "section content",
      section: { title: "Abstract", startPage: 1, endPage: 1 },
      startPage: 1,
      endPage: 1,
      chars: 100,
    }),
    search: async () => [{ page: 1, excerpt: "retrieval" }],
    ensurePdf: async () => "/tmp/paper.pdf",
    delete: async () => undefined,
  } as unknown as PaperTextStore;
}

function fakeArxiv(): ArxivClient {
  return {
    search: async () => [arxivPaper],
    getById: async () => arxivPaper,
    downloadPdf: async () => "/tmp/paper.pdf",
  } as unknown as ArxivClient;
}

describe("PaperService", () => {
  let dir: string;
  let sessions: SessionStore;
  let library: PaperLibraryStore;
  let messages: MessageStore;
  let client: FakePaperClient;
  let llmConfig: LlmConfigStore;
  let service: PaperService;
  let session: PaperSession;
  let auditEvents: AuditEvent[];

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-paper-service-"));
    sessions = new SessionStore(path.join(dir, "sessions.json"));
    await sessions.init();
    session = (await sessions.create(
      undefined,
      "paper test",
      "read-only",
      "paper",
    )) as PaperSession;

    llmConfig = new LlmConfigStore(path.join(dir, "llm.json"));
    await llmConfig.init();
    await llmConfig.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "key",
      contextWindow: 64_000,
    });
    messages = new MessageStore(path.join(dir, "messages.json"));
    await messages.init();
    library = new PaperLibraryStore(path.join(dir, "library.json"));
    await library.init();
    client = new FakePaperClient();
    auditEvents = [];
    const audit = {
      append: async (event: AuditEvent) => {
        auditEvents.push({ ...event, ts: new Date().toISOString() });
      },
      recent: async () => [],
    } as unknown as AuditLog;
    const arxiv = fakeArxiv();
    service = new PaperService({
      messages,
      llmConfig,
      audit,
      client,
      lock: new SessionRunLock(),
      sessions,
      library,
      text: fakeText(),
      arxiv,
      tools: new PaperToolExecutor({
        library,
        text: fakeText(),
        arxiv,
      }),
      maxSteps: 10,
      maxReadChars: 20_000,
    });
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

    await service.run(
      {
        ...session,
        llmProfileId: alpha.activeProfileId!,
        llmThinking: false,
        llmReasoningEffort: "high",
      },
      "add this paper",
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

  it("runs a paper tool and persists the turn", async () => {
    const events: AgentEvent[] = [];
    await service.run(session, "add this paper", new AbortController().signal, (event) =>
      events.push(event),
    );

    const records = messages.list(session.id);
    expect(records.map((record) => record.role)).toEqual([
      "user",
      "assistant",
      "tool",
      "assistant",
    ]);
    expect(records[2]).toMatchObject({
      toolName: "library_add",
      status: "complete",
    });
    expect(records[3]).toMatchObject({ content: "done" });

    const paper = library.getByArxivId("2501.01234");
    expect(paper).toBeDefined();
    expect(paper?.tags).toEqual(["rag"]);
    expect(sessions.getPaperOrThrow(session.id).paperIds).toContain(paper?.id);

    expect(events.map((event) => event.type)).toContain("agent.tool.finished");
    expect(events.map((event) => event.type)).toContain("session.updated");
    expect(events.at(-1)).toMatchObject({ type: "agent.done" });

    expect(client.toolSets[0]?.map((tool) => tool.function.name)).toEqual([
      "scholar_search",
      "scholar_get",
      "arxiv_search",
      "arxiv_get",
      "paper_outline",
      "paper_read",
      "paper_search",
      "library_add",
      "library_search",
      "library_update",
      "library_export",
      "spawn_agent",
      "wait_agent",
      "list_agents",
      "agent_output",
      "agent_send",
      "agent_stop",
    ]);
    const firstCall = client.calls[0]!;
    expect(firstCall[0]).toMatchObject({ role: "system" });
    expect(String(firstCall[0]!.content)).toContain("paper research assistant");
    expect(String(firstCall[0]!.content)).toContain("Structured notes rubric");
    expect(String(firstCall[0]!.content)).toContain("核心方法");
    const updateTool = client.toolSets[0]?.find(
      (tool) => tool.function.name === "library_update",
    );
    expect(
      JSON.stringify(updateTool?.function.parameters),
    ).toContain("核心方法");
    // Volatile facts moved out of the system prompt into a runtime snapshot.
    expect(String(firstCall[0]!.content)).not.toContain("Date:");
    expect(firstCall[1]).toMatchObject({ role: "user" });
    expect(String(firstCall[1]!.content)).toContain("<runtime_context>");
    expect(String(firstCall[1]!.content)).toContain("Library:");
    expect(firstCall[2]!.content).toBe("add this paper");
    const toolResult = client.calls[1]?.find((message) => message.role === "tool");
    expect(String(toolResult?.content)).toContain("A Test Paper about Retrieval");
    expect(auditEvents.some((event) => event.type === "paper.run")).toBe(true);
  });

  it("keeps the historical prompt prefix stable across turns", async () => {
    await service.run(session, "add this paper", new AbortController().signal, () =>
      undefined,
    );
    const firstTurnLastPrompt = client.calls.at(-1)!;

    await service.run(session, "follow up", new AbortController().signal, () =>
      undefined,
    );
    const secondTurnFirstPrompt = client.calls.at(-1)!;

    // The next request replays the exact prompt prefix from the previous
    // turn; only the fresh runtime snapshot and new user message are new.
    expect(
      secondTurnFirstPrompt.slice(0, firstTurnLastPrompt.length),
    ).toEqual(firstTurnLastPrompt);
    expect(secondTurnFirstPrompt.at(-1)!.content).toBe("follow up");
    const latestContext = secondTurnFirstPrompt.at(-2)!;
    expect(String(latestContext.content)).toContain("<runtime_context>");
    expect(String(latestContext.content)).toContain(
      "A Test Paper about Retrieval",
    );
    expect(String(secondTurnFirstPrompt[1]!.content)).not.toContain(
      "A Test Paper about Retrieval",
    );

    const userRecords = messages
      .list(session.id)
      .filter((record) => record.role === "user");
    expect(userRecords).toHaveLength(2);
    expect(userRecords[0]!.contextMessages?.[0]).toContain("Library:");
    expect(userRecords[1]!.contextMessages?.[0]).toContain(
      "A Test Paper about Retrieval",
    );
  });

  it("compacts a stale tool result from the previous turn on the next request", async () => {
    const long = "x".repeat(200_000);
    await messages.appendMany(session.id, [
      {
        id: "m_u1",
        sessionId: session.id,
        role: "user",
        content: "search first",
        status: "complete",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "m_a1",
        sessionId: session.id,
        role: "assistant",
        content: "",
        status: "complete",
        model: "test-model",
        toolCalls: [
          { id: "c_prev", name: "web_search", arguments: '{"query":"x"}' },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "m_t1",
        sessionId: session.id,
        role: "tool",
        content: long,
        status: "complete",
        toolCallId: "c_prev",
        toolName: "web_search",
        toolArguments: '{"query":"x"}',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "m_a2",
        sessionId: session.id,
        role: "assistant",
        content: "previous answer",
        status: "complete",
        model: "test-model",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);

    await service.run(session, "next question", new AbortController().signal, () =>
      undefined,
    );

    const firstCall = client.calls[0]!;
    const tool = firstCall.find((message) => message.role === "tool");
    // The 200K previous-turn result is no longer sent verbatim: middle-pruning
    // alone already brings it under the 100K budget.
    expect(String(tool?.content)).toContain(PRUNE_MARKER);
    expect(tool?.content).not.toBe(long);
    // The persisted UI record keeps the full original output.
    expect(messages.list(session.id).find((record) => record.id === "m_t1")?.content).toBe(
      long,
    );
  });

  it("retries once with forced compaction after a context-window rejection", async () => {
    const prev = "y".repeat(20_000);
    await messages.appendMany(session.id, [
      {
        id: "m_u1",
        sessionId: session.id,
        role: "user",
        content: "search",
        status: "complete",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "m_a1",
        sessionId: session.id,
        role: "assistant",
        content: "",
        status: "complete",
        model: "test-model",
        toolCalls: [
          { id: "c_prev", name: "web_search", arguments: '{"query":"x"}' },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "m_t1",
        sessionId: session.id,
        role: "tool",
        content: prev,
        status: "complete",
        toolCallId: "c_prev",
        toolName: "web_search",
        toolArguments: '{"query":"x"}',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "m_a2",
        sessionId: session.id,
        role: "assistant",
        content: "previous answer",
        status: "complete",
        model: "test-model",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    client.overflowOnce = true;
    const events: AgentEvent[] = [];

    await service.run(session, "continue", new AbortController().signal, (event) =>
      events.push(event),
    );

    expect(client.calls.length).toBeGreaterThanOrEqual(2);
    const firstTool = client.calls[0]!.find((message) => message.role === "tool");
    expect(firstTool?.content).toBe(prev);
    const retriedTool = client.calls[1]!.find((message) => message.role === "tool");
    expect(String(retriedTool?.content)).toContain("Older tool output omitted");
    expect(events.some((event) => event.type === "agent.error")).toBe(false);
    expect(events.at(-1)).toMatchObject({ type: "agent.done" });
  });
});
