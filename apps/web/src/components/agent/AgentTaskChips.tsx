import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronDown,
  Loader2,
  Minus,
  Square,
} from "lucide-react";
import type { AgentTask, AgentTaskStatus } from "@codefly/protocol";
import {
  selectCurrentDelegationSession,
  useAppStore,
} from "../../lib/store.js";
import { cn } from "../../lib/utils.js";
import {
  agentTaskAccentColor,
  agentTaskShortId,
  agentTaskStatusDetail,
  duplicateAgentTaskTitles,
  isAgentTaskActive,
} from "./agent-task-display.js";

function TaskStatusBadge({ status }: { status: AgentTaskStatus }) {
  const badgeClass =
    "absolute -bottom-0.5 -right-0.5 flex h-2.5 w-2.5 items-center justify-center rounded-full text-white ring-2 ring-card";
  if (status === "pending" || status === "running") {
    return (
      <span className={cn(badgeClass, "bg-info")}>
        <Loader2 className="h-1.5 w-1.5 animate-spin" />
      </span>
    );
  }
  if (status === "completed") {
    return (
      <span className={cn(badgeClass, "bg-success/20 text-success")}>
        <Check className="h-2 w-2" strokeWidth={2.5} />
      </span>
    );
  }
  if (status === "failed" || status === "timeout") {
    return (
      <span className={cn(badgeClass, "bg-danger")}>
        <AlertTriangle className="h-1.5 w-1.5" />
      </span>
    );
  }
  return (
    <span className={cn(badgeClass, "bg-muted-foreground/70")}>
      <Minus className="h-1.5 w-1.5" />
    </span>
  );
}

function TaskAvatar({
  task,
  size = "sm",
}: {
  task: AgentTask;
  size?: "sm" | "md";
}) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        size === "md" ? "h-6 w-6" : "h-5 w-5",
      )}
    >
      <Bot
        className={size === "md" ? "h-4 w-4" : "h-3.5 w-3.5"}
        style={{ color: agentTaskAccentColor(task.id) }}
      />
      <TaskStatusBadge status={task.status} />
    </span>
  );
}

export function AgentTaskChips() {
  const session = useAppStore(selectCurrentDelegationSession);
  const agentTasks = useAppStore((state) => state.agentTasks);
  const openAgentTaskPanel = useAppStore(
    (state) => state.openAgentTaskPanel,
  );
  const cancelAgentTask = useAppStore((state) => state.cancelAgentTask);
  const fileViewerOpen = useAppStore((state) => state.ui.fileViewerOpen);
  const rightPanelTab = useAppStore((state) => state.ui.rightPanelTab);
  const selectedAgentTaskId = useAppStore(
    (state) => state.ui.selectedAgentTaskId,
  );
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);

  const tasks = useMemo(() => {
    if (session === null) return [];
    const rootSessionId = session.rootSessionId ?? session.id;
    return Object.values(agentTasks)
      .filter((task) => task.rootSessionId === rootSessionId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [agentTasks, session?.id, session?.rootSessionId]);
  const duplicateTitles = useMemo(
    () => duplicateAgentTaskTitles(tasks),
    [tasks],
  );
  const orderedTasks = useMemo(
    () => [
      ...tasks.filter((task) => isAgentTaskActive(task.status)),
      ...tasks.filter((task) => !isAgentTaskActive(task.status)),
    ],
    [tasks],
  );
  const activeCount = orderedTasks.filter((task) =>
    isAgentTaskActive(task.status),
  ).length;
  const hasActive = activeCount > 0;

  useEffect(() => {
    if (!open || !hasActive) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, hasActive]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent): void => {
      if (
        rootRef.current !== null &&
        !rootRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (session === null || tasks.length === 0) return null;

  const completedCount = tasks.filter(
    (task) => task.status === "completed",
  ).length;
  const label =
    activeCount > 0
      ? `活跃中 ${activeCount}`
      : completedCount === tasks.length
        ? `已完成 ${tasks.length}`
        : `子 Agent ${tasks.length}`;
  const previewTasks = orderedTasks.slice(0, 3);

  return (
    <div
      ref={rootRef}
      data-agent-task-chips
      className="relative mb-2 flex justify-center px-1"
      aria-label="子 Agent 状态"
    >
      {open ? (
        <div
          id="agent-task-popover"
          role="menu"
          aria-label="子 Agent 任务列表"
          className="absolute bottom-full left-1/2 z-30 mb-2 w-[min(22rem,calc(100vw-1.5rem))] -translate-x-1/2 overflow-hidden rounded-2xl border border-border/80 bg-elevated/95 p-1.5 shadow-2xl backdrop-blur"
        >
          <div className="max-h-72 space-y-0.5 overflow-y-auto">
            {orderedTasks.map((task) => {
              const running = isAgentTaskActive(task.status);
              const selected =
                fileViewerOpen &&
                rightPanelTab === "agents" &&
                selectedAgentTaskId === task.id;
              return (
                <div
                  key={task.id}
                  className={cn(
                    "flex items-center gap-2 rounded-xl px-2 py-1.5 transition-colors duration-150",
                    selected ? "bg-primary/[0.07]" : "hover:bg-muted/35",
                  )}
                >
                  <button
                    type="button"
                    role="menuitem"
                    aria-current={selected ? "true" : undefined}
                    title={`${task.title} · ${task.id}`}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                    onClick={() => {
                      openAgentTaskPanel(task.id);
                      setOpen(false);
                    }}
                  >
                    <TaskAvatar task={task} size="md" />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1 text-[13px] font-medium text-foreground">
                        <span className="truncate">{task.title}</span>
                        {duplicateTitles.has(task.title) ? (
                          <span className="shrink-0 font-mono text-[10px] font-normal text-muted-foreground/60">
                            #{agentTaskShortId(task)}
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-muted-foreground">
                        {agentTaskStatusDetail(task, now)}
                      </span>
                    </span>
                  </button>
                  {running ? (
                    <button
                      type="button"
                      aria-label={`停止 ${task.title}`}
                      title={`停止 ${task.title}`}
                      className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] text-muted-foreground transition-colors hover:bg-danger/10 hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                      onClick={(event) => {
                        event.stopPropagation();
                        void cancelAgentTask(task.id);
                      }}
                    >
                      <Square className="h-3 w-3" />
                      停止
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls="agent-task-popover"
        title="查看子 Agent"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border bg-card/90 px-2 text-[11px] shadow-sm backdrop-blur transition-colors",
          open
            ? "border-primary/45 bg-primary/10 text-foreground"
            : "border-border/70 text-muted-foreground hover:border-primary/35 hover:text-foreground",
        )}
      >
        <span className="flex items-center -space-x-1.5">
          {previewTasks.map((task) => (
            <TaskAvatar key={task.id} task={task} />
          ))}
        </span>
        <span className="whitespace-nowrap">{label}</span>
        {tasks.length > 3 ? (
          <span className="text-[10px] text-muted-foreground/70">
            +{tasks.length - 3}
          </span>
        ) : null}
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground/60 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
    </div>
  );
}
