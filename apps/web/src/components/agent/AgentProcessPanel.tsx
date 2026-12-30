import { useEffect, useState } from "react";
import { Bot, Loader2 } from "lucide-react";
import type {
  AgentSession,
  AgentTask,
  PaperSession,
  ScheduleSession,
  TodoItem,
} from "@codefly/protocol";
import { useShallow } from "zustand/react/shallow";
import { useAppStore } from "../../lib/store.js";
import { latestTodoItems } from "../../lib/todo.js";
import { UsageBar } from "../UsageBar.js";
import { TodoPanel } from "../TodoPanel.js";
import { AgentTimeline } from "./AgentTimeline.js";

const EMPTY_TODOS: readonly TodoItem[] = [];

export function AgentProcessPanel({
  session,
  task,
}: {
  session: AgentSession | PaperSession | ScheduleSession | null;
  task?: AgentTask;
}) {
  const childSessionIdForBusy = task?.childSessionId;
  const runBusy = useAppStore((state) => {
    if (childSessionIdForBusy === undefined) return false;
    if (session?.kind === "paper") {
      return state.paperBusy[childSessionIdForBusy] === true;
    }
    if (session?.kind === "schedule") {
      return state.scheduleBusy[childSessionIdForBusy] === true;
    }
    return state.agentBusy[childSessionIdForBusy] === true;
  });
  const ensureSessionLoaded = useAppStore(
    (state) => state.ensureSessionLoaded,
  );
  const ensureMessagesLoaded = useAppStore(
    (state) => state.ensureMessagesLoaded,
  );

  const childSessionId = task?.childSessionId;
  // Subscribe to the derived task list rather than the full child transcript:
  // streamed tokens should only re-render the timeline, not this whole panel.
  const childTodos = useAppStore(
    useShallow((state) => {
      const messages =
        childSessionId === undefined
          ? undefined
          : state.messages[childSessionId];
      return (
        (messages === undefined ? undefined : latestTodoItems(messages)) ??
        EMPTY_TODOS
      );
    }),
  );
  const childSession = useAppStore((state) =>
    childSessionId === undefined
      ? undefined
      : state.sessions.find((candidate) => candidate.id === childSessionId),
  );
  const hasChildSession = childSession !== undefined;
  const [sessionMissing, setSessionMissing] = useState(false);
  const busy = task
    ? runBusy ||
      task.status === "pending" ||
      task.status === "running"
    : false;

  useEffect(() => {
    if (task !== undefined) {
      void ensureMessagesLoaded(task.childSessionId);
    }
  }, [task?.childSessionId, task?.status, ensureMessagesLoaded]);

  useEffect(() => {
    if (childSessionId === undefined) return;
    setSessionMissing(false);
    if (hasChildSession) return;
    let cancelled = false;
    void ensureSessionLoaded(childSessionId).then(() => {
      if (cancelled) return;
      const found = useAppStore
        .getState()
        .sessions.some((candidate) => candidate.id === childSessionId);
      if (!found) setSessionMissing(true);
    });
    return () => {
      cancelled = true;
    };
  }, [childSessionId, hasChildSession, ensureSessionLoaded]);

  if (session === null) {
    return <PanelEmpty text="请选择 Code 会话" />;
  }

  if (task === undefined) {
    return (
      <PanelEmpty text="还没有子任务。在输入框发起委托后，这里会显示主 Agent 与子 Agent 的完整对话。" />
    );
  }

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      data-agent-process-panel
    >
      {childSession === undefined ? (
        <PanelEmpty
          loading={!sessionMissing}
          text={
            sessionMissing ? "找不到子 Agent 会话" : "正在加载子 Agent 会话…"
          }
        />
      ) : (
        <>
          <TodoPanel key={task.childSessionId} todos={childTodos} />
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
            <AgentTimeline
              mode={session.kind}
              sessionId={task.childSessionId}
              readOnly
              busyOverride={busy}
            />
          </div>
          <div className="shrink-0">
            <UsageBar sessionId={task.childSessionId} wrapStats />
          </div>
        </>
      )}
    </div>
  );
}

function PanelEmpty({
  text,
  loading = false,
}: {
  text: string;
  loading?: boolean;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
      {loading ? (
        <Loader2 className="h-7 w-7 animate-spin opacity-50" />
      ) : (
        <Bot className="h-7 w-7 opacity-40" />
      )}
      <p className="text-xs leading-5">{text}</p>
    </div>
  );
}
