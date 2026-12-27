import { DEFAULT_CONTEXT_WINDOW } from "@codefly/protocol";
import type { LlmChatMessage } from "./client.js";
import { estimateMessageTokens } from "./tokens.js";

/** Marker inserted where a tool result's middle is removed. */
export const PRUNE_MARKER =
  "\n\n[... tool output middle omitted from model context ...]\n\n";
const TEXT_PRUNE_MARKER =
  "\n\n[... earlier message omitted from model context ...]\n\n";
const TEXT_MINIMAL = "[Earlier message omitted from model context.]";

/** Proportional head/tail split for every compacted message. */
const HEAD_RATIO = 0.8;
/** Share of the budget kept untouched as the most recent working tail. */
const DEFAULT_RETAIN_TAIL_RATIO = 0.16;
const DEFAULT_THRESHOLD_RATIO = 0.8;
const DEFAULT_OUTPUT_WINDOW_RATIO = 0.1;
const DEFAULT_MAX_OUTPUT_WINDOW_RATIO = 0.25;

export interface HistoryBudgetPolicyInput {
  /** Model context window in tokens. */
  contextWindow?: number | null;
  /** Model output limit in tokens, when configured. */
  maxTokens?: number | null;
  /** Tokens consumed by request scaffolding outside the message list. */
  overheadTokens?: number;
  /** Fraction of the context window that may be filled before compaction. */
  thresholdRatio?: number;
  /** Maximum share of the window reserved for the model's output. */
  maxOutputWindowRatio?: number;
}

export interface HistoryCompactionOptions {
  /** Estimated token budget for the complete provider request. */
  budgetTokens: number;
  /** Tool names whose results may be compacted. */
  compactableTools?: ReadonlySet<string>;
  /**
   * Builds the minimal replacement for a fully compacted tool result. Defaults
   * to a generic stub naming the tool and its original size.
   */
  stub?: (
    toolName: string,
    oldChars: number,
    toolCallId: string | undefined,
  ) => string;
  /** Leading messages (system prompt, ephemeral context) kept untouched. */
  pinnedPrefix?: number;
  /**
   * Fraction of the budget held back as the recent working tail. Messages in
   * this tail are compressed only after older history reaches its minimal
   * form. Pass 0 to disable. Defaults to 0.16.
   */
  retainTailRatio?: number;
  /**
   * Provider rejected the request as context-window exceeded: strip every
   * optional message down to its minimal form and drop stale turns.
   */
  force?: boolean;
}

function positiveInt(value: number | null | undefined): number | undefined {
  if (value === undefined || value === null || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }
  return Math.floor(value);
}

function ratio(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value) || value <= 0 || value >= 1) {
    return fallback;
  }
  return value;
}

/**
 * Derives the usable token budget for a request from the routed model's
 * context window, reserving room for the response and for scaffolding such as
 * tool definitions. There is no per-mode character limit: the same formula
 * scales from small local models to 1M-token windows.
 */
export function resolveHistoryBudgetTokens(
  input: HistoryBudgetPolicyInput,
): number {
  const window = positiveInt(input.contextWindow) ?? DEFAULT_CONTEXT_WINDOW;
  const maxOutput =
    positiveInt(input.maxTokens) ??
    Math.max(1, Math.floor(window * DEFAULT_OUTPUT_WINDOW_RATIO));
  const outputReserve = Math.min(
    maxOutput,
    Math.max(
      1,
      Math.floor(
        window * ratio(input.maxOutputWindowRatio, DEFAULT_MAX_OUTPUT_WINDOW_RATIO),
      ),
    ),
  );
  const threshold = Math.max(
    1,
    Math.floor(window * ratio(input.thresholdRatio, DEFAULT_THRESHOLD_RATIO)),
  );
  const overhead = Math.max(0, Math.floor(input.overheadTokens ?? 0));
  const usable = Math.max(1, window - outputReserve - overhead);
  return Math.min(threshold, usable);
}

function defaultStub(toolName: string, oldChars: number): string {
  return `[Older tool output omitted from model context: ${toolName} · ${oldChars} chars. Call ${toolName} again if this content is needed.]`;
}

interface WorkItem {
  message: LlmChatMessage;
  tokens: number;
}

interface MutableState {
  total: number;
  changed: boolean;
}

type CandidateKind = "tool" | "assistant" | "user";

interface Candidate {
  item: WorkItem;
  index: number;
  kind: CandidateKind;
  original: string;
  points: string[];
  targetChars: number;
  minimized: boolean;
  toolName: string;
  toolCallId: string | undefined;
}

function replaceMessage(
  item: WorkItem,
  next: LlmChatMessage,
  state: MutableState,
): boolean {
  const nextTokens = estimateMessageTokens(next);
  if (nextTokens >= item.tokens) return false;
  state.total -= item.tokens - nextTokens;
  item.message = next;
  item.tokens = nextTokens;
  state.changed = true;
  return true;
}

/**
 * Builds a head + marker + tail excerpt of the requested code-point size from
 * the original content, so repeated compaction steps never stack markers.
 */
function buildPartial(
  points: string[],
  targetChars: number,
  marker: string,
): string | null {
  const markerPoints = Array.from(marker);
  const available = targetChars - markerPoints.length;
  if (available <= 0) return null;
  const headChars = Math.max(1, Math.ceil(available * HEAD_RATIO));
  const tailChars = Math.max(0, available - headChars);
  return (
    points.slice(0, headChars).join("") +
    marker +
    (tailChars > 0 ? points.slice(points.length - tailChars).join("") : "")
  );
}

function minimalContent(
  candidate: Candidate,
  options: HistoryCompactionOptions,
): string {
  if (candidate.kind !== "tool") return TEXT_MINIMAL;
  const oldChars = candidate.original.length;
  return (
    options.stub?.(candidate.toolName, oldChars, candidate.toolCallId) ??
    defaultStub(candidate.toolName, oldChars)
  );
}

function minimizeCandidate(
  candidate: Candidate,
  state: MutableState,
  options: HistoryCompactionOptions,
): void {
  candidate.minimized = true;
  replaceMessage(
    candidate.item,
    { ...candidate.item.message, content: minimalContent(candidate, options) },
    state,
  );
}

/**
 * Halves every active candidate in priority order per round until the budget
 * is met. Older messages therefore pass through more compression rounds than
 * newer ones, retaining progressively less head/tail content instead of being
 * replaced by a one-shot stub.
 */
function compressCandidates(
  candidates: Candidate[],
  state: MutableState,
  options: HistoryCompactionOptions,
  marker: string,
): void {
  if (candidates.length === 0) return;
  if (options.force) {
    for (const candidate of candidates) {
      if (!candidate.minimized) minimizeCandidate(candidate, state, options);
    }
    return;
  }
  while (state.total > options.budgetTokens) {
    let worked = false;
    for (const candidate of candidates) {
      if (state.total <= options.budgetTokens) break;
      if (candidate.minimized) continue;
      worked = true;
      const nextTarget = Math.floor(candidate.targetChars / 2);
      if (nextTarget <= 0) {
        minimizeCandidate(candidate, state, options);
        continue;
      }
      const partial = buildPartial(candidate.points, nextTarget, marker);
      if (partial === null) {
        minimizeCandidate(candidate, state, options);
        continue;
      }
      // The minimal stub is the floor of compression. Jump straight to it
      // instead of producing a near-empty excerpt that loses metadata and is
      // not meaningfully smaller.
      const minimalTokens = estimateMessageTokens({
        ...candidate.item.message,
        content: minimalContent(candidate, options),
      });
      const partialTokens = estimateMessageTokens({
        ...candidate.item.message,
        content: partial,
      });
      if (partialTokens <= minimalTokens) {
        minimizeCandidate(candidate, state, options);
        continue;
      }
      candidate.targetChars = nextTarget;
      const replaced = replaceMessage(
        candidate.item,
        { ...candidate.item.message, content: partial },
        state,
      );
      if (!replaced) {
        // The marker overhead outweighed the saved text; go minimal.
        minimizeCandidate(candidate, state, options);
      }
    }
    if (!worked) break;
  }
}

function candidateFor(
  item: WorkItem,
  index: number,
  kind: CandidateKind,
  toolName = "",
  toolCallId: string | undefined = undefined,
): Candidate | null {
  if (typeof item.message.content !== "string") return null;
  const original = item.message.content;
  if (original === "") return null;
  const points = Array.from(original);
  return {
    item,
    index,
    kind,
    original,
    points,
    targetChars: points.length,
    minimized: false,
    toolName,
    toolCallId,
  };
}

/**
 * Compacts a model-facing conversation within the model-derived token budget.
 *
 * Stages, applied only while the conversation exceeds the budget:
 * 1. Drop stale `reasoning_content` from oldest assistant messages.
 * 2. Progressively middle-compress compactable tool results, oldest first.
 * 3. Progressively middle-compress older assistant and user text.
 * 4. Drop completely stale turns before the latest user message.
 *
 * Compression is deterministic and progressively halves the retained content
 * (head + tail), so a message is only reduced to a stub when even a tiny
 * excerpt would not fit. The input array is never mutated; persisted UI
 * records stay untouched. Image-bearing and pinned messages are preserved.
 */
export function compactHistory(
  messages: LlmChatMessage[],
  options: HistoryCompactionOptions,
): LlmChatMessage[] {
  const pinnedPrefix = Math.min(
    messages.length,
    Math.max(0, Math.floor(options.pinnedPrefix ?? 0)),
  );
  const items: WorkItem[] = messages.map((message) => ({
    message,
    tokens: estimateMessageTokens(message),
  }));
  const state: MutableState = {
    total: items.reduce((sum, item) => sum + item.tokens, 0),
    changed: false,
  };
  if (!options.force && state.total <= options.budgetTokens) return messages;

  const lastUserIndex = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const unprotectedStart = Math.max(pinnedPrefix, 0);

  // 1. Stale reasoning is the cheapest thing to discard before any content.
  for (let index = unprotectedStart; index < items.length; index += 1) {
    if (!options.force && state.total <= options.budgetTokens) break;
    const item = items[index]!;
    if (item.message.role !== "assistant" || !item.message.reasoning_content) {
      continue;
    }
    const { reasoning_content: _removed, ...rest } = item.message;
    replaceMessage(item, rest, state);
  }

  // Recent working tail: scan backwards until its token budget is filled,
  // keeping parallel tool-result batches together with their assistant call.
  const retainTailRatio =
    options.retainTailRatio !== undefined &&
    Number.isFinite(options.retainTailRatio)
      ? Math.min(1, Math.max(0, options.retainTailRatio))
      : DEFAULT_RETAIN_TAIL_RATIO;
  const retainTokens = Math.floor(options.budgetTokens * retainTailRatio);
  let tailStart = items.length;
  if (retainTokens > 0) {
    let accumulated = 0;
    while (tailStart > unprotectedStart && accumulated < retainTokens) {
      tailStart -= 1;
      accumulated += items[tailStart]!.tokens;
    }
    if (tailStart < items.length && items[tailStart]!.message.role === "tool") {
      while (
        tailStart > unprotectedStart &&
        items[tailStart - 1]!.message.role === "tool"
      ) {
        tailStart -= 1;
      }
      const previous =
        tailStart > unprotectedStart ? items[tailStart - 1]!.message : null;
      if (
        previous?.role === "assistant" &&
        (previous.tool_calls?.length ?? 0) > 0
      ) {
        tailStart -= 1;
      }
    }
  }

  const toolNames = new Map<string, string>();
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const call of message.tool_calls ?? []) {
      toolNames.set(call.id, call.function.name);
    }
  }
  const compactableTools = options.compactableTools ?? new Set<string>();
  const toolCandidates: Candidate[] = [];
  const assistantCandidates: Candidate[] = [];
  const userCandidates: Candidate[] = [];
  for (let index = unprotectedStart; index < items.length; index += 1) {
    const item = items[index]!;
    const message = item.message;
    if (message.role === "tool" && message.tool_call_id) {
      const name = toolNames.get(message.tool_call_id);
      if (name === undefined || !compactableTools.has(name)) continue;
      const candidate = candidateFor(
        item,
        index,
        "tool",
        name,
        message.tool_call_id,
      );
      if (candidate !== null) toolCandidates.push(candidate);
      continue;
    }
    if (message.role === "assistant") {
      const candidate = candidateFor(item, index, "assistant");
      if (candidate !== null) assistantCandidates.push(candidate);
      continue;
    }
    if (message.role === "user" && index < lastUserIndex) {
      const candidate = candidateFor(item, index, "user");
      if (candidate !== null) userCandidates.push(candidate);
    }
  }

  // 2-3. Progressive compression, oldest history first, while keeping the
  // recent working tail intact until everything older is minimal.
  const phases: Array<{ candidates: Candidate[]; marker: string }> = [
    { candidates: toolCandidates.filter((c) => c.index < tailStart), marker: PRUNE_MARKER },
    { candidates: assistantCandidates.filter((c) => c.index < tailStart), marker: TEXT_PRUNE_MARKER },
    { candidates: userCandidates.filter((c) => c.index < tailStart), marker: TEXT_PRUNE_MARKER },
    { candidates: toolCandidates.filter((c) => c.index >= tailStart), marker: PRUNE_MARKER },
    { candidates: assistantCandidates.filter((c) => c.index >= tailStart), marker: TEXT_PRUNE_MARKER },
    { candidates: userCandidates.filter((c) => c.index >= tailStart), marker: TEXT_PRUNE_MARKER },
  ];
  for (const phase of phases) {
    compressCandidates(phase.candidates, state, options, phase.marker);
  }

  // 4. Still over budget: drop the oldest complete turns before the latest
  // user message (never pinned context, the recent tail, or the current turn).
  const dropped = new Set<number>();
  const dropBoundary =
    lastUserIndex < 0 ? -1 : Math.min(lastUserIndex, tailStart);
  if (state.total > options.budgetTokens && dropBoundary > unprotectedStart) {
    const segments: Array<{ start: number; end: number }> = [];
    let segmentStart = unprotectedStart;
    for (let index = unprotectedStart; index < dropBoundary; index += 1) {
      if (items[index]!.message.role === "user") {
        if (index > segmentStart) {
          segments.push({ start: segmentStart, end: index });
        }
        segmentStart = index;
      }
    }
    if (segmentStart < dropBoundary) {
      segments.push({ start: segmentStart, end: dropBoundary });
    }
    for (const segment of segments) {
      if (state.total <= options.budgetTokens) break;
      let saved = 0;
      for (let index = segment.start; index < segment.end; index += 1) {
        if (dropped.has(index)) continue;
        dropped.add(index);
        saved += items[index]!.tokens;
      }
      if (saved > 0) {
        state.total -= saved;
        state.changed = true;
      }
    }
  }

  if (!state.changed) return messages;
  return items
    .map((item, index) => ({ item, index }))
    .filter(({ index }) => !dropped.has(index))
    .map(({ item }) => item.message);
}
