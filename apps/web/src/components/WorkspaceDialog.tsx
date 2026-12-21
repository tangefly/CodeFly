import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Loader2,
  Pencil,
  X,
} from "lucide-react";
import type { WorkspaceBrowseResponse } from "@codefly/protocol";
import { api, asApiError } from "../lib/api.js";
import { useAppStore } from "../lib/store.js";
import { cn } from "../lib/utils.js";
import { deriveWorkspaces } from "../lib/workspaces.js";
import { Button, Modal } from "./ui.js";

const ICON_BUTTON =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-40";

/**
 * Directory dialog for adopting a workspace. Mirrors the deepseek-harness
 * workspace browser: navigate or type a path, create a folder in place, then
 * open the current directory (or pick one of the recent workspaces).
 */
export function WorkspaceDialog({
  open,
  value,
  onOpen,
  onClose,
}: {
  open: boolean;
  /** Currently selected workspace path, highlighted among recent entries. */
  value: string;
  onOpen: (path: string) => void;
  onClose: () => void;
}) {
  const sessions = useAppStore((state) => state.sessions);
  const [browse, setBrowse] = useState<WorkspaceBrowseResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState("");
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [folderError, setFolderError] = useState<string | null>(null);
  const requestId = useRef(0);

  const recent = deriveWorkspaces(sessions).slice(0, 8);

  const load = useCallback(async (target?: string) => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const result = await api.browseWorkspaces(target);
      if (requestId.current !== id) return;
      setBrowse(result);
      // A successful navigation closes the path editor; a failed one keeps
      // it open so the typed path can be corrected.
      setEditingPath(false);
    } catch (err) {
      if (requestId.current !== id) return;
      setError(asApiError(err).message);
    } finally {
      if (requestId.current === id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setBrowse(null);
    setError(null);
    setEditingPath(false);
    setPathDraft("");
    setFolderOpen(false);
    setFolderName("");
    setFolderError(null);
    void load(value.trim() || undefined);
  }, [open, load, value]);

  const beginPathEdit = (): void => {
    setPathDraft(browse?.path ?? value);
    setEditingPath(true);
  };

  const submitPath = (): void => {
    const target = pathDraft.trim();
    if (!target) return;
    setEditingPath(false);
    void load(target);
  };

  const createFolder = async (): Promise<void> => {
    const parent = browse?.path;
    const name = folderName.trim();
    if (!parent || !name || creatingFolder) return;
    setCreatingFolder(true);
    setFolderError(null);
    try {
      const { path: created } = await api.mkdirWorkspace(parent, name);
      setFolderOpen(false);
      setFolderName("");
      await load(created);
    } catch (err) {
      setFolderError(asApiError(err).message);
    } finally {
      setCreatingFolder(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="选择工作区目录"
      description="进入或输入一个本机目录；也可以在当前位置新建文件夹。"
      className="max-w-xl"
      footer={
        <>
          <Button
            variant="outline"
            size="sm"
            className="mr-auto"
            disabled={!browse || loading || folderOpen}
            onClick={() => setFolderOpen(true)}
          >
            <FolderPlus className="h-3.5 w-3.5" />
            新建文件夹
          </Button>
          <Button variant="outline" size="sm" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!browse || browse.parent === null || loading}
            title={
              browse && browse.parent === null
                ? "不能把文件系统根目录作为工作区"
                : undefined
            }
            onClick={() => {
              if (browse) onOpen(browse.path);
            }}
          >
            <Check className="h-3.5 w-3.5" />
            打开此目录
          </Button>
        </>
      }
    >
      <div className="space-y-2.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void load(undefined)}
            className={ICON_BUTTON}
            title={browse ? `主目录：${browse.home}` : "回到主目录"}
            aria-label="回到主目录"
          >
            <Home className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (browse?.parent) void load(browse.parent);
            }}
            disabled={!browse?.parent || loading}
            className={ICON_BUTTON}
            title="上一级"
            aria-label="上一级"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>

          {editingPath ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                submitPath();
              }}
              className="flex min-w-0 flex-1 items-center gap-1"
            >
              <input
                autoFocus
                value={pathDraft}
                onChange={(event) => setPathDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    setEditingPath(false);
                  } else if (
                    event.key === "Enter" &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    submitPath();
                  }
                }}
                placeholder="/absolute/path"
                aria-label="编辑路径"
                className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-[11px] text-foreground placeholder:text-muted-foreground/40 focus:border-primary/40 focus:outline-none"
              />
              <Button type="submit" variant="primary" size="sm" className="h-7">
                前往
              </Button>
            </form>
          ) : (
            <button
              type="button"
              onClick={beginPathEdit}
              title={`${browse?.path ?? ""} · 点击编辑路径`}
              className="group flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 text-left font-mono text-[10px] text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
            >
              <span className="min-w-0 flex-1 truncate text-right">
                {browse?.path ?? "正在读取…"}
              </span>
              <Pencil className="h-3 w-3 shrink-0 opacity-60" />
            </button>
          )}
        </div>

        {folderOpen ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void createFolder();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-primary/25 bg-primary/5 p-1.5"
          >
            <FolderPlus className="ml-1 h-3.5 w-3.5 shrink-0 text-primary" />
            <input
              autoFocus
              value={folderName}
              onChange={(event) => {
                setFolderName(event.target.value);
                setFolderError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setFolderOpen(false);
                }
              }}
              placeholder="新文件夹名称"
              aria-label="新文件夹名称"
              maxLength={128}
              className="h-7 min-w-0 flex-1 bg-transparent px-1 text-xs text-foreground placeholder:text-muted-foreground/45 focus:outline-none"
            />
            <Button
              type="submit"
              variant="primary"
              size="sm"
              className="h-7"
              disabled={!folderName.trim() || creatingFolder}
            >
              {creatingFolder ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Check className="h-3 w-3" />
              )}
              创建
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7"
              disabled={creatingFolder}
              onClick={() => setFolderOpen(false)}
            >
              <X className="h-3 w-3" />
              取消
            </Button>
          </form>
        ) : null}

        {folderError ? (
          <p className="flex items-start gap-1.5 rounded-lg border border-danger/25 bg-danger/5 px-2.5 py-2 text-[10px] leading-4 text-danger">
            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="min-w-0 break-words">{folderError}</span>
          </p>
        ) : null}

        <div className="max-h-[42vh] space-y-0.5 overflow-y-auto">
          {recent.length > 0 ? (
            <div className="mb-1 border-b border-border/60 pb-1.5">
              <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground/60">
                最近使用
              </p>
              {recent.map((workspace) => (
                <button
                  key={workspace.path}
                  type="button"
                  onClick={() => onOpen(workspace.path)}
                  title={workspace.path}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60",
                    value === workspace.path && "bg-primary/5",
                  )}
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary/80" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs text-foreground">
                      {workspace.name}
                    </span>
                    <span className="block truncate font-mono text-[11px] leading-4 text-muted-foreground/60">
                      {workspace.path}
                    </span>
                  </span>
                  {value === workspace.path ? (
                    <Check className="h-3 w-3 shrink-0 text-primary" />
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}

          {loading ? (
            <div className="flex items-center gap-2 px-2 py-3 text-[11px] text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              正在读取目录…
            </div>
          ) : error ? (
            <div className="flex items-start gap-2 px-2 py-2.5">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
              <div className="min-w-0 flex-1">
                <p className="break-words text-[11px] leading-4 text-danger">
                  {error}
                </p>
                <button
                  type="button"
                  onClick={() => void load(undefined)}
                  className="mt-1 text-[10px] font-medium text-primary hover:underline"
                >
                  回到主目录
                </button>
              </div>
            </div>
          ) : browse && browse.entries.length > 0 ? (
            browse.entries.map((entry) => (
              <button
                key={entry.path}
                type="button"
                onClick={() => void load(entry.path)}
                title={entry.path}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/60"
              >
                <Folder className="h-3.5 w-3.5 shrink-0 text-primary/70" />
                <span className="min-w-0 flex-1 truncate text-xs text-foreground">
                  {entry.name}
                </span>
                <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/50" />
              </button>
            ))
          ) : (
            <p className="px-2 py-3 text-[11px] text-muted-foreground/70">
              没有可进入的子目录。
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
