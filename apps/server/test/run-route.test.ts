import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppError } from "../src/http/errors.js";
import { MessageStore } from "../src/llm/messages.js";
import { RunHub } from "../src/llm/run-hub.js";
import { registerLlmRoutes } from "../src/routes/llm.js";
import { registerSessionRoutes } from "../src/routes/sessions.js";
import { SessionStore } from "../src/session/store.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("active run routes", () => {
  let dir: string;
  let app: FastifyInstance;
  let sessions: SessionStore;
  let messages: MessageStore;
  let hub: RunHub;
  let sessionId: string;
  let chatId: string;
  let baseUrl: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-run-route-"));
    sessions = new SessionStore(path.join(dir, "sessions.json"));
    await sessions.init();
    messages = new MessageStore(path.join(dir, "messages.json"));
    await messages.init();
    hub = new RunHub();
    sessionId = (
      await sessions.create("/tmp", "test", "workspace-write")
    ).id;
    chatId = (
      await sessions.create(undefined, "chat", "read-only", "chat")
    ).id;

    app = Fastify();
    app.setErrorHandler((error, _request, reply) => {
      if (error instanceof AppError) {
        return reply.code(error.statusCode).send({
          error: { code: error.code, message: error.message },
        });
      }
      return reply
        .code(500)
        .send({ error: { code: "INTERNAL", message: "internal" } });
    });
    registerSessionRoutes(app, {
      sessions,
      settings: {} as never,
      llmConfig: {} as never,
      audit: {} as never,
      messages,
      lock: {} as never,
      runHub: hub,
      steerInbox: {} as never,
      exec: {} as never,
    });
    registerLlmRoutes(app, {
      sessions,
      messages,
      llmConfig: {} as never,
      chat: {} as never,
      titler: {} as never,
      audit: {} as never,
      runHub: hub,
    });
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    if (address === null || typeof address === "string") {
      throw new Error("expected numeric test port");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("lists active runs and reports the active kind with messages", async () => {
    const idle = await app.inject({
      method: "GET",
      url: `/api/sessions/${sessionId}/messages`,
    });
    expect(idle.statusCode).toBe(200);
    expect(idle.json()).toMatchObject({ messages: [], activeRun: null });

    const emptyRun = await app.inject({
      method: "GET",
      url: `/api/sessions/${sessionId}/run`,
    });
    expect(emptyRun.statusCode).toBe(204);

    const channel = hub.begin(sessionId, "agent", () => undefined);
    const active = await app.inject({ method: "GET", url: "/api/runs/active" });
    expect(active.json()).toEqual({
      runs: [{ sessionId, kind: "agent" }],
    });

    const busy = await app.inject({
      method: "GET",
      url: `/api/sessions/${sessionId}/messages`,
    });
    expect(busy.json()).toMatchObject({ activeRun: "agent" });
    channel.finish();
  });

  it("replays buffered events to a refreshed page and streams live ones", async () => {
    const channel = hub.begin(sessionId, "agent", () => undefined);
    channel.emit({ type: "agent.delta", messageId: "m1", data: "one" });

    const responsePromise = fetch(`${baseUrl}/api/sessions/${sessionId}/run`);
    const response = await responsePromise;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const collect = (async () => {
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      return text;
    })();

    await sleep(30);
    channel.emit({ type: "agent.delta", messageId: "m1", data: "two" });
    await sleep(30);
    channel.finish();
    const body = await collect;

    expect(body).toContain('"data":"one"');
    expect(body).toContain('"data":"two"');
    expect(body).toContain("id: 1");
    expect(body).toContain("id: 2");
  });

  it("attaches a chat session's active run through the same endpoint", async () => {
    const channel = hub.begin(chatId, "chat", () => undefined);
    channel.emit({
      type: "chat.delta",
      messageId: "m1",
      data: "hello",
    });

    const response = await fetch(`${baseUrl}/api/sessions/${chatId}/run`);
    expect(response.status).toBe(200);
    const reader = response.body!.getReader();
    const collect = (async () => {
      let text = "";
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
      }
      return text;
    })();
    await sleep(30);
    channel.finish();
    const body = await collect;

    expect(body).toContain('"type":"chat.delta"');
  });
});
