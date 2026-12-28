import type { FastifyInstance } from "fastify";
import {
  agentQuestionAnswerSchema,
  agentSettingsUpdateSchema,
  approvalDecisionSchema,
  chatSchema,
} from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import type { ApprovalService } from "../approval/service.js";
import { AppError } from "../http/errors.js";
import type { AgentConfigStore } from "../agent/config-store.js";
import type { AgentService } from "../agent/service.js";
import type { QuestionService } from "../interaction/questions.js";
import type { RunHub } from "../llm/run-hub.js";
import { waitForTitle, type SessionTitler } from "../llm/title.js";
import type { SessionStore } from "../session/store.js";
import { attachRunStream } from "./run-stream.js";

export interface AgentRouteDeps {
  sessions: SessionStore;
  agentConfig: AgentConfigStore;
  agent: AgentService;
  approvals: ApprovalService;
  questions: QuestionService;
  titler: SessionTitler;
  audit: AuditLog;
  runHub: RunHub;
}

export function registerAgentRoutes(
  app: FastifyInstance,
  deps: AgentRouteDeps,
): void {
  app.get("/api/agent/settings", async () => {
    return { settings: deps.agentConfig.getPublic() };
  });

  app.put("/api/agent/settings", async (request) => {
    const body = agentSettingsUpdateSchema.parse(request.body);
    const settings = await deps.agentConfig.update(body);
    await deps.audit.append({
      type: "settings.changed",
      scope: "agent",
      commandTimeoutMs: settings.commandTimeoutMs,
      enabledTools: settings.enabledTools,
    });
    return { settings };
  });

  app.post("/api/agent/approvals/:approvalId", async (request) => {
    const { approvalId } = request.params as { approvalId: string };
    const body = approvalDecisionSchema.parse(request.body);
    const decided = deps.approvals.decide(approvalId, body.decision);
    if (!decided) {
      throw new AppError(
        "APPROVAL_NOT_PENDING",
        "this approval is no longer pending",
        409,
      );
    }
    return { ok: true };
  });

  app.post("/api/agent/questions/:questionId/answer", async (request) => {
    const { questionId } = request.params as { questionId: string };
    const body = agentQuestionAnswerSchema.parse(request.body);
    const answered = deps.questions.answer(questionId, body.answers);
    if (!answered) {
      throw new AppError(
        "QUESTION_NOT_PENDING",
        "this question is no longer pending",
        409,
      );
    }
    return { ok: true };
  });

  app.post("/api/sessions/:id/agent", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = deps.sessions.getAgentOrThrow(id);
    const body = chatSchema.parse(request.body);
    deps.agent.assertReady(session);
    const abort = new AbortController();
    const channel = deps.runHub.begin(id, "agent", () => abort.abort());
    attachRunStream(reply, channel);

    try {
      if (!abort.signal.aborted) {
        await deps.agent.run(
          session,
          body.message,
          abort.signal,
          (event) => channel.emit(event),
          body.images,
        );
        // Name the session after its first exchange once the run is done.
        const titled = await waitForTitle(
          deps.titler.maybeTitle(id, body.message),
        );
        if (titled !== null) {
          channel.emit({ type: "session.updated", session: titled });
        }
      }
    } catch (error) {
      const appError = error instanceof AppError ? error : null;
      channel.emit({
        type: "agent.error",
        code: appError?.code ?? "AGENT_ERROR",
        message:
          appError?.message ??
          (error instanceof Error ? error.message : String(error)),
      });
    } finally {
      channel.finish();
    }

    return reply;
  });
}
