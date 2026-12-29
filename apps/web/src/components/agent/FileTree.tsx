import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { AgentSession, FsListEntry } from "@codefly/protocol";
import {
  AlertTriangle,
  ChevronRight,
  Folder,
  FolderOpen,
  Loader2,
} from "lucide-react";
import { api, asApiError } from "../../lib/api.js";
import type { FileViewerTarget } from "../../lib/store.js";
import { basename, cn } from "../../lib/utils.js";
import { Button } from "../ui.js";
import { FileTypeIcon } from "./FileTypeIcon.js";
import {
  ancestorPaths,
  joinPath,
  relativePath,
} from "./file-viewer-utils.js";

interface DirectoryState {
  entries: FsListEntry[];
  loading: boolean;
  error: string | null;
}

interface FileTreeProps {
  session: AgentSession;
  target: FileViewerTarget | null;
  className?: string;
  onOpenFile: (path: string) => void;
  onFileOpened?: () => void;
}

export function FileTree({
  session,
  target,
  className,
  onOpenFile,
  onFileOpened,
}: FileTreeProps) {
  const root = session.workspaceRoot;
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set([""]));
  const [directories, setDirectories] = useState<
    Record<string, DirectoryState>
  >({});
  const loaded = useRef(new Set<string>());
  const pending = useRef(new Set<string>());

  const loadDirectory = useCallback(
    async (relative: string, force = false): Promise<void> => {
      if (pending.current.has(relative)) return;
      if (!force && loaded.current.has(relative)) return;
      const absolute =
        relative === "" ? root : joinPath(root, relative);
      pending.current.add(relative);
      setDirectories((previous) => ({
        ...previous,
        [relative]: {
          entries: previous[relative]?.entries ?? [],
          loading: true,
          error: null,
        },
      }));
      try {
        const result = await api.listFiles(session.id, absolute);
        loaded.current.add(relative);
        setDirectories((previous) => ({
          ...previous,
          [relative]: {
            entries: result.entries,
            loading: false,
            error: null,
          },
        }));
      } catch (reason) {
        loaded.current.delete(relative);
        setDirectories((previous) => ({
          ...previous,
          [relative]: {
            entries: previous[relative]?.entries ?? [],
            loading: false,
            error: asApiError(reason).message,
          },
        }));
      } finally {
        pending.current.delete(relative);
      }
    },
    [session.id, root],
  );

  useEffect(() => {
    loaded.current.clear();
    pending.current.clear();
    setDirectories({});
    setExpanded(new Set([""]));
  }, [session.id, root]);

  useEffect(() => {
    for (const directory of expanded) {
      if (!loaded.current.has(directory)) void loadDirectory(directory);
    }
  }, [expanded, loadDirectory]);

  useEffect(() => {
    if (!target) return;
    const relative = relativePath(root, target.path);
    if (relative === null) return;
    const ancestors = ancestorPaths(
      relative,
      target.type === "directory",
    );
    setExpanded((previous) => {
      const next = new Set(previous);
      next.add("");
      for (const ancestor of ancestors) next.add(ancestor);
      return next;
    });
  }, [target?.path, target?.type, root]);

  const toggleDirectory = (relative: string): void => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(relative)) next.delete(relative);
      else next.add(relative);
      return next;
    });
  };

  const renderLevel = (parent: string, depth: number): ReactNode => {
    const state = directories[parent];
    if (!state || (state.loading && state.entries.length === 0)) {
      return (
        <div className="flex items-center gap-2 px-3 py-2 text-[11px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          加载中…
        </div>
      );
    }
    if (state.error && state.entries.length === 0) {
      return (
        <div className="px-3 py-2" role="alert">
          <div className="flex items-start gap-1.5 text-[11px] leading-4 text-warning">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{state.error}</span>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 h-6 px-2 text-[11px]"
            onClick={() => void loadDirectory(parent, true)}
          >
            重试
          </Button>
        </div>
      );
    }

    const entries = state.entries
      .map((entry) => ({
        entry,
        relative: relativePath(root, entry.path),
      }))
      .filter(
        (item): item is { entry: FsListEntry; relative: string } =>
          item.relative !== null,
      );

    if (entries.length === 0) {
      return (
        <div className="px-3 py-2 text-[11px] text-muted-foreground/70">
          空目录
        </div>
      );
    }

    return (
      <ul
        className={cn(
          "space-y-0.5",
          depth > 0 && "ml-3 border-l border-border/50 pl-1",
        )}
      >
        {entries.map(({ entry, relative }) => {
          const selected = target?.path === entry.path;
          if (entry.type === "directory") {
            const isExpanded = expanded.has(relative);
            return (
              <li key={entry.path}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-muted/60",
                    selected && "bg-muted text-foreground",
                  )}
                  aria-expanded={isExpanded}
                  aria-current={selected || undefined}
                  onClick={() => toggleDirectory(relative)}
                >
                  <ChevronRight
                    className={cn(
                      "h-3 w-3 shrink-0 text-muted-foreground/60 transition-transform",
                      isExpanded && "rotate-90",
                    )}
                  />
                  {isExpanded ? (
                    <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <Folder className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate" title={entry.path}>
                    {entry.name}
                  </span>
                </button>
                {isExpanded ? renderLevel(relative, depth + 1) : null}
              </li>
            );
          }

          if (entry.type === "file") {
            return (
              <li key={entry.path}>
                <button
                  type="button"
                  className={cn(
                    "flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground",
                    selected && "bg-muted text-foreground",
                  )}
                  aria-current={selected || undefined}
                  title={entry.path}
                  onClick={() => {
                    onOpenFile(entry.path);
                    onFileOpened?.();
                  }}
                >
                  <FileTypeIcon path={entry.path} />
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                </button>
              </li>
            );
          }

          return (
            <li key={entry.path}>
              <div
                className="flex items-center gap-1.5 px-2 py-1.5 text-xs text-muted-foreground/50"
                title="此条目暂不支持预览"
                aria-disabled="true"
              >
                <FileTypeIcon path={entry.path} />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <aside
      className={cn(
        "flex min-h-0 min-w-0 flex-col border-r border-border bg-canvas/50",
        className,
      )}
      aria-label="工作区文件"
    >
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-3">
        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <div className="truncate text-[11px] font-medium">{basename(root)}</div>
          <div className="truncate font-mono text-[9px] text-muted-foreground/60" title={root}>
            {root}
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto py-1">
        {renderLevel("", 0)}
      </div>
    </aside>
  );
}
