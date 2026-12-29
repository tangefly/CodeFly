import type { FastifyInstance } from "fastify";
import {
  chatSchema,
  createSessionSchema,
  permissionsSchema,
  sessionLlmUpdateSchema,
  updateSettingsSchema,
  type Session,
} from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import type { AgentDelegationPort } from "../agent/delegation-port.js";
import type { AgentTaskStore } from "../agent/task-store.js";
import type { ExecService } from "../exec/service.js";
import { AppError } from "../http/errors.js";
import type { LlmConfigStore } from "../llm/config-store.js";
import type { MessageStore } from "../llm/messages.js";
import type { SessionRunLock } from "../llm/run-lock.js";
import type { RunHub } from "../llm/run-hub.js";
import type { SteerInbox } from "../llm/steer-inbox.js";
import type { SessionStore } from "../session/store.js";
import type { SettingsStore } from "../settings/store.js";
import { attachRunStream } from "./run-stream.js";

export interface SessionRouteDeps {
  sessions: SessionStore;
  settings: SettingsStore;
  llmConfig: LlmConfigStore;
  audit: AuditLog;
  messages: MessageStore;
  lock: SessionRunLock;
  runHub: RunHub;
  steerInbox: SteerInbox;
  exec: ExecService;
  delegations?: AgentDelegationPort;
  tasks?: AgentTaskStore;
}

export function registerSessionRoutes(
  app: FastifyInstance,
  deps: SessionRouteDeps,
): void {
  app.post("/api/sessions", async (request, reply) => {
    const body = createSessionSchema.parse(request.body);
    const kind = body.kind ?? "agent";
    const session = await deps.sessions.create(
      kind === "agent" ? body.workspaceRoot : undefined,
      body.title,
      deps.settings.get().defaultPreset,
      kind,
    );

    await deps.audit.append({
      type: "session.created",
      sessionId: session.id,
      kind: session.kind,
      workspaceRoot: session.workspaceRoot,
      mode: session.mode,
      approvalPolicy: session.approvalPolicy,
      title: session.title,
    });

    reply.code(201);
    return { session };
  });

  app.get("/api/sessions", async () => {
    return { sessions: deps.sessions.list() };
  });

  app.get("/api/sessions/:id", async (request) => {
    const { id } = request.params as { id: string };
    return { session: deps.sessions.getOrThrow(id) };
  });

  /** Sessions with an LLM turn still executing on the server. */
  app.get("/api/runs/active", async () => {
    return { runs: deps.runHub.list() };
  });

  /**
   * Reattach to a running turn. Replays buffered events so a refreshed page
   * can rebuild the live transcript, then continues with live events. Returns
   * 204 when the run has already finished.
   */
  app.get("/api/sessions/:id/run", async (request, reply) => {
    const { id } = request.params as { id: string };
    deps.sessions.getOrThrow(id);
    const channel = deps.runHub.get(id);
    if (channel === null) return reply.code(204).send();
    attachRunStream(reply, channel);
    return reply;
  });

  app.post("/api/sessions/:id/cancel", async (request) => {
    const { id } = request.params as { id: string };
    deps.sessions.getOrThrow(id);
    // Aborts the in-flight chat/agent run so the upstream model request is
    // torn down even if the SSE connection close never reaches the server.
    await deps.delegations?.cancelTree(id);
    const kind = deps.lock.cancel(id);
    return { cancelled: kind !== null, kind };
  });

  /**
   * Steering: insert a user message into a running tool-loop turn instead of
   * starting a new one. The message is persisted immediately and delivered
   * to the model at the next step boundary; `accepted: false` means the turn
   * is no longer running and the client should send a normal message.
   */
  app.post("/api/sessions/:id/steer", async (request) => {
    const { id } = request.params as { id: string };
    const session = deps.sessions.getOrThrow(id);
    if (session.kind === "chat") {
      throw new AppError(
        "STEER_UNSUPPORTED",
        "对话模式没有工具步骤，无法插话；请先停止当前回复再发送。",
        400,
      );
    }
    const body = chatSchema.parse(request.body);
    const message = await deps.steerInbox.enqueue(
      id,
      body.message,
      body.images,
    );
    if (message === null) return { accepted: false as const };
    return { accepted: true as const, message };
  });

  app.delete("/api/sessions/:id", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = deps.sessions.getOrThrow(id);
    const targets = [
      session,
      ...deps.sessions.descendants(id),
    ];
    if (targets.some((target) => deps.lock.isBusy(target.id))) {
      throw new AppError(
        "SESSION_BUSY",
        "当前会话或其子任务正在执行，请先停止后再删除。",
        409,
      );
    }
    await deps.delegations?.cancelTree(id);
    if (targets.some((target) => deps.lock.isBusy(target.id))) {
      throw new AppError(
        "SESSION_BUSY",
        "当前会话或其子任务正在执行，请先停止后再删除。",
        409,
      );
    }

    for (const target of targets) {
      await deps.exec.deleteSession(target.id);
      await deps.messages.delete(target.id);
      await deps.sessions.delete(target.id);
      await deps.audit.removeSession(target.id);
    }
    await deps.tasks?.deleteForSessions(targets.map((target) => target.id));
    await deps.audit.append({
      type: "session.deleted",
      workspaceRoot: session.workspaceRoot,
      title: session.title,
    });

    return reply.code(204).send();
  });

  app.patch("/api/sessions/:id/llm", async (request) => {
    const { id } = request.params as { id: string };
    deps.sessions.getOrThrow(id);
    const body = sessionLlmUpdateSchema.parse(request.body);
    if (
      body.llmProfileId != null &&
      !deps.llmConfig.hasProfile(body.llmProfileId)
    ) {
      throw new AppError(
        "LLM_PROFILE_NOT_FOUND",
        "模型配置不存在或已被删除",
        404,
      );
    }
    const session = await deps.sessions.updateLlm(id, body);
    return { session };
  });

  app.patch("/api/sessions/:id/permissions", async (request) => {
    const { id } = request.params as { id: string };
    const body = permissionsSchema.parse(request.body);
    const session = deps.sessions.getAgentOrThrow(id);

    if (body.mode === "danger-full-access" && body.confirmRisk !== true) {
      throw new AppError(
        "CONFIRMATION_REQUIRED",
        "enabling danger-full-access requires confirmRisk: true; " +
          "commands will be able to read and write files outside the workspace",
        400,
      );
    }

    const approvalPolicy =
      body.approvalPolicy ??
      (body.mode === "danger-full-access" ? "never" : "ask");
    const before = { mode: session.mode, approvalPolicy: session.approvalPolicy };

    const updated: Session = await deps.sessions.updatePermissions(
      id,
      body.mode,
      approvalPolicy,
    );

    await deps.audit.append({
      type: "permission.changed",
      sessionId: id,
      from: before,
      to: { mode: updated.mode, approvalPolicy: updated.approvalPolicy },
      riskConfirmed: body.mode === "danger-full-access" ? true : undefined,
    });

    return { session: updated };
  });

  app.get("/api/settings", async () => {
    return { settings: deps.settings.get() };
  });

  app.patch("/api/settings", async (request) => {
    const parsed = updateSettingsSchema.parse(request.body);
    const settings = await deps.settings.setDefaultPreset(parsed.defaultPreset);

    await deps.audit.append({
      type: "settings.changed",
      defaultPreset: settings.defaultPreset,
    });

    return { settings };
  });
}
