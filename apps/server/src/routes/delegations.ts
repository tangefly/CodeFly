import type { FastifyInstance } from "fastify";
import { chatSchema } from "@codefly/protocol";
import type { AgentDelegationManager } from "../agent/delegation.js";
import type { AgentTaskStore } from "../agent/task-store.js";
import type { DelegationSession } from "@codefly/protocol";
import { AppError } from "../http/errors.js";
import type { SessionStore } from "../session/store.js";

export interface DelegationRouteDeps {
  sessions: SessionStore;
  tasks: AgentTaskStore;
  manager: AgentDelegationManager;
}

function parentForTask(
  sessions: SessionStore,
  sessionId: string,
): DelegationSession {
  const session = sessions.getOrThrow(sessionId);
  if (session.kind === "chat") {
    throw new AppError(
      "AGENT_TASK_INVALID_SESSION",
      "普通对话会话不能用于子 Agent 任务。",
      400,
    );
  }
  return session;
}

export function registerDelegationRoutes(
  app: FastifyInstance,
  deps: DelegationRouteDeps,
): void {
  app.get("/api/agents", async (request) => {
    const query = request.query as { sessionId?: string };
    const tasks = deps.tasks.list().filter((task) => {
      if (query.sessionId === undefined) return true;
      return (
        task.rootSessionId === query.sessionId ||
        task.parentSessionId === query.sessionId ||
        task.childSessionId === query.sessionId
      );
    });
    return { tasks };
  });

  app.get("/api/agents/:taskId", async (request) => {
    const { taskId } = request.params as { taskId: string };
    const task = deps.tasks.get(taskId);
    if (task === undefined) {
      throw new AppError("AGENT_TASK_NOT_FOUND", "找不到子任务。", 404);
    }
    return {
      task,
      session: deps.sessions.get(task.childSessionId) ?? null,
    };
  });

  app.post("/api/agents/:taskId/cancel", async (request) => {
    const { taskId } = request.params as { taskId: string };
    const task = deps.tasks.get(taskId);
    if (task === undefined) {
      throw new AppError("AGENT_TASK_NOT_FOUND", "找不到子任务。", 404);
    }
    const parent = parentForTask(deps.sessions, task.parentSessionId);
    const updated = await deps.manager.stop({
      taskId,
      parent,
      signal: new AbortController().signal,
    });
    return { task: updated };
  });

  app.post("/api/agents/:taskId/steer", async (request) => {
    const { taskId } = request.params as { taskId: string };
    const task = deps.tasks.get(taskId);
    if (task === undefined) {
      throw new AppError("AGENT_TASK_NOT_FOUND", "找不到子任务。", 404);
    }
    const body = chatSchema.parse(request.body);
    if ((body.images?.length ?? 0) > 0) {
      throw new AppError(
        "AGENT_TASK_IMAGE_STEER_UNSUPPORTED",
        "子任务暂不支持图片 steer。",
        400,
      );
    }
    const parent = parentForTask(deps.sessions, task.parentSessionId);
    const updated = await deps.manager.send({
      taskId,
      parent,
      message: body.message,
      signal: new AbortController().signal,
      emit: () => undefined,
    });
    return { accepted: true as const, task: updated };
  });
}
