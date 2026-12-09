import { useEffect, useMemo, useRef, useState } from "react";
import { Wrench } from "lucide-react";
import type {
  AssistantMessage,
  ChatMessage,
  ToolMessage,
} from "../lib/store.js";
import { formatDuration } from "../lib/utils.js";
import { MessageBubble } from "./MessageBubble.js";
import { ProcessRow } from "./ProcessRow.js";
import { TOOL_LABEL } from "./ToolCard.js";

function toolSummary(tools: ToolMessage[]): string {
  const counts = new Map<string, number>();
  for (const tool of tools) {
    counts.set(tool.toolName, (counts.get(tool.toolName) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => {
      const label = TOOL_LABEL[name] ?? name;
      return count > 1 ? `${label} ×${count}` : label;
    })
    .join(" · ");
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
}: {
  messages: ChatMessage[];
  final?: AssistantMessage;
  busy: boolean;
}) {
  const tools = useMemo(
    () =>
      messages.filter(
        (message): message is ToolMessage => message.kind === "tool",
      ),
    [messages],
  );
  const summary = useMemo(() => toolSummary(tools), [tools]);

  const live =
    busy ||
    final?.streaming === true ||
    messages.some(
      (message) =>
        (message.kind === "assistant" && message.streaming) ||
        (message.kind === "tool" && message.status === "running"),
    );
  const failedCount =
    (final?.error ? 1 : 0) +
    messages.filter(
      (message) =>
        (message.kind === "tool" && message.status === "error") ||
        (message.kind === "assistant" && Boolean(message.error)),
    ).length;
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
  // ("87 ms" next to a 2-minute run). Fall back to the tool total when the
  // timestamps are unusable.
  const startedAt = messages[0]?.createdAt;
  const endedAt =
    final?.createdAt ?? messages[messages.length - 1]?.createdAt;
  const wallClockMs =
    startedAt !== undefined && endedAt !== undefined
      ? Math.max(0, endedAt - startedAt)
      : 0;
  const durationMs = wallClockMs > 0 ? wallClockMs : toolDurationMs;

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

  return (
    <ProcessRow
      className="cf-fade-up"
      icon={<Wrench className="h-3.5 w-3.5" />}
      title="工作过程"
      summary={summary}
      status={live ? "running" : undefined}
      suffix={
        <>
          {failedCount > 0 ? (
            <span className="text-danger/80">{failedCount} 个失败</span>
          ) : null}
          {cancelled ? <span>已取消</span> : null}
          {durationMs > 0 && !live ? (
            <span>{formatDuration(durationMs)}</span>
          ) : null}
        </>
      }
      open={open}
      expandable
      onToggle={toggle}
      separated
      bodyClassName="ml-0 border-0 pl-0 pt-2"
    >
      <div className="flex min-w-0 flex-col gap-1">
        {messages.map((message) => (
          <MessageBubble key={message.id} message={message} actions={false} />
        ))}
      </div>
    </ProcessRow>
  );
}
