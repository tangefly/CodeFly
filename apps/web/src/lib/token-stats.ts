import type { ContextUsageBreakdown } from "@codefly/protocol";
import type { ChatMessage } from "./store.js";

export interface SessionUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  /** Reasoning tokens reported by the provider (included in completionTokens). */
  reasoningTokens: number;
  /**
   * Prompt tokens of the most recent request. This is the context size that
   * was actually sent (history + tools + system prompt), unlike the cumulative
   * promptTokens total. Null before the first usage report.
   */
  contextTokens: number | null;
  /** Output tokens per second of the most recent timed reply. */
  speed: number | null;
  /** Share of prompt tokens served from the provider cache. */
  cacheHitRate: number | null;
  /** Heuristic context composition reported with the latest request. */
  contextBreakdown: ContextUsageBreakdown | null;
}

export interface ConversationSize {
  /** Number of persisted user/assistant/tool messages in the session. */
  messages: number;
  /** Total characters across message text, reasoning, and tool arguments/output. */
  chars: number;
  /** Rough token estimate from the character count. */
  tokens: number;
}

/**
 * Current session conversation length: every persisted message (user,
 * assistant, tool), excluding UI-only system notices and provider overhead
 * (system prompt / tool definitions).
 */
export function computeConversationSize(
  messages: ChatMessage[],
): ConversationSize {
  let chars = 0;
  let count = 0;

  for (const message of messages) {
    if (message.kind === "system") continue;
    count += 1;
    if (message.kind === "user") {
      chars += message.text.length;
    } else if (message.kind === "assistant") {
      chars += message.text.length + (message.reasoning?.length ?? 0);
    } else if (message.kind === "tool") {
      chars += message.content.length + message.arguments.length;
    }
  }

  return { messages: count, chars, tokens: Math.ceil(chars / 3) };
}

export function formatTokens(value: number): string {
  return value >= 10_000
    ? `${(value / 1000).toFixed(1)}k`
    : value.toLocaleString("en-US");
}

export function formatSpeed(speed: number): string {
  return speed >= 100 ? String(Math.round(speed)) : speed.toFixed(1);
}

export interface SessionCost {
  currency: string;
  amount: number;
}

/** Sums per-request costs of persisted assistant messages, by currency. */
export function computeSessionCost(messages: ChatMessage[]): SessionCost[] {
  const totals = new Map<string, number>();
  for (const message of messages) {
    if (message.kind !== "assistant" || message.cost === undefined) continue;
    const { currency, amount } = message.cost;
    if (!Number.isFinite(amount) || amount <= 0) continue;
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  return [...totals.entries()].map(([currency, amount]) => ({
    currency,
    amount,
  }));
}

/**
 * Session costs use cents, e.g. `¥3.14`; tiny non-zero totals keep four
 * decimals instead of rounding down to a misleading `¥0.00`.
 */
export function formatCost(amount: number, currency: string): string {
  const symbol =
    currency === "CNY" ? "¥" : currency === "USD" ? "$" : `${currency} `;
  const digits = amount > 0 && amount < 0.01 ? 4 : 2;
  return `${symbol}${amount.toFixed(digits)}`;
}

/** Aggregates provider-reported usage across all assistant messages. */
export function computeSessionUsage(
  messages: ChatMessage[],
): SessionUsage | null {
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let cachedTokens = 0;
  let reasoningTokens = 0;
  let contextTokens: number | null = null;
  let cachePromptTokens = 0;
  let speed: number | null = null;
  let contextBreakdown: ContextUsageBreakdown | null = null;
  let hasInput = false;
  let hasOutput = false;
  let hasTotal = false;
  let hasCache = false;

  for (const message of messages) {
    if (message.kind !== "assistant" || !message.usage) continue;
    const usage = message.usage;

    if (usage.promptTokens !== undefined) {
      promptTokens += usage.promptTokens;
      // Messages are chronological, so the last reported request wins.
      contextTokens = usage.promptTokens;
      hasInput = true;
    }
    if (usage.completionTokens !== undefined) {
      completionTokens += usage.completionTokens;
      hasOutput = true;
      if (message.durationMs !== undefined) {
        // Messages are chronological, so the last timed reply wins: the
        // speed reflects the most recent request only.
        const generationMs = Math.max(
          1,
          message.durationMs - (message.firstTokenMs ?? 0),
        );
        speed = usage.completionTokens / (generationMs / 1000);
      }
    }
    if (usage.totalTokens !== undefined) {
      totalTokens += usage.totalTokens;
      hasTotal = true;
    }
    if (usage.reasoningTokens !== undefined) {
      reasoningTokens += usage.reasoningTokens;
    }
    if (usage.contextBreakdown !== undefined) {
      // Messages are chronological, so the last reported request wins.
      contextBreakdown = usage.contextBreakdown;
    }
    if (
      usage.cachedTokens !== undefined &&
      usage.promptTokens !== undefined
    ) {
      // Only count replies that report both so the rate stays well-defined.
      cachedTokens += usage.cachedTokens;
      cachePromptTokens += usage.promptTokens;
      hasCache = true;
    }
  }

  if (!hasInput && !hasOutput && !hasTotal) return null;

  return {
    promptTokens,
    completionTokens,
    totalTokens,
    cachedTokens,
    reasoningTokens,
    contextTokens,
    speed,
    cacheHitRate:
      hasCache && cachePromptTokens > 0
        ? cachedTokens / cachePromptTokens
        : null,
    contextBreakdown,
  };
}
