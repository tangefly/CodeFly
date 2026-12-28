import type { FastifyInstance } from "fastify";
import { chatSchema } from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import { AppError } from "../http/errors.js";
import type { RunHub } from "../llm/run-hub.js";
import { waitForTitle, type SessionTitler } from "../llm/title.js";
import type { SessionStore } from "../session/store.js";
import type { PaperService } from "../paper/service.js";
import { attachRunStream } from "./run-stream.js";

export interface PaperRouteDeps {
  sessions: SessionStore;
  paper: PaperService;
  titler: SessionTitler;
  audit: AuditLog;
  runHub: RunHub;
}

export function registerPaperRunRoutes(
  app: FastifyInstance,
  deps: PaperRouteDeps,
): void {
  app.post("/api/sessions/:id/paper", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = deps.sessions.getPaperOrThrow(id);
    const body = chatSchema.parse(request.body);
    deps.paper.assertReady(session);
    const abort = new AbortController();
    const channel = deps.runHub.begin(id, "paper", () => abort.abort());
    attachRunStream(reply, channel);

    try {
      if (!abort.signal.aborted) {
        await deps.paper.run(
          session,
          body.message,
          abort.signal,
          (event) => channel.emit(event),
          body.images,
        );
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
        code: appError?.code ?? "PAPER_ERROR",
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
