import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Wrench } from "lucide-react";
import type {
  AssistantMessage,
  ChatMessage,
  ToolMessage,
} from "../lib/store.js";
import { todoSnapshotForMessage } from "../lib/todo.js";
import { MessageBubble } from "./MessageBubble.js";
import { ProcessRow } from "./ProcessRow.js";
import { ToolGroupCard } from "./ToolGroupCard.js";

export type ProcessEntry =
  | { kind: "message"; message: ChatMessage }
  | {
      kind: "toolGroup";
      id: string;
      messages: ChatMessage[];
      tools: ToolMessage[];
    };

/**
 * An assistant step is a narrative boundary when it renders visible prose (or
 * an error / empty-response fallback). Reasoning-only and tool-call-only steps
 * belong to the surrounding tool run.
 */
function isNarrativeAssistant(message: AssistantMessage): boolean {
  if (message.text.trim() !== "") return true;
  if (message.error) return true;
  if (message.streaming) return false;
  if (message.toolCalls?.length) return false;
  if (message.reasoning?.trim()) return false;
  return true;
}

/**
 * Build the turn's process rows:
 * - valid todo_write calls stay out of the process timeline (the composer's
 *   task capsule is the single live plan view);
 * - consecutive tool calls (and reasoning-only steps between them) collapse
 *   into one foldable tool group, split by visible assistant narrative.
 */
function reasoningOnly(message: AssistantMessage): AssistantMessage {
  return {
    ...message,
    text: "",
    error: undefined,
    cancelled: false,
    toolCalls: undefined,
  };
}

function lastToolGroup(
  entries: readonly ProcessEntry[],
): Extract<ProcessEntry, { kind: "toolGroup" }> | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === "toolGroup") return entry;
  }
  return undefined;
}

export function buildProcessEntries(messages: ChatMessage[]): ProcessEntry[] {
  const hiddenTodoIds = new Set<string>();
  for (const message of messages) {
    if (
      message.kind === "tool" &&
      todoSnapshotForMessage(message) !== undefined
    ) {
      hiddenTodoIds.add(message.id);
    }
  }
  const entries: ProcessEntry[] = [];
  let group: ChatMessage[] = [];

  const appendToLastToolGroup = (pending: ChatMessage[]): boolean => {
    const target = lastToolGroup(entries);
    if (target === undefined) return false;
    target.messages = [...target.messages, ...pending];
    return true;
  };

  const flushGroup = (): void => {
    if (group.length === 0) return;
    const pending = group;
    group = [];
    const tools = pending.filter(
      (message): message is ToolMessage => message.kind === "tool",
    );
    if (tools.length === 0) {
      // Reasoning-only turns (no visible tools, no narrative yet) keep their
      // thinking row. If earlier tool steps exist, fold the reasoning into the
      // previous tool group; otherwise an orphan step (for example a todo-only
      // step whose tool row is hidden) is dropped instead of surfacing after
      // the stage text out of order.
      if (entries.length === 0) {
        for (const message of pending) {
          entries.push({ kind: "message", message });
        }
      } else {
        appendToLastToolGroup(pending);
      }
      return;
    }
    entries.push({
      kind: "toolGroup",
      id: `tool-group-${tools[0]!.id}`,
      messages: pending,
      tools,
    });
  };

  for (const message of messages) {
    if (message.kind === "tool" && hiddenTodoIds.has(message.id)) {
      continue;
    }
    if (message.kind === "assistant") {
      const hasReasoning = Boolean(message.reasoning?.trim());
      if (isNarrativeAssistant(message)) {
        // A tool-calling step that also streams prose keeps its prose visible,
        // but its reasoning belongs with the tool run and should fold into the
        // existing group instead of rendering as a separate row after it.
        if (hasReasoning && message.toolCalls?.length) {
          const step = reasoningOnly(message);
          if (group.some((entry) => entry.kind === "tool")) {
            group.push(step);
            flushGroup();
            entries.push({
              kind: "message",
              message: { ...message, reasoning: undefined },
            });
            continue;
          }
          if (appendToLastToolGroup([step])) {
            entries.push({
              kind: "message",
              message: { ...message, reasoning: undefined },
            });
            continue;
          }
        }
        flushGroup();
        entries.push({ kind: "message", message });
      } else if (hasReasoning) {
        group.push(message);
      }
      continue;
    }
    if (message.kind === "tool") {
      group.push(message);
      continue;
    }
    flushGroup();
    entries.push({ kind: "message", message });
  }
  flushGroup();
  return entries;
}

function formatTurnDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}小时`);
  if (totalSeconds >= 60) parts.push(`${minutes}分`);
  parts.push(`${seconds}秒`);
  return parts.join("");
}

interface TurnSummary {
  live: boolean;
  failed: boolean;
  cancelled: boolean;
  settled: boolean;
  durationMs: number;
  startedAt: number | undefined;
}

/**
 * Computes the process-row status and timing in one pass over the turn's
 * messages. Kept outside rendering so a memoized row does not rescan its
 * history when only an unrelated prop (such as open state) changes.
 */
function summarizeTurn(
  messages: readonly ChatMessage[],
  final: AssistantMessage | undefined,
  busy: boolean,
  startedAtOverride: number | undefined,
): TurnSummary {
  let live = busy || final?.streaming === true;
  let failed = Boolean(final?.error);
  let cancelled = Boolean(final?.cancelled);
  let toolDurationMs = 0;
  let reportedDurationMs = final?.durationMs ?? 0;
  let latestTimestamp = Number.NEGATIVE_INFINITY;

  for (const message of messages) {
    if (message.kind === "assistant") {
      if (message.streaming) live = true;
      if (message.error) failed = true;
      if (message.cancelled) cancelled = true;
      const duration = message.durationMs ?? 0;
      if (duration > reportedDurationMs) reportedDurationMs = duration;
    } else if (message.kind === "tool") {
      if (message.status === "running") live = true;
      if (message.status === "cancelled") cancelled = true;
      if (typeof message.meta?.durationMs === "number") {
        toolDurationMs += message.meta.durationMs;
      }
    }
    const timestamp = message.updatedAt ?? message.createdAt;
    if (timestamp > latestTimestamp) latestTimestamp = timestamp;
  }

  // Wall-clock time of the whole turn reads better than the sum of tool calls
  // ("87 ms" next to a 2-minute run). Assistant records are stamped when the
  // request starts, so use each message's completion time (`updatedAt`) for the
  // turn end; `createdAt` would omit the final answer's streaming duration.
  if (final !== undefined) {
    const finalTimestamp =
      final.updatedAt ?? final.createdAt + (final.durationMs ?? 0);
    if (finalTimestamp > latestTimestamp) latestTimestamp = finalTimestamp;
  }
  const startedAt =
    startedAtOverride ?? messages[0]?.createdAt ?? final?.createdAt;
  const endedAt =
    latestTimestamp !== Number.NEGATIVE_INFINITY ? latestTimestamp : undefined;
  const wallClockMs =
    startedAt !== undefined && endedAt !== undefined
      ? Math.max(0, endedAt - startedAt)
      : 0;
  // Reasoning-only turns have a single assistant step, so their timestamps
  // span no time; fall back to the provider-reported request duration.
  const durationMs =
    wallClockMs > 0
      ? wallClockMs
      : toolDurationMs > 0
        ? toolDurationMs
        : reportedDurationMs;

  // A turn is settled once its final answer finished streaming. While the run
  // is still active but between steps (no final message yet), it stays open so
  // the panel does not flicker shut while the next tool call starts.
  const settled = !live && !final?.streaming && (!busy || final !== undefined);
  return { live, failed, cancelled, settled, durationMs, startedAt };
}

function sameMessageList(
  left: readonly ChatMessage[],
  right: readonly ChatMessage[],
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function sameFinalSummary(
  left: AssistantMessage | undefined,
  right: AssistantMessage | undefined,
): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined) return false;
  // The process row never renders the final answer text; only its lifecycle
  // and timing affect the heading. Ignoring streamed text lets TurnActivity
  // bail out on every answer delta even though a fresh message object arrives.
  return (
    left.streaming === right.streaming &&
    left.error === right.error &&
    left.cancelled === right.cancelled &&
    left.durationMs === right.durationMs &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt
  );
}

function areTurnActivityPropsEqual(
  previous: TurnActivityProps,
  next: TurnActivityProps,
): boolean {
  return (
    previous.busy === next.busy &&
    previous.startedAt === next.startedAt &&
    previous.waiting === next.waiting &&
    (previous.readOnly ?? false) === (next.readOnly ?? false) &&
    sameMessageList(previous.messages, next.messages) &&
    sameFinalSummary(previous.final, next.final)
  );
}

/**
 * The collapsible body is only mounted when the row is open, and stays
 * reference-stable across header timer ticks and unrelated parent renders.
 */
const TurnActivityBody = memo(function TurnActivityBody({
  entries,
  readOnly,
  waiting,
}: {
  entries: readonly ProcessEntry[];
  readOnly: boolean;
  waiting: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {entries.map((entry) =>
        entry.kind === "toolGroup" ? (
          <ToolGroupCard
            key={entry.id}
            messages={entry.messages}
            readOnly={readOnly}
          />
        ) : (
          <MessageBubble
            key={entry.message.id}
            message={entry.message}
            actions={false}
            readOnly={readOnly}
          />
        ),
      )}
      {waiting ? (
        <p className="cf-shimmer-text text-xs leading-5 text-muted-foreground/70">
          正在等待模型响应…
        </p>
      ) : null}
    </div>
  );
});

/**
 * Owns the live elapsed clock so its one-second tick only re-renders the row
 * header, not the tool groups and message bubbles underneath.
 */
function TurnActivityRow({
  settled,
  live,
  failed,
  cancelled,
  durationMs,
  startedAt,
  open,
  onToggle,
  children,
}: {
  settled: boolean;
  live: boolean;
  failed: boolean;
  cancelled: boolean;
  durationMs: number;
  startedAt: number | undefined;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const [now, setNow] = useState(() => Date.now());
  const fallbackStartedAt = useRef(Date.now());

  useEffect(() => {
    if (settled) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [settled]);

  const elapsedStartedAt =
    startedAt !== undefined && startedAt > 0
      ? startedAt
      : fallbackStartedAt.current;
  const liveElapsedMs = Math.max(0, now - elapsedStartedAt);
  const title = !settled
    ? `正在工作，用时 ${formatTurnDuration(liveElapsedMs)}`
    : cancelled
      ? "已取消"
      : failed
        ? "已失败"
        : durationMs > 0
          ? `已完成，用时 ${formatTurnDuration(Math.max(1000, durationMs))}`
          : "已完成";

  return (
    <ProcessRow
      className="cf-fade-up"
      icon={<Wrench className="h-3.5 w-3.5" />}
      title={title}
      status={live ? "running" : undefined}
      open={open}
      expandable
      onToggle={onToggle}
      separated
      bodyClassName="ml-0 border-0 pl-0 pt-2"
    >
      {children}
    </ProcessRow>
  );
}

export interface TurnActivityProps {
  messages: ChatMessage[];
  final?: AssistantMessage;
  busy: boolean;
  readOnly?: boolean;
  /** Elapsed timer start (for a live run started before its first event). */
  startedAt?: number;
  /** Override the empty-turn waiting hint when content streams separately. */
  waiting?: boolean;
}

/**
 * Folds one turn's intermediate work — tool-call steps, results, and the
 * reasoning between them — behind a single compact line, leaving the model's
 * final answer visible below it.
 *
 * The disclosure opens itself while the turn is running so the work streams
 * inline, then folds back to one line once the final answer finishes streaming,
 * unless the user toggled it manually.
 */
export const TurnActivity = memo(function TurnActivity({
  messages,
  final,
  busy,
  readOnly = false,
  startedAt,
  waiting: waitingOverride,
}: TurnActivityProps) {
  const summary = useMemo(
    () => summarizeTurn(messages, final, busy, startedAt),
    [messages, final, busy, startedAt],
  );
  const entries = useMemo(() => buildProcessEntries(messages), [messages]);
  const [open, setOpen] = useState(!summary.settled);
  const manual = useRef(false);

  useEffect(() => {
    if (!manual.current) setOpen(!summary.settled);
  }, [summary.settled]);

  const toggle = useCallback(() => {
    manual.current = true;
    setOpen((value) => !value);
  }, []);

  const waiting =
    waitingOverride ?? (messages.length === 0 && summary.live);

  return (
    <TurnActivityRow
      settled={summary.settled}
      live={summary.live}
      failed={summary.failed}
      cancelled={summary.cancelled}
      durationMs={summary.durationMs}
      startedAt={summary.startedAt}
      open={open}
      onToggle={toggle}
    >
      {entries.length > 0 || waiting ? (
        <TurnActivityBody
          entries={entries}
          readOnly={readOnly}
          waiting={waiting}
        />
      ) : undefined}
    </TurnActivityRow>
  );
}, areTurnActivityPropsEqual);
