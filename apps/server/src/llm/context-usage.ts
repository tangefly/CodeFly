import type { ChatUsage, ContextUsageBreakdown } from "@codefly/protocol";
import type { LlmChatMessage, LlmToolDefinition } from "./client.js";

/** Matches the web client's rough estimate: one token per three characters. */
const CHARS_PER_TOKEN = 3;

function contentChars(content: LlmChatMessage["content"]): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let chars = 0;
  for (const part of content) {
    if (part.type === "text") chars += part.text.length;
  }
  return chars;
}

function messageChars(message: LlmChatMessage): number {
  let chars = contentChars(message.content);
  chars += message.reasoning_content?.length ?? 0;
  if (message.tool_calls) {
    for (const call of message.tool_calls) {
      chars += call.function.name.length + call.function.arguments.length;
    }
  }
  return chars;
}

function toTokens(chars: number): number {
  return chars > 0 ? Math.ceil(chars / CHARS_PER_TOKEN) : 0;
}

/**
 * Heuristic context composition for the request about to be sent. The
 * provider's prompt_tokens stays authoritative for the total and percentage;
 * these parts only proportion the breakdown bar and rows, like dsh's
 * contextBreakdown projection.
 */
export function estimateContextBreakdown(
  messages: readonly LlmChatMessage[],
  tools: readonly LlmToolDefinition[] = [],
): ContextUsageBreakdown {
  let systemChars = 0;
  let messageCharsTotal = 0;
  for (const message of messages) {
    if (message.role === "system") systemChars += contentChars(message.content);
    else messageCharsTotal += messageChars(message);
  }
  const toolsChars = tools.length > 0 ? JSON.stringify(tools).length : 0;
  return {
    systemTokens: toTokens(systemChars),
    toolsTokens: toTokens(toolsChars),
    messageTokens: toTokens(messageCharsTotal),
  };
}

/** Attaches the heuristic breakdown to provider usage, when usage exists. */
export function withContextBreakdown(
  usage: ChatUsage | undefined,
  messages: readonly LlmChatMessage[],
  tools: readonly LlmToolDefinition[] = [],
): ChatUsage | undefined {
  if (usage === undefined) return undefined;
  return {
    ...usage,
    contextBreakdown: estimateContextBreakdown(messages, tools),
  };
}
