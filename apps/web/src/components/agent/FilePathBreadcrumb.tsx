import { Fragment } from "react";
import { ChevronRight } from "lucide-react";
import { basename } from "../../lib/utils.js";
import { FileTypeIcon } from "./FileTypeIcon.js";
import { relativePath } from "./file-viewer-utils.js";

/** Compact workspace-relative breadcrumb, e.g. `Kavor > src > App.tsx`. */
export function FilePathBreadcrumb({
  path,
  workspaceRoot,
}: {
  path: string | null;
  workspaceRoot: string | null;
}) {
  if (path === null) {
    return (
      <span className="text-[11px] text-muted-foreground/70">未选择文件</span>
    );
  }
  const relative =
    workspaceRoot !== null ? relativePath(workspaceRoot, path) : null;
  const inside = relative !== null;
  const rootName =
    workspaceRoot !== null && workspaceRoot !== ""
      ? basename(workspaceRoot)
      : null;
  const parts = inside
    ? relative === ""
      ? []
      : relative.split("/").filter(Boolean)
    : path.split(/[\\/]/).filter(Boolean);

  return (
    <div
      className="flex min-w-0 items-center gap-1 overflow-hidden"
      title={path}
    >
      {inside && rootName !== null ? (
        <span className="min-w-0 truncate text-[11px] font-medium text-foreground/80">
          {rootName}
        </span>
      ) : (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground/60">
          /
        </span>
      )}
      {parts.map((part, index) => {
        const last = index === parts.length - 1;
        return (
          <Fragment key={`${index}-${part}`}>
            <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/40" />
            {last ? (
              <span className="flex min-w-0 items-center gap-1 text-[11px] font-medium text-foreground">
                <FileTypeIcon path={path} />
                <span className="truncate">{part}</span>
              </span>
            ) : (
              <span className="min-w-0 truncate text-[11px] text-muted-foreground">
                {part}
              </span>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
