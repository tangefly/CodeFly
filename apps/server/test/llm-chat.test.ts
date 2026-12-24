import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  ChatEvent,
  ChatImage,
  ChatMessageRecord,
  Session,
} from "@codefly/protocol";
import type { AuditLog } from "../src/audit/log.js";
import {
  LlmError,
  type LlmChatMessage,
  type LlmClientLike,
  type LlmCompleteResult,
  type LlmStreamResult,
  type StreamChatOptions,
} from "../src/llm/client.js";
import { config } from "../src/config.js";
import {
  DEFAULT_SYSTEM_PROMPT,
  LlmConfigStore,
  type LlmInternalConfig,
} from "../src/llm/config-store.js";
import { MessageStore } from "../src/llm/messages.js";
import { ChatService } from "../src/llm/service.js";
import { SessionRunLock } from "../src/llm/run-lock.js";

const audit = {
  append: async () => undefined,
  recent: async () => [],
} as unknown as AuditLog;

class FakeClient implements LlmClientLike {
  mode: "ok" | "error" | "abort" | "slow" = "ok";
  reasoning = "";
  calls: Array<{ config: LlmInternalConfig; messages: LlmChatMessage[] }> = [];
  completions: LlmInternalConfig[] = [];

  async streamChat(
    config: LlmInternalConfig,
    messages: LlmChatMessage[],
    onDelta: (text: string) => void,
    signal: AbortSignal,
    options?: StreamChatOptions,
  ): Promise<LlmStreamResult> {
    this.calls.push({ config, messages });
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
    if (this.mode === "slow") {
      let content = "";
      for (let index = 0; index < 6; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        options?.onActivity?.();
        onDelta("tick");
        content += "tick";
      }
      return {
        content,
        finishReason: "stop",
        usage: { totalTokens: 6 },
        toolCalls: [],
      };
    }
    onDelta("Hello");
    onDelta(" world");
    return {
      content: "Hello world",
      reasoningContent: this.reasoning !== "" ? this.reasoning : undefined,
      finishReason: "stop",
      usage: { totalTokens: 3 },
      toolCalls: [],
    };
  }

  async complete(
    config: LlmInternalConfig,
    _messages: LlmChatMessage[],
    _signal: AbortSignal,
    _maxTokens?: number,
  ): Promise<LlmCompleteResult> {
    this.completions.push(config);
    if (this.mode === "error") {
      throw new LlmError("LLM_HTTP_ERROR", "upstream failed", 502);
    }
    return { content: "OK", latencyMs: 5, model: config.model };
  }
}

function makeSession(id = "s_test"): Session {
  return {
    id,
    kind: "agent",
    title: "test",
    workspaceRoot: "/tmp",
    mode: "workspace-write",
    approvalPolicy: "ask",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    lastDenial: null,
  };
}

function priorRecord(
  sessionId: string,
  role: "user" | "assistant",
  content: string,
  index: number,
): ChatMessageRecord {
  const now = new Date().toISOString();
  return {
    id: `m_prior_${index}`,
    sessionId,
    role,
    content,
    status: "complete",
    createdAt: now,
    updatedAt: now,
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("ChatService", () => {
  let dir: string;
  let configStore: LlmConfigStore;
  let messageStore: MessageStore;
  let client: FakeClient;
  let service: ChatService;
  let session: Session;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-chat-"));
    configStore = new LlmConfigStore(path.join(dir, "llm.json"));
    await configStore.init();
    await configStore.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "test-key",
    });
    messageStore = new MessageStore(path.join(dir, "messages.json"));
    await messageStore.init();
    client = new FakeClient();
    service = new ChatService({
      messages: messageStore,
      llmConfig: configStore,
      audit,
      client,
      lock: new SessionRunLock(),
      options: { testMaxTokens: 16 },
    });
    session = makeSession();
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("streams deltas and persists the completed turn", async () => {
    const events: ChatEvent[] = [];
    await service.chat(session, "hi", new AbortController().signal, (event) =>
      events.push(event),
    );

    const history = messageStore.list(session.id);
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({
      role: "user",
      content: "hi",
      status: "complete",
    });
    expect(history[1]).toMatchObject({
      role: "assistant",
      content: "Hello world",
      status: "complete",
      model: "test-model",
      usage: { totalTokens: 3 },
    });

    expect(events.map((event) => event.type)).toEqual([
      "chat.started",
      "chat.delta",
      "chat.delta",
      "chat.done",
    ]);
    const started = events[0];
    if (!started || started.type !== "chat.started") {
      throw new Error("missing started");
    }
    expect(history[0]!.id).toBe(started.userMessage.id);
    expect(history[1]!.id).toBe(started.assistantMessage.id);

    const sent = client.calls[0]!;
    const filePrompt = existsSync(config.chatPromptFile)
      ? readFileSync(config.chatPromptFile, "utf8").trim()
      : "";
    expect(sent.messages[0]).toMatchObject({
      role: "system",
      // Chat uses the markdown prompt file; an absent/empty file falls back.
      content: filePrompt || DEFAULT_SYSTEM_PROMPT,
    });
    expect(sent.messages.at(-1)).toMatchObject({ role: "user", content: "hi" });
  });

  it("streams and persists reasoning", async () => {
    client.reasoning = "let me think";
    const events: ChatEvent[] = [];
    await service.chat(session, "hi", new AbortController().signal, (event) =>
      events.push(event),
    );

    expect(events.map((event) => event.type)).toEqual([
      "chat.started",
      "chat.reasoning",
      "chat.delta",
      "chat.delta",
      "chat.done",
    ]);
    const history = messageStore.list(session.id);
    expect(history[1]).toMatchObject({
      role: "assistant",
      content: "Hello world",
      reasoning: "let me think",
      status: "complete",
    });
  });

  it("includes prior turns in the next request", async () => {
    await service.chat(session, "first", new AbortController().signal, () => undefined);
    await service.chat(session, "second", new AbortController().signal, () => undefined);

    const second = client.calls[1]!;
    expect(second.messages).toContainEqual({ role: "user", content: "first" });
    expect(second.messages).toContainEqual({
      role: "assistant",
      content: "Hello world",
    });
    expect(second.messages.at(-1)).toEqual({ role: "user", content: "second" });
  });

  it("uses the session profile without activating it globally", async () => {
    const alpha = await configStore.update({
      baseUrl: "https://alpha.example.com/v1",
      model: "alpha",
      apiKey: "alpha-key",
      reasoningEfforts: ["default", "high"],
    });
    const alphaId = alpha.activeProfileId!;
    await configStore.update({
      baseUrl: "https://beta.example.com/v1",
      model: "beta",
      apiKey: "beta-key",
    });
    const selectedSession = {
      ...session,
      llmProfileId: alphaId,
      llmThinking: false,
      llmReasoningEffort: "high",
    };

    await service.chat(
      selectedSession,
      "hi",
      new AbortController().signal,
      () => undefined,
    );

    expect(client.calls[0]?.config).toMatchObject({
      model: "alpha",
      apiKey: "alpha-key",
      thinking: false,
      reasoningEffort: "high",
    });
    expect(configStore.getInternal()).toMatchObject({
      model: "beta",
      apiKey: "beta-key",
      thinking: true,
    });
  });

  it("persists an error and emits chat.error", async () => {
    client.mode = "error";
    const events: ChatEvent[] = [];
    await service.chat(session, "hi", new AbortController().signal, (event) =>
      events.push(event),
    );

    const history = messageStore.list(session.id);
    expect(history[1]).toMatchObject({ status: "error", content: "" });
    expect(history[1]!.error).toContain("upstream failed");
    expect(
      events.some((event) => event.type === "chat.error" && event.code === "LLM_HTTP_ERROR"),
    ).toBe(true);
  });

  it("persists a cancelled partial response on abort", async () => {
    client.mode = "abort";
    const controller = new AbortController();
    const events: ChatEvent[] = [];
    const pending = service.chat(session, "hi", controller.signal, (event) =>
      events.push(event),
    );

    await waitFor(() =>
      events.some((event) => event.type === "chat.delta"),
    );
    controller.abort();
    await pending;

    const history = messageStore.list(session.id);
    expect(history[1]).toMatchObject({ status: "cancelled", content: "partial" });
    expect(events.some((event) => event.type === "chat.error")).toBe(false);
  });

  it("cancels an in-flight request when the run is cancelled server-side", async () => {
    client.mode = "abort";
    const lock = new SessionRunLock();
    const cancellable = new ChatService({
      messages: messageStore,
      llmConfig: configStore,
      audit,
      client,
      lock,
      options: { testMaxTokens: 16 },
    });
    const events: ChatEvent[] = [];
    const pending = cancellable.chat(
      session,
      "hi",
      new AbortController().signal,
      (event) => events.push(event),
    );

    await waitFor(() => events.some((event) => event.type === "chat.delta"));
    expect(lock.cancel(session.id)).toBe("chat");
    await pending;

    const history = messageStore.list(session.id);
    expect(history[1]).toMatchObject({ status: "cancelled", content: "partial" });
    expect(events.some((event) => event.type === "chat.error")).toBe(false);
    expect(lock.isBusy(session.id)).toBe(false);
  });

  it("re-arms the timeout while the model keeps streaming", async () => {
    await configStore.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      timeoutMs: 1000,
    });
    client.mode = "slow";
    const events: ChatEvent[] = [];
    await service.chat(session, "hi", new AbortController().signal, (event) =>
      events.push(event),
    );

    const history = messageStore.list(session.id);
    expect(history[1]).toMatchObject({
      status: "complete",
      content: "ticktickticktickticktick",
    });
    expect(events.some((event) => event.type === "chat.error")).toBe(false);
  });

  it("times out when the provider stops producing output", async () => {
    await configStore.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      timeoutMs: 1000,
    });
    client.mode = "abort";
    const events: ChatEvent[] = [];
    await service.chat(session, "hi", new AbortController().signal, (event) =>
      events.push(event),
    );

    const history = messageStore.list(session.id);
    expect(history[1]).toMatchObject({ status: "error", content: "partial" });
    expect(history[1]!.error).toContain("没有输出");
    expect(
      events.some(
        (event) => event.type === "chat.error" && event.code === "LLM_TIMEOUT",
      ),
    ).toBe(true);
  });

  it("sends the full history and drops a leading assistant turn", async () => {
    await messageStore.appendMany(session.id, [
      priorRecord(session.id, "assistant", "orphan answer", 99),
    ]);

    let index = 0;
    for (let turn = 0; turn < 4; turn += 1) {
      await messageStore.appendMany(session.id, [
        priorRecord(session.id, "user", "u".repeat(100), index++),
        priorRecord(session.id, "assistant", "a".repeat(100), index++),
      ]);
    }

    await service.chat(
      session,
      "new question",
      new AbortController().signal,
      () => undefined,
    );

    const sent = client.calls[0]!;
    // No local character budget: every prior turn is sent as-is.
    expect(sent.messages).toHaveLength(10);
    expect(sent.messages[1]).toMatchObject({
      role: "user",
      content: "u".repeat(100),
    });
    expect(sent.messages.some((message) => message.content === "orphan answer")).toBe(
      false,
    );
    expect(sent.messages.at(-1)).toEqual({
      role: "user",
      content: "new question",
    });
  });

  it("tests the provider with the stored configuration", async () => {
    const ok = await service.test({});
    expect(ok).toMatchObject({ ok: true, message: "OK", model: "test-model" });

    client.mode = "error";
    const failed = await service.test({});
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain("upstream failed");
  });

  it("tests with the selected saved profile's key", async () => {
    const first = await configStore.update({
      baseUrl: "https://api.alpha.com/v1",
      model: "alpha-model",
      apiKey: "alpha-key",
    });
    const firstId = first.activeProfileId!;
    await configStore.update({
      baseUrl: "https://api.beta.com/v1",
      model: "beta-model",
      apiKey: "beta-key",
    });

    await service.test({
      baseUrl: "https://api.alpha.com/v1",
      model: "alpha-model",
    });
    expect(client.completions.at(-1)?.apiKey).toBe("alpha-key");

    // A new model on the selected profile's provider reuses its key.
    await service.test({
      baseUrl: "https://api.alpha.com/v1",
      model: "alpha-model-2",
      profileId: firstId,
    });
    expect(client.completions.at(-1)?.apiKey).toBe("alpha-key");

    // Another provider must not receive the active profile's key.
    await service.test({
      baseUrl: "https://api.gamma.com/v1",
      model: "gamma-model",
    });
    expect(client.completions.at(-1)?.apiKey).toBe("");
  });

  it("refuses when no provider is configured", async () => {
    const emptyStore = new LlmConfigStore(path.join(dir, "empty-llm.json"));
    await emptyStore.init();
    const emptyService = new ChatService({
      messages: messageStore,
      llmConfig: emptyStore,
      audit,
      client,
      lock: new SessionRunLock(),
      options: { testMaxTokens: 16 },
    });

    expect(() => emptyService.assertReady(session)).toThrowError();
    try {
      emptyService.assertReady(session);
    } catch (error) {
      expect(error).toMatchObject({ code: "LLM_NOT_CONFIGURED" });
    }
  });

  it("sends and persists an image-only user turn", async () => {
    const image: ChatImage = {
      name: "pixel.png",
      mimeType: "image/png",
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    };
    const events: ChatEvent[] = [];
    await service.chat(
      session,
      "",
      new AbortController().signal,
      (event) => events.push(event),
      [image],
    );

    expect(messageStore.list(session.id)[0]).toMatchObject({
      role: "user",
      content: "",
      images: [image],
    });
    expect(client.calls[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: [
        { type: "image_url", image_url: { url: image.dataUrl } },
      ],
    });
    expect(events[0]?.type).toBe("chat.started");
  });
});
