import { useEffect, useMemo } from "react";
import type {
  AgentSession,
  AgentTask,
  PaperSession,
  ScheduleSession,
} from "@codefly/protocol";
import { preferredAgentTask, useAppStore } from "../../lib/store.js";

export interface AgentProcessTasks {
  tasks: AgentTask[];
  selected: AgentTask | undefined;
  selectAgentTask: (taskId: string) => void;
}

/** Shared task ordering and selection for the subagent panel and its tabs. */
export function useAgentProcessTasks(
  session: AgentSession | PaperSession | ScheduleSession | null,
  enabled = true,
): AgentProcessTasks {
  const agentTasks = useAppStore((state) => state.agentTasks);
  const selectedTaskId = useAppStore(
    (state) => state.ui.selectedAgentTaskId,
  );
  const selectAgentTask = useAppStore((state) => state.selectAgentTask);
  const loadAgentTasks = useAppStore((state) => state.loadAgentTasks);
  const closedAgentTaskIds = useAppStore(
    (state) => state.ui.closedAgentTaskIds,
  );

  const tasks = useMemo(() => {
    if (session === null) return [];
    const rootSessionId = session.rootSessionId ?? session.id;
    const closed = new Set(closedAgentTaskIds);
    return Object.values(agentTasks)
      .filter(
        (task) =>
          task.rootSessionId === rootSessionId && !closed.has(task.id),
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [
    agentTasks,
    closedAgentTaskIds,
    session?.id,
    session?.rootSessionId,
  ]);

  const selected =
    tasks.find((task) => task.id === selectedTaskId) ??
    preferredAgentTask(tasks);

  useEffect(() => {
    if (!enabled || session === null) return;
    void loadAgentTasks(session.id);
  }, [enabled, session?.id, loadAgentTasks]);

  useEffect(() => {
    if (!enabled) return;
    const firstTask = preferredAgentTask(tasks);
    if (
      firstTask !== undefined &&
      !tasks.some((task) => task.id === selectedTaskId)
    ) {
      selectAgentTask(firstTask.id);
    }
  }, [enabled, tasks, selectedTaskId, selectAgentTask]);

  return { tasks, selected, selectAgentTask };
}
