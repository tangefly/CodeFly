import { Activity, Menu, PanelRight } from "lucide-react";
import { selectCurrentPaperSession, useAppStore } from "../../lib/store.js";
import { Button } from "../ui.js";

export function PaperTopBar() {
  const session = useAppStore(selectCurrentPaperSession);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const openAudit = useAppStore((state) => state.openAudit);
  const fileViewerOpen = useAppStore((state) => state.ui.fileViewerOpen);
  const rightPanelTab = useAppStore((state) => state.ui.rightPanelTab);
  const openAgentTaskPanel = useAppStore(
    (state) => state.openAgentTaskPanel,
  );
  const closeFileViewer = useAppStore((state) => state.closeFileViewer);
  const subagentPanelOpen =
    fileViewerOpen && rightPanelTab === "agents";

  return (
    <header
      data-ui-font=""
      className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur sm:px-4"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="打开论文会话列表"
        onClick={toggleSidebar}
        className="lg:hidden"
      >
        <Menu className="h-4 w-4" />
      </Button>

      <div className="min-w-0 flex-1">
        {session ? (
          <>
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[15px] font-semibold">{session.title}</h1>
              <span className="shrink-0 rounded-full border border-mode/30 bg-mode/10 px-2 py-0.5 text-[11px] font-medium text-mode">
                论文助手
              </span>
            </div>
          </>
        ) : (
          <div>
            <h1 className="text-[15px] font-semibold">论文助手</h1>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              选择或新建一个论文会话
            </p>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          aria-label="审计日志"
          title="审计日志"
          disabled={!session}
          onClick={openAudit}
        >
          <Activity className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={subagentPanelOpen ? "收起子 Agent 面板" : "打开子 Agent 面板"}
          title={subagentPanelOpen ? "收起子 Agent 面板" : "打开子 Agent 面板"}
          aria-pressed={subagentPanelOpen}
          disabled={!session}
          className={subagentPanelOpen ? "text-primary" : undefined}
          onClick={() =>
            subagentPanelOpen ? closeFileViewer() : openAgentTaskPanel()
          }
        >
          <PanelRight className="h-4 w-4" />
        </Button>
      </div>
    </header>
  );
}
