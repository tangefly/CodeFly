import { memo, useMemo, useState } from "react";
import { Pencil, SquareTerminal, Wrench } from "lucide-react";
import type { ChatMessage, ToolMessage } from "../lib/store.js";
import { toolGroupModel } from "../lib/tool-group.js";
import { MessageBubble } from "./MessageBubble.js";
import { ProcessRow } from "./ProcessRow.js";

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

/**
 * Only mounted when the group is expanded. Keeping the list mapping out of the
 * collapsed row avoids creating tool elements for every foldable group on each
 * parent render.
 */
const ToolGroupBody = memo(function ToolGroupBody({
  messages,
  readOnly,
}: {
  messages: readonly ChatMessage[];
  readOnly: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {messages.map((message) => (
        <MessageBubble
          key={message.id}
          message={message}
          actions={false}
          readOnly={readOnly}
        />
      ))}
    </div>
  );
});

/**
 * One collapsible row for a run of consecutive tool calls. It stays compact
 * by default and expands to the same individual tool rows used elsewhere.
 */
const ToolGroupCardInner = memo(function ToolGroupCard({
  messages,
  readOnly = false,
}: {
  messages: readonly ChatMessage[];
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const tools = useMemo(
    () =>
      messages.filter(
        (message): message is ToolMessage => message.kind === "tool",
      ),
    [messages],
  );
  const model = useMemo(() => toolGroupModel(tools), [tools]);
  if (tools.length === 0) return null;

  const running = tools.some((tool) => tool.status === "running");
  const { summary, iconKind } = model;
  const icon =
    iconKind === "command" ? (
      <SquareTerminal className="h-3.5 w-3.5" />
    ) : iconKind === "edit" ? (
      <Pencil className="h-3.5 w-3.5" />
    ) : (
      <Wrench className="h-3.5 w-3.5" />
    );

  return (
    <ProcessRow
      icon={icon}
      title={summary}
      status={running ? "running" : undefined}
      open={open}
      expandable
      onToggle={() => setOpen((value) => !value)}
    >
      <ToolGroupBody messages={messages} readOnly={readOnly} />
    </ProcessRow>
  );
}, function areToolGroupPropsEqual(previous, next) {
  return (
    (previous.readOnly ?? false) === (next.readOnly ?? false) &&
    sameMessageList(previous.messages, next.messages)
  );
});

export { ToolGroupCardInner as ToolGroupCard };
