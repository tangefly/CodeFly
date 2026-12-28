import type { LlmChatMessage, LlmToolDefinition } from "./client.js";

/**
 * Rough ASCII characters per token; CJK/wide characters count as one token.
 * Common BPE tokenizers average ~4 ASCII characters per token (especially for
 * prose/tool output); using 3 overestimated long sessions by ~25-30% and made
 * history compaction trigger far below the model's real context budget.
 */
const ASCII_CHARS_PER_TOKEN = 4;
const MESSAGE_OVERHEAD_TOKENS = 4;
const IMAGE_PART_TOKENS = 1024;
/** Head/tail split used by every deterministic truncation helper. */
const HEAD_RATIO = 0.8;

function isWideCodePoint(cp: number): boolean {
  return (
    (cp >= 0x2e80 && cp <= 0x9fff) || // CJK radicals, kana, Hangul, ideographs
    (cp >= 0xac00 && cp <= 0xd7af) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xffef) ||
    (cp >= 0x1f000 && cp <= 0x1faff) || // emoji and symbols
    (cp >= 0x20000 && cp <= 0x2fa1f)
  );
}

/**
 * Cheap language-aware token estimate used for context budgeting. Wide
 * characters are counted as one token each while ASCII text uses a
 * four-characters-per-token heuristic, so budgets track the actual model
 * window instead of a fixed character constant.
 */
export function estimateTokens(text: string): number {
  if (text === "") return 0;
  let wide = 0;
  let ascii = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (isWideCodePoint(cp)) wide += 1;
    else ascii += 1;
  }
  return wide + Math.ceil(ascii / ASCII_CHARS_PER_TOKEN);
}

export function estimateContentTokens(
  content: LlmChatMessage["content"],
): number {
  if (typeof content === "string") return estimateTokens(content);
  if (!Array.isArray(content)) return 0;
  let tokens = 0;
  for (const part of content) {
    if (part.type === "text") tokens += estimateTokens(part.text);
    else tokens += IMAGE_PART_TOKENS;
  }
  return tokens;
}

export function estimateMessageTokens(message: LlmChatMessage): number {
  let tokens = MESSAGE_OVERHEAD_TOKENS + estimateContentTokens(message.content);
  tokens += estimateTokens(message.reasoning_content ?? "");
  for (const call of message.tool_calls ?? []) {
    tokens += estimateTokens(call.function.name);
    tokens += estimateTokens(call.function.arguments);
  }
  return tokens;
}

export function estimateToolDefinitionsTokens(
  definitions: readonly LlmToolDefinition[],
): number {
  return definitions.length === 0
    ? 0
    : estimateTokens(JSON.stringify(definitions));
}

/**
 * Middle-truncates `text` so its estimated token count fits `maxTokens`,
 * keeping a proportional head and tail around `marker`. Returns null when no
 * useful truncation is possible (for example when the marker alone exceeds
 * the budget).
 */
export function truncateTextToTokens(
  text: string,
  maxTokens: number,
  marker: string,
): { text: string; omittedChars: number } | null {
  const currentTokens = estimateTokens(text);
  if (maxTokens <= 0 || currentTokens <= maxTokens) return null;
  const points = Array.from(text);
  const markerTokens = estimateTokens(marker);
  const available = maxTokens - markerTokens;
  if (available <= 0) return null;
  const charsPerToken = points.length / currentTokens;
  let keepChars = Math.min(
    points.length - 1,
    Math.floor(available * charsPerToken),
  );
  for (let attempt = 0; attempt < 8 && keepChars > 0; attempt += 1) {
    const headChars = Math.max(1, Math.ceil(keepChars * HEAD_RATIO));
    const tailChars = Math.max(0, keepChars - headChars);
    const candidate =
      points.slice(0, headChars).join("") +
      marker +
      (tailChars > 0 ? points.slice(points.length - tailChars).join("") : "");
    if (estimateTokens(candidate) <= maxTokens) {
      return { text: candidate, omittedChars: Math.max(0, points.length - keepChars) };
    }
    keepChars = Math.floor(keepChars * 0.8);
  }
  return null;
}
