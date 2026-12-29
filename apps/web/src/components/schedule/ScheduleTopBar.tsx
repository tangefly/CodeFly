import { Activity, Mail, Menu, PanelRight } from "lucide-react";
import {
  selectCurrentScheduleSession,
  useAppStore,
} from "../../lib/store.js";
import { Button } from "../ui.js";

export function ScheduleTopBar() {
  const session = useAppStore(selectCurrentScheduleSession);
  const toggleSidebar = useAppStore((state) => state.toggleSidebar);
  const overview = useAppStore((state) => state.scheduleOverview);
  const emailSettings = useAppStore((state) => state.scheduleEmailSettings);
  const openAudit = useAppStore((state) => state.openAudit);
  const fileViewerOpen = useAppStore((state) => state.ui.fileViewerOpen);
  const rightPanelTab = useAppStore((state) => state.ui.rightPanelTab);
  const openAgentTaskPanel = useAppStore(
    (state) => state.openAgentTaskPanel,
  );
  const closeFileViewer = useAppStore((state) => state.closeFileViewer);
  const subagentPanelOpen =
    fileViewerOpen && rightPanelTab === "agents";
  const openEmailSettings = useAppStore(
    (state) => state.openScheduleEmailSettings,
  );

  const activeTasks =
    overview?.tasks.filter(
      (task) =>
        (task.status === "todo" || task.status === "in_progress") &&
        task.remainingMinutes > 0,
    ).length ?? 0;

  return (
    <header
      data-ui-font=""
      className="relative z-20 flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background/80 px-3 backdrop-blur sm:px-4"
    >
      <Button
        variant="ghost"
        size="icon"
        aria-label="打开日程会话列表"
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
                日程助手
              </span>
            </div>
            {overview ? (
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                <span className="font-mono">
                  {overview.rangeStart} ~ {overview.rangeEnd}
                </span>
                <span>·</span>
                <span>{activeTasks} 项待办</span>
                <span>·</span>
                <span>
                  {overview.window
                    ? `${overview.window.blocks.length} 个时段`
                    : "尚未生成计划"}
                </span>
                <span>·</span>
                <span
                  className={
                    overview.preferencesConfigured
                      ? "text-mode"
                      : "text-warning/90"
                  }
                >
                  偏好{overview.preferencesConfigured ? "已配置" : "待配置"}
                </span>
              </div>
            ) : (
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                排期偏好 · 7 天日程 · 动态重排 · PNG / 邮件
              </p>
            )}
          </>
        ) : (
          <div>
            <h1 className="text-[15px] font-semibold">日程助手</h1>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              选择或新建一个日程会话
            </p>
          </div>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="ghost"
          size="icon"
          aria-label="邮件设置"
          title={
            emailSettings?.configured
              ? `邮件已配置：${emailSettings.to}`
              : "配置邮件"
          }
          onClick={openEmailSettings}
        >
          <Mail
            className={
              emailSettings?.configured
                ? "h-4 w-4 text-mode"
                : "h-4 w-4"
            }
          />
        </Button>
        <div className="mx-1 hidden h-5 w-px bg-border sm:block" />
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
