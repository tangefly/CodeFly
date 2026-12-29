import { Bot, Loader2, X } from "lucide-react";
import type { AgentTask } from "@codefly/protocol";
import { cn } from "../../lib/utils.js";
import {
  AGENT_TASK_STATUS_LABEL,
  agentTaskAccentColor,
  agentTaskShortId,
  duplicateAgentTaskTitles,
  isAgentTaskActive,
} from "./agent-task-display.js";

/**
 * Task tabs in the right panel header. The panel body is then only the
 * selected subagent conversation, with the tab title identifying whose
 * transcript is shown.
 */
export function AgentTaskTabs({
  tasks,
  selectedId,
  onSelect,
  onClose,
}: {
  tasks: readonly AgentTask[];
  selectedId?: string;
  onSelect: (taskId: string) => void;
  onClose: (taskId: string) => void;
}) {
  const duplicateTitles = duplicateAgentTaskTitles(tasks);
  return (
    <>
      {tasks.map((task) => {
        const active = task.id === selectedId;
        const running = isAgentTaskActive(task.status);
        const accent = agentTaskAccentColor(task.id);
        return (
          <div
            key={task.id}
            className={cn(
              "flex h-7 min-w-0 max-w-48 shrink-0 items-center rounded-md border border-transparent",
              active
                ? "border-border bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              title={`${task.title} · ${AGENT_TASK_STATUS_LABEL[task.status]} · ${task.id}`}
              onClick={() => onSelect(task.id)}
              className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              {running ? (
                <Loader2
                  className="h-3.5 w-3.5 shrink-0 animate-spin"
                  style={{ color: accent }}
                />
              ) : (
                <Bot
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: accent }}
                />
              )}
              <span className="truncate">{task.title}</span>
              {duplicateTitles.has(task.title) ? (
                <span className="shrink-0 font-mono text-[10px] text-muted-foreground/60">
                  #{agentTaskShortId(task)}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              aria-label={`关闭 ${task.title}`}
              title={`关闭 ${task.title}`}
              className="mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              onClick={(event) => {
                event.stopPropagation();
                onClose(task.id);
              }}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        );
      })}
    </>
  );
}
