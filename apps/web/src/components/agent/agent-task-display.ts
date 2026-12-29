import type { AgentTask, AgentTaskStatus } from "@codefly/protocol";

export const AGENT_TASK_STATUS_LABEL: Record<AgentTaskStatus, string> = {
  pending: "等待",
  running: "运行中",
  completed: "已完成",
  failed: "失败",
  cancelled: "已取消",
  timeout: "超时",
  interrupted: "已中断",
};

export function isAgentTaskActive(status: AgentTaskStatus): boolean {
  return status === "pending" || status === "running";
}

/** Short stable suffix used when several tasks share the same title. */
export function agentTaskShortId(task: AgentTask): string {
  const raw = task.id.startsWith("a_") ? task.id.slice(2) : task.id;
  return raw.slice(0, 6);
}

/** Titles that occur more than once in the task list. */
export function duplicateAgentTaskTitles(
  tasks: readonly AgentTask[],
): Set<string> {
  const counts = new Map<string, number>();
  for (const task of tasks) {
    counts.set(task.title, (counts.get(task.title) ?? 0) + 1);
  }
  return new Set(
    [...counts.entries()]
      .filter(([, count]) => count > 1)
      .map(([title]) => title),
  );
}


const TASK_ACCENT_COLORS = [
  "#14b8a6",
  "#3b82f6",
  "#8b5cf6",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
] as const;

/** Stable accent color so several subagents are visually distinct. */
export function agentTaskAccentColor(taskId: string): string {
  let hash = 0;
  for (let index = 0; index < taskId.length; index += 1) {
    hash = (hash * 31 + taskId.charCodeAt(index)) >>> 0;
  }
  return TASK_ACCENT_COLORS[hash % TASK_ACCENT_COLORS.length]!;
}

export function formatAgentTaskDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

export function agentTaskStatusDetail(
  task: AgentTask,
  now: number,
): string {
  if (task.status === "pending") return "等待启动";
  const started = Date.parse(task.startedAt ?? task.createdAt);
  if (task.status === "running") {
    const start = Number.isNaN(started) ? now : started;
    return `已运行 ${formatAgentTaskDuration(now - start)}`;
  }
  const ended = Date.parse(task.finishedAt ?? task.updatedAt);
  const elapsed =
    !Number.isNaN(started) && !Number.isNaN(ended)
      ? ` ${formatAgentTaskDuration(ended - started)}`
      : "";
  if (task.status === "completed") return `完成${elapsed}`;
  if (task.status === "failed") return `失败${elapsed}`;
  if (task.status === "cancelled") return `已取消${elapsed}`;
  if (task.status === "timeout") return `超时${elapsed}`;
  return `已中断${elapsed}`;
}
