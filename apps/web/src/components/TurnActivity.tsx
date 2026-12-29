import { useEffect, useMemo, useRef, useState } from "react";
import { Wrench } from "lucide-react";
import type {
  AssistantMessage,
  ChatMessage,
  ToolMessage,
} from "../lib/store.js";
import { MessageBubble } from "./MessageBubble.js";
import { ProcessRow } from "./ProcessRow.js";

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

/**
 * Folds one turn's intermediate work — tool-call steps, results, and the
 * reasoning between them — behind a single compact line, leaving the model's
 * final answer visible below it.
 *
 * The disclosure opens itself while the turn is running so the work streams
 * inline, then folds back to one line once the final answer finishes streaming,
 * unless the user toggled it manually.
 */
export function TurnActivity({
  messages,
  final,
  busy,
  readOnly = false,
}: {
  messages: ChatMessage[];
  final?: AssistantMessage;
  busy: boolean;
  readOnly?: boolean;
}) {
  const tools = useMemo(
    () =>
      messages.filter(
        (message): message is ToolMessage => message.kind === "tool",
      ),
    [messages],
  );
  const live =
    busy ||
    final?.streaming === true ||
    messages.some(
      (message) =>
        (message.kind === "assistant" && message.streaming) ||
        (message.kind === "tool" && message.status === "running"),
    );
  const failed =
    Boolean(final?.error) ||
    messages.some(
      (message) => message.kind === "assistant" && Boolean(message.error),
    );
  const cancelled =
    Boolean(final?.cancelled) ||
    messages.some(
      (message) =>
        (message.kind === "tool" && message.status === "cancelled") ||
        (message.kind === "assistant" && message.cancelled),
    );
  const toolDurationMs = tools.reduce(
    (total, tool) =>
      total +
      (typeof tool.meta?.durationMs === "number" ? tool.meta.durationMs : 0),
    0,
  );
  // Wall-clock time of the whole turn reads better than the sum of tool calls
  // ("87 ms" next to a 2-minute run). Assistant records are stamped when the
  // request starts, so use each message's completion time (`updatedAt`) for the
  // turn end; `createdAt` would omit the final answer's streaming duration.
  const timestamps = messages.map(
    (message) => message.updatedAt ?? message.createdAt,
  );
  if (final !== undefined) {
    timestamps.push(
      final.updatedAt ?? final.createdAt + (final.durationMs ?? 0),
    );
  }
  const startedAt = messages[0]?.createdAt ?? final?.createdAt;
  const endedAt =
    timestamps.length > 0 ? Math.max(...timestamps) : undefined;
  const wallClockMs =
    startedAt !== undefined && endedAt !== undefined
      ? Math.max(0, endedAt - startedAt)
      : 0;
  // Reasoning-only turns have a single assistant step, so their timestamps
  // span no time; fall back to the provider-reported request duration.
  const reportedDurationMs = Math.max(
    final?.durationMs ?? 0,
    ...messages.map((message) =>
      message.kind === "assistant" ? (message.durationMs ?? 0) : 0,
    ),
  );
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

  const [open, setOpen] = useState(!settled);
  const manual = useRef(false);

  useEffect(() => {
    if (!manual.current) setOpen(!settled);
  }, [settled]);

  const toggle = (): void => {
    manual.current = true;
    setOpen((value) => !value);
  };

  const title = !settled
    ? "工作过程"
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
      onToggle={toggle}
      separated
      bodyClassName="ml-0 border-0 pl-0 pt-2"
    >
      <div className="flex min-w-0 flex-col gap-1">
        {messages.map((message) => (
          <MessageBubble
            key={message.id}
            message={message}
            actions={false}
            readOnly={readOnly}
          />
        ))}
        {messages.length === 0 && live ? (
          <p className="cf-shimmer-text text-xs leading-5 text-muted-foreground/70">
            正在等待模型响应…
          </p>
        ) : null}
      </div>
    </ProcessRow>
  );
}
