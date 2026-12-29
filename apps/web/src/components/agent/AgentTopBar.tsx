import { Activity, FolderOpen, Menu, PanelRight } from "lucide-react";
import { selectCurrentAgentSession, useAppStore } from "../../lib/store.js";
import { Button } from "../ui.js";

export function AgentTopBar() {
  const session = useAppStore(selectCurrentAgentSession);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const openAudit = useAppStore((state) => state.openAudit);
  const toggleFileViewer = useAppStore((state) => state.toggleFileViewer);
  const fileViewerOpen = useAppStore((state) => state.ui.fileViewerOpen);
  const fileViewerLabel = fileViewerOpen
    ? "收起文件侧边栏"
    : "打开文件侧边栏";
  const pendingApprovals = useAppStore((state) => state.approvals.length);

  return (
    <header
      data-ui-font=""
      className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur sm:px-4"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="打开会话列表"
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
              {pendingApprovals > 0 ? (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning">
                  <span className="h-1 w-1 animate-pulse rounded-full bg-warning" />
                  {pendingApprovals} 待审批
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
              <FolderOpen className="h-3 w-3 shrink-0" />
              <span className="truncate font-mono" title={session.workspaceRoot}>
                {session.workspaceRoot}
              </span>
            </div>
          </>
        ) : (
          <div>
            <h1 className="text-[15px] font-semibold">CodeFly</h1>
            <p className="mt-0.5 text-[11px] text-muted-foreground">未选择会话</p>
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
          aria-label={fileViewerLabel}
          title={fileViewerLabel}
          aria-pressed={fileViewerOpen}
          disabled={!session}
          className={fileViewerOpen ? "text-primary" : undefined}
          onClick={toggleFileViewer}
        >
          <PanelRight className="h-4 w-4" />
        </Button>
      </div>
    </header>
  );
}
