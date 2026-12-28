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

describe("PATCH /api/sessions/:id/llm", () => {
  let dir: string;
  let app: FastifyInstance;
  let sessions: SessionStore;
  let llmConfig: LlmConfigStore;
  let sessionId: string;
  let profileId: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "codefly-session-llm-"));
    const dataDir = path.join(dir, "data");
    sessions = new SessionStore(path.join(dataDir, "sessions.json"));
    await sessions.init();
    const messages = new MessageStore(path.join(dataDir, "messages.json"));
    await messages.init();
    const audit = new AuditLog(path.join(dataDir, "audit.jsonl"));
    await audit.init();
    const settings = new SettingsStore(path.join(dataDir, "settings.json"));
    await settings.init();
    llmConfig = new LlmConfigStore(path.join(dataDir, "llm.json"));
    await llmConfig.init();
    const alpha = await llmConfig.update({
      baseUrl: "https://alpha.example.com/v1",
      model: "alpha",
      apiKey: "alpha-key",
      reasoningEfforts: ["default", "high"],
    });
    profileId = alpha.activeProfileId!;
    await llmConfig.update({
      baseUrl: "https://beta.example.com/v1",
      model: "beta",
      apiKey: "beta-key",
    });
    sessionId = (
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
      llmConfig,
      audit,
      messages,
      lock: new SessionRunLock(),
      runHub: new RunHub(),
      steerInbox: new SteerInbox(messages),
      exec: {} as ExecService,
    });
  });

  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("updates only the session and persists its overrides", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${sessionId}/llm`,
      payload: {
        llmProfileId: profileId,
        llmThinking: false,
        llmReasoningEffort: "high",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().session).toMatchObject({
      llmProfileId: profileId,
      llmThinking: false,
      llmReasoningEffort: "high",
    });
    expect(llmConfig.getInternal().model).toBe("beta");

    const reloaded = new SessionStore(path.join(dir, "data", "sessions.json"));
    await reloaded.init();
    expect(reloaded.getOrThrow(sessionId)).toMatchObject({
      llmProfileId: profileId,
      llmThinking: false,
      llmReasoningEffort: "high",
    });
  });

  it("rejects a deleted or unknown profile", async () => {
    const response = await app.inject({
      method: "PATCH",
      url: `/api/sessions/${sessionId}/llm`,
      payload: { llmProfileId: "missing" },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe("LLM_PROFILE_NOT_FOUND");
  });
});
