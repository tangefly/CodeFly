import { useState } from "react";
import { Bot, Square } from "lucide-react";
import type { AgentTask } from "@codefly/protocol";
import { useAppStore, type ToolMessage } from "../../lib/store.js";
import { ProcessRow, ProcessRowAction } from "../ProcessRow.js";
import { Button } from "../ui.js";
import { agentTaskAccentColor } from "./agent-task-display.js";

export function AgentTaskCard({
  message,
  readOnly = false,
}: {
  message: ToolMessage;
  readOnly?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const taskId = typeof message.meta?.taskId === "string"
    ? message.meta.taskId
    : null;
  const storedTask = useAppStore((state) =>
    taskId === null ? undefined : state.agentTasks[taskId],
  );
  const embeddedTask = message.meta?.data as AgentTask | undefined;
  const task =
    storedTask ??
    (embeddedTask?.id === taskId ? embeddedTask : undefined);
  const session = useAppStore((state) =>
    task === undefined
      ? undefined
      : state.sessions.find((candidate) => candidate.id === task.childSessionId),
  );
  const selectSession = useAppStore((state) => state.selectSession);
  const cancelAgentTask = useAppStore((state) => state.cancelAgentTask);

  const status = task?.status ?? message.meta?.agentStatus ?? "running";
  const running = status === "pending" || status === "running";
  const processStatus =
    status === "completed"
      ? undefined
      : status === "cancelled"
        ? "cancelled"
        : running
          ? "running"
          : "error";
  const title = task?.title ?? "子 Agent";
  const summary = task === undefined
    ? message.content.split("\n")[0]
    : `${task.status} · ${task.id}`;

  return (
    <ProcessRow
      icon={
        <Bot
          className="h-3.5 w-3.5"
          style={
            task === undefined
              ? undefined
              : { color: agentTaskAccentColor(task.id) }
          }
        />
      }
      title={title}
      summary={summary}
      status={processStatus}
      open={open}
      expandable
      onToggle={() => setOpen((value) => !value)}
      action={
        task !== undefined && running && !readOnly ? (
          <ProcessRowAction
            label="停止子任务"
            onClick={() => void cancelAgentTask(task.id)}
          >
            <Square className="h-3 w-3" />
          </ProcessRowAction>
        ) : undefined
      }
    >
      <div className="min-w-0 max-w-full space-y-2 py-1">
        <p className="whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
          {message.content}
        </p>
        {task?.result?.output !== undefined &&
        task.result.output !== message.content ? (
          <pre className="max-h-48 max-w-full overflow-auto whitespace-pre-wrap break-words [overflow-wrap:anywhere] rounded-md border border-border/60 bg-muted/30 p-2 font-mono text-[11px] leading-5">
            {task.result.output}
          </pre>
        ) : null}
        {session !== undefined && !readOnly ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => selectSession(session.id)}
          >
            打开子会话
          </Button>
        ) : null}
      </div>
    </ProcessRow>
  );
}
