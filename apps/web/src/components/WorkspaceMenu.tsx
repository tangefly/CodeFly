import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  FolderOpen,
  MessageSquarePlus,
  Plus,
  Search,
} from "lucide-react";
import { useAppStore } from "../lib/store.js";
import { basename, cn } from "../lib/utils.js";
import { deriveWorkspaces, type WorkspaceEntry } from "../lib/workspaces.js";
import { WorkspaceDialog } from "./WorkspaceDialog.js";

const MENU_MIN_WIDTH = 320;
const MENU_MAX_WIDTH = 420;
const MENU_MAX_HEIGHT = 360;

interface MenuPosition {
  left: number;
  width: number;
  maxHeight: number;
  top?: number;
  bottom?: number;
}

/**
 * Workspace seat for Code mode: a compact chip (or full-width field in the
 * new-session dialog) opening a searchable list of known workspaces plus the
 * "add workspace" directory flow. Mirrors the deepseek-harness workspace
 * picker next to the composer.
 */
export function WorkspaceMenu({
  value,
  onSelect,
  onCreateSession,
  disabled = false,
  className,
}: {
  value: string | null;
  onSelect: (path: string) => void;
  /** When provided, every workspace row offers a "new session here" action. */
  onCreateSession?: (path: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const sessions = useAppStore((state) => state.sessions);
  const menuRequest = useAppStore((state) => state.workspaceMenuRequest);
  const workspaces = useMemo(() => deriveWorkspaces(sessions), [sessions]);
  const [open, setOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const handledMenuRequest = useRef(menuRequest);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (needle === "") return workspaces;
    return workspaces.filter(
      (workspace) =>
        workspace.name.toLowerCase().includes(needle) ||
        workspace.path.toLowerCase().includes(needle),
    );
  }, [query, workspaces]);

  const label = value ? basename(value) : "选择工作区";

  // External surfaces (the sidebar's new-session action) can ask the menu to
  // open when there is no session yet.
  useEffect(() => {
    if (menuRequest === handledMenuRequest.current) return;
    handledMenuRequest.current = menuRequest;
    setOpen(true);
  }, [menuRequest]);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const margin = 12;
    const spaceAbove = rect.top - margin;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const openUp = spaceBelow < 260 && spaceAbove > spaceBelow;
    const width = Math.min(
      Math.max(rect.width, MENU_MIN_WIDTH),
      MENU_MAX_WIDTH,
    );
    const left = Math.min(
      Math.max(margin, rect.left),
      Math.max(margin, window.innerWidth - width - margin),
    );
    const maxHeight = Math.max(
      160,
      Math.min(MENU_MAX_HEIGHT, (openUp ? spaceAbove : spaceBelow) - 8),
    );
    setPosition(
      openUp
        ? { left, width, maxHeight, bottom: window.innerHeight - rect.top + 6 }
        : { left, width, maxHeight, top: rect.bottom + 6 },
    );
  }, [open]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") setOpen(false);
    };
    const closeOnResize = (): void => setOpen(false);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    window.addEventListener("resize", closeOnResize);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
      window.removeEventListener("resize", closeOnResize);
    };
  }, [open]);

  const choose = (workspace: WorkspaceEntry): void => {
    setOpen(false);
    // Always report the pick, even for the current workspace: the composer
    // uses this to start a fresh session there.
    onSelect(workspace.path);
  };

  const addWorkspace = (): void => {
    setOpen(false);
    setDialogOpen(true);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={value ? `工作区：${value}` : "选择工作区"}
        title={value ?? "选择工作区"}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "inline-flex h-7 max-w-[360px] min-w-0 items-center gap-1 rounded-lg px-2 text-[13px] font-normal transition-colors",
          "text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:pointer-events-none disabled:opacity-45",
          open && "bg-muted/50 text-foreground",
          className,
        )}
      >
        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground/70" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 shrink-0 text-muted-foreground/70 transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open && position
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              aria-label="工作区"
              style={{
                left: position.left,
                width: position.width,
                maxHeight: position.maxHeight,
                ...(position.top !== undefined ? { top: position.top } : {}),
                ...(position.bottom !== undefined
                  ? { bottom: position.bottom }
                  : {}),
              }}
              className="cf-fade-up fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-card p-1.5 shadow-2xl"
            >
              {workspaces.length > 1 ? (
                <div className="relative mb-1 px-0.5">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground/50" />
                  <input
                    autoFocus
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="搜索工作区"
                    aria-label="搜索工作区"
                    className="h-8 w-full rounded-lg border border-border bg-background pl-7 pr-2 text-xs text-foreground placeholder:text-muted-foreground/45 focus:border-primary/40 focus:outline-none"
                  />
                </div>
              ) : null}

              <div className="min-h-0 flex-1 overflow-y-auto">
                {filtered.length === 0 ? (
                  <p className="px-2 py-3 text-[11px] text-muted-foreground/70">
                    {workspaces.length === 0
                      ? "还没有工作区。"
                      : "没有匹配的工作区。"}
                  </p>
                ) : (
                  <div className="space-y-0.5">
                    {filtered.map((workspace) => {
                      const active = workspace.path === value;
                      return (
                        <div
                          key={workspace.path}
                          role="none"
                          className={cn(
                            "flex items-center gap-0.5 rounded-lg transition-colors",
                            active ? "bg-primary/10" : "hover:bg-muted/50",
                          )}
                        >
                          <button
                            type="button"
                            role="menuitemradio"
                            aria-checked={active}
                            title={workspace.path}
                            onClick={() => choose(workspace)}
                            className="flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-1.5 text-left"
                          >
                            <span
                              className={cn(
                                "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border",
                                active
                                  ? "border-primary/30 bg-primary/10 text-primary"
                                  : "border-border bg-muted/40 text-muted-foreground",
                              )}
                            >
                              <FolderOpen className="h-3 w-3" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-foreground">
                                {workspace.name}
                              </span>
                              <span className="mt-0.5 block truncate font-mono text-[10px] text-muted-foreground">
                                {workspace.path}
                              </span>
                            </span>
                            {active ? (
                              <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                            ) : null}
                          </button>
                          {onCreateSession ? (
                            <button
                              type="button"
                              role="menuitem"
                              aria-label={`在 ${workspace.name} 中新建会话`}
                              title="在此工作区新建会话"
                              onClick={() => {
                                setOpen(false);
                                onCreateSession(workspace.path);
                              }}
                              className="mr-1 shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                            >
                              <MessageSquarePlus className="h-4 w-4" />
                            </button>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="my-1 h-px bg-border/70" />
              <button
                type="button"
                role="menuitem"
                onClick={addWorkspace}
                className="flex w-full shrink-0 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
              >
                <Plus className="h-3.5 w-3.5" />
                添加工作区…
              </button>
            </div>,
            document.body,
          )
        : null}

      <WorkspaceDialog
        open={dialogOpen}
        value={value ?? ""}
        onOpen={(path) => {
          setDialogOpen(false);
          onSelect(path);
        }}
        onClose={() => setDialogOpen(false)}
      />
    </>
  );
}
