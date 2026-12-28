import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../src/audit/log.js";
import type { ExecService } from "../src/exec/service.js";
import { AppError } from "../src/http/errors.js";
import { LlmConfigStore } from "../src/llm/config-store.js";
import { MessageStore } from "../src/llm/messages.js";
import { SessionRunLock } from "../src/llm/run-lock.js";
import { RunHub } from "../src/llm/run-hub.js";
import { SteerInbox } from "../src/llm/steer-inbox.js";
import { registerSessionRoutes } from "../src/routes/sessions.js";
import { SessionStore } from "../src/session/store.js";
import { SettingsStore } from "../src/settings/store.js";

describe("POST /api/sessions/:id/steer", () => {
  let dir: string;
  let app: FastifyInstance;
  let sessions: SessionStore;
  let messages: MessageStore;
  let steerInbox: SteerInbox;
  let agentId: string;
  let chatId: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-steer-"));
    const dataDir = path.join(dir, "data");
    sessions = new SessionStore(path.join(dataDir, "sessions.json"));
    await sessions.init();
    messages = new MessageStore(path.join(dataDir, "messages.json"));
    await messages.init();
    const audit = new AuditLog(path.join(dataDir, "audit.jsonl"));
    await audit.init();
    const settings = new SettingsStore(path.join(dataDir, "settings.json"));
    await settings.init();
    steerInbox = new SteerInbox(messages);

    agentId = (await sessions.create("/tmp", "code", "workspace-write")).id;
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
      settings,
      llmConfig: new LlmConfigStore(path.join(dataDir, "llm.json")),
      audit,
      messages,
      lock: new SessionRunLock(),
      runHub: new RunHub(),
      steerInbox,
      exec: {} as ExecService,
    });
  });

  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("persists and queues a steer while a run is open", async () => {
    steerInbox.open(agentId);

    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${agentId}/steer`,
      payload: { message: "also check the logs" },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      accepted: boolean;
      message: { id: string; content: string };
    };
    expect(body.accepted).toBe(true);
    expect(body.message.content).toBe("also check the logs");
    expect(messages.list(agentId)).toMatchObject([
      { id: body.message.id, role: "user", content: "also check the logs" },
    ]);
    expect(steerInbox.take(agentId)).toMatchObject([
      { id: body.message.id },
    ]);
  });

  it("reports accepted: false when the turn already ended", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${agentId}/steer`,
      payload: { message: "too late" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ accepted: false });
    expect(messages.list(agentId)).toEqual([]);
  });

  it("rejects steering in chat mode", async () => {
    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${chatId}/steer`,
      payload: { message: "hello" },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: { code: "STEER_UNSUPPORTED" },
    });
  });

  it("persists images when steering", async () => {
    steerInbox.open(agentId);
    const image = {
      name: "pixel.png",
      mimeType: "image/png",
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    } as const;
    const response = await app.inject({
      method: "POST",
      url: `/api/sessions/${agentId}/steer`,
      payload: { message: "", images: [image] },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      accepted: boolean;
      message: { images?: unknown };
    };
    expect(body.accepted).toBe(true);
    expect(body.message.images).toEqual([image]);
    expect(steerInbox.take(agentId)[0]?.images).toEqual([image]);
  });
});
