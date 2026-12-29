import { X } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import type { FileViewerTab } from "../../lib/store.js";
import { basename, cn } from "../../lib/utils.js";
import { FileTypeIcon } from "./FileTypeIcon.js";

interface FileViewerTabsProps {
  tabs: readonly FileViewerTab[];
  activePath: string | null;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  chrome?: ReactNode;
}

export function FileViewerTabs({
  tabs,
  activePath,
  onSelect,
  onClose,
  chrome,
}: FileViewerTabsProps) {
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  if (tabs.length === 0 && !chrome) return null;
  const focusIndex = Math.max(
    0,
    tabs.findIndex((tab) => tab.path === activePath),
  );

  const moveFocus = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ): void => {
    let nextIndex: number | undefined;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }
    if (nextIndex === undefined) return;
    event.preventDefault();
    const next = tabs[nextIndex];
    if (!next) return;
    onSelect(next.path);
    tabRefs.current.get(next.path)?.focus();
  };

  return (
    <div className="flex h-9 shrink-0 items-center gap-1 border-b border-border bg-canvas/30 px-2 py-1">
      {tabs.length > 0 ? (
        <div
          role="tablist"
          aria-label="已打开文件"
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {tabs.map((tab, index) => {
            const active = tab.path === activePath;
            const name = basename(tab.path);
            return (
              <div
                key={tab.path}
                className={cn(
                  "flex h-7 min-w-0 max-w-48 shrink-0 items-center rounded-md border border-transparent",
                  active
                    ? "border-border bg-muted text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
              >
                <button
                  ref={(element) => {
                    if (element) tabRefs.current.set(tab.path, element);
                    else tabRefs.current.delete(tab.path);
                  }}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={index === focusIndex ? 0 : -1}
                  title={tab.path}
                  className="flex h-full min-w-0 flex-1 items-center gap-1.5 px-2 text-left text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  onClick={() => onSelect(tab.path)}
                  onKeyDown={(event) => moveFocus(event, index)}
                >
                  <FileTypeIcon path={tab.path} />
                  <span className="truncate">{name}</span>
                </button>
                <button
                  type="button"
                  aria-label={`关闭 ${name}`}
                  title={`关闭 ${name}`}
                  className="mr-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(tab.path);
                  }}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="min-w-0 flex-1" />
      )}
      {chrome ? (
        <div className="flex shrink-0 items-center gap-1">{chrome}</div>
      ) : null}
    </div>
  );
}
