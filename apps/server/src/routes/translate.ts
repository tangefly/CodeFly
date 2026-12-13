import type { FastifyInstance } from "fastify";
import { translateSchema, type TranslationEvent } from "@codefly/protocol";
import { AppError } from "../http/errors.js";
import { SSE_HEADERS, sseComment, sseFrame } from "../exec/sse.js";
import {
  LlmClient,
  LlmError,
  type LlmChatMessage,
  type LlmClientLike,
} from "../llm/client.js";
import type { LlmConfigStore } from "../llm/config-store.js";

export interface TranslateRouteDeps {
  llmConfig: LlmConfigStore;
  /** Injectable for tests; production uses the shared stateless client. */
  client?: LlmClientLike;
}

const TRANSLATE_HEARTBEAT_MS = 15_000;

export function buildTranslationMessages(
  text: string,
  target: "zh" | "en",
): LlmChatMessage[] {
  const targetName = target === "zh" ? "Simplified Chinese" : "English";
  const targetStyle =
    target === "zh"
      ? "Use the terminology and register of Chinese computer-science journals and conference papers; avoid translationese and English word order."
      : "Use concise, formal English in the style of top-tier computer-science papers; avoid colloquialisms and redundant phrasing.";

  return [
    {
      role: "system",
      content: `You are a professional academic translator specializing in computer science (machine learning, systems, theory, security, HCI, and related fields).
Translate the user's text into ${targetName}.

Style:
- Produce publication-quality academic prose. Prioritize technical accuracy, logical structure and the author's intended hedging over literal word-for-word equivalence.
- ${targetStyle}
- Follow established terminology in the relevant CS field; when several renderings exist, prefer the one most common in recent papers.
- Do not add information that is not in the source, and do not omit meaningful content.

Terminology:
- Keep model, dataset, benchmark, system, library, framework, API, command, function and variable names, math symbols, citation markers, figure/table numbers, URLs and code fragments exactly as written.
- Keep acronyms as acronyms. Expand one only when the source expands it; add a brief ${targetName} gloss in parentheses on first use only when it materially clarifies the meaning.
- When a technical term has no widely accepted ${targetName} equivalent, keep the English term verbatim instead of inventing, transliterating or forcing an awkward translation. Do not drop it or replace it with a vague paraphrase.
- Avoid translator notes, explanations and unnecessary parenthetical English glosses.

Formatting:
- Preserve the original paragraph and line-break structure, lists, emphasis and inline formatting.
- Output only the translation: no greeting, preamble, labels, quotes or code fences.
- If the text is already in ${targetName}, return it with only minimal fluency fixes.`,
    },
    { role: "user", content: text },
  ];
}

export function registerTranslateRoutes(
  app: FastifyInstance,
  deps: TranslateRouteDeps,
): void {
  const client = deps.client ?? new LlmClient();

  app.post("/api/translate", async (request, reply) => {
    const body = translateSchema.parse(request.body);

    if (!deps.llmConfig.isConfigured()) {
      throw new AppError(
        "LLM_NOT_CONFIGURED",
        "尚未配置模型 API。请先填写 Base URL 与 Model。",
        400,
      );
    }

    const config = {
      ...deps.llmConfig.getInternal(),
      // Translation wants speed and determinism, not reasoning.
      thinking: false,
      temperature: 0.2,
    };

    reply.hijack();
    reply.raw.writeHead(200, SSE_HEADERS);
    reply.raw.setTimeout(0);

    let seq = 0;
    let finished = false;
    const abort = new AbortController();

    const write = (chunk: string): void => {
      if (finished || reply.raw.writableEnded) return;
      try {
        reply.raw.write(chunk);
      } catch {
        // The client went away; the close handler aborts the upstream call.
      }
    };

    const emit = (event: TranslationEvent): void => {
      seq += 1;
      write(sseFrame(String(seq), event));
    };

    const heartbeat = setInterval(() => {
      write(sseComment("ping"));
    }, TRANSLATE_HEARTBEAT_MS);
    heartbeat.unref?.();

    const onClose = (): void => {
      if (!finished) abort.abort();
    };
    reply.raw.on("close", onClose);

    // The provider may think or stream for a long time, so measure inactivity
    // instead of total duration; every received byte re-arms the timer.
    const timeoutController = new AbortController();
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const armTimeout = (): void => {
      if (config.timeoutMs <= 0) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        timeoutController.abort();
      }, config.timeoutMs);
      timer.unref?.();
    };
    armTimeout();

    const signal = AbortSignal.any([abort.signal, timeoutController.signal]);
    let content = "";

    try {
      const result = await client.streamChat(
        config,
        buildTranslationMessages(body.text, body.target),
        (delta) => {
          content += delta;
          emit({ type: "translation.delta", data: delta });
        },
        signal,
        { onActivity: armTimeout },
      );

      if (result.content !== "" && result.content.length >= content.length) {
        content = result.content;
      }
      if (timedOut) {
        // A provider may still close a stream cleanly after the inactivity
        // timer fired; report the timeout instead of a partial translation.
        emit({
          type: "translation.error",
          code: "TRANSLATE_TIMEOUT",
          message: `模型超过 ${config.timeoutMs} ms 没有输出，已停止。`,
        });
      } else if (!abort.signal.aborted) {
        emit({ type: "translation.done", text: content });
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        const llmError = error instanceof LlmError ? error : null;
        const appError = error instanceof AppError ? error : null;
        emit({
          type: "translation.error",
          code: timedOut
            ? "TRANSLATE_TIMEOUT"
            : llmError?.code ?? appError?.code ?? "TRANSLATE_ERROR",
          message: timedOut
            ? `模型超过 ${config.timeoutMs} ms 没有输出，已停止。`
            : appError?.message ??
              (error instanceof Error ? error.message : String(error)),
        });
      }
    } finally {
      finished = true;
      clearInterval(heartbeat);
      clearTimeout(timer);
      reply.raw.removeListener("close", onClose);
      if (!reply.raw.writableEnded) {
        try {
          reply.raw.end();
        } catch {
          // Socket already closed.
        }
      }
    }

    return reply;
  });
}
