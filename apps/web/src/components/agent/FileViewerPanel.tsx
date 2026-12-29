import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { FolderClosed, FolderOpen } from "lucide-react";
import {
  selectCurrentAgentSession,
  useAppStore,
} from "../../lib/store.js";
import { cn } from "../../lib/utils.js";
import { Button } from "../ui.js";
import { FileContentView } from "./FileContentView.js";
import { FilePathBreadcrumb } from "./FilePathBreadcrumb.js";
import { FileTree } from "./FileTree.js";
import { FileViewerTabs } from "./FileViewerTabs.js";
import { AgentProcessPanel } from "./AgentProcessPanel.js";
import { AgentTaskTabs } from "./AgentTaskTabs.js";
import { useAgentProcessTasks } from "./use-agent-tasks.js";
import { resolveWorkspacePath } from "./file-viewer-utils.js";

const DEFAULT_WIDTH = 480;
const MIN_WIDTH = 320;
const MAX_WIDTH = 720;

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));
}

export function FileViewerPanel() {
  const session = useAppStore(selectCurrentAgentSession);
  const open = useAppStore((state) => state.ui.fileViewerOpen);
  const target = useAppStore((state) => state.ui.fileViewerTarget);
  const tabs = useAppStore((state) => state.ui.fileViewerTabs);
  const openFileViewer = useAppStore((state) => state.openFileViewer);
  const selectFileViewerTab = useAppStore(
    (state) => state.selectFileViewerTab,
  );
  const closeFileViewerTab = useAppStore(
    (state) => state.closeFileViewerTab,
  );
  const closeFileViewer = useAppStore((state) => state.closeFileViewer);
  const rightPanelTab = useAppStore((state) => state.ui.rightPanelTab);
  const openAgentTaskPanel = useAppStore(
    (state) => state.openAgentTaskPanel,
  );
  const closeAgentTaskTab = useAppStore(
    (state) => state.closeAgentTaskTab,
  );
  const agentTasks = useAgentProcessTasks(session, open);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [treeOpen, setTreeOpen] = useState(true);
  const [fileActionsTarget, setFileActionsTarget] =
    useState<HTMLElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (event: KeyboardEvent): void => {
      if (event.key === "Escape") closeFileViewer();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, closeFileViewer]);

  useEffect(() => {
    if (!dragging) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
  }, [dragging]);

  if (!open) return null;

  const viewerTarget =
    session && target
      ? {
          ...target,
          path: resolveWorkspacePath(session.workspaceRoot, target.path),
        }
      : target;
  const activePath =
    session && viewerTarget?.type === "file" ? viewerTarget.path : null;

  const startResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startX: event.clientX, startWidth: width };
    setDragging(true);
  };

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    setWidth(clampWidth(drag.startWidth + drag.startX - event.clientX));
  };

  const stopResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDragging(false);
  };

  const treeToggle = session ? (
    <Button
      variant="ghost"
      size="icon"
      className="h-7 w-7"
      aria-label={treeOpen ? "隐藏文件树" : "显示文件树"}
      title={treeOpen ? "隐藏文件树" : "显示文件树"}
      aria-pressed={treeOpen}
      onClick={() => setTreeOpen((value) => !value)}
    >
      {treeOpen ? (
        <FolderClosed className="h-3.5 w-3.5" />
      ) : (
        <FolderOpen className="h-3.5 w-3.5" />
      )}
    </Button>
  ) : undefined;

  return (
    <>
      <div
        className="fixed inset-0 z-30 bg-black/50 backdrop-blur-[1px] lg:hidden"
        aria-hidden="true"
        onClick={closeFileViewer}
      />
      <aside
        style={{ "--file-viewer-width": `${width}px` } as CSSProperties}
        className={cn(
          "fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-border bg-card shadow-2xl",
          "lg:relative lg:inset-auto lg:z-auto lg:w-[var(--file-viewer-width)] lg:shadow-none",
          dragging && "select-none",
        )}
        aria-label="右侧面板"
      >
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整文件面板宽度"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={MAX_WIDTH}
          aria-valuenow={width}
          tabIndex={0}
          className="absolute inset-y-0 left-0 z-20 hidden w-1 cursor-col-resize lg:block"
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={stopResize}
          onPointerCancel={stopResize}
          onLostPointerCapture={() => {
            dragRef.current = null;
            setDragging(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowLeft") {
              event.preventDefault();
              setWidth((value) => clampWidth(value + 20));
            } else if (event.key === "ArrowRight") {
              event.preventDefault();
              setWidth((value) => clampWidth(value - 20));
            } else if (event.key === "Home") {
              event.preventDefault();
              setWidth(MIN_WIDTH);
            } else if (event.key === "End") {
              event.preventDefault();
              setWidth(MAX_WIDTH);
            }
          }}
          onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        />

        <FileViewerTabs
          tabs={session ? tabs : []}
          activePath={rightPanelTab === "files" ? activePath : null}
          onSelect={selectFileViewerTab}
          onClose={closeFileViewerTab}
          extraTabs={
            agentTasks.tasks.length > 0 ? (
              <AgentTaskTabs
                tasks={agentTasks.tasks}
                selectedId={
                  rightPanelTab === "agents"
                    ? agentTasks.selected?.id
                    : undefined
                }
                onSelect={openAgentTaskPanel}
                onClose={closeAgentTaskTab}
              />
            ) : undefined
          }
        />

        <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {rightPanelTab === "agents" ? (
            <AgentProcessPanel session={session} task={agentTasks.selected} />
          ) : (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border bg-background/60 px-2">
                {treeToggle}
                <div className="min-w-0 flex-1">
                  <FilePathBreadcrumb
                    path={activePath}
                    workspaceRoot={session?.workspaceRoot ?? null}
                  />
                </div>
                <div
                  ref={setFileActionsTarget}
                  className="flex shrink-0 items-center gap-0.5"
                />
              </div>
              <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
                {session && treeOpen ? (
                  <FileTree
                    key={session.id}
                    session={session}
                    target={viewerTarget}
                    className="w-44 shrink-0 max-sm:absolute max-sm:inset-y-0 max-sm:left-0 max-sm:z-10 max-sm:w-56 max-sm:shadow-xl"
                    onOpenFile={(path) =>
                      openFileViewer({ path, type: "file" })
                    }
                    onFileOpened={() => {
                      if (window.matchMedia("(max-width: 639px)").matches) {
                        setTreeOpen(false);
                      }
                    }}
                  />
                ) : null}
                <div className="relative h-full min-h-0 min-w-0 flex-1">
                  {/* Keep readers mounted with layout so tab switches preserve view state. */}
                  {session
                    ? tabs.map((tab) => (
                        <div
                          key={`${session.id}:${tab.path}`}
                          className={cn(
                            "absolute inset-0 h-full min-h-0",
                            activePath === tab.path
                              ? "visible"
                              : "invisible pointer-events-none",
                          )}
                          aria-hidden={
                            activePath === tab.path ? undefined : true
                          }
                        >
                          <FileContentView
                            sessionId={session.id}
                            path={tab.path}
                            reloadToken={0}
                            active={activePath === tab.path}
                            actionsTarget={fileActionsTarget}
                          />
                        </div>
                      ))
                    : null}
                  {!session || activePath === null ? (
                    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
                      <FolderOpen className="h-7 w-7 opacity-40" />
                      <p className="text-xs">
                        {session
                          ? "选择一个文件查看内容"
                          : "请选择 Code 会话"}
                      </p>
                      <p className="max-w-[240px] text-[10px] leading-4 opacity-70">
                        {!session
                          ? "创建或选择一个 Code 会话。"
                          : viewerTarget?.type === "directory"
                            ? "目录已在文件树中展开。"
                            : "也可以从对话中的文件工具直接打开。"}
                      </p>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
