import type { FastifyInstance } from "fastify";
import {
  chatSchema,
  llmSettingsUpdateSchema,
  llmTestSchema,
} from "@codefly/protocol";
import type { AuditLog } from "../audit/log.js";
import { AppError } from "../http/errors.js";
import type { LlmConfigStore } from "../llm/config-store.js";
import type { MessageStore } from "../llm/messages.js";
import type { RunHub } from "../llm/run-hub.js";
import type { ChatService } from "../llm/service.js";
import { waitForTitle, type SessionTitler } from "../llm/title.js";
import type { SessionStore } from "../session/store.js";
import { attachRunStream } from "./run-stream.js";

export interface LlmRouteDeps {
  sessions: SessionStore;
  messages: MessageStore;
  llmConfig: LlmConfigStore;
  chat: ChatService;
  titler: SessionTitler;
  audit: AuditLog;
  runHub: RunHub;
}

export function registerLlmRoutes(app: FastifyInstance, deps: LlmRouteDeps): void {
  app.get("/api/llm/settings", async () => {
    return { settings: deps.llmConfig.getPublic() };
  });

  app.put("/api/llm/settings", async (request) => {
    const body = llmSettingsUpdateSchema.parse(request.body);
    const before = deps.llmConfig.getPublic();
    const settings = await deps.llmConfig.update(body);

    await deps.audit.append({
      type: "llm.config.changed",
      baseUrl: settings.baseUrl,
      model: settings.model,
      thinking: settings.thinking,
      reasoningEffort: settings.reasoningEffort,
      hasApiKey: settings.hasApiKey,
      apiKeyChanged:
        before.hasApiKey !== settings.hasApiKey ||
        body.clearApiKey === true ||
        (body.apiKey !== undefined && body.apiKey.trim() !== ""),
    });

    return { settings };
  });

  app.post("/api/llm/profiles/:id/activate", async (request) => {
    const { id } = request.params as { id: string };
    const settings = await deps.llmConfig.activateProfile(id);

    await deps.audit.append({
      type: "llm.config.changed",
      action: "profile.activated",
      profileId: id,
      baseUrl: settings.baseUrl,
      model: settings.model,
      thinking: settings.thinking,
      reasoningEffort: settings.reasoningEffort,
      hasApiKey: settings.hasApiKey,
      apiKeyChanged: false,
    });

    return { settings };
  });

  app.delete("/api/llm/profiles/:id", async (request) => {
    const { id } = request.params as { id: string };
    const removed =
      deps.llmConfig
        .getPublic()
        .profiles.find((profile) => profile.id === id) ?? null;
    const settings = await deps.llmConfig.deleteProfile(id);

    await deps.audit.append({
      type: "llm.config.changed",
      action: "profile.deleted",
      profileId: id,
      model: removed?.model,
      baseUrl: removed?.baseUrl,
      remainingProfiles: settings.profiles.length,
      activeProfileId: settings.activeProfileId,
    });

    return { settings };
  });

  app.post("/api/llm/test", async (request) => {
    const body = llmTestSchema.parse(request.body ?? {});
    return deps.chat.test(body);
  });

  app.get("/api/sessions/:id/messages", async (request) => {
    const { id } = request.params as { id: string };
    deps.sessions.getOrThrow(id);
    return {
      messages: deps.messages.list(id),
      activeRun: deps.runHub.kind(id),
    };
  });

  app.post("/api/sessions/:id/chat", async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = deps.sessions.getChatOrThrow(id);
    const body = chatSchema.parse(request.body);
    // Fail before hijacking so configuration/lock errors still use the
    // normal JSON error shape.
    deps.chat.assertReady(session);
    const abort = new AbortController();
    const channel = deps.runHub.begin(id, "chat", () => abort.abort());
    attachRunStream(reply, channel);

    try {
      if (!abort.signal.aborted) {
        await deps.chat.chat(
          session,
          body.message,
          abort.signal,
          (event) => channel.emit(event),
          body.images,
        );
        // Name the session after its first exchange once the turn is done.
        // The wait is bounded; a slow title still persists in the background.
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
        type: "chat.error",
        messageId: "",
        code: appError?.code ?? "CHAT_ERROR",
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
