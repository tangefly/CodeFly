import {
  selectCurrentDelegationSession,
  useAppStore,
} from "../../lib/store.js";
import { AgentProcessPanel } from "./AgentProcessPanel.js";
import { AgentTaskTabs } from "./AgentTaskTabs.js";
import { FileViewerTabs } from "./FileViewerTabs.js";
import { useAgentProcessTasks } from "./use-agent-tasks.js";

/** Right-side subagent panel used by the paper and schedule modes. */
export function SubagentSidePanel() {
  const session = useAppStore(selectCurrentDelegationSession);
  const open = useAppStore(
    (state) =>
      state.ui.fileViewerOpen && state.ui.rightPanelTab === "agents",
  );
  const closeFileViewer = useAppStore((state) => state.closeFileViewer);
  const openAgentTaskPanel = useAppStore(
    (state) => state.openAgentTaskPanel,
  );
  const closeAgentTaskTab = useAppStore(
    (state) => state.closeAgentTaskTab,
  );
  const agentTasks = useAgentProcessTasks(session, open);
  if (session === null || !open) return null;

  return (
    <>
      <div
        className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
        aria-hidden="true"
        onClick={closeFileViewer}
      />
      <aside
        className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border bg-card shadow-2xl lg:relative lg:inset-auto lg:z-auto lg:w-[480px] lg:shadow-none"
        aria-label="子 Agent 面板"
      >
        <FileViewerTabs
          tabs={[]}
          activePath={null}
          onSelect={() => undefined}
          onClose={() => undefined}
          extraTabs={
            agentTasks.tasks.length > 0 ? (
              <AgentTaskTabs
                tasks={agentTasks.tasks}
                selectedId={agentTasks.selected?.id}
                onSelect={openAgentTaskPanel}
                onClose={closeAgentTaskTab}
              />
            ) : undefined
          }
        />
        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          <AgentProcessPanel session={session} task={agentTasks.selected} />
        </div>
      </aside>
    </>
  );
}
