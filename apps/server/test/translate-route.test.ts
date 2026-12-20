import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { TranslationEvent } from "@codefly/protocol";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../src/http/errors.js";
import {
  type LlmChatMessage,
  type LlmClientLike,
  type LlmCompleteResult,
  type LlmStreamResult,
  type StreamChatOptions,
} from "../src/llm/client.js";
import { LlmConfigStore, type LlmInternalConfig } from "../src/llm/config-store.js";
import { registerTranslateRoutes } from "../src/routes/translate.js";

class FakeClient implements LlmClientLike {
  calls: Array<{
    config: LlmInternalConfig;
    messages: LlmChatMessage[];
    options?: StreamChatOptions;
  }> = [];

  async streamChat(
    config: LlmInternalConfig,
    messages: LlmChatMessage[],
    onDelta: (text: string) => void,
    _signal: AbortSignal,
    options?: StreamChatOptions,
  ): Promise<LlmStreamResult> {
    this.calls.push({ config, messages, options });
    options?.onActivity?.();
    onDelta("你好");
    onDelta("，世界");
    return {
      content: "你好，世界",
      finishReason: "stop",
      usage: { totalTokens: 4 },
      toolCalls: [],
    };
  }

  async complete(): Promise<LlmCompleteResult> {
    throw new Error("translation never calls complete()");
  }
}

function parseEvents(body: string): TranslationEvent[] {
  return body
    .split("\n\n")
    .flatMap((chunk) => {
      const data = chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice("data:".length).trim())
        .join("\n");
      if (data === "") return [];
      return [JSON.parse(data) as TranslationEvent];
    });
}

describe("translation route", () => {
  let dir: string;
  let app: FastifyInstance;
  let configStore: LlmConfigStore;
  let client: FakeClient;
  let baseUrl: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-translate-"));
    configStore = new LlmConfigStore(path.join(dir, "llm.json"));
    await configStore.init();
    client = new FakeClient();

    app = Fastify();
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.message },
        });
      }
      return reply
        .code(500)
        .send({ error: { code: "INTERNAL", message: String(error) } });
    });
    registerTranslateRoutes(app, { llmConfig: configStore, client });
    baseUrl = await app.listen({ host: "127.0.0.1", port: 0 });
  });

  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  async function configure(): Promise<void> {
    await configStore.update({
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      apiKey: "test-key",
    });
  }

  async function translate(input: {
    text: string;
    target: "zh" | "en";
  }): Promise<Response> {
    return fetch(`${baseUrl}/api/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  }

  it("streams translation deltas and a completed text", async () => {
    await configure();

    const response = await translate({ text: "Hello world", target: "zh" });
    expect(response.status).toBe(200);

    const events = parseEvents(await response.text());
    expect(events.map((event) => event.type)).toEqual([
      "translation.delta",
      "translation.delta",
      "translation.done",
    ]);
    const done = events.at(-1);
    if (done?.type !== "translation.done") throw new Error("missing done event");
    expect(done.text).toBe("你好，世界");

    const call = client.calls[0]!;
    expect(call.config).toMatchObject({ thinking: false });
    expect(call.config).not.toHaveProperty("temperature");
    expect(call.options?.temperature).toBe(0.2);
    expect(call.messages[0]?.content).toContain("Simplified Chinese");
    expect(call.messages.at(-1)).toEqual({
      role: "user",
      content: "Hello world",
    });
  });

  it("asks for academic English when target is en", async () => {
    await configure();

    const response = await translate({ text: "这是摘要。", target: "en" });
    expect(response.status).toBe(200);
    const events = parseEvents(await response.text());
    expect(events.at(-1)?.type).toBe("translation.done");
    expect(client.calls[0]?.messages[0]?.content).toContain("English");
  });

  it("rejects translation when no model is configured", async () => {
    const response = await translate({ text: "Hello", target: "zh" });
    expect(response.status).toBe(400);
    const payload = (await response.json()) as {
      error: { code: string };
    };
    expect(payload.error.code).toBe("LLM_NOT_CONFIGURED");
  });
});
