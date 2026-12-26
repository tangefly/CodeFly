import type { LlmChatMessage } from "./client.js";

/** Marker inserted where a tool result's middle is removed. */
export const PRUNE_MARKER = "\n\n[... tool output middle omitted from model context ...]\n\n";

/** Defaults follow the deepseek-harness tool-result pruner. */
export const DEFAULT_PRUNE_THRESHOLD_CHARS = 8_192;
export const DEFAULT_PRUNE_HEAD_CHARS = 4_096;
export const DEFAULT_PRUNE_TAIL_CHARS = 1_024;

/** Reserves modelled after dsh / ZCode auto-compaction policies. */
export const DEFAULT_OUTPUT_RESERVE_TOKENS = 32_000;
export const MIN_OUTPUT_RESERVE_TOKENS = 21_000;
export const OUTPUT_RESERVE_WINDOW_RATIO = 0.08;
export const DEFAULT_HEADROOM_TOKENS = 13_000;
export const DEFAULT_THRESHOLD_RATIO = 0.8;
/**
 * Conservative conversion for the model-derived hard ceiling: Chinese text
 * can be close to one token per character, so assuming 3 chars/token (the
 * UI estimate) would let the derived limit overshoot the real window.
 */
export const CONSERVATIVE_CHARS_PER_TOKEN = 2;
export const FALLBACK_HISTORY_BUDGET_CHARS = 160_000;

export interface ToolResultPruneOptions {
  /** Results with more Unicode code points than this are middle-pruned. */
  thresholdChars: number;
  /** Leading code points kept verbatim. */
  headChars: number;
  /** Trailing code points kept verbatim. */
  tailChars: number;
}

export interface HistoryBudgetPolicyInput {
  /** Explicit per-service character budget; clamped to the model ceiling. */
  configuredChars?: number;
  contextWindow?: number | null;
  maxTokens?: number | null;
  /** Window fraction cap, defaults to 0.8 like dsh. */
  thresholdRatio?: number;
  /** Extra prompt headroom in tokens beyond the reserved output. */
  headroomTokens?: number;
}

export interface ToolHistoryCompaction {
  /** Character budget for the model-facing history (system prompt excluded). */
  budgetChars: number;
  /** Tool names whose outputs may be pruned or replaced with stubs. */
  compactableTools: ReadonlySet<string>;
  /**
   * Builds the replacement content for an omitted tool result. Defaults to a
   * generic stub that tells the model the tool name and original size.
   */
  stub?: (
    toolName: string,
    oldChars: number,
    toolCallId: string | undefined,
  ) => string;
  /** Tool results shorter than this are never stubbed. Defaults to 1000. */
  minChars?: number;
  /**
   * Most recent eligible tool results kept verbatim in the last-resort pass.
   * Defaults to 2; overflow recovery passes 0.
   */
  keepRecent?: number;
  /**
   * Middle-prune oversized tool results before stubbing older ones. Pass
   * `null` to disable. Defaults to the dsh-style 8192/4096/1024 budget.
   */
  prune?: Partial<ToolResultPruneOptions> | null;
  /**
   * Ignore the local budget and reduce every compactable tool result. Used by
   * overflow recovery after the provider rejected the request, when local
   * estimation proved unreliable.
   */
  force?: boolean;
}

const DEFAULT_MIN_CHARS = 1000;
const DEFAULT_KEEP_RECENT = 2;

function positiveInt(value: number | undefined): number | undefined {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return undefined;
  return Math.floor(value);
}

function contentChars(content: LlmChatMessage["content"]): number {
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;
  let chars = 0;
  for (const part of content) {
    if (part.type === "text") chars += part.text.length;
  }
  return chars;
}

/** Everything the provider receives for one non-system message, in chars. */
function messageChars(message: LlmChatMessage): number {
  let chars = contentChars(message.content);
  chars += message.reasoning_content?.length ?? 0;
  for (const call of message.tool_calls ?? []) {
    chars += call.function.name.length + call.function.arguments.length;
  }
  return chars;
}

function hasMediaContent(message: LlmChatMessage): boolean {
  return (
    Array.isArray(message.content) &&
    message.content.some((part) => part.type === "image_url")
  );
}

function defaultStub(toolName: string, oldChars: number): string {
  return `[Older tool output omitted from model context: ${toolName} · ${oldChars} chars. Call ${toolName} again if this content is needed.]`;
}

function resolvePruneOptions(
  input: Partial<ToolResultPruneOptions> | null | undefined,
): ToolResultPruneOptions | null {
  if (input === null) return null;
  const thresholdChars =
    positiveInt(input?.thresholdChars) ?? DEFAULT_PRUNE_THRESHOLD_CHARS;
  const markerChars = Array.from(PRUNE_MARKER).length;
  const maxSides = Math.max(0, thresholdChars - markerChars);
  const headChars = Math.min(
    Math.max(0, Math.floor(input?.headChars ?? DEFAULT_PRUNE_HEAD_CHARS)),
    maxSides,
  );
  const tailChars = Math.min(
    Math.max(0, Math.floor(input?.tailChars ?? DEFAULT_PRUNE_TAIL_CHARS)),
    maxSides - headChars,
  );
  if (headChars === 0 && tailChars === 0) return null;
  return { thresholdChars, headChars, tailChars };
}

/**
 * Keep the head and tail of an oversized tool result while replacing its
 * middle with a marker. Slices by Unicode code point so surrogate pairs are
 * never split (matches dsh's deterministic pruner).
 */
export function pruneToolText(
  text: string,
  options: ToolResultPruneOptions = {
    thresholdChars: DEFAULT_PRUNE_THRESHOLD_CHARS,
    headChars: DEFAULT_PRUNE_HEAD_CHARS,
    tailChars: DEFAULT_PRUNE_TAIL_CHARS,
  },
): string | null {
  const points = Array.from(text);
  if (points.length <= options.thresholdChars) return null;
  const head = points.slice(0, options.headChars).join("");
  const tail =
    options.tailChars > 0
      ? points.slice(points.length - options.tailChars).join("")
      : "";
  return `${head}${PRUNE_MARKER}${tail}`;
}

/**
 * Resolve the model-aware character budget for a run. ZCode/dsh both derive
 * the pressure threshold from the routed model's context window and output
 * reservation instead of a fixed number; an explicit per-mode budget still
 * wins when it is tighter.
 */
export function resolveHistoryBudgetChars(
  input: HistoryBudgetPolicyInput,
): number {
  const configured = positiveInt(input.configuredChars);
  const contextWindow = positiveInt(input.contextWindow ?? undefined);
  if (contextWindow === undefined) {
    return configured ?? FALLBACK_HISTORY_BUDGET_CHARS;
  }

  const maxOutput = positiveInt(input.maxTokens ?? undefined) ?? DEFAULT_OUTPUT_RESERVE_TOKENS;
  const outputReserve = Math.min(
    maxOutput,
    Math.max(
      MIN_OUTPUT_RESERVE_TOKENS,
      Math.floor(contextWindow * OUTPUT_RESERVE_WINDOW_RATIO),
    ),
    Math.floor(contextWindow * 0.5),
  );
  const headroom = Math.min(
    Math.max(0, Math.floor(input.headroomTokens ?? DEFAULT_HEADROOM_TOKENS)),
    Math.floor(contextWindow * 0.1),
  );
  const available = Math.max(0, contextWindow - outputReserve - headroom);
  const rawRatio = input.thresholdRatio ?? DEFAULT_THRESHOLD_RATIO;
  const thresholdRatio = Number.isFinite(rawRatio)
    ? Math.min(1, Math.max(0.1, rawRatio))
    : DEFAULT_THRESHOLD_RATIO;
  const thresholdTokens = Math.floor(
    Math.min(contextWindow * thresholdRatio, available),
  );
  const derivedChars = Math.max(
    4_000,
    thresholdTokens * CONSERVATIVE_CHARS_PER_TOKEN,
  );
  return configured === undefined ? derivedChars : Math.min(configured, derivedChars);
}

/**
 * Compacts a model-facing conversation in three deterministic stages once the
 * budget is exceeded:
 *
 * 1. Middle-prune every oversized tool result (head + marker + tail), so a
 *    few huge current-turn outputs keep both their beginning and end.
 * 2. Stub tool results from earlier turns (before the latest user message),
 *    oldest first.
 * 3. If the current turn is still over budget, stub older tool results from
 *    it as well, keeping the newest few verbatim for continuity.
 *
 * Persisted UI records stay untouched; only the array sent to the provider
 * changes. The input order must keep assistant tool_calls before results.
 */
export function compactToolHistory(
  messages: LlmChatMessage[],
  options: ToolHistoryCompaction,
): LlmChatMessage[] {
  const {
    budgetChars,
    compactableTools,
    stub,
    minChars = DEFAULT_MIN_CHARS,
    keepRecent = DEFAULT_KEEP_RECENT,
    force = false,
  } = options;

  const chars: number[] = [];
  let remaining = 0;
  for (const message of messages) {
    const size = message.role === "system" ? 0 : messageChars(message);
    chars.push(size);
    remaining += size;
  }
  if (!force && remaining <= budgetChars) return messages;

  const toolNames = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.tool_calls ?? []) {
      toolNames.set(call.id, call.function.name);
    }
  }
  const toolNameAt = (index: number): string | undefined => {
    const message = messages[index]!;
    return toolNames.get(message.tool_call_id ?? "");
  };
  const eligible = (index: number): boolean => {
    const message = messages[index]!;
    if (message.role !== "tool" || hasMediaContent(message)) return false;
    if (contentChars(message.content) === 0) return false;
    const name = toolNameAt(index);
    return name !== undefined && compactableTools.has(name);
  };

  const replacements = new Map<number, string>();
  const stubbed = new Set<number>();
  const currentChars = chars.slice();
  const replaceContent = (index: number, content: string): void => {
    const nextChars = content.length;
    if (nextChars >= currentChars[index]!) return;
    replacements.set(index, content);
    remaining -= currentChars[index]! - nextChars;
    currentChars[index] = nextChars;
  };

  // 1. Middle-prune oversized tool results anywhere in the conversation.
  const prune = resolvePruneOptions(options.prune);
  if (prune !== null) {
    for (let index = 0; index < messages.length; index += 1) {
      if (!eligible(index)) continue;
      const message = messages[index]!;
      if (typeof message.content !== "string") continue;
      const pruned = pruneToolText(message.content, prune);
      if (pruned !== null) replaceContent(index, pruned);
    }
  }

  const stubText = (index: number): string => {
    const message = messages[index]!;
    const oldChars = contentChars(message.content);
    const toolName = toolNameAt(index) ?? "tool";
    return (
      stub?.(toolName, oldChars, message.tool_call_id) ??
      defaultStub(toolName, oldChars)
    );
  };
  const stubAt = (index: number): void => {
    if (currentChars[index]! < minChars) return;
    replaceContent(index, stubText(index));
    stubbed.add(index);
  };

  // 2. Stub earlier turns first (before the latest user message), oldest first.
  const lastUserIndex = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const protectedIndex = lastUserIndex >= 0 ? lastUserIndex : 0;
  for (let index = 0; index < protectedIndex; index += 1) {
    if (!force && remaining <= budgetChars) break;
    if (!eligible(index)) continue;
    stubAt(index);
  }

  // 3. Still over budget: stub older results in the current turn too, keeping
  // the newest few eligible results (zero during overflow recovery).
  if (force || remaining > budgetChars) {
    const eligibleIndices: number[] = [];
    for (let index = 0; index < messages.length; index += 1) {
      if (eligible(index)) eligibleIndices.push(index);
    }
    const keep =
      keepRecent > 0 ? new Set(eligibleIndices.slice(-keepRecent)) : new Set<number>();
    for (const index of eligibleIndices) {
      if (!force && remaining <= budgetChars) break;
      if (keep.has(index) || stubbed.has(index)) continue;
      stubAt(index);
    }
  }

  if (replacements.size === 0) return messages;
  return messages.map((message, index) => {
    const replacement = replacements.get(index);
    return replacement === undefined
      ? message
      : { ...message, content: replacement };
  });
}
