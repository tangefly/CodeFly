import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChatMessageRecord } from "@codefly/protocol";
import type { AuditLog } from "../src/audit/log.js";
import {
  LlmError,
  type LlmChatMessage,
  type LlmClientLike,
  type LlmCompleteOptions,
  type LlmCompleteResult,
  type LlmStreamResult,
} from "../src/llm/client.js";
import { LlmConfigStore, type LlmInternalConfig } from "../src/llm/config-store.js";
import { MessageStore } from "../src/llm/messages.js";
import { SessionTitler, sanitizeTitle } from "../src/llm/title.js";
import { SessionStore } from "../src/session/store.js";

const audit = {
  append: async () => undefined,
  recent: async () => [],
} as unknown as AuditLog;

class FakeTitleClient implements LlmClientLike {
  title = "修复日志解析";
  fail = false;
  /** When set, the first response is reasoning-only and hits the token cap. */
  reasonFirst = false;
  private calls = 0;
  readonly prompts: string[] = [];
  readonly configs: LlmInternalConfig[] = [];
  readonly options: Array<LlmCompleteOptions | undefined> = [];
  readonly maxTokens: Array<number | undefined> = [];

  async streamChat(): Promise<LlmStreamResult> {
    throw new Error("not used");
  }

  async complete(
    _config: LlmInternalConfig,
    messages: LlmChatMessage[],
    _signal: AbortSignal,
    maxTokens?: number,
    options?: LlmCompleteOptions,
  ): Promise<LlmCompleteResult> {
    this.configs.push(_config);
    this.prompts.push(String(messages.at(-1)?.content ?? ""));
    this.maxTokens.push(maxTokens);
    this.options.push(options);
    if (this.fail) throw new LlmError("LLM_NETWORK_ERROR", "offline", 502);
    this.calls += 1;
    if (this.reasonFirst && this.calls === 1) {
      return {
        content: "",
        reasoningContent: "我需要先想一想这个会话的标题应该怎么概括。",
        finishReason: "length",
        latencyMs: 5,
        model: "test-model",
      };
    }
    return {
      content: this.title,
      finishReason: "stop",
      latencyMs: 5,
      model: "test-model",
    };
  }
}

function message(
  sessionId: string,
  role: ChatMessageRecord["role"],
  content: string,
): ChatMessageRecord {
  const now = new Date().toISOString();
  return {
    id: `m_${role}_${Math.random().toString(16).slice(2)}`,
    sessionId,
    role,
    content,
    status: "complete",
    createdAt: now,
    updatedAt: now,
  };
}

describe("SessionTitler", () => {
  let dir: string;
  let workspace: string;
  let sessions: SessionStore;
  let messages: MessageStore;
  let llmConfig: LlmConfigStore;
  let client: FakeTitleClient;
  let titler: SessionTitler;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-title-"));
    workspace = path.join(dir, "my-project");
    await mkdir(workspace, { recursive: true });
    sessions = new SessionStore(path.join(dir, "sessions.json"));
    await sessions.init();
    messages = new MessageStore(path.join(dir, "messages.json"));
    await messages.init();
    llmConfig = new LlmConfigStore(path.join(dir, "llm.json"));
    await llmConfig.init();
    await llmConfig.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "test-key",
    });
    client = new FakeTitleClient();
    titler = new SessionTitler({
      sessions,
      messages,
      llmConfig,
      client,
      audit,
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("names a default-titled session after its first exchange", async () => {
    const session = await sessions.create(workspace, undefined, "workspace-write");
    expect(session.title).toBe("my-project");
    expect(session.titleSource).toBe("default");

    await messages.appendMany(session.id, [
      message(session.id, "user", "帮我修一下日志解析的报错"),
      message(session.id, "assistant", "问题出在分隔符上……"),
    ]);

    const titled = await titler.maybeTitle(session.id);
    expect(titled?.title).toBe("修复日志解析");
    expect(titled?.titleSource).toBe("auto");
    expect(client.prompts[0]).toContain("帮我修一下日志解析的报错");
    expect(client.prompts[0]).toContain("问题出在分隔符上");
    expect(client.options[0]?.temperature).toBe(0.2);
    expect(client.maxTokens[0]).toBe(512);

    // Persisted, and a second turn does not rename again.
    const reloaded = new SessionStore(path.join(dir, "sessions.json"));
    await reloaded.init();
    expect(reloaded.get(session.id)?.title).toBe("修复日志解析");
    expect(await titler.maybeTitle(session.id)).toBeNull();
    expect(client.prompts).toHaveLength(1);
  });

  it("falls back to the first user message before it is persisted", async () => {
    const session = await sessions.create(workspace, undefined, "workspace-write");
    const titled = await titler.maybeTitle(session.id, "给登录页加个记住我选项");
    expect(titled?.title).toBe("修复日志解析");
    expect(client.prompts[0]).toContain("给登录页加个记住我选项");
  });

  it("never overwrites a user-provided title", async () => {
    const session = await sessions.create(workspace, "我的会话", "workspace-write");
    await messages.appendMany(session.id, [
      message(session.id, "user", "随便聊聊"),
    ]);

    expect(await titler.maybeTitle(session.id)).toBeNull();
    expect(sessions.get(session.id)?.title).toBe("我的会话");
    expect(client.prompts).toHaveLength(0);
  });

  it("leaves the default in place when the model call fails", async () => {
    client.fail = true;
    const session = await sessions.create(workspace, undefined, "workspace-write");
    const titled = await titler.maybeTitle(session.id, "你好");
    expect(titled).toBeNull();
    expect(sessions.get(session.id)?.title).toBe("my-project");
    expect(sessions.get(session.id)?.titleSource).toBe("default");
  });

  it("uses the session model without changing the global model", async () => {
    const session = await sessions.create(workspace, undefined, "workspace-write");
    const alpha = await llmConfig.update({
      baseUrl: "https://alpha.example.com/v1",
      model: "alpha",
      apiKey: "alpha-key",
    });
    await sessions.updateLlm(session.id, {
      llmProfileId: alpha.activeProfileId!,
    });
    await llmConfig.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "test-key",
    });

    await titler.maybeTitle(session.id, "总结一下这段代码");

    expect(client.configs[0]?.model).toBe("alpha");
    expect(llmConfig.getInternal().model).toBe("test-model");
  });

  it("disables Qwen thinking for the title request", async () => {
    await llmConfig.update({
      baseUrl: "https://api.example.com/v1",
      model: "Qwen3.8-27B-FP8",
      apiKey: "test-key",
    });
    const session = await sessions.create(workspace, undefined, "workspace-write");
    await titler.maybeTitle(session.id, "总结一下这段代码");

    expect(client.options[0]).toEqual({
      temperature: 0.2,
      chatTemplateKwargs: { enable_thinking: false },
    });

    client.options.length = 0;
    const other = await sessions.create(workspace, undefined, "workspace-write");
    await llmConfig.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "test-key",
    });
    await titler.maybeTitle(other.id, "另一个话题");
    expect(client.options[0]).toEqual({ temperature: 0.2 });
  });

  it("retries with a larger budget when a reasoning model returns no content", async () => {
    client.reasonFirst = true;
    const session = await sessions.create(workspace, undefined, "workspace-write");
    const titled = await titler.maybeTitle(session.id, "帮我总结这篇论文");
    expect(titled?.title).toBe("修复日志解析");
    expect(client.maxTokens).toEqual([512, 2048]);
    expect(sessions.get(session.id)?.titleSource).toBe("auto");
  });

  it("sanitizes quotes, prefixes, and trailing punctuation", () => {
    expect(sanitizeTitle('「修复登录问题。」')).toBe("修复登录问题");
    expect(sanitizeTitle('**标题：排查构建失败**')).toBe("排查构建失败");
    expect(sanitizeTitle("  Fix   the   parser. ")).toBe("Fix the parser");
  });
});
